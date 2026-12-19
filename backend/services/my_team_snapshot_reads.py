"""One resumable scan per admitted viewer and roster. No transaction spans Jira I/O."""

import hmac
import json
import math
import secrets
from contextlib import contextmanager
from contextvars import ContextVar
from time import perf_counter
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, or_, select
from sqlalchemy.dialects.postgresql import insert

from backend.db.engine import session_scope
from backend.db.models import MyTeamWorklogSnapshot as Snapshot
from backend.services import my_team as team, my_team_snapshot_store as store, my_team_worklogs as logs
from backend.services.my_team_transport import MyTeamBudgetExhausted

DISPLAY_FOR = timedelta(minutes=5)
LEASE = timedelta(seconds=60)
# Each write rewrites the whole progress JSON; one per issue cost about 22 ms (2026-12-19).
CHECKPOINT_EVERY = 1.0


TIMINGS = ContextVar('my_team_worklog_timings', default=None)


def now():
    return datetime.now(timezone.utc)


@contextmanager
def timed(name):
    """Accumulate wall time and calls per phase for Server-Timing; a no-op outside a timed request."""
    timings, started = TIMINGS.get(), perf_counter()
    try:
        yield
    finally:
        if timings is not None:
            total, calls = timings.get(name, (0.0, 0))
            timings[name] = (total + perf_counter() - started, calls + 1)


def server_timing(timings, total):
    """Durations in milliseconds and call counts only. ``advance`` includes ``checkpoint``."""
    parts = [f'{name};dur={seconds * 1000:.0f};desc="{calls}"' for name, (seconds, calls) in timings.items()]
    return ', '.join(parts + [f'total;dur={total * 1000:.0f}'])


def conflict():
    return team.MyTeamError('worklog_superseded', 409, 'Worklog scope changed. Refresh My Team.')


def invalidate(context):
    with session_scope() as session:
        session.execute(delete(Snapshot).where(Snapshot.partition == store.partition(context)))


def _token(scope, row, step):
    return f"{step}." + scope._sign('worklog-step-v2', row.key, row.generation, step)


def _response(row, scope, status, delay=0, hide=False):
    saved = row.snapshot if not hide and row.expires_at and row.expires_at > now() else None
    scan = row.progress or {}
    return dict(version=2, scopeDigest=row.key, scanGeneration=row.generation, step=row.step,
                scanState=status, checked=scan.get('checked', 0), total=scan.get('total', 0),
                continuation=None if status == 'complete' else _token(scope, row, row.step),
                retryAfterSeconds=delay, snapshot=saved,
                uncertainIssueKeys=(saved or {}).get('uncertainIssueKeys', []))


def _locked(session, key, lease):
    row = session.get(Snapshot, key, with_for_update=True)
    if not row or row.lease != lease or row.lease_until <= now():
        raise conflict()
    return row


def _ensure_row(session, key, context):
    session.execute(insert(Snapshot).values(key=key, partition=store.partition(context),
                                            connection_id=context.auth_connection_id)
                    .on_conflict_do_nothing(index_elements=['key']))


IDLE = {'version': 2, 'scanState': 'idle'}


def _peek(key, scope):
    """T7 check read: serve the authorized snapshot, or idle. It never claims a scan or a generation."""
    with session_scope() as session:
        row = session.get(Snapshot, key)
        if row is None or not row.snapshot or not row.expires_at or row.expires_at <= now():
            return dict(IDLE)
        return _response(row, scope, 'complete')


class Admitting(Exception):
    """Another request of this viewer and scope holds admission; the caller waits and joins its scan (T6)."""


@contextmanager
def admission(context, scope):
    """Serialize *all* Jira work, even before the capacity ticket and roster are known."""
    key = team.digest(('worklog-admission', store.partition(context), scope.configuration[0],
                       scope.sprint_id, scope.selected))
    lease = secrets.token_hex(16)
    with session_scope() as session:
        identity = store.identity(context, session=session)
        _ensure_row(session, key, context)
        gate = session.get(Snapshot, key, with_for_update=True)
        current = now()
        if gate.retry_at and gate.retry_at > current:
            raise team.MyTeamRateLimited(math.ceil((gate.retry_at - current).total_seconds()))
        if gate.lease and gate.lease_until > current:
            raise Admitting()
        gate.lease, gate.lease_until = lease, current + LEASE
    lock = {'key': key, 'lease': lease, 'identity': identity}
    try:
        yield lock
    except team.MyTeamRateLimited as error:
        lock['retry_at'] = now() + timedelta(seconds=error.retry_after)
        raise
    finally:
        with session_scope() as session:
            gate = session.get(Snapshot, key, with_for_update=True)
            if gate and gate.lease == lease:
                gate.lease = gate.lease_until = None
                gate.retry_at = lock.get('retry_at')


