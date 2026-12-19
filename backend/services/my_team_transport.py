"""My Team Jira transport: one request-scoped attempt budget counted at the raw HTTP boundary.

Spec section 5 (transport and budget contract) is the authority. ``my_team_call`` binds a
policy that ``jira_server.current_jira_get`` merges: its own breaker, two attempts, retries only
for 5xx (a 429 is terminal and never waited on), the remaining deadline as the elapsed cap, and a
counting session adapter that also carries the OAuth refresh POST. The adapter reserves one
attempt before every raw request (a refused reservation raises before a socket opens) and clamps
each ``(connect, read)`` timeout to the remaining deadline.

This module is not the ENG Board diagnostic transport: it imports nothing from the measurement
runtime and adds no response header or diagnostics field.
"""

from email.utils import parsedate_to_datetime
import math
import os
import threading
import time
from contextlib import contextmanager
from contextvars import ContextVar

from backend.jira_client import JiraCircuitBreaker

ROUTE_DEADLINE_SECONDS = 20.0
# (attempt limit, attempts reserved for the final stage)
ATTEMPT_LIMITS = {'teams': (60, 1), 'roster': (8, 0), 'join': (12, 3), 'worklogs': (80, 0), 'log_work': (20, 2)}
MY_TEAM_MAX_ATTEMPTS = 2
MY_TEAM_RETRYABLE_STATUS_CODES = frozenset({500, 502, 503, 504})
RETRY_AFTER_DEFAULT_SECONDS = 8
RETRY_AFTER_MAX_SECONDS = 30
JOIN_WRITE_TIMEOUT = (3.0, 5.0)
_CONNECT_TIMEOUT_CAP = 5.0

MY_TEAM_CIRCUIT_BREAKER = JiraCircuitBreaker(
    failure_threshold=int(os.getenv('JIRA_CIRCUIT_FAILURE_THRESHOLD', '5')),
    open_seconds=float(os.getenv('JIRA_CIRCUIT_OPEN_SECONDS', '30')),
)

_BINDING = ContextVar('my_team_transport', default=None)
_HARNESS = ContextVar('my_team_attempt_harness', default=None)


class MyTeamBudgetExhausted(Exception):
    """The attempt budget or the deadline refused a reservation; nothing was sent."""


class MyTeamBudget:
    """Attempt limit, reserve and wall-clock deadline of one My Team request. Thread-safe."""

    def __init__(self, route, *, base_session=None, clock=time.monotonic,
                 deadline_seconds=ROUTE_DEADLINE_SECONDS):
        limit, reserved = ATTEMPT_LIMITS[route]
        self.route = route
        self.limit = int(limit)
        self.reserved = int(reserved)
        self.base_session = base_session
        self._clock = clock
        self._deadline = clock() + float(deadline_seconds)
        self._lock = threading.Lock()
        self.attempts = 0
        self.expired = False
        harness = _HARNESS.get()
        if harness is not None:
            harness.append(self)

    def remaining_seconds(self):
        return max(0.0, self._deadline - self._clock())

    def expire(self):
        with self._lock:
            self.expired = True

    def reserve(self, *, use_reserve=False):
        """Count one raw attempt or raise before anything is sent."""
        with self._lock:
            if self.expired or self._clock() >= self._deadline:
                self.expired = True
                raise MyTeamBudgetExhausted('deadline')
            ceiling = self.limit if use_reserve else self.limit - self.reserved
            if self.attempts >= ceiling:
                raise MyTeamBudgetExhausted('attempts')
            self.attempts += 1
            return self.attempts

    def clamp_timeout(self, timeout):
        """Clamp a scalar or ``(connect, read)`` timeout to the remaining deadline."""
        remaining = self.remaining_seconds()
        if isinstance(timeout, (tuple, list)) and len(timeout) == 2:
            connect, read = timeout
        else:
            read = timeout if timeout is not None else remaining
            connect = min(_CONNECT_TIMEOUT_CAP, read)
        return (min(float(connect), remaining), min(float(read), remaining))


class CountingSession:
    """Session adapter: reserve, clamp, then delegate to the real session."""

    def __init__(self, budget, base_session, *, use_reserve=False):
        if base_session is None:
            raise ValueError('a base session is required')
        self.budget = budget
        self.base_session = base_session
        self.use_reserve = use_reserve
        self.refused_pending = False  # set by a refused reservation, consumed by the next breaker failure

    def _prepare(self, kwargs):
        try:
            self.budget.reserve(use_reserve=self.use_reserve)
        except MyTeamBudgetExhausted:
            self.refused_pending = True
            raise
        kwargs['timeout'] = self.budget.clamp_timeout(kwargs.get('timeout'))
        if self.budget.route in ('worklogs', 'log_work'):
            kwargs['allow_redirects'] = False
        return kwargs

    def get(self, url, **kwargs):
        return self.base_session.get(url, **self._prepare(kwargs))

    def post(self, url, **kwargs):
        return self.base_session.post(url, **self._prepare(kwargs))


class AppendSession(CountingSession):
    """One physical write after any refresh. Redirects would replay the append."""

    def __init__(self, budget):
        super().__init__(budget, budget.base_session, use_reserve=True)
        self.dispatched = False

    def request(self, method, url, **kwargs):
        if self.dispatched or method != 'POST':
            raise MyTeamBudgetExhausted('append')
        self._prepare(kwargs)
        self.dispatched = True
        return self.base_session.request(method, url, **kwargs)


class _BudgetAwareBreaker:
    """A refused reservation is not a Jira failure; it must not open the shared My Team breaker.

    The suppression is scoped to this call's own refused attempt (the adapter of one
    ``my_team_call``), so real failures of other calls on other threads still record.
    """

    def __init__(self, breaker, adapter):
        self._breaker = breaker
        self._adapter = adapter

    def before_request(self, now):
        return self._breaker.before_request(now)

    def record_success(self):
        return self._breaker.record_success()

    def record_failure(self, now):
        if self._adapter.refused_pending:
            self._adapter.refused_pending = False
            return {'state': 'closed', 'failureCount': 0, 'openedForSeconds': 0.0}
        return self._breaker.record_failure(now)


def my_team_binding(budget, *, use_reserve=False):
    adapter = CountingSession(budget, budget.base_session, use_reserve=use_reserve)
    return {
        'breaker': _BudgetAwareBreaker(MY_TEAM_CIRCUIT_BREAKER, adapter),
        'max_attempts': MY_TEAM_MAX_ATTEMPTS,
        'retryable_status_codes': MY_TEAM_RETRYABLE_STATUS_CODES,
        'max_elapsed_seconds': budget.remaining_seconds(),
        'session': adapter,
        'refresh_http_post': adapter.post,
    }


def my_team_call(budget, fn, *args, use_reserve=False, **kwargs):
    """Run ``fn`` (a ``current_jira_get``/``current_jira_search`` call) under the My Team binding."""
    token = _BINDING.set(my_team_binding(budget, use_reserve=use_reserve))
    try:
        response = fn(*args, **kwargs)
        if budget.route == 'worklogs' and getattr(response, 'status_code', None) == 429:
            from backend.services.my_team import MyTeamRateLimited
            raw = response.headers.get('Retry-After', '')
            try:
                seconds = int(raw) if raw.isdigit() else math.ceil(parsedate_to_datetime(raw).timestamp() - time.time())
            except (TypeError, ValueError, OverflowError):
                seconds = RETRY_AFTER_DEFAULT_SECONDS
            raise MyTeamRateLimited(max(1, seconds))
        return response
    finally:
        _BINDING.reset(token)


def my_team_transport():
    """The active My Team binding for ``current_jira_get``; empty outside ``my_team_call``."""
    return _BINDING.get() or {}


def retry_after_seconds(response):
    """Jira's ``Retry-After`` in whole seconds, clamped to 0..30, 8 when absent or unparseable."""
    headers = getattr(response, 'headers', None) or {}
    raw = headers.get('Retry-After') if hasattr(headers, 'get') else None
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return RETRY_AFTER_DEFAULT_SECONDS
    if not math.isfinite(value):
        return RETRY_AFTER_DEFAULT_SECONDS
    return int(max(0, min(RETRY_AFTER_MAX_SECONDS, math.ceil(value))))


def clamp_write_timeout(budget, timeout=JOIN_WRITE_TIMEOUT):
    """The Join write timeout ``(3, 5)`` clamped to the remaining deadline."""
    return budget.clamp_timeout(timeout)


@contextmanager
def upstream_attempt_harness():
    """Test-side, counts only: collect every budget created in this context.

    ``harness.attempts`` is the raw upstream attempt count those budgets reserved. Nothing is
    added to a response.
    """
    budgets = _HarnessBudgets()
    token = _HARNESS.set(budgets)
    try:
        yield budgets
    finally:
        _HARNESS.reset(token)


class _HarnessBudgets(list):
    @property
    def attempts(self):
        return sum(budget.attempts for budget in self)