def _bind_roster(lock, key):
    # A → B → A must not resurrect the previous A scan, even inside its TTL.
    with session_scope() as session:
        gate = _locked(session, lock['key'], lock['lease'])
        prior = (gate.progress or {}).get('active')
        if prior and prior != key:
            session.execute(delete(Snapshot).where(Snapshot.key == prior))
        gate.progress = {'active': key}


def _claim(context, key, scope, args, receipts, limiter, lease):
    current = now()
    with session_scope() as session:
        if not args['continuation']:
            expired = select(Snapshot.key).where(Snapshot.updated_at < current - timedelta(days=1),
                or_(Snapshot.lease.is_(None), Snapshot.lease_until <= current)).limit(16).with_for_update(skip_locked=True)
            session.execute(delete(Snapshot).where(Snapshot.key.in_(expired)).execution_options(synchronize_session=False))
            _ensure_row(session, key, context)
        row = session.get(Snapshot, key, with_for_update=True)
        if not row:
            raise conflict()
        token = args['continuation']
        # D9: tickets with member time in the previous snapshot are always read in a narrowed scan.
        counted = [item['issueId'] for item in (row.snapshot or {}).get('issues', [])]
        exact = args.get('exact') and not token
        if token:
            step = int(token.partition('.')[0])
            if step > row.step or not hmac.compare_digest(token, _token(scope, row, step)):
                raise conflict()
        if receipts:
            row.snapshot = row.expires_at = row.checked_at = None
        if row.retry_at and row.retry_at > current:
            return _response(row, scope, 'waiting', math.ceil((row.retry_at - current).total_seconds()))
        if row.lease and row.lease_until > current:
            return _response(row, scope, 'waiting', 1)
        if row.progress is None or (exact and row.progress.get('narrow')):
            if row.snapshot and row.expires_at > current and not args['refresh']:
                return _response(row, scope, 'complete')
            if token:
                raise conflict()
            delay = limiter.retry_after(row.partition, key)
            if delay:
                raise team.MyTeamError('my_team_refresh_rate_limited', 429, 'Please wait before refreshing.',
                                       retry_after=delay)
            row.generation = max(row.generation + 1, int(current.timestamp()))
            row.step = 0
            known = list(row.known)
            revisions = store.targets(context, session=session)
            row.progress = {'known': known, 'targets': list(revisions), 'revisions': revisions,
                            **({} if exact else {'narrow': True, 'counted': counted})}
        elif token and step < row.step:
            return _response(row, scope, 'running')
        row.lease, row.lease_until = lease, current + LEASE
        row.retry_at = None
        return row.progress, row.step


def _changed(progress, revisions):
    old = progress['revisions']
    return [key for key in old.keys() | revisions.keys() if revisions.get(key) != old.get(key)]


def roles(roster):
    return sorted((p['accountId'], sorted(p['roles'])) for p in roster.people)


def read(context, scope, roster, args, receipts, budget, search, get, verify, limiter, lock):
    """Advance a bounded slice, or join an existing scan without sending duplicate pages."""
    identity = lock['identity']
    if identity != store.identity(context):
        raise conflict()
    key = team.digest(('worklogs-v2', identity, scope.proof(roster.ticket_key), roster.ticket_id, roles(roster)))
    _bind_roster(lock, key)
    if args.get('check'):
        return _peek(key, scope)
    authors = logs.eligible(roster.people)
    lease = secrets.token_hex(16)
    with timed('claim'):
        claim = _claim(context, key, scope, args, receipts, limiter, lease)
    if isinstance(claim, dict):
        return claim
    progress, first_step = claim

    held, written = None, perf_counter()

    def write(data):
        nonlocal held, written
        with timed('checkpoint'), session_scope() as session:
            row = _locked(session, key, lease)
            gate = _locked(session, lock['key'], lock['lease'])
            gate.lease_until = now() + LEASE
            row.progress = data
            row.step += 1
            row.lease_until = now() + LEASE
        held, written = None, perf_counter()

    def checkpoint(data):
        # Persist at most once per CHECKPOINT_EVERY. Between writes hold an exact copy of the
        # latest checkpointed state, so every exit below stores what a per-call write would have.
        nonlocal held
        if perf_counter() - written >= CHECKPOINT_EVERY:
            write(data)
        else:
            held = json.dumps(data)

    def release(row):
        if held is not None:
            row.progress = json.loads(held)
            row.step += 1

    try:
        revisions = store.targets(context)
        changed = _changed(progress, revisions)
        if changed:
            logs.recheck(progress, changed)
            progress['revisions'] = revisions
            checkpoint(progress)
        with timed('advance'):
            result = logs.advance(scope, authors, search, get, budget, progress, checkpoint)
        eligible = scope.viewer in authors
        if result is not None and eligible:
            since, missing = store.missing_deletions(context, scope, result, receipts)
            if missing:
                evidence = logs.deleted_evidence(scope, get, since, missing, state=progress,
                                                 checkpoint=checkpoint, budget=budget)
                if evidence is None:
                    result = None
                else:
                    result['receiptDigests'].extend(evidence)
        if result is not None:
            with timed('verify'):
                verify()
        with session_scope() as session:
            row = _locked(session, key, lease)
            if store.identity(context, session=session) != identity:
                raise conflict()
            release(row)
            row.lease = row.lease_until = None
            if result is None:
                if row.step == first_step:
                    raise MyTeamBudgetExhausted('no progress')
                return _response(row, scope, 'running')
            digests = result.pop('receiptDigests')
            observed = {item['issueId']: revisions.get(item['issueId'], 0) for item in result['verifiedIssues']}
            latest = store.targets(context, session=session)
            changed = _changed(progress, latest)
            if changed:
                logs.recheck(progress, changed)
                progress['revisions'] = latest
                row.progress = progress
                row.step += 1
                return _response(row, scope, 'running', hide=True)
            departed = result.pop('departed', [])
            confirmed = not eligible or store.accepted_receipts(
                context, session, observed, digests, receipts, departed=departed, scope=scope)
            if (not confirmed or not store.confirm(
                    context, observed, digests, session=session, eligible=eligible, scope=scope, departed=departed)):
                raise team.MyTeamError('worklog_pending', 503, 'Check Jira and retry to confirm the saved work.')
            row.known = sorted(observed)
            row.checked_at = now()
            uncertain = store.uncertain_targets(context, session).intersection(observed)
            row.expires_at = row.checked_at + (timedelta(seconds=30) if uncertain else DISPLAY_FOR)
            result['uncertainIssueKeys'] = [item['key'] for item in result['verifiedIssues']
                                            if item['issueId'] in uncertain]
            row.snapshot = dict(result, generation=row.generation, startedAt=progress.get('observedAt') or
                                row.checked_at.isoformat(), checkedAt=row.checked_at.isoformat(),
                                expiresAt=row.expires_at.isoformat())
            row.progress = None
            row.step += 1
            return _response(row, scope, 'complete')
    except Exception as error:
        with session_scope() as session:
            row = _locked(session, key, lease)
            release(row)
            row.lease = row.lease_until = None
            row.step += 1
            if getattr(error, 'invalid_evidence', False):
                row.snapshot = row.checked_at = row.expires_at = None
            if isinstance(error, team.MyTeamError) and error.code == 'roster_unavailable':
                # Require live re-admission, retaining all validated pages for the next slice.
                row.snapshot = row.checked_at = row.expires_at = None
                return _response(row, scope, 'paused', hide=True)
            if isinstance(error, team.MyTeamRateLimited):
                wait = max(1, error.retry_after)
                row.retry_at = now() + timedelta(seconds=wait)
                lock['retry_at'] = row.retry_at
                return _response(row, scope, 'waiting', wait)
            if isinstance(error, (MyTeamBudgetExhausted, OSError)) or (
                    isinstance(error, team.MyTeamError) and error.status == 502):
                operation = getattr(error, 'operation', row.progress.get('phase', 'admission'))
                failures = dict(row.progress.get('retryCounts', {}))
                attempts = failures[operation] = failures.get(operation, 0) + 1
                row.progress = dict(row.progress, retryCounts=failures)
                if attempts <= 3:
                    row.retry_at = now() + timedelta(seconds=2 ** attempts)
                    return _response(row, scope, 'waiting', 2 ** attempts)
                return _response(row, scope, 'paused')
            row.progress = row.snapshot = row.checked_at = row.expires_at = None
        raise
