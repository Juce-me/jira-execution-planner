"""ENG task, team, and dependency route blueprint."""

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, TimeoutError
import hashlib
import json
import re
import threading
import time
from datetime import datetime, timedelta, timezone

from flask import Blueprint
import requests

from backend.auth.cache_policy import build_jira_home_process_cache_key, jira_home_partitioned_process_cache_enabled
from backend.auth.scope_policy import missing_context_oauth_scopes
from backend.auth.db_context import is_db_auth_context
from backend.auth.jira_auth import AuthError
from backend.auth.project_access import project_access_denied_response, project_access_status
from backend.epm.home import adf_to_html
from backend.epm.scope import normalize_epm_sprint_field
from backend.services import allocation_classification, eng_board, epic_refresh, planning_work, shared_group_config
from backend.services import work_structure as work_structure_service
from backend.services import work_write_scope
from backend.services.eng_board_stream import (
    EngBoardRequestBudget,
    EngBoardRequestDeadline,
    EngBoardRequestTransport,
)
from backend.services.story_readiness import (
    InvalidCompleteReadinessInput,
    project_story_readiness,
)
from backend.services.jira_batches import JIRA_BATCH_CONCURRENCY, JiraBatchIncomplete, run_batches
from backend.services.team_catalog import normalize_group_team_labels, normalize_team_catalog
from backend.services.eng_subtasks import (
    SUBTASK_FIELDS,
    SubtasksFetchError,
    build_subtasks_jql,
    fetch_subtask_issues_by_jql,
    normalize_sprint_id,
    shape_subtasks_payload,
)
from backend.services.jira_issue_priorities import (
    IssuePriorityInputError,
    IssuePriorityServiceError,
    load_priority_options,
    load_priority_options_for_issue,
    update_issue_priorities,
)
from backend.services.jira_issue_field_edits import (
    FieldEditInputError,
    FieldEditServiceError,
    load_editable_field,
    search_assignable_project_users,
    search_field_users,
    update_issue_field,
)
from backend.services.jira_issue_project_track import (
    ProjectTrackInputError,
    ProjectTrackServiceError,
    load_project_track_options_for_issue,
    update_issue_project_track,
)
from backend.services.jira_issue_transitions import (
    IssueTransitionInputError,
    IssueTransitionServiceError,
    load_status_catalog,
    load_transition_options,
    transition_issues,
)
from backend.auth.db_context import is_db_auth_context
from backend.config.repository import ConfigStorageError, config_storage_db_enabled
from backend.db.engine import DatabaseConfigurationError
from sqlalchemy.exc import OperationalError
from backend.services.catalog_refresh_runtime import CatalogCompletionError
from backend.services.workspace_catalog_cache import (
    load_sprint_catalog,
    load_sprint_team_catalog,
)
from backend.services.workspace_catalog_config import (
    build_team_catalog_identity,
    team_scope_digest,
)
from backend.services.workspace_dashboard_config import load_workspace_team_catalog

from . import bind_server_globals
from . import work_structure_routes as work_routes


bp = Blueprint("eng_routes", __name__)
SUBTASKS_CACHE = {}
SUBTASKS_CACHE_TTL_SECONDS = 300

_STORY_READINESS_CACHE = OrderedDict()
_STORY_READINESS_INFLIGHT = {}
_STORY_READINESS_LOCK = threading.RLock()
_STORY_READINESS_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix='story-readiness')
_STORY_READINESS_CACHE_TTL_SECONDS = 300
_STORY_READINESS_CACHE_MAX_ENTRIES = 128
_STORY_READINESS_MAX_EPICS = 2000
_STORY_READINESS_MAX_CHILDREN = 20000
_STORY_READINESS_DEADLINE_SECONDS = 25
_STORY_READINESS_BATCH_CONCURRENCY = JIRA_BATCH_CONCURRENCY
_DEPENDENCIES_DEADLINE_SECONDS = 25
_DEPENDENCIES_BODY_KEYS = frozenset({'keys', 'refresh'})

_STORY_READINESS_ERRORS = {
    'invalid_story_readiness_scope': (400, 'Story readiness scope is invalid.'),
    'story_readiness_scope_not_found': (404, 'Story readiness scope was not found.'),
    'story_readiness_configuration_invalid': (409, 'Story readiness configuration is incomplete.'),
    'story_readiness_scope_too_large': (422, 'Story readiness scope is too large.'),
    'story_readiness_unavailable': (502, 'Story readiness is temporarily unavailable.'),
}


class _StoryReadinessConfigurationError(ValueError):
    """A Department or scope gap fixable in Settings: ``reason`` names it, ``teams`` the Team names involved."""

    def __init__(self, reason, teams=()):
        super().__init__(reason)
        self.reason = reason
        self.teams = tuple(teams)

# One project key, letters/digits/underscore, then a numeric suffix, e.g. PROD-1, TECH_2-22.
_ISSUE_KEY_RE = re.compile(r'^[A-Z][A-Z0-9_]+-\d+$')


def _adf_html_is_blank(html):
    """True when rendered ADF HTML carries no visible text (empty or tags-only)."""
    return not re.sub(r'<[^>]+>', '', html or '').strip()


@bp.before_request
def _sync_server_globals():
    bind_server_globals(globals())


def _eng_auth_error_response(error):
    if error.code == "auth_required":
        payload, status = oauth_auth_required_payload()
        return jsonify(payload), status
    return auth_error_response(error, 401)


def _story_readiness_response(payload, status=200, *, cache_result=None, timing=None):
    response = jsonify(payload)
    response.status_code = status
    response.headers['Cache-Control'] = 'private, no-store'
    if cache_result is not None:
        response.headers['X-Story-Readiness-Cache'] = cache_result
    if timing is not None:
        response.headers['Server-Timing'] = timing
    return response


def _story_readiness_error(code, configuration_error=None):
    status, message = _STORY_READINESS_ERRORS[code]
    body = {'error': code, 'message': message}
    if configuration_error is not None:  # label-free: a reason code and Team display names only
        body['reason'] = configuration_error.reason
        if configuration_error.teams:
            body['teams'] = list(configuration_error.teams)
    return _story_readiness_response(body, status)


def _story_readiness_bool(value):
    normalized = str(value or 'false').strip().lower()
    if normalized not in {'true', 'false'}:
        raise ValueError('invalid_refresh')
    return normalized == 'true'


def _story_readiness_digest(value):
    encoded = json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
    return hashlib.sha256(encoded.encode('utf-8')).hexdigest()


def _story_readiness_effective_groups(context):
    db_context = context if is_db_auth_context(context) else None
    return shared_group_config.load_effective_groups(
        db_context,
        fallback_loader=None,
        validate_groups_config_fn=validate_groups_config,
        dashboard_loader=load_dashboard_config,
        groups_file_loader=lambda: load_groups_config_file(resolve_groups_config_path()),
        environment_loader=parse_groups_config_env,
        default_builder=build_default_groups_config,
    )


def _story_readiness_team_catalog(context):
    if is_db_auth_context(context):
        raw = build_db_config_repository().load_team_catalog(context) or {}
    else:
        raw = load_team_catalog() or {}
    catalog = raw.get('catalog') if isinstance(raw, dict) and 'catalog' in raw else raw
    return normalize_team_catalog(catalog or {})


def _story_readiness_dashboard_snapshot(context, *, fresh=False):
    if fresh and is_db_auth_context(context):
        return build_db_config_repository().load_dashboard_config_snapshot(
            context,
            fallback_loader=None,
            legacy_site_url=JIRA_URL or '',
        )
    return load_dashboard_config_snapshot()


def _story_readiness_projects(config, *, allow_other=False):
    selected = ((config or {}).get('projects') or {}).get('selected') or []
    kinds = {'product', 'tech', 'other'} if allow_other else {'product', 'tech'}
    projects = []
    seen = set()
    for raw in selected:
        if isinstance(raw, str):
            key, kind = raw, 'product'
        elif isinstance(raw, dict):
            key, kind = raw.get('key'), raw.get('type', 'product')
        else:
            continue
        key = str(key or '').strip().upper()
        kind = str(kind or '').strip().lower()
        if key and kind in kinds and key not in seen:
            projects.append({'key': key, 'type': kind})
            seen.add(key)
    return projects


def _story_readiness_group_snapshot(groups, group_id, catalog):
    match = next((group for group in groups.get('groups') or []
                  if str(group.get('id') or '').strip() == group_id), None)
    if match is None:
        return None
    team_ids = [str(raw_id or '').strip() for raw_id in match.get('teamIds') or []]
    labels, _errors = normalize_group_team_labels(match.get('teamLabels'), team_ids)
    teams = []
    unlabeled = []
    for team_id in team_ids:
        entry = catalog.get(team_id) or {}
        if not team_id or not labels.get(team_id):
            unlabeled.append(str(entry.get('name') or '').strip())  # a Team id is never shown as its name
            continue
        teams.append({'id': team_id, 'name': str(entry.get('name') or team_id), 'labels': list(labels[team_id])})
    if unlabeled:
        raise _StoryReadinessConfigurationError('team_labels_missing', [name for name in unlabeled if name])
    return {
        'id': group_id,
        'revision': int(groups.get('configRevision') or 0),
        'teams': teams,
        'allocationTypes': allocation_classification.department_allocation_types(match),
    }


def _story_readiness_config(config_snapshot, work_request):
    """Flat config view; a promoted request reads its admitted configuration, never moved keys."""
    config = dict(config_snapshot.payload or {})
    if work_request is not None:
        config.update(work_request.roles.flat_admin_settings())
    return config


def _story_readiness_cache_key(
        context, requested, group_snapshot, projects, config_snapshot, config, catalog,
        issue_generation, epic_keys=(), work_context=None):
    project_types = sorted({project['type'] for project in projects})
    return _story_readiness_digest({
        **({'workConfiguration': work_configuration_cache_segment(work_context)} if work_context is not None else {}),
        'auth': build_jira_home_process_cache_key(context, 'story-readiness'),
        **({'epicKeys': list(epic_keys)} if epic_keys else {}),
        'group': group_snapshot,
        'sprint': list(requested),
        'configRevision': int(getattr(config_snapshot, 'config_revision', 0) or 0),
        'config': config,
        'catalog': catalog,
        'projects': projects,
        'projectAccess': {
            kind: project_access_status(context, kind)
            for kind in project_types
        },
        'issueGeneration': issue_generation,
    })


def _story_readiness_access_denied(context, project_types):
    for project_type in sorted(set(project_types)):
        response, status = project_access_denied_response(context, project_type)
        if response is not None:
            response.status_code = status
            response.headers['Cache-Control'] = 'private, no-store'
            return response
    return None


def _story_readiness_response_json(response):
    if response.status_code != 200:
        raise RuntimeError(f'jira_unavailable: status={response.status_code}')
    try:
        payload = response.json()
    except Exception as exc:
        raise RuntimeError('jira_unavailable') from exc
    if not isinstance(payload, dict):
        raise RuntimeError('jira_unavailable')
    return payload


def _story_readiness_search(context, transport, jql, fields, *, counters, key_budget=None,
                            max_unique_keys=None):
    def search(payload):
        response = current_jira_search(
            payload,
            context=context,
            timeout=transport.budget.jira_retry_timeout(),
            diagnostic_transport=transport,
        )
        return _story_readiness_response_json(response)

    return eng_board.strict_search(
        search, jql, fields, counters=counters, cancel_check=transport.budget.check,
        key_budget=key_budget, max_unique_keys=max_unique_keys,
    )


def _story_readiness_validate_sprint(context, transport, requested, board_id, admitted_sprint=None):
    sprint_id, sprint_name, sprint_state = requested
    found = None
    if admitted_sprint is not None:
        # Admission already resolved the Sprint through the configuration's own catalog, which can include a Sprint
        # its Epics carry but its Board does not list; re-reading the Board would reject that Sprint.
        found = admitted_sprint
        board_id = ''
    if board_id:
        start_at = 0
        seen_offsets = set()
        while True:
            transport.budget.check('sprint')
            response = current_jira_get(
                f'/rest/agile/1.0/board/{board_id}/sprint',
                params={'state': 'active,future,closed', 'startAt': start_at, 'maxResults': 100},
                context=context, timeout=transport.budget.jira_retry_timeout(),
                diagnostic_transport=transport,
            )
            body = _story_readiness_response_json(response)
            values = body.get('values')
            if not isinstance(values, list):
                raise RuntimeError('jira_unavailable')
            for item in values:
                if isinstance(item, dict) and str(item.get('id')) == sprint_id:
                    found = item
            if body.get('isLast') is True:
                break
            next_offset = start_at + len(values)
            if not values or next_offset in seen_offsets:
                raise RuntimeError('jira_unavailable')
            seen_offsets.add(next_offset)
            start_at = next_offset
    elif found is None:
        response = current_jira_get(
            f'/rest/agile/1.0/sprint/{sprint_id}', context=context,
            timeout=transport.budget.jira_retry_timeout(), diagnostic_transport=transport,
        )
        if response.status_code == 404:
            raise LookupError('invalid_sprint_tuple')
        found = _story_readiness_response_json(response)
    if not isinstance(found, dict):
        raise LookupError('invalid_sprint_tuple')
    state = str(found.get('state') or '').strip().lower()
    # An admitted catalog row may carry no state; its id and name are then the authority.
    if (str(found.get('id')) != sprint_id
            or str(found.get('name') or '').strip() != sprint_name
            or ((state or admitted_sprint is None) and state != sprint_state)):
        raise LookupError('invalid_sprint_tuple')


def _story_readiness_quote(value):
    return '"' + str(value).replace('\\', '\\\\').replace('"', '\\"') + '"'


def _story_readiness_values(value):
    if isinstance(value, list):
        return value
    return [value] if value not in (None, '') else []


def _story_readiness_ids(value):
    result = []
    for item in _story_readiness_values(value):
        if isinstance(item, dict):
            item = item.get('id') or item.get('teamId') or item.get('value')
        text = str(item or '').strip()
        if text and text not in result:
            result.append(text)
    return result


def _story_readiness_project_track(value):
    if isinstance(value, list):
        tracks = [track for item in value if (track := _story_readiness_project_track(item))]
        return tracks[0] if len(set(tracks)) == 1 else ''
    if isinstance(value, dict):
        value = value.get('value', value.get('name'))
    return str(value or '').strip() if isinstance(value, str) else ''


def _story_readiness_compute(context, requested, group_snapshot, projects, config, transport, epic_keys=(), roles=None,
                             admitted_sprint=None):
    started = time.monotonic()
    board = (config.get('board') or {}) if isinstance(config, dict) else {}
    _story_readiness_validate_sprint(context, transport, requested, str(board.get('boardId') or '').strip(), admitted_sprint)
    sprint_id, sprint_name, sprint_state = requested
    project_keys = [item['key'] for item in projects]
    project_map = {item['key']: item['type'] for item in projects}
    if not project_keys or not group_snapshot['teams']:
        raise _StoryReadinessConfigurationError('projects_missing' if not project_keys else 'teams_missing')

    if roles is not None:  # admitted configuration only: blank is missing, never a default
        sprint_field, team_field, track_field = roles.sprint_field_id, roles.team_field_id, roles.project_track_field_id
    else:
        sprint_field = str(((config.get('sprintField') or {}).get('fieldId')) or get_sprint_field_id()).strip()
        team_field = str(((config.get('teamField') or {}).get('fieldId')) or get_team_field_id()).strip()
        track_field = str(((config.get('projectTrackField') or {}).get('fieldId')) or get_project_track_field_id()).strip()
    if not sprint_field or not team_field:
        raise _StoryReadinessConfigurationError('fields_missing')
    new_model = roles is not None and not roles.is_legacy
    parent_clause = roles.parent_clause() if roles is not None else 'issuetype = Epic'
    child_type_clause = roles.planning_clause() if new_model else 'issuetype = Story'

    counters = eng_board.PagerCounters()
    access_snapshot = ({'other': 'accessible'} if new_model
                       else {'product': 'accessible', 'tech': 'accessible'})
    project_jql = ', '.join(_story_readiness_quote(key) for key in project_keys)
    # Exact-distinct union: readiness matching is exact, so case variants stay in the JQL.
    team_labels = dict.fromkeys(label for team in group_snapshot['teams'] for label in team['labels'])
    label_jql = ', '.join(_story_readiness_quote(label) for label in team_labels)
    key_clause = (
        ' AND key in (' + ', '.join(_story_readiness_quote(key) for key in epic_keys) + ')'
        if epic_keys else ''
    )
    # New model: Initiatives carry no Sprint, so discovery is open parents with a Team alias;
    # the selected-Sprint Team Epics they must have are read as children below.
    sprint_scope = '' if new_model else (
        f'AND ({sprint_field} = {sprint_id} OR labels in '
        f'({_story_readiness_quote(sprint_name)}, {_story_readiness_quote(sprint_name + "_candidate")})) ')
    discovery_jql = (
        f'project in ({project_jql}) AND {parent_clause} '
        f'AND status not in (Done, Killed, Incomplete, Postponed) '
        f'{sprint_scope}'
        f'AND labels in ({label_jql}){key_clause} ORDER BY key ASC'
    )
    discovery_started = time.monotonic()
    candidates = _story_readiness_search(
        context, transport, discovery_jql, ('project',), counters=counters,
        max_unique_keys=_STORY_READINESS_MAX_EPICS,
    )
    discovery_ms = (time.monotonic() - discovery_started) * 1000
    epic_keys = sorted({str(item.get('key') or '').strip().upper() for item in candidates})

    if not epic_keys:
        result = project_story_readiness({
            'status': 'complete',
            'canonicalSprint': {'id': sprint_id, 'name': sprint_name, 'state': sprint_state},
            'groupSnapshot': group_snapshot,
            'projectAccessSnapshot': access_snapshot,
            'epics': [],
            'children': [],
        })
        total_ms = (time.monotonic() - started) * 1000
        return result, (
            f'discovery;dur={discovery_ms:.1f}, child-distribution;dur=0.0, '
            f'enrichment;dur=0.0, total;dur={total_ms:.1f}'
        )

    epic_link_field = None
    fields_response = current_jira_get(
        '/rest/api/3/field', context=context,
        timeout=transport.budget.jira_retry_timeout(), diagnostic_transport=transport,
    )
    if fields_response.status_code == 200:
        try:
            field_rows = fields_response.json()
        except Exception as exc:
            raise RuntimeError('jira_unavailable') from exc
        if not isinstance(field_rows, list):
            raise RuntimeError('jira_unavailable')
        for field in field_rows:
            if isinstance(field, dict) and str(field.get('name') or '').strip().lower() == 'epic link':
                epic_link_field = str(field.get('id') or '').strip() or None
                break
    else:
        raise RuntimeError(f'jira_unavailable: status={fields_response.status_code}')
    if new_model:  # Epic Link is only the Story->Epic relationship; Epic->Initiative is `parent`
        epic_link_field = None

    child_budget = eng_board.UniqueKeyBudget(_STORY_READINESS_MAX_CHILDREN)
    child_fields = ['status', 'parent', sprint_field, team_field]
    if epic_link_field:
        child_fields.append(epic_link_field)
    child_batches = eng_board.split_epic_batches(
        epic_keys,
        lambda keys: f'{child_type_clause} AND parent in (' + ','.join(_story_readiness_quote(k) for k in keys) + ')',
        child_fields)

    def read_children(batch):
        children = []
        clauses = ['parent in (' + ','.join(_story_readiness_quote(key) for key in batch) + ')']
        if epic_link_field:
            clauses.append(f'{epic_link_field} in (' + ','.join(_story_readiness_quote(key) for key in batch) + ')')
        rows = _story_readiness_search(
            context, transport, f'{child_type_clause} AND ({" OR ".join(clauses)})', child_fields,
            counters=counters, key_budget=child_budget,
        )
        for row in rows:
            fields = row.get('fields') if isinstance(row.get('fields'), dict) else {}
            parent = fields.get('parent') if isinstance(fields.get('parent'), dict) else {}
            epic_key = str(parent.get('key') or fields.get(epic_link_field or '') or '').strip().upper()
            children.append({
                'key': str(row.get('key') or '').strip().upper(),
                'epicKey': epic_key,
                'statusName': str((fields.get('status') or {}).get('name') or '').strip(),
                'sprintIds': _story_readiness_ids(fields.get(sprint_field)),
                'teamIds': _story_readiness_ids(fields.get(team_field)),
            })
        return children

    enrichment_fields = ['summary', 'status', 'priority', 'assignee', 'labels', 'components', 'parent',
                         'project', track_field, team_field]
    # DELIVERY: a readiness Initiative's class is its own Allocation (`none` when blank or unmapped).
    allocation_field = roles.allocation_field_id if new_model else ''
    if allocation_field:
        enrichment_fields.append(allocation_field)
    enrichment_batches = eng_board.split_epic_batches(
        epic_keys,
        lambda keys: 'key in (' + ','.join(_story_readiness_quote(k) for k in keys) + ')',
        enrichment_fields)

    # New model: the readiness parents' own parent is the Initiative slot only when it is of the ancestor type;
    # a typed parent of another type is counted, an untyped (permission-reduced) one is unknown. No ancestor
    # type configured: unchecked, as Legacy.
    ancestor_term = roles.ancestor_term() if new_model else None
    ancestor_misses = []

    def read_epics(batch):
        epics = []
        batch_set = set(batch)
        rows = _story_readiness_search(
            context, transport,
            'key in (' + ','.join(_story_readiness_quote(key) for key in batch) + ')',
            enrichment_fields, counters=counters,
        )
        if {str(row.get('key') or '').strip().upper() for row in rows} != batch_set:
            raise RuntimeError('jira_unavailable')
        for row in rows:
            fields = row.get('fields') if isinstance(row.get('fields'), dict) else {}
            project_key = str((fields.get('project') or {}).get('key') or '').strip().upper()
            parent = fields.get('parent') if isinstance(fields.get('parent'), dict) else None
            parent_fields = parent.get('fields') if isinstance(parent, dict) and isinstance(parent.get('fields'), dict) else {}
            initiative = None
            if parent and parent.get('key') and parent_fields.get('summary'):
                initiative = {'key': str(parent['key']), 'summary': str(parent_fields['summary'])}
            if ancestor_term is not None and parent and parent.get('key'):
                parent_type = parent_fields.get('issuetype') or {}
                if str(parent_type.get('id') or '') != ancestor_term[1]:
                    initiative = None
                    if parent_type:
                        ancestor_misses.append(str(row.get('key') or ''))
            priority = fields.get('priority') if isinstance(fields.get('priority'), dict) else {}
            epics.append({
                'id': str(row.get('id') or ''),
                'team': fields.get(team_field),
                'project': fields.get('project'),
                'key': str(row.get('key') or '').strip().upper(),
                'summary': str(fields.get('summary') or '').strip(),
                'status': {'name': str((fields.get('status') or {}).get('name') or '').strip()},
                'priority': priority or None,
                'createComponents': fields.get('components') if new_model else None,
                'createPriorityId': priority.get('id') if new_model else None,
                'assignee': shape_jira_person(fields.get('assignee'), avatar=True),
                'labels': fields.get('labels') if isinstance(fields.get('labels'), list) else [],
                'components': [item['name'] for item in (fields.get('components') or []) if isinstance(item, dict) and item.get('name')],
                'projectTrack': _story_readiness_project_track(fields.get(track_field)),
                'projectKey': project_key,
                'projectClass': allocation_classification.classify_initiative(
                    fields.get(allocation_field) if allocation_field else None, group_snapshot.get('allocationTypes') or (),
                ) if new_model else project_map.get(project_key, ''),
                'initiative': initiative,
            })
        return epics

    # One queue, child batches first, through the bounded runner (cap 1 runs inline, as before). Each
    # task records its own span: a group's Server-Timing segment is its first start to its last end.
    reads = [(read_children, batch) for batch in child_batches] + [(read_epics, batch) for batch in enrichment_batches]
    spans = [None] * len(reads)

    def timed(index, read, batch):
        def task():
            task_started = time.monotonic()
            try:
                return read(batch)
            finally:
                spans[index] = (task_started, time.monotonic())
        return task

    outcome = run_batches(
        [timed(index, read, batch) for index, (read, batch) in enumerate(reads)], lambda task: task(),
        max_concurrency=_STORY_READINESS_BATCH_CONCURRENCY, cancel_check=transport.budget.check,
    )
    outcome.raise_if_failed()
    split = len(child_batches)
    children = [child for rows in outcome.results[:split] for child in rows]
    epics = [epic for rows in outcome.results[split:] for epic in rows]
    child_ms, enrichment_ms = (
        (max(end for _start, end in group) - min(start for start, _end in group)) * 1000
        for group in (spans[:split], spans[split:])
    )
    result = project_story_readiness({
        'status': 'complete',
        'canonicalSprint': {'id': sprint_id, 'name': sprint_name, 'state': sprint_state},
        'groupSnapshot': group_snapshot,
        'projectAccessSnapshot': access_snapshot,
        'epics': epics,
        'children': children,
    })
    if new_model:
        result['ancestorMismatchCount'] = len(ancestor_misses)
    total_ms = (time.monotonic() - started) * 1000
    timing = (
        f'discovery;dur={discovery_ms:.1f}, child-distribution;dur={child_ms:.1f}, '
        f'enrichment;dur={enrichment_ms:.1f}, total;dur={total_ms:.1f}'
    )
    return result, timing


@bp.route('/api/eng/story-readiness', methods=['GET'])
def get_story_readiness():
    try:
        sprint_id = str(request.args.get('sprint') or '').strip()
        sprint_name = str(request.args.get('sprintName') or '').strip()
        sprint_state = str(request.args.get('sprintState') or '').strip().lower()
        group_id = str(request.args.get('groupId') or '').strip()
        refresh = _story_readiness_bool(request.args.get('refresh', 'false'))
        if not sprint_id or not sprint_id.isdigit() or not sprint_name or not group_id or sprint_state not in {'active', 'future'}:
            raise ValueError('invalid_scope')
        if epic_refresh.epic_keys_error(request.args, single=True):
            raise ValueError('invalid_scope')
        epic_keys = tuple(epic_refresh.parse_epic_keys(request.args.get('epicKeys', '')))
    except ValueError:
        return _story_readiness_error('invalid_story_readiness_scope')

    try:
        context = current_request_auth_context()
    except AuthError as exc:
        return _eng_auth_error_response(exc)
    try:
        work_request, work_error = admit_work_request(context, sprint_id)
        if work_error is not None:
            return work_error
        roles = work_request.roles if work_request is not None else None
        work_context = work_request.context if work_request is not None else None
        config_snapshot = _story_readiness_dashboard_snapshot(context)
        config = _story_readiness_config(config_snapshot, work_request)
        projects = _story_readiness_projects(config, allow_other=roles is not None and not roles.is_legacy)
    except AuthError as exc:
        return _eng_auth_error_response(exc)
    except Exception:
        # A storage or loader failure is not something Settings can fix: retryable, never "incomplete".
        logger.exception('Story readiness configuration could not be loaded')
        return _story_readiness_error('story_readiness_unavailable')
    if not projects:
        return _story_readiness_error('story_readiness_configuration_invalid',
                                      _StoryReadinessConfigurationError('projects_missing'))
    denied = _story_readiness_access_denied(
        context,
        {project['type'] for project in projects},
    )
    if denied is not None:
        return denied
    try:
        groups = _story_readiness_effective_groups(context)
        catalog = _story_readiness_team_catalog(context)
        group_snapshot = _story_readiness_group_snapshot(groups, group_id, catalog)
        if group_snapshot is None:
            return _story_readiness_error('story_readiness_scope_not_found')
        team_ids = [team['id'] for team in group_snapshot['teams']]
        team_labels = [label for team in group_snapshot['teams'] for label in team['labels']]
        if not group_snapshot['teams']:
            raise _StoryReadinessConfigurationError('teams_missing')
        if len(set(team_ids)) != len(team_ids):
            raise _StoryReadinessConfigurationError('teams_duplicate')
        if len(set(team_labels)) != len(team_labels):
            raise _StoryReadinessConfigurationError('team_labels_shared')
        issue_generation = get_jira_issue_cache_generation()
        requested = (sprint_id, sprint_name, sprint_state)
        cache_key = _story_readiness_cache_key(
            context, requested, group_snapshot, projects, config_snapshot, config,
            catalog, issue_generation, epic_keys, work_context,
        )
    except AuthError as exc:
        return _eng_auth_error_response(exc)
    except _StoryReadinessConfigurationError as exc:
        return _story_readiness_error('story_readiness_configuration_invalid', exc)
    except Exception:
        logger.exception('Story readiness Department scope could not be loaded')
        return _story_readiness_error('story_readiness_unavailable')

    now = time.monotonic()
    # A per-epic result is never the department snapshot: skip the LRU read and write.
    if not refresh and not epic_keys:
        with _STORY_READINESS_LOCK:
            cached = _STORY_READINESS_CACHE.get(cache_key)
            if cached and now - cached['storedAt'] < _STORY_READINESS_CACHE_TTL_SECONDS:
                _STORY_READINESS_CACHE.move_to_end(cache_key)
                return _story_readiness_response(
                    cached['payload'], cache_result='hit', timing=cached['timing'],
                )

    transport = EngBoardRequestTransport(budget=EngBoardRequestBudget.start(_STORY_READINESS_DEADLINE_SECONDS))
    with _STORY_READINESS_LOCK:
        future = _STORY_READINESS_INFLIGHT.get(cache_key)
        if future is None:
            future = _STORY_READINESS_EXECUTOR.submit(
                _story_readiness_compute, context, requested,
                group_snapshot, projects, config, transport, epic_keys,
                *(() if roles is None else (roles,)),
                **({'admitted_sprint': work_request.sprint} if work_request is not None and work_request.sprint else {}),
            )
            _STORY_READINESS_INFLIGHT[cache_key] = future
            def retire(completed, *, expected_key=cache_key):
                with _STORY_READINESS_LOCK:
                    if _STORY_READINESS_INFLIGHT.get(expected_key) is completed:
                        _STORY_READINESS_INFLIGHT.pop(expected_key, None)
            future.add_done_callback(retire)
    try:
        payload, timing = future.result(timeout=_STORY_READINESS_DEADLINE_SECONDS)
        if get_jira_issue_cache_generation() != issue_generation:
            raise RuntimeError('stale_generation')
        try:
            fresh_config_snapshot = _story_readiness_dashboard_snapshot(context, fresh=True)
            fresh_config = _story_readiness_config(fresh_config_snapshot, work_request)
            fresh_groups = _story_readiness_effective_groups(context)
            fresh_catalog = _story_readiness_team_catalog(context)
            fresh_group = _story_readiness_group_snapshot(fresh_groups, group_id, fresh_catalog)
            fresh_projects = _story_readiness_projects(fresh_config, allow_other=roles is not None and not roles.is_legacy)
        except AuthError:
            raise
        except Exception as exc:
            raise RuntimeError('stale_scope') from exc
        if fresh_group is None or _story_readiness_cache_key(
                context, requested, fresh_group, fresh_projects, fresh_config_snapshot,
                fresh_config, fresh_catalog, issue_generation, epic_keys, work_context) != cache_key:
            raise RuntimeError('stale_scope')
    except AuthError as exc:
        return _eng_auth_error_response(exc)
    except LookupError:
        return _story_readiness_error('invalid_story_readiness_scope')
    except eng_board.EngBoardError as exc:
        if exc.code == 'board_scope_too_large':
            return _story_readiness_error('story_readiness_scope_too_large')
        return _story_readiness_error('story_readiness_unavailable')
    except _StoryReadinessConfigurationError as exc:
        return _story_readiness_error('story_readiness_configuration_invalid', exc)
    except InvalidCompleteReadinessInput:
        return _story_readiness_error('story_readiness_unavailable')
    except (EngBoardRequestDeadline, TimeoutError):
        transport.budget.cancel()
        return _story_readiness_error('story_readiness_unavailable')
    except Exception:
        logger.exception('Story readiness could not be computed')
        return _story_readiness_error('story_readiness_unavailable')
    finally:
        with _STORY_READINESS_LOCK:
            if _STORY_READINESS_INFLIGHT.get(cache_key) is future and future.done():
                _STORY_READINESS_INFLIGHT.pop(cache_key, None)

    if not epic_keys:
        with _STORY_READINESS_LOCK:
            _STORY_READINESS_CACHE[cache_key] = {
                'payload': payload, 'timing': timing, 'storedAt': time.monotonic(),
            }
            _STORY_READINESS_CACHE.move_to_end(cache_key)
            while len(_STORY_READINESS_CACHE) > _STORY_READINESS_CACHE_MAX_ENTRIES:
                _STORY_READINESS_CACHE.popitem(last=False)
    return _story_readiness_response(payload, cache_result='miss', timing=timing)


def clear_jira_issue_status_caches(reason='issue_status_transition'):
    """Invalidate Jira-derived process caches after a successful status transition.

    Composes the existing auth-sensitive and EPM cache clearers (so
    jira_server.py does not grow) and additionally clears the local
    SUBTASKS_CACHE, which neither of those touches.
    """
    clear_auth_sensitive_caches(reason=reason)
    clear_epm_caches()
    try:
        with _cache_lock:
            SUBTASKS_CACHE.clear()
    except Exception:
        log_warning(f'Unable to clear subtask cache after {reason}')


def _missing_write_jira_work_scope(auth_context):
    """Defense-in-depth check that the current session was granted write:jira-work.

    DB-backed auth contexts already had every ATLASSIAN_SCOPES entry (including
    write:jira-work) verified inside current_request_auth_context(), via
    resolve_db_request_auth_context(); re-checking the local OAuth session store
    for those contexts would be both redundant and wrong (it holds no data for a
    DB-backed session). This only re-checks local (non-DB) OAuth sessions,
    mirroring backend/routes/auth_routes.py::api_auth_status().
    """
    if is_db_auth_context(auth_context):
        return False
    return bool(missing_oauth_scopes(oauth_session_data(), {'write:jira-work'}))


_ISSUE_FIELD_NAMES = frozenset({'assignee', 'deliveryOwner', 'storyPoints', 'summary', 'team', 'sprint'})
_ISSUE_PEOPLE_FIELDS = frozenset({'assignee', 'deliveryOwner'})
_ISSUE_FIELD_ERROR_DETAIL_KEYS = {
    'stale_issue': frozenset({
        'issueKey', 'field', 'currentValue', 'baseUpdated', 'mappingRevision',
    }),
    'write_outcome_unknown': frozenset({'issueKey', 'field'}),
    'jira_rate_limited': frozenset({'retryAfterSeconds'}),
}


def _write_scope_or_failure(auth_context, raw_stamp, *, digest_required=True):
    """``(scope, None)`` or ``(None, error_response)``; runs before any Jira call on a stamped route.

    ``scope`` is None on the unscoped (unpromoted/flag-off) path, which keeps its request shape.
    """
    try:
        scope = work_write_scope.resolve_scope(
            raw_stamp, db_request=work_routes.db_oauth_request(auth_context),
            snapshot_loader=lambda: work_routes.workspace_snapshot(auth_context),
            digest_required=digest_required)
    except work_routes.WorkConfigError as error:
        return None, work_routes.work_error_response(error)
    except (ConfigStorageError, DatabaseConfigurationError, OperationalError):
        return None, work_routes.storage_unavailable_response()
    return scope, None


def _scope_kwargs(scope):
    """Unscoped requests call the services exactly as before; only a resolved scope is passed on."""
    return {} if scope is None else {'scope': scope}


def _stamp_args_or_failure():
    try:
        return work_write_scope.stamp_from_args(request.args), None
    except work_routes.WorkConfigError as error:
        return None, work_routes.work_error_response(error)


def _issue_field_ids(scope=None, *, field=None):
    if scope is not None:
        # Scoped requests never read ambient flat getters: ids come from the resolved configuration.
        return dict(scope.field_ids)
    return {
        'assignee': 'assignee',
        'summary': 'summary',
        'team': get_team_field_id(),
        'deliveryOwner': get_delivery_owner_field_id(),
        'storyPoints': get_story_points_field_id(),
        **({'sprint': get_sprint_field_id()} if field == 'sprint' else {}),
    }


def _issue_field_scopes(field, *, write=False):
    if field not in _ISSUE_FIELD_NAMES:
        raise FieldEditInputError('invalid_field')
    scopes = {'read:jira-work'}
    if field in _ISSUE_PEOPLE_FIELDS:
        scopes.add('read:jira-user')
    if field == 'sprint':
        scopes.update({'read:board-scope:jira-software', 'read:sprint:jira-software'})
    if write:
        scopes.add('write:jira-work')
    return scopes


def _sprint_edit_board(field, scope):
    if field != 'sprint':
        return {}
    return {'board_id': scope.board_id if scope is not None else get_effective_board_id()}


def _issue_field_auth_context(field):
    if field in {'summary', 'team'}:
        # New Planning editors must never resolve a local OAuth token store.
        if not database_storage_enabled():
            raise FieldEditServiceError('jira_oauth_required', 403)
        context = scenario_draft_request_auth_context()
        if not is_db_auth_context(context):
            raise FieldEditServiceError('jira_oauth_required', 403)
        return context
    return current_request_auth_context()


def _require_issue_field_scopes(auth_context, field, *, write=False):
    if missing_context_oauth_scopes(
            auth_context, _issue_field_scopes(field, write=write)):
        raise AuthError(
            'missing_oauth_scope',
            'Your Jira sign-in needs updated permissions.',
        )


def _issue_field_service_error_response(error):
    payload = {'error': error.code}
    allowed = _ISSUE_FIELD_ERROR_DETAIL_KEYS.get(error.code, ())
    for key in allowed:
        if key in error.details:
            payload[key] = error.details[key]
    return jsonify(payload), error.status or 502


def _issue_field_basic_denial():
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return jsonify({'error': 'jira_oauth_required'}), 403
    return None


@bp.route('/api/issues/<issue_key>/editable-fields', methods=['GET'])
def get_editable_issue_field(issue_key):
    basic_denial = _issue_field_basic_denial()
    if basic_denial is not None:
        return basic_denial
    if request.headers.get('X-Requested-With') != 'jira-execution-planner':
        return jsonify({
            'error': 'csrf_required',
            'message': 'OAuth metadata requests require X-Requested-With: jira-execution-planner',
        }), 403
    if set(request.args) - {'field'} - set(work_write_scope.QUERY_STAMP_KEYS) or 'field' not in request.args:
        return jsonify({'error': 'invalid_field'}), 400
    field = request.args.get('field')
    raw_stamp, failure = _stamp_args_or_failure()
    if failure is not None:
        return failure
    try:
        auth_context = _issue_field_auth_context(field)
        scope, failure = _write_scope_or_failure(auth_context, raw_stamp, digest_required=False)
        if failure is not None:
            return failure
        _require_issue_field_scopes(auth_context, field)
        result = load_editable_field(
            issue_key,
            field,
            jira_request=current_jira_request,
            context=auth_context,
            field_ids=_issue_field_ids(scope, field=field),
            **_sprint_edit_board(field, scope),
            **_scope_kwargs(scope),
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except FieldEditInputError as error:
        return jsonify({'error': error.code}), 400
    except FieldEditServiceError as error:
        return _issue_field_service_error_response(error)
    except Exception:
        logger.exception('Editable Jira issue field metadata failed')
        return jsonify({'error': 'jira_read_failed'}), 502
    return jsonify(result)


@bp.route('/api/issues/<issue_key>/user-options', methods=['POST'])
def post_issue_field_user_options(issue_key):
    basic_denial = _issue_field_basic_denial()
    if basic_denial is not None:
        return basic_denial
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({'error': 'invalid_json'}), 400
    payload, raw_stamp = work_write_scope.split_body_stamp(payload)
    try:
        field = payload.get('field')
        auth_context = _issue_field_auth_context(field)
        scope, failure = _write_scope_or_failure(auth_context, raw_stamp)
        if failure is not None:
            return failure
        _require_issue_field_scopes(auth_context, field)
        result = search_field_users(
            issue_key,
            payload,
            jira_request=current_jira_request,
            context=auth_context,
            field_ids=_issue_field_ids(scope),
            **_scope_kwargs(scope),
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except FieldEditInputError as error:
        return jsonify({'error': error.code}), 400
    except FieldEditServiceError as error:
        return _issue_field_service_error_response(error)
    except Exception:
        logger.exception('Jira issue field user search failed')
        return jsonify({'error': 'jira_read_failed'}), 502
    return jsonify(result)


@bp.route('/api/eng/assignee-capacity/user-options', methods=['POST'])
def post_assignee_capacity_user_options():
    """Add assignee search: active users assignable in the workspace's selected Product and Tech projects."""
    basic_denial = _issue_field_basic_denial()
    if basic_denial is not None:
        return basic_denial
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({'error': 'invalid_json'}), 400
    try:
        auth_context = current_request_auth_context()
        _require_issue_field_scopes(auth_context, 'assignee')
        # A JQL_QUERY workspace has no selected-project scope to search in.
        project_keys = [] if JQL_QUERY else [item['key'] for item in get_selected_projects_typed()]
        result = search_assignable_project_users(
            payload,
            project_keys=project_keys,
            jira_request=current_jira_request,
            context=auth_context,
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except FieldEditInputError as error:
        return jsonify({'error': error.code}), 400
    except FieldEditServiceError as error:
        return _issue_field_service_error_response(error)
    except Exception:
        logger.exception('Assignee capacity user search failed')
        return jsonify({'error': 'jira_read_failed'}), 502
    return jsonify(result)


@bp.route('/api/issues/<issue_key>/field', methods=['POST'])
def post_issue_field(issue_key):
    basic_denial = _issue_field_basic_denial()
    if basic_denial is not None:
        return basic_denial
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({'error': 'invalid_json'}), 400
    payload, raw_stamp = work_write_scope.split_body_stamp(payload)
    try:
        field = payload.get('field')
        auth_context = _issue_field_auth_context(field)
        scope, failure = _write_scope_or_failure(auth_context, raw_stamp)
        if failure is not None:
            return failure
        _require_issue_field_scopes(auth_context, field, write=True)
        result = update_issue_field(
            issue_key,
            payload,
            jira_request=current_jira_request,
            context=auth_context,
            field_ids=_issue_field_ids(scope, field=field),
            invalidate=clear_jira_issue_status_caches,
            **_sprint_edit_board(field, scope),
            **_scope_kwargs(scope),
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except FieldEditInputError as error:
        return jsonify({'error': error.code}), 400
    except FieldEditServiceError as error:
        return _issue_field_service_error_response(error)
    except Exception:
        logger.exception('Jira issue field update failed')
        return jsonify({'error': 'jira_read_failed'}), 502
    return jsonify(result)


@bp.route('/api/dependencies', methods=['POST'])
def get_dependencies():
    """Fetch dependency links for a set of issues."""
    try:
        payload = request.get_json(silent=True) or {}
        # The body is exactly `{keys, refresh}`; work selectors travel in the query string with every other work read.
        if not isinstance(payload, dict) or set(payload) - _DEPENDENCIES_BODY_KEYS:
            return jsonify({'error': 'invalid_dependencies_request',
                            'message': 'The request body accepts only keys and refresh.'}), 400
        keys = sorted({str(key).strip() for key in (payload.get('keys') or []) if str(key).strip()})
        if not keys:
            return jsonify({'dependencies': {}})
        if any(not epic_refresh.ISSUE_KEY_RE.match(key) for key in keys):
            return jsonify({'error': 'invalid_keys', 'message': 'Issue keys must look like PROJ-123.'}), 400
        force_refresh = payload.get('refresh') is True

        started_at = time.perf_counter()
        deadline = time.monotonic() + _DEPENDENCIES_DEADLINE_SECONDS
        auth_context = current_request_auth_context()
        work_request, work_error = admit_work_request(auth_context)
        if work_error is not None:
            return work_error
        cache_generation = get_jira_issue_cache_generation()
        cache_enabled = jira_home_partitioned_process_cache_enabled(auth_context)
        cache_key = build_work_cache_key(auth_context, work_request.context if work_request is not None else None,
                                         'dependencies', ','.join(keys))
        cached_entry = None
        if cache_enabled and not force_refresh:
            with _cache_lock:
                cached_entry = DEPENDENCIES_CACHE.get(cache_key)
        if cache_enabled and cached_entry and (time.time() - cached_entry.get('timestamp', 0)) < DEPENDENCIES_CACHE_TTL_SECONDS:
            response = jsonify({'dependencies': cached_entry.get('data') or {}})
            response.headers['Server-Timing'] = 'cache;dur=1'
            return response

        collect_started_at = time.perf_counter()
        incomplete = None
        try:
            dependencies = collect_dependencies(keys, context=auth_context, max_concurrency=JIRA_BATCH_CONCURRENCY,
                                                strict=True, deadline=deadline,
                                                **({'roles': work_request.roles} if work_request is not None else {}))
        except JiraBatchIncomplete as error:
            # A failed, cut-short, rate-limited or late batch: answer with what completed, flagged, never cached.
            incomplete = error
            dependencies = error.partial or {}
            log_warning(f'Dependencies incomplete: reason={error.reason}')
        collect_ms = round((time.perf_counter() - collect_started_at) * 1000, 1)
        if cache_enabled and incomplete is None:
            with _cache_lock:
                if get_jira_issue_cache_generation() == cache_generation:
                    DEPENDENCIES_CACHE[cache_key] = {'timestamp': time.time(), 'data': dependencies}
        total_ms = round((time.perf_counter() - started_at) * 1000, 1)
        body = {'dependencies': dependencies}
        if incomplete is not None:
            body.update(incomplete=True, reason=incomplete.reason)
        response = jsonify(body)
        response.headers['Server-Timing'] = f'collect;dur={collect_ms}, total;dur={total_ms}'
        return response
    except AuthError as error:
        return _eng_auth_error_response(error)
    except Exception:
        logger.exception('Dependencies endpoint error')
        return jsonify({'error': 'Failed to fetch dependencies', 'message': 'Dependencies could not be loaded. Try again later.'}), 500


@bp.route('/api/issues/lookup', methods=['GET'])
def lookup_issues():
    """Lookup issues by key/id for dependency popovers."""
    try:
        keys_param = request.args.get('keys', '') or ''
        ids_param = request.args.get('ids', '') or ''
        keys = [k.strip() for k in keys_param.split(',') if k.strip()]
        ids = [i.strip() for i in ids_param.split(',') if i.strip()]
        if not keys and not ids:
            return jsonify({'issues': []})

        auth_context = current_request_auth_context()
        work_request, work_error = admit_work_request(auth_context)
        if work_error is not None:
            return work_error
        roles = work_request.roles if work_request is not None else None
        if roles is not None:
            team_field_id = roles.team_field_id
            epic_link_field_id = resolve_epic_link_field_id(None, context=auth_context) if roles.uses_epic_link else None
        else:
            team_field_id = resolve_team_field_id(None, context=auth_context)
            epic_link_field_id = resolve_epic_link_field_id(None, context=auth_context)

        fields_list = [
            'summary',
            'status',
            'issuetype',
            'assignee',
            roles.story_points_field_id if roles is not None else get_story_points_field_id(),
            'parent'
        ]
        if epic_link_field_id and epic_link_field_id not in fields_list:
            fields_list.append(epic_link_field_id)
        if team_field_id and team_field_id not in fields_list:
            fields_list.append(team_field_id)

        issues = []
        if keys:
            unique_keys = sorted({str(k).strip() for k in keys if str(k).strip()})
            issues.extend(fetch_issues_by_keys(unique_keys, fields_list))

        if ids:
            unique_ids = sorted({str(i).strip() for i in ids if str(i).strip()})
            jql = f'id in ({",".join(unique_ids)})'
            payload = {
                'jql': jql,
                'maxResults': len(unique_ids),
                'fields': fields_list
            }
            response = jira_search_request(payload)
            if response.status_code == 200:
                data = response.json() or {}
                issues.extend(data.get('issues', []) or [])
            else:
                log_warning(f'Lookup fetch error: status={response.status_code}')

        snapshots = []
        for issue in issues:
            snapshot = build_issue_snapshot(issue, team_field_id, epic_link_field_id, roles=roles)
            snapshot['id'] = issue.get('id')
            snapshots.append(snapshot)

        return jsonify({'issues': snapshots})
    except AuthError as error:
        return _eng_auth_error_response(error)
    except Exception:
        logger.exception('Issue lookup error')
        return jsonify({'error': 'Failed to lookup issues', 'message': 'The issues could not be loaded. Try again later.'}), 500


@bp.route('/api/issues/subtasks', methods=['GET'])
def get_story_subtasks():
    """Fetch selected-sprint subtasks for one parent story."""
    try:
        parent_key = (request.args.get('parentKey') or '').strip()
        sprint = (request.args.get('sprint') or '').strip()
        refresh = str(request.args.get('refresh') or '').strip().lower() == 'true'
        if not parent_key:
            return jsonify({'error': 'missing_parent_key'}), 400
        if not sprint:
            return jsonify({'error': 'missing_sprint'}), 400
        try:
            sprint_id = normalize_sprint_id(sprint)
        except ValueError:
            return jsonify({'error': 'invalid_sprint'}), 400

        started_at = time.perf_counter()
        auth_context = current_request_auth_context()
        work_request, work_error = admit_work_request(auth_context, sprint_id)
        if work_error is not None:
            return work_error
        cache_generation = get_jira_issue_cache_generation()
        cache_enabled = jira_home_partitioned_process_cache_enabled(auth_context)
        cache_key = build_work_cache_key(
            auth_context,
            work_request.context if work_request is not None else None,
            'story-subtasks',
            parent_key.upper(),
            sprint_id,
        )
        if cache_enabled and not refresh:
            with _cache_lock:
                cached_entry = SUBTASKS_CACHE.get(cache_key)
            if cached_entry and (time.time() - cached_entry.get('timestamp', 0)) < SUBTASKS_CACHE_TTL_SECONDS:
                response = jsonify(shape_subtasks_payload(
                    parent_key,
                    sprint_id,
                    cached_entry.get('issues') or [],
                    cached=True,
                ))
                response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
                response.headers['Pragma'] = 'no-cache'
                response.headers['Expires'] = '0'
                response.headers['Server-Timing'] = 'cache;dur=1'
                response.headers['X-Cache'] = 'HIT'
                return response

        issues = fetch_subtask_issues_by_jql(
            build_subtasks_jql(parent_key, sprint_id,
                               sprint_clause=work_request.roles.sprint_clause(sprint_id) if work_request is not None else None),
            SUBTASK_FIELDS,
            search_request=jira_search_request,
            context=auth_context,
            max_results=500,
            log_warning_fn=log_warning,
        )
        if cache_enabled:
            with _cache_lock:
                if get_jira_issue_cache_generation() == cache_generation:
                    SUBTASKS_CACHE[cache_key] = {'timestamp': time.time(), 'issues': issues}

        response = jsonify(shape_subtasks_payload(parent_key, sprint_id, issues, cached=False))
        response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
        response.headers['Pragma'] = 'no-cache'
        response.headers['Expires'] = '0'
        response.headers['Server-Timing'] = f'jira-search;dur={round((time.perf_counter() - started_at) * 1000, 1)}'
        response.headers['X-Cache'] = 'MISS'
        return response
    except AuthError as error:
        return _eng_auth_error_response(error)
    except SubtasksFetchError:
        logger.exception('Story subtasks Jira fetch failed')
        return jsonify({'error': 'subtasks_fetch_failed', 'message': 'Failed to fetch subtasks from Jira.'}), 502
    except Exception:
        logger.exception('Story subtasks endpoint error')
        return jsonify({'error': 'subtasks_fetch_failed', 'message': 'Failed to fetch subtasks from Jira.'}), 502


@bp.route('/api/issues/description', methods=['GET'])
def get_issue_description():
    """Fetch and render one issue's Jira description for the epic detail panel.

    `description` is deliberately absent from every other fields list in this
    app (fetch_epic_details_bulk included) because its ADF body is large and is
    only needed once a panel opens. This route fetches it for exactly one issue,
    on demand, and renders it server-side with the shared ADF renderer so the
    client never has to parse ADF.
    """
    key = (request.args.get('key') or '').strip().upper()
    if not key or not _ISSUE_KEY_RE.match(key):
        return jsonify({'error': 'invalid_issue_key'}), 400

    try:
        auth_context = current_request_auth_context()
        include_sprint = request.args.get('includeSprint') == 'true'
        sprint_field = None
        if include_sprint:
            work_request, work_error = admit_work_request(auth_context)
            if work_error is not None:
                return work_error
            sprint_field = work_request.roles.sprint_field_id if work_request else get_sprint_field_id()
        response = current_jira_get(
            f'/rest/api/3/issue/{key}',
            params={'fields': ','.join(dict.fromkeys(filter(None, ('description', sprint_field))))},
            context=auth_context,
        )
        if response.status_code in (404, 403):
            # Jira returns 404 for "no such issue" and 403 for "issue exists
            # but you cannot see it" -- folding both into the same 404 body
            # keeps the two cases byte-identical so the response never leaks
            # which one occurred.
            return jsonify({'error': 'issue_not_found'}), 404
        if response.status_code != 200:
            logger.error('Issue description Jira fetch failed: status=%s', response.status_code)
            return jsonify({
                'error': 'issue_description_fetch_failed',
                'message': f'Jira returned status {response.status_code}',
            }), 502
        fields = (response.json() or {}).get('fields') or {}
        html = adf_to_html(fields.get('description'))
        payload = {'key': key, 'html': html, 'isEmpty': _adf_html_is_blank(html)}
        if include_sprint:
            raw_sprint = fields.get(sprint_field) if sprint_field else None
            if isinstance(raw_sprint, (int, str)) and str(raw_sprint).isdigit():
                raw_sprint = {'id': raw_sprint}
            elif isinstance(raw_sprint, str):
                raw_sprint = [raw_sprint]
            payload['sprints'] = normalize_epm_sprint_field(raw_sprint) if sprint_field in fields else None
    except AuthError as error:
        return _eng_auth_error_response(error)
    except Exception:
        logger.exception('Issue description Jira fetch failed')
        return jsonify({'error': 'issue_description_fetch_failed', 'message': 'The description could not be loaded. Try again later.'}), 502

    return jsonify(payload)


@bp.route('/api/issues/transitions/options', methods=['POST'])
def get_issue_transition_options():
    """Fetch available Jira status transitions for selected ENG issue keys."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({'error': 'invalid_json'}), 400
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return jsonify({'error': 'jira_oauth_required'}), 403

    try:
        auth_context = current_request_auth_context()
        _scope, failure = _write_scope_or_failure(auth_context, work_write_scope.split_body_stamp(payload)[1])
        if failure is not None:
            return failure
        result = load_transition_options(
            payload.get('issueKeys'),
            jira_request=current_jira_request,
            search_request=current_jira_search,
            context=auth_context,
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except IssueTransitionInputError as error:
        return jsonify({'error': error.code}), 400
    except IssueTransitionServiceError:
        logger.exception('Issue transition options Jira fetch failed')
        return jsonify({'error': 'jira_transition_options_failed'}), 502
    except Exception:
        logger.exception('Issue transition options endpoint error')
        return jsonify({'error': 'jira_transition_options_failed'}), 502

    return jsonify(result)


@bp.route('/api/issues/transitions', methods=['POST'])
def post_issue_transitions():
    """Transition selected ENG issue keys to a requested Jira status."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({'error': 'invalid_json'}), 400
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return jsonify({'error': 'jira_oauth_required'}), 403

    try:
        auth_context = current_request_auth_context()
        _scope, failure = _write_scope_or_failure(auth_context, work_write_scope.split_body_stamp(payload)[1])
        if failure is not None:
            return failure
        if _missing_write_jira_work_scope(auth_context):
            raise AuthError('missing_oauth_scope', 'Your Jira sign-in needs updated permissions.')
        result = transition_issues(
            payload.get('issueKeys'),
            payload.get('targetStatus'),
            jira_request=current_jira_request,
            search_request=current_jira_search,
            context=auth_context,
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except IssueTransitionInputError as error:
        return jsonify({'error': error.code}), 400
    except IssueTransitionServiceError:
        logger.exception('Issue transition write Jira fetch failed')
        return jsonify({'error': 'jira_transition_failed'}), 502
    except Exception:
        logger.exception('Issue transition write endpoint error')
        return jsonify({'error': 'jira_transition_failed'}), 502

    if result.get('succeeded', 0) > 0:
        clear_jira_issue_status_caches()
    return jsonify(result)


@bp.route('/api/issues/priorities/options', methods=['GET'])
def get_issue_priority_options():
    """Fetch the Jira priority catalog used by priority edit menus.

    With an optional ``issueKey`` query param, the catalog is filtered to that issue's own
    priority scheme via editmeta (OAuth read:jira-work only); without it, the full site
    catalog is returned (backward-compatible).
    """
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return jsonify({'error': 'jira_oauth_required'}), 403

    issue_key = (request.args.get('issueKey') or '').strip()
    raw_stamp, failure = _stamp_args_or_failure()
    if failure is not None:
        return failure
    try:
        auth_context = current_request_auth_context()
        if issue_key:
            # The no-issue site catalog stays unscoped; the per-issue scheme is a stamped read.
            _scope, failure = _write_scope_or_failure(auth_context, raw_stamp, digest_required=False)
            if failure is not None:
                return failure
            result = load_priority_options_for_issue(
                issue_key, jira_request=current_jira_request, context=auth_context
            )
        else:
            result = load_priority_options(jira_request=current_jira_request, context=auth_context)
    except AuthError as error:
        return _eng_auth_error_response(error)
    except IssuePriorityInputError as error:
        return jsonify({'error': error.code}), 400
    except IssuePriorityServiceError as error:
        if error.code == 'issue_not_found':
            return jsonify({'error': 'issue_not_found'}), 404
        logger.exception('Issue priority options Jira fetch failed')
        return jsonify({'error': 'jira_priority_options_failed'}), 502
    except Exception:
        logger.exception('Issue priority options endpoint error')
        return jsonify({'error': 'jira_priority_options_failed'}), 502

    result['cached'] = False
    return jsonify(result)


@bp.route('/api/issues/priorities', methods=['POST'])
def post_issue_priorities():
    """Change one or more ENG issue priorities to a target Jira priority ID."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({'error': 'invalid_json'}), 400
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return jsonify({'error': 'jira_oauth_required'}), 403

    try:
        auth_context = current_request_auth_context()
        _scope, failure = _write_scope_or_failure(auth_context, work_write_scope.split_body_stamp(payload)[1])
        if failure is not None:
            return failure
        if _missing_write_jira_work_scope(auth_context):
            raise AuthError('missing_oauth_scope', 'Your Jira sign-in needs updated permissions.')
        result = update_issue_priorities(
            payload.get('issueKeys'),
            payload.get('targetPriorityId'),
            jira_request=current_jira_request,
            search_request=current_jira_search,
            context=auth_context,
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except IssuePriorityInputError as error:
        return jsonify({'error': error.code}), 400
    except IssuePriorityServiceError:
        logger.exception('Issue priority write Jira fetch failed')
        return jsonify({'error': 'jira_priority_update_failed'}), 502
    except Exception:
        logger.exception('Issue priority write endpoint error')
        return jsonify({'error': 'jira_priority_update_failed'}), 502

    if result.get('succeeded', 0) > 0:
        clear_jira_issue_status_caches(reason='issue_priority_update')
    return jsonify(result)


_PROJECT_TRACK_CONFLICT_CODES = {
    'issue_not_epic', 'issue_not_parent', 'project_track_not_editable', 'project_track_option_unavailable',
}


def _project_track_field_getter(scope):
    return (lambda: scope.field_ids.get('projectTrack', '')) if scope is not None else get_project_track_field_id


def _project_track_service_error_response(error, failure_code):
    if error.code == 'issue_not_found':
        return jsonify({'error': 'issue_not_found'}), 404
    if error.code in _PROJECT_TRACK_CONFLICT_CODES:
        return jsonify({'error': error.code}), 409
    logger.exception('Issue project track Jira call failed')
    return jsonify({'error': failure_code}), 502


@bp.route('/api/issues/project-track/options', methods=['GET'])
def get_issue_project_track_options():
    """Canonical Project Track options from this issue's Jira editmeta."""
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return jsonify({'error': 'jira_oauth_required'}), 403
    issue_key = (request.args.get('issueKey') or '').strip()
    if not issue_key:
        return jsonify({'error': 'invalid_issue_key'}), 400
    raw_stamp, failure = _stamp_args_or_failure()
    if failure is not None:
        return failure
    try:
        auth_context = current_request_auth_context()
        scope, failure = _write_scope_or_failure(auth_context, raw_stamp, digest_required=False)
        if failure is not None:
            return failure
        result = load_project_track_options_for_issue(
            issue_key,
            jira_request=current_jira_request,
            get_project_track_field_id=_project_track_field_getter(scope),
            context=auth_context,
            **_scope_kwargs(scope),
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except ProjectTrackInputError as error:
        return jsonify({'error': error.code}), 400
    except ProjectTrackServiceError as error:
        return _project_track_service_error_response(error, 'jira_project_track_options_failed')
    except Exception:
        logger.exception('Issue project track options endpoint error')
        return jsonify({'error': 'jira_project_track_options_failed'}), 502
    return jsonify(result)


@bp.route('/api/issues/project-track', methods=['POST'])
def post_issue_project_track():
    """Set one real Epic's Project Track to Flexible or Committed."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({'error': 'invalid_json'}), 400
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return jsonify({'error': 'jira_oauth_required'}), 403
    try:
        auth_context = current_request_auth_context()
        scope, failure = _write_scope_or_failure(auth_context, work_write_scope.split_body_stamp(payload)[1])
        if failure is not None:
            return failure
        if _missing_write_jira_work_scope(auth_context):
            raise AuthError('missing_oauth_scope', 'Your Jira sign-in needs updated permissions.')
        result = update_issue_project_track(
            payload.get('issueKey'),
            payload.get('targetTrack'),
            jira_request=current_jira_request,
            get_project_track_field_id=_project_track_field_getter(scope),
            context=auth_context,
            **_scope_kwargs(scope),
        )
    except AuthError as error:
        return _eng_auth_error_response(error)
    except ProjectTrackInputError as error:
        return jsonify({'error': error.code}), 400
    except ProjectTrackServiceError as error:
        return _project_track_service_error_response(error, 'jira_project_track_update_failed')
    except Exception:
        logger.exception('Issue project track write endpoint error')
        return jsonify({'error': 'jira_project_track_update_failed'}), 502
    if result.get('result') == 'success':
        clear_jira_issue_status_caches(reason='issue_project_track_update')
    return jsonify(result)


@bp.route('/api/issues/statuses/catalog', methods=['GET'])
def get_issue_status_catalog():
    """Fetch the full Jira workflow status catalog once per app session."""
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return jsonify({'error': 'jira_oauth_required'}), 403

    try:
        auth_context = current_request_auth_context()
        result = load_status_catalog(jira_request=current_jira_request, context=auth_context)
    except AuthError as error:
        return _eng_auth_error_response(error)
    except IssueTransitionServiceError:
        logger.exception('Issue status catalog Jira fetch failed')
        return jsonify({'error': 'jira_status_catalog_failed'}), 502
    except Exception:
        logger.exception('Issue status catalog endpoint error')
        return jsonify({'error': 'jira_status_catalog_failed'}), 502

    result['cached'] = False
    return jsonify(result)


def _roles_search_json(payload):
    """Jira search as parsed JSON for ``planning_work``; a non-200 is a recoverable SearchUnavailable."""
    response = jira_search_request(payload)
    if response.status_code != 200:
        raise planning_work.SearchUnavailable(str(response.status_code))
    return response.json() or {}


def _missing_info_for_new_model(roles, sprint, team_ids, components, scoped_epic_key):
    """Missing-info for the rnd_2027 model: Epics (planning) missing Sprint / Story Points / Team.

    Discovery is the selected-Sprint Epics scoped by Component/Team (the leaves own both);
    their Initiatives are hydrated, then every Epic under them is checked regardless of its
    Sprint.  A failed page is reported through ``complete`` and never as a clean empty scan.
    """
    team_field_id, sprint_field_id, points_field_id = roles.team_field_id, roles.sprint_field_id, roles.story_points_field_id
    scope_clause = build_missing_info_scope_clause(team_ids, components, team_field_name=team_field_id)
    discovery_jql = planning_work._add_clause(roles.project_clause(), roles.planning_clause())
    discovery_jql = add_clause_to_jql(discovery_jql, roles.sprint_clause(sprint))
    if scope_clause:
        discovery_jql = add_clause_to_jql(discovery_jql, scope_clause)
    discovery_jql = add_clause_to_jql(discovery_jql, 'status not in ("Killed","Done","Incomplete")')
    if scoped_epic_key:
        discovery_jql = add_clause_to_jql(discovery_jql, f'issueKey in ("{scoped_epic_key}")')
    fields = ['summary', 'status', 'priority', 'issuetype', 'assignee', 'updated', 'parent', 'components',
              points_field_id, sprint_field_id, team_field_id]
    selected, complete = planning_work.search_all(
        lambda payload: _roles_search_json(payload), lambda: None, discovery_jql, fields, work=None)
    parent_keys = sorted({roles.parent_key_of(issue) for issue in selected if roles.parent_key_of(issue)})
    parents, parents_ok = {}, True
    if parent_keys:
        parents, parents_ok = planning_work._hydrate(
            _roles_search_json, lambda: None, parent_keys,
            ('summary', 'status', 'assignee', 'parent', 'components', team_field_id),
            planning_work.PlanningWork(), ceiling_pages=planning_work.DEFAULT_MAX_PAGES)
    epics_summary = []
    for key, parent in sorted(parents.items()):
        pf = parent.get('fields') or {}
        raw_team = pf.get(team_field_id) if pf.get(team_field_id) is not None else None
        team_value = build_team_value(raw_team) if raw_team else None
        epics_summary.append({
            'key': key, 'summary': pf.get('summary', ''), 'status': (pf.get('status') or {}).get('name') or '',
            'components': [c.get('name', '') for c in (pf.get('components') or []) if c.get('name')],
            'teamName': extract_team_name(raw_team) if raw_team else '',
            'teamId': team_value.get('id') if isinstance(team_value, dict) else None,
        })
    missing, children_ok = [], True
    if parent_keys:
        batches = eng_board.split_epic_batches(
            parent_keys,
            lambda keys: planning_work._add_clause(
                roles.children_clause([planning_work.quote_jql(k) for k in keys]),
                roles.planning_clause() + ' AND status not in (Killed, Done, Postponed)'),
            tuple(fields))
        for batch in batches:
            jql = planning_work._add_clause(
                roles.children_clause([planning_work.quote_jql(k) for k in batch]),
                roles.planning_clause() + ' AND status not in (Killed, Done, Postponed)')
            try:
                found, page_complete = planning_work.search_all(_roles_search_json, lambda: None, jql, fields)
            except planning_work.SearchUnavailable:
                children_ok = False
                continue
            children_ok = children_ok and page_complete
            for issue in found:
                f = issue.get('fields') or {}
                status = (f.get('status') or {}).get('name') or ''
                if str(status).strip().lower() == 'postponed':
                    continue
                raw_team = f.get(team_field_id)
                team_value = build_team_value(raw_team) if raw_team is not None else None
                points = f.get(points_field_id)
                try:
                    has_points = (float(points) if points not in (None, '', []) else 0.0) > 0
                except (TypeError, ValueError):
                    has_points = False
                absent = [name for name, present in (
                    ('Sprint', bool(f.get(sprint_field_id))), ('Story Points', has_points),
                    ('Team', bool(extract_team_name(raw_team)) if raw_team is not None else False)) if not present]
                if not absent:
                    continue
                assignee = f.get('assignee') or {}
                priority = f.get('priority') or {}
                missing.append({
                    'id': issue.get('id'), 'key': issue.get('key'),
                    'fields': {
                        'summary': f.get('summary'), 'status': {'name': status} if status else None,
                        'priority': {'name': priority.get('name')} if priority else None,
                        'issuetype': {'name': (f.get('issuetype') or {}).get('name')} if f.get('issuetype') else None,
                        'assignee': shape_jira_person(assignee), 'updated': f.get('updated'),
                        'customfield_10004': points,  # null stays null; never coerced to 0
                        'customfield_10101': f.get(sprint_field_id),
                        'team': team_value, 'teamName': extract_team_name(raw_team) if raw_team is not None else None,
                        'teamId': team_value.get('id') if isinstance(team_value, dict) else None,
                        'epicKey': roles.parent_key_of(issue), 'missingFields': absent,
                    },
                })
    payload = {'issues': missing, 'epics': epics_summary, 'count': len(missing), 'epicCount': len(parent_keys)}
    complete = complete and parents_ok and children_ok
    if not complete:
        payload['complete'] = False
    return payload, complete


def _missing_info_page(payload, label):
    """Read one Jira page; returns ``(data, failure)`` where ``failure`` is text safe to show."""
    try:
        resp = jira_search_request(payload)
    except requests.RequestException as error:
        log_error(f'Missing-info {label} fetch failed: {type(error).__name__}')
        return None, 'Jira request failed'
    if resp.status_code != 200:
        log_error(f'Missing-info {label} fetch failed: status={resp.status_code}')
        return None, f'Jira returned status {resp.status_code}'
    try:
        data = resp.json()
    except ValueError:
        data = None
    if not isinstance(data, dict) or not isinstance(data.get('issues'), list):
        log_error(f'Missing-info {label} fetch failed: malformed page')
        return None, 'Jira returned an unreadable response'
    return data, None


def _missing_info_pages(jql, fields, label):
    """Page one Legacy missing-info search; returns ``(issues, complete, first_page_failure)``.

    A failed page, or paging that stops before Jira's last page, keeps the issues already read and
    reports them as incomplete, so the caller never caches a partial scan.
    """
    issues, seen_tokens, token = [], set(), None
    for page in range(planning_work.DEFAULT_MAX_PAGES):
        payload = {'jql': jql, 'maxResults': 250, 'fields': fields}
        if token:
            payload['nextPageToken'] = token
        data, failure = _missing_info_page(payload, label)
        if failure:
            return issues, False, None if page else failure
        issues.extend(data['issues'])
        token = data.get('nextPageToken')
        if data.get('isLast', not token):
            return issues, True, None
        if not token or token in seen_tokens:
            break
        seen_tokens.add(token)
    log_error(f'Missing-info {label} paging ended before the last page')
    return issues, False, None


def _missing_info_epic_jqls(build_jql, fields, team_ids, components):
    """One Epic JQL, or several covering the same Team/Component union when one would be too long to page."""
    scope = [('team', value) for value in team_ids] + [('component', value) for value in components]

    def jql_for(values):
        return build_jql(build_missing_info_scope_clause(
            [value for kind, value in values if kind == 'team'],
            [value for kind, value in values if kind == 'component']))

    jqls, current = [], []
    for value in scope:
        if current and eng_board.paged_search_bytes(
                jql_for(current + [value]), fields) > eng_board.MAX_ENCODED_REQUEST_BYTES:
            jqls.append(jql_for(current))
            current = []
        current.append(value)
    return jqls + [jql_for(current)]


@bp.route('/api/missing-info', methods=['GET'])
def get_missing_info():
    """Find stories under epics in a given sprint that are missing key planning fields (sprint/SP/team)."""
    try:
        started_at = time.perf_counter()
        sprint = request.args.get('sprint', '').strip()
        team_ids_param = request.args.get('teamIds', '').strip()
        team_ids = normalize_team_ids([t.strip() for t in team_ids_param.split(',') if t.strip()])
        components_param = [c.strip() for c in request.args.get('components', '').split(',') if c.strip()]
        if not sprint:
            return jsonify({'error': 'Missing required query param: sprint'}), 400
        keys_error = epic_refresh.epic_keys_error(request.args, single=True)
        if keys_error:
            return jsonify(keys_error), 400
        scoped_epic_key = epic_refresh.single_epic_key(request.args)
        force_refresh = request.args.get('refresh', '').strip().lower() in ('1', 'true', 'yes')

        auth_context = current_request_auth_context()
        work_request, work_error = admit_work_request(auth_context, sprint)
        if work_error is not None:
            return work_error
        roles = work_request.roles if work_request is not None else None
        cache_generation = get_jira_issue_cache_generation()
        effective_components = components_param or ([MISSING_INFO_COMPONENT] if MISSING_INFO_COMPONENT else [])
        effective_team_ids = normalize_team_ids(team_ids or MISSING_INFO_TEAM_IDS)
        cache_enabled = jira_home_partitioned_process_cache_enabled(auth_context)
        cache_key = build_work_cache_key(
            auth_context,
            work_request.context if work_request is not None else None,
            'missing-info',
            sprint,
            ','.join(effective_team_ids),
            ','.join(sorted(effective_components)),
            *((scoped_epic_key,) if scoped_epic_key else ()),
        )
        cached_entry = None
        if cache_enabled and not force_refresh:
            with _cache_lock:
                cached_entry = MISSING_INFO_CACHE.get(cache_key)
        if cache_enabled and cached_entry and (time.time() - cached_entry.get('timestamp', 0)) < MISSING_INFO_CACHE_TTL_SECONDS:
            response = jsonify(cached_entry.get('data') or {'issues': [], 'epics': [], 'count': 0})
            response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
            response.headers['Pragma'] = 'no-cache'
            response.headers['Expires'] = '0'
            response.headers['Server-Timing'] = 'cache;dur=1'
            return response

        if roles is not None and not roles.is_legacy:
            try:
                payload, complete = _missing_info_for_new_model(
                    roles, sprint, effective_team_ids, effective_components, scoped_epic_key)
            except planning_work.SearchUnavailable:
                return jsonify({'error': 'Failed to fetch epics for missing-info scan'}), 502
            if complete and cache_enabled:
                with _cache_lock:
                    if get_jira_issue_cache_generation() == cache_generation:
                        MISSING_INFO_CACHE[cache_key] = {'timestamp': time.time(), 'data': payload}
            response = jsonify(payload)
            response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
            response.headers['Pragma'] = 'no-cache'
            response.headers['Expires'] = '0'
            response.headers['Server-Timing'] = f'total;dur={round((time.perf_counter() - started_at) * 1000, 1)}'
            return response

        # Resolve fields
        if roles is not None:  # Legacy adapter inside a promoted workspace: captured mapping only
            team_field_id = roles.team_field_id
            epic_link_field_id = resolve_epic_link_field_id(None, context=auth_context) if roles.uses_epic_link else None
            story_points_field_id, sprint_field_id = roles.story_points_field_id, roles.sprint_field_id
        else:
            team_field_id = resolve_team_field_id(None, context=auth_context)
            epic_link_field_id = resolve_epic_link_field_id(None, context=auth_context)
            story_points_field_id, sprint_field_id = get_story_points_field_id(), get_sprint_field_id()

        # 1) Fetch epics that are in the sprint (future sprint planning), scoped by component/team.
        def build_epic_jql(scope_clause):
            epic_jql = (f'{roles.sprint_clause(sprint)} AND {roles.parent_clause()}' if roles is not None
                        else f'Sprint = {sprint} AND issuetype = Epic')
            if scope_clause:
                epic_jql = add_clause_to_jql(epic_jql, scope_clause)
            epic_jql = add_clause_to_jql(epic_jql, 'status not in ("Killed","Done","Incomplete")')
            epic_jql = add_clause_to_jql(epic_jql, roles.project_clause() if roles is not None
                                         else f'project in ("{JIRA_PRODUCT_PROJECT}","{JIRA_TECH_PROJECT}")')
            if scoped_epic_key:
                epic_jql = add_clause_to_jql(epic_jql, f'issueKey in ("{scoped_epic_key}")')
            return epic_jql

        epic_fields = ['summary', 'status', 'assignee', 'parent', 'components']
        if team_field_id:
            epic_fields.append(team_field_id)

        epics_by_key, complete = {}, True
        epic_jqls = _missing_info_epic_jqls(build_epic_jql, epic_fields, effective_team_ids, effective_components)
        for index, epic_jql in enumerate(epic_jqls):
            found, epics_complete, failure = _missing_info_pages(epic_jql, epic_fields, 'epics')
            if index == 0 and failure:
                return jsonify({'error': 'Failed to fetch epics for missing-info scan', 'details': failure}), 502
            complete = complete and epics_complete
            for epic in found:
                if epic.get('key'):
                    epics_by_key.setdefault(epic['key'], epic)

        epic_issues = list(epics_by_key.values())
        epic_keys = list(epics_by_key)
        if not epic_keys:
            payload = {'issues': [], 'epics': [], 'count': 0}
            if not complete:
                payload['complete'] = False
            if complete and cache_enabled:
                with _cache_lock:
                    if get_jira_issue_cache_generation() == cache_generation:
                        MISSING_INFO_CACHE[cache_key] = {'timestamp': time.time(), 'data': payload}
            response = jsonify(payload)
            response.headers['Server-Timing'] = f'total;dur={round((time.perf_counter() - started_at) * 1000, 1)}'
            return response

        # Build epics summary for the response
        epics_summary = []
        for epic in epic_issues:
            ef = epic.get('fields', {}) or {}
            epic_status = (ef.get('status') or {}).get('name') or ''
            epic_components = [c.get('name', '') for c in (ef.get('components') or []) if c.get('name')]
            raw_team = None
            if team_field_id and ef.get(team_field_id) is not None:
                raw_team = ef.get(team_field_id)
            epic_team_name = extract_team_name(raw_team) if raw_team else ''
            epic_team_id = None
            if raw_team:
                tv = build_team_value(raw_team)
                epic_team_id = tv.get('id') if isinstance(tv, dict) else None
            epics_summary.append({
                'key': epic.get('key'),
                'summary': ef.get('summary', ''),
                'status': epic_status,
                'components': epic_components,
                'teamName': epic_team_name,
                'teamId': epic_team_id
            })

        # 2) Fetch stories under those epics, regardless of story sprint (to catch missing Sprint field).
        story_fields = [
            'summary',
            'status',
            'priority',
            'issuetype',
            'assignee',
            'updated',
            story_points_field_id,  # Story Points
            sprint_field_id,  # Sprint
            'parent'
        ]
        if epic_link_field_id and epic_link_field_id not in story_fields:
            story_fields.append(epic_link_field_id)
        if team_field_id and team_field_id not in story_fields:
            story_fields.append(team_field_id)

        missing = []
        batch_size = 40
        for start in range(0, len(epic_keys), batch_size):
            batch = epic_keys[start:start + batch_size]

            link_clause = f'"Epic Link" in ({",".join(batch)})'
            parent_clause = f'parent in ({",".join(batch)})'
            # Important: do NOT scope stories by component/team here because the whole point is to
            # find stories missing those fields. We only scope epics, then pull every story under them.
            story_jql = f'({link_clause} OR {parent_clause}) AND issuetype = Story AND status not in (Killed, Done, Postponed)'
            if roles is not None:
                story_jql = planning_work._add_clause(
                    roles.children_clause(','.join(batch)),
                    ('issuetype = Story' if roles.is_legacy else roles.planning_clause()) + ' AND status not in (Killed, Done, Postponed)')

            issues, stories_complete, _failure = _missing_info_pages(story_jql, story_fields, 'stories')
            complete = complete and stories_complete
            for issue in issues:
                fields = issue.get('fields', {}) or {}
                status = (fields.get('status') or {}).get('name') or ''
                if str(status).strip().lower() == 'postponed':
                    continue

                # team enrichment
                raw_team = None
                if team_field_id and fields.get(team_field_id) is not None:
                    raw_team = fields.get(team_field_id)
                if raw_team is not None:
                    team_name = extract_team_name(raw_team)
                    fields['team'] = build_team_value(raw_team)
                    fields['teamName'] = team_name
                    fields['teamId'] = fields['team'].get('id') if isinstance(fields['team'], dict) else None

                # epic link
                epic_key = None
                if epic_link_field_id and fields.get(epic_link_field_id):
                    epic_key = fields.get(epic_link_field_id)
                elif fields.get('parent') and fields['parent'].get('key') and \
                        fields['parent'].get('fields', {}).get('issuetype', {}).get('name', '').lower() == 'epic':
                    epic_key = fields['parent'].get('key')
                if epic_key:
                    fields['epicKey'] = epic_key

                sp = fields.get(story_points_field_id)
                try:
                    sp_num = float(sp) if sp not in (None, '', []) else 0.0
                except Exception:
                    sp_num = 0.0
                has_sp = sp_num > 0

                sprint_value = fields.get(sprint_field_id)
                has_sprint = bool(sprint_value)
                has_team = bool(fields.get('teamName'))

                missing_fields = []
                if not has_sprint:
                    missing_fields.append('Sprint')
                if not has_sp:
                    missing_fields.append('Story Points')
                if not has_team:
                    missing_fields.append('Team')

                if not missing_fields:
                    continue

                assignee = fields.get('assignee') or {}
                priority = fields.get('priority') or {}
                issuetype = fields.get('issuetype') or {}
                missing.append({
                    'id': issue.get('id'),
                    'key': issue.get('key'),
                    'fields': {
                        'summary': fields.get('summary'),
                        'status': {'name': status} if status else None,
                        'priority': {'name': priority.get('name')} if priority else None,
                        'issuetype': {'name': issuetype.get('name')} if issuetype else None,
                        'assignee': shape_jira_person(assignee),
                        'updated': fields.get('updated'),
                        'customfield_10004': fields.get(story_points_field_id),
                        'customfield_10101': fields.get(sprint_field_id),
                        'team': fields.get('team'),
                        'teamName': fields.get('teamName'),
                        'teamId': fields.get('teamId'),
                        'epicKey': fields.get('epicKey'),
                        'missingFields': missing_fields
                    }
                })

        payload = {'issues': missing, 'epics': epics_summary, 'count': len(missing), 'epicCount': len(epic_keys)}
        if not complete:
            payload['complete'] = False
        if complete and cache_enabled:
            with _cache_lock:
                if get_jira_issue_cache_generation() == cache_generation:
                    MISSING_INFO_CACHE[cache_key] = {'timestamp': time.time(), 'data': payload}
        response = jsonify(payload)
        response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
        response.headers['Pragma'] = 'no-cache'
        response.headers['Expires'] = '0'
        response.headers['Server-Timing'] = f'total;dur={round((time.perf_counter() - started_at) * 1000, 1)}'
        return response
    except AuthError as error:
        return _eng_auth_error_response(error)
    except Exception:
        logger.exception('Missing-info error')
        return jsonify({'error': 'Failed to compute missing-info', 'message': 'Missing information could not be checked. Try again later.'}), 500


_EPIC_REFRESH_LIMITER = epic_refresh.EpicRefreshLimiter()


def _epic_refresh_guard():
    """400 for malformed epicKeys or scoped-purpose requests; 429 when refreshed too often."""
    error = epic_refresh.epic_keys_error(request.args)
    if error:
        return jsonify(error), 400
    purpose = str(request.args.get('purpose') or '').strip().lower()
    if purpose in epic_refresh.EPIC_SCOPED_PURPOSES:
        try:
            context = current_request_auth_context()
        except AuthError as auth_error:
            return _eng_auth_error_response(auth_error)
        scope = f"{getattr(context, 'workspace_id', '')}:{getattr(context, 'user_id', '') or 'local'}"
        lane = str(request.args.get('project') or '').strip().lower()
        bucket = epic_refresh.limiter_bucket(purpose, lane, epic_refresh.single_epic_key(request.args))
        wait = _EPIC_REFRESH_LIMITER.retry_after(scope, bucket)
        if wait:
            response = jsonify({'error': 'epic_refresh_rate_limited', 'retryAfterSeconds': wait})
            response.headers['Retry-After'] = str(wait)
            return response, 429
    return None


@bp.route('/api/tasks', methods=['GET'])
def get_tasks():
    """Fetch tasks from Jira API."""
    guarded = _epic_refresh_guard()
    if guarded:
        return guarded
    return fetch_tasks(include_team_name=False)


@bp.route('/api/tasks-with-team-name', methods=['GET'])
def get_tasks_with_team_name():
    """Fetch tasks with team name derived from Jira Team field."""
    guarded = _epic_refresh_guard()
    if guarded:
        return guarded
    return fetch_tasks(include_team_name=True)


def _team_catalog_timestamp(value):
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')


def _team_catalog_cache(context, config, snapshot, *, refresh_started=False):
    now = datetime.now(timezone.utc)
    deadline = snapshot.attempt_deadline_at
    if deadline is not None and deadline.tzinfo is None:
        deadline = deadline.replace(tzinfo=timezone.utc)
    retry_at = snapshot.retry_at
    failure_code = snapshot.failure_code
    refresh_status = snapshot.refresh_status
    if refresh_status == 'pending' and deadline is not None and deadline <= now:
        refresh_status = 'failed'
        failure_code = 'refresh_budget_exhausted'
        retry_at = deadline + timedelta(seconds=300)
    if refresh_status == 'failed':
        state = 'failed'
    elif refresh_status == 'pending' and deadline is not None and deadline > now:
        state = 'refreshing'
    elif snapshot.payload is None:
        state = 'missing'
    else:
        state = 'fresh'
    scope_digest = team_scope_digest(config)
    return {
        'backend': 'postgresql',
        'identity': snapshot.identity,
        'browserContextId': catalog_browser_context_id(context),
        'boardId': config.board_id,
        'scopeDigest': scope_digest,
        'catalogVersion': snapshot.catalog_version,
        'validatedAt': _team_catalog_timestamp(snapshot.validated_at),
        'state': state,
        'refreshStarted': bool(refresh_started),
        'refreshFailed': refresh_status == 'failed',
        'refreshAttemptId': snapshot.refresh_attempt_id,
        'refreshStatus': refresh_status,
        'refreshDeadlineAt': _team_catalog_timestamp(snapshot.attempt_deadline_at),
        'failureCode': failure_code,
        'retryAt': _team_catalog_timestamp(retry_at),
    }


def _team_catalog_response(payload, status, started_at, *, retry_after=False):
    response = jsonify(payload)
    response.status_code = status
    response.headers['Cache-Control'] = 'no-store'
    response.headers['Server-Timing'] = (
        f'catalog_db;dur={round((time.perf_counter() - started_at) * 1000, 1)}'
    )
    if retry_after:
        response.headers['Retry-After'] = '1'
    return response


def _current_team_names(context):
    payload = load_workspace_team_catalog(context) or {}
    catalog = payload.get('catalog') if isinstance(payload, dict) else {}
    return {
        str(team_id): str(value.get('name') or '').strip()
        for team_id, value in (catalog or {}).items()
        if isinstance(value, dict) and str(value.get('name') or '').strip()
    }


def _db_team_response(context, config, sprint_id, snapshot, *, team_ids,
                      refresh_started, started_at, extra=None):
    cache = _team_catalog_cache(
        context, config, snapshot, refresh_started=refresh_started,
    )
    if snapshot.payload is not None:
        directory = _current_team_names(context)
        teams = []
        for item in snapshot.payload:
            if not isinstance(item, dict):
                continue
            team_id = str(item.get('id') or '').strip()
            if not team_id or team_ids and team_id not in team_ids:
                continue
            name = directory.get(team_id) or str(item.get('name') or '').strip() or team_id
            teams.append({'id': team_id, 'name': name})
        teams.sort(key=lambda item: (item['name'].casefold(), item['id']))
        return _team_catalog_response(
            {'teams': teams, 'sprintId': sprint_id, 'cache': cache, **(extra or {})},
            200, started_at,
        )
    if cache['refreshStatus'] == 'failed':
        return _team_catalog_response(
            {'error': 'team_catalog_unavailable', 'cache': cache},
            502, started_at,
        )
    return _team_catalog_response(
        {'error': 'catalog_refresh_pending', 'cache': cache},
        503, started_at, retry_after=bool(cache['refreshAttemptId']),
    )


def _get_db_teams(context, *, sprint_id, team_ids, force_refresh,
                  completion_attempt_id, expected_identity, started_at):
    try:
        with session_scope() as catalog_session:
            sources = resolve_request_catalog_sources(catalog_session, context)
            config = (
                None if sources is not None
                else resolve_request_effective_catalog_config(catalog_session, context)
            )
    except work_routes.WorkConfigError as error:
        body, status = error.response()
        return _team_catalog_response(body, status, started_at)
    if sources is not None:
        return _get_configuration_teams(
            context, sources, sprint_id=sprint_id, team_ids=team_ids,
            force_refresh=force_refresh, completion_attempt_id=completion_attempt_id,
            expected_identity=expected_identity, started_at=started_at,
        )
    if {'configurationId', 'quarter', 'configurationRevision', 'configurationDigest'} & set(request.args):
        return _team_catalog_response({'error': 'unsupported_catalog_parameter'}, 400, started_at)
    if not config.board_id or not config.sprint_identity:
        return _team_catalog_response({'error': 'sprint_board_required'}, 409, started_at)
    if config.team_scope_error:
        return _team_catalog_response({'error': config.team_scope_error}, 409, started_at)

    sprint_snapshot = load_sprint_catalog(context, config=config)
    if sprint_snapshot.payload is None:
        return _team_catalog_response({'error': 'sprint_catalog_pending'}, 503, started_at)
    if not any(
        isinstance(item, dict) and str(item.get('id') or '').strip() == sprint_id
        for item in sprint_snapshot.payload
    ):
        return _team_catalog_response({'error': 'sprint_not_in_catalog'}, 404, started_at)
    return _serve_db_teams(
        context, config, resolve_request_effective_catalog_config, sprint_id=sprint_id,
        team_ids=team_ids, force_refresh=force_refresh,
        completion_attempt_id=completion_attempt_id, expected_identity=expected_identity,
        started_at=started_at,
    )


def _get_configuration_teams(context, sources, *, sprint_id, team_ids, force_refresh,
                             completion_attempt_id, expected_identity, started_at):
    """Promoted workspace: admit the physical Sprint through one configuration source."""
    try:
        configuration_id, quarter = work_routes.catalog_selectors(request.args)
        config, sprint_row = work_routes.admit_sprint_source(
            context, sources, sprint_id, configuration_id=configuration_id, quarter=quarter,
        )
        work_routes.check_catalog_stamp(
            request.args, configuration_id=configuration_id, revisions=[config.configuration_revision])
    except work_routes.WorkConfigError as error:
        body, status = error.response()
        return _team_catalog_response(body, status, started_at)
    except work_routes.SprintCatalogPending:
        return _team_catalog_response({'error': 'sprint_catalog_pending'}, 503, started_at)
    if config.team_scope_error == 'team_field_required':
        body, status = work_routes.WorkConfigError(
            'configuration_incomplete', paths=['fields.team.fieldId'],
            configuration_id=config.configuration_id,
        ).response()
        return _team_catalog_response(body, status, started_at)
    if config.team_scope_error:
        return _team_catalog_response({'error': config.team_scope_error}, 409, started_at)
    return _serve_db_teams(
        context, config, catalog_configuration_resolver(config.configuration_id),
        sprint_id=sprint_id, team_ids=team_ids, force_refresh=force_refresh,
        completion_attempt_id=completion_attempt_id, expected_identity=expected_identity,
        started_at=started_at,
        extra={'configurationId': config.configuration_id, 'quarter': sprint_row.get('name')},
    )


def _serve_db_teams(context, config, resolve_config, *, sprint_id, team_ids, force_refresh,
                    completion_attempt_id, expected_identity, started_at, extra=None):
    if completion_attempt_id is not None:
        try:
            snapshot = read_catalog_completion(
                context, kind='teams', sprint_id=sprint_id,
                attempt_id=completion_attempt_id,
                expected_identity=expected_identity,
                resolve_config=resolve_config,
            )
        except CatalogCompletionError as error:
            if error.code == 'invalid_catalog_completion':
                return _team_catalog_response({'error': error.code}, 400, started_at)
            scope_digest = team_scope_digest(config)
            source = {
                'backend': 'postgresql',
                'identity': build_team_catalog_identity(
                    context.workspace_id, sprint_id, scope_digest,
                ),
                'boardId': config.board_id,
                'browserContextId': catalog_browser_context_id(context),
            }
            return _team_catalog_response(
                {
                    'error': error.code,
                    'teamCatalogSource': source,
                    'scopeDigest': scope_digest,
                }, 409, started_at,
            )
        return _db_team_response(
            context, config, sprint_id, snapshot, team_ids=team_ids,
            refresh_started=False, started_at=started_at, extra=extra,
        )

    snapshot = load_sprint_team_catalog(context, sprint_id=sprint_id, config=config)
    now = datetime.now(timezone.utc)
    deadline = snapshot.attempt_deadline_at
    if deadline is not None and deadline.tzinfo is None:
        deadline = deadline.replace(tzinfo=timezone.utc)
    live_attempt = (
        snapshot.refresh_status == 'pending' and deadline is not None and deadline > now
    )
    retry_at = snapshot.retry_at
    if retry_at is not None and retry_at.tzinfo is None:
        retry_at = retry_at.replace(tzinfo=timezone.utc)
    should_refresh = (
        not live_attempt
        and (force_refresh or snapshot.payload is None)
        and (force_refresh or retry_at is None or retry_at <= now)
    )
    refresh_started = False
    if should_refresh:
        claim = catalog_refresh_runtime().refresh(
            context, kind='teams', sprint_id=sprint_id, config=config,
            background=False, resolve_config=resolve_config,
        )
        refresh_started = claim is not None
        snapshot = load_sprint_team_catalog(context, sprint_id=sprint_id, config=config)
    return _db_team_response(
        context, config, sprint_id, snapshot, team_ids=team_ids,
        refresh_started=refresh_started, started_at=started_at, extra=extra,
    )


@bp.route('/api/teams', methods=['GET'])
def get_teams():
    """Fetch all unique teams from the current sprint."""
    started_at = time.perf_counter()
    try:
        sprint = request.args.get('sprint', '')
        team_ids_param = request.args.get('teamIds', '').strip()
        fetch_all = request.args.get('all', '').lower() == 'true'
        team_ids = normalize_team_ids([t.strip() for t in team_ids_param.split(',') if t.strip()])
        auth_context = current_request_auth_context()
        if config_storage_db_enabled() and is_db_auth_context(auth_context):
            allowed_parameters = {
                'sprint', 'teamIds', 'all', 'refresh',
                'completionAttemptId', 'catalogIdentity', 'configurationId', 'quarter',
                'configurationRevision', 'configurationDigest',
            }
            if any(key not in allowed_parameters for key in request.args):
                return _team_catalog_response(
                    {'error': 'unsupported_catalog_parameter'}, 400, started_at,
                )
            force_value = request.args.get('refresh')
            completion_attempt_id = request.args.get('completionAttemptId')
            expected_identity = request.args.get('catalogIdentity')
            has_completion = completion_attempt_id is not None or expected_identity is not None
            if not sprint:
                return _team_catalog_response({'error': 'sprint_required'}, 400, started_at)
            sprint_key = str(sprint).strip()
            if re.fullmatch(r'[1-9][0-9]*', sprint_key) is None:
                return _team_catalog_response({'error': 'invalid_sprint'}, 400, started_at)
            if (
                any(len(request.args.getlist(key)) != 1 for key in request.args
                    if key not in ('configurationId', 'quarter'))
                or request.args.get('all') is not None and request.args.get('all') != 'true'
                or force_value is not None and force_value != 'true'
                or has_completion and (
                    force_value == 'true' or not completion_attempt_id or not expected_identity
                )
            ):
                return _team_catalog_response(
                    {'error': 'invalid_catalog_completion'}, 400, started_at,
                )
            return _get_db_teams(
                auth_context, sprint_id=sprint_key,
                team_ids=set() if fetch_all else set(team_ids),
                force_refresh=force_value == 'true',
                completion_attempt_id=completion_attempt_id,
                expected_identity=expected_identity,
                started_at=started_at,
            )
        use_template = bool(team_ids and JQL_QUERY_TEMPLATE) and not fetch_all

        # Build JQL query from env or dashboard config
        if use_template:
            jql = apply_team_ids_to_template(team_ids)
            if not jql:
                jql = build_base_jql()
        else:
            jql = build_base_jql()

        if not jql:
            return jsonify({'error': 'No projects configured', 'teams': []}), 400

        # If fetching all teams, remove team filter but keep sprint scope
        project_scope_jql = None
        if fetch_all:
            jql = remove_team_filter_from_jql(jql)
            project_scope_jql = jql
            if sprint:
                jql = add_clause_to_jql(jql, f"Sprint = {sprint}")
        elif sprint:
            jql = add_clause_to_jql(jql, f"Sprint = {sprint}")

        team_field_id = resolve_team_field_id(None, context=auth_context)

        # Fetch tasks - paginate through all issues
        fields_list = ['summary', 'status']
        if team_field_id:
            fields_list.append(team_field_id)

        def fetch_team_issues(query):
            max_results = 100
            max_pages = 30  # Cap at ~3000 issues for team discovery
            page_count = 0
            next_page_token = None
            all_issues = []
            names_map = {}

            while True:
                payload = {
                    'jql': query,
                    'maxResults': max_results,
                    'fields': fields_list
                }
                if next_page_token:
                    payload['nextPageToken'] = next_page_token

                response = jira_search_request(payload)
                if response.status_code != 200:
                    return all_issues, names_map, response

                data = response.json()
                names_map.update(data.get('names', {}) or {})
                issues = data.get('issues', [])

                if not issues:
                    break

                all_issues.extend(issues)
                page_count += 1
                if page_count >= max_pages:
                    break

                # Check if we've fetched everything (using new pagination API)
                is_last = data.get('isLast', True)
                if is_last:
                    break

                next_page_token = data.get('nextPageToken')
                if not next_page_token:
                    break

            return all_issues, names_map, None

        def collect_teams_from_issues(issues, names_map, teams_map):
            effective_team_field_id = team_field_id
            if not effective_team_field_id:
                effective_team_field_id = next((k for k, v in names_map.items() if str(v).lower() == 'team[team]'), None)

            for issue in issues:
                fields = issue.get('fields', {})
                raw_team = None

                if effective_team_field_id and fields.get(effective_team_field_id) is not None:
                    raw_team = fields.get(effective_team_field_id)

                if raw_team is not None:
                    team_value = build_team_value(raw_team)
                    team_id = team_value.get('id') if isinstance(team_value, dict) else None
                    team_name = extract_team_name(raw_team)

                    if team_id and team_name:
                        teams_map[team_id] = {
                            'id': team_id,
                            'name': team_name
                        }

        all_issues, names_map, error_response = fetch_team_issues(jql)
        if error_response is not None:
            log_error(f'Teams fetch failed: status={error_response.status_code}')
            return jsonify({'error': 'Failed to fetch teams', 'details': f'Jira returned status {error_response.status_code}'}), error_response.status_code

        # Extract unique teams (no filtering - return all teams)
        teams_map = {}
        collect_teams_from_issues(all_issues, names_map, teams_map)

        # When fetching all teams, also query Jira Teams API directly
        # to catch teams that have no issues in PRODUCT/TECH projects
        if fetch_all:
            api_teams = fetch_teams_from_jira_api()
            for tid, tval in api_teams.items():
                if tid not in teams_map:
                    teams_map[tid] = tval
            if not teams_map and sprint and project_scope_jql and project_scope_jql != jql:
                fallback_issues, fallback_names_map, error_response = fetch_team_issues(project_scope_jql)
                if error_response is not None:
                    log_error(f'Teams fetch failed: status={error_response.status_code}')
                    return jsonify({'error': 'Failed to fetch teams', 'details': f'Jira returned status {error_response.status_code}'}), error_response.status_code
                collect_teams_from_issues(fallback_issues, fallback_names_map, teams_map)

        # Sort teams by name
        teams_list = sorted(teams_map.values(), key=lambda t: t['name'].lower())

        return jsonify({'teams': teams_list})

    except AuthError as error:
        return _eng_auth_error_response(error)
    except (ConfigStorageError, DatabaseConfigurationError):
        return _team_catalog_response(
            {'error': 'catalog_storage_unavailable'}, 503, started_at,
        )
    except Exception:
        logger.exception('Team catalog request failed')
        if config_storage_db_enabled():
            return _team_catalog_response(
                {'error': 'catalog_storage_unavailable'}, 503, started_at,
            )
        return jsonify({'error': 'Failed to fetch teams', 'details': 'Teams could not be loaded. Try again later.'}), 500


@bp.route('/api/teams/resolve', methods=['GET'])
def resolve_team_names():
    """Resolve team names for a list of team IDs."""
    try:
        team_ids_param = request.args.get('teamIds', '').strip()
        team_ids = normalize_team_ids([t.strip() for t in team_ids_param.split(',') if t.strip()])
        if not team_ids:
            return jsonify({'error': 'teamIds is required'}), 400

        auth_context = current_request_auth_context()
        work_request, work_error = admit_work_request(auth_context)
        if work_error is not None:
            return work_error
        if work_request is not None:
            roles = work_request.roles
            team_field_id = roles.team_field_id
            jql = add_clause_to_jql(remove_team_filter_from_jql(roles.base_jql(JQL_QUERY)),
                                    roles.team_clause(team_ids))
        else:
            team_field_id = resolve_team_field_id(None, context=auth_context)
            if not team_field_id:
                team_field_id = TEAM_FIELD_DEFAULT

            base_jql = remove_team_filter_from_jql(build_base_jql())
            quoted = ', '.join(f'"{team_id}"' for team_id in team_ids)
            jql = add_clause_to_jql(base_jql, f'"Team[Team]" in ({quoted})')

        fields_list = ['summary']
        if team_field_id and team_field_id not in fields_list:
            fields_list.append(team_field_id)

        max_results = 250
        next_page_token = None
        teams_map = {}

        while True:
            payload = {
                'jql': jql,
                'maxResults': max_results,
                'fields': fields_list
            }
            if next_page_token:
                payload['nextPageToken'] = next_page_token
            response = jira_search_request(payload)
            if response.status_code != 200:
                log_error(f'Team names fetch failed: status={response.status_code}')
                return jsonify({'error': 'Failed to resolve teams', 'details': f'Jira returned status {response.status_code}'}), response.status_code
            data = response.json() or {}
            issues = data.get('issues', []) or []
            if not issues:
                break

            for issue in issues:
                fields = issue.get('fields', {}) or {}
                raw_team = None
                if team_field_id and fields.get(team_field_id) is not None:
                    raw_team = fields.get(team_field_id)
                if raw_team is None:
                    continue
                team_value = build_team_value(raw_team)
                team_id = team_value.get('id') if isinstance(team_value, dict) else None
                team_name = extract_team_name(raw_team)
                if team_id and team_name and team_id in team_ids:
                    teams_map[team_id] = {'id': team_id, 'name': team_name}

            if len(teams_map) >= len(team_ids):
                break

            next_page_token = data.get('nextPageToken')
            if data.get('isLast', not next_page_token) or not next_page_token:
                break

        missing = [team_id for team_id in team_ids if team_id not in teams_map]
        return jsonify({'teams': list(teams_map.values()), 'missing': missing})

    except AuthError as error:
        return _eng_auth_error_response(error)
    except Exception:
        logger.exception('Failed to resolve teams')
        return jsonify({'error': 'Failed to resolve teams', 'details': 'Team names could not be loaded. Try again later.'}), 500


def _all_teams_configuration_source(auth_context, sprint):
    """``((config, sprint_id_or_None), None)`` for a promoted workspace, ``(None, None)`` otherwise.

    A Sprint id is admitted through its source; without one the viewed quarter or
    configuration id is required before any Team getter or base JQL is built.
    """
    if not (config_storage_db_enabled() and is_db_auth_context(auth_context)):
        return None, None

    def failure(error):
        body, status = error.response()
        return None, (jsonify(body), status)

    try:
        with session_scope() as catalog_session:
            sources = resolve_request_catalog_sources(catalog_session, auth_context)
        if sources is None:
            return None, None
        configuration_id, quarter = work_routes.catalog_selectors(request.args)
        if len(request.args.getlist('sprint')) > 1 or (sprint and re.fullmatch(r'[1-9][0-9]*', sprint) is None):
            return failure(work_routes.WorkConfigError('sprint_catalog_mismatch'))
        if sprint:
            config, _row = work_routes.admit_sprint_source(
                auth_context, sources, sprint, configuration_id=configuration_id, quarter=quarter,
            )
        else:
            if configuration_id is None and quarter is None:
                return failure(work_routes.WorkConfigError('configuration_required'))
            candidates = [
                item for item in sources
                if (configuration_id is None or item.configuration_id == configuration_id)
                and (quarter is None or work_structure_service.entry_contains_quarter(
                    {'fromQuarter': item.from_quarter, 'throughQuarter': item.through_quarter},
                    work_structure_service.quarter_ordinal(quarter)))
            ]
            if len(candidates) != 1:
                return failure(work_routes.WorkConfigError(
                    'configuration_scope_changed' if configuration_id else 'configuration_required'))
            config = candidates[0]
    except work_routes.WorkConfigError as error:
        return failure(error)
    except work_routes.SprintCatalogPending:
        return None, (jsonify({'error': 'sprint_catalog_pending'}), 503)
    missing = ([] if config.team_field_id else ['fields.team.fieldId']) + (
        ['fields.sprint.fieldId'] if sprint and not config.sprint_field_id else [])
    if missing or config.scope_error or not config.base_jql:
        return failure(work_routes.WorkConfigError(
            'configuration_incomplete', paths=missing or ['scope.projects'],
            configuration_id=config.configuration_id))
    return (config, sprint or None), None


@bp.route('/api/teams/all', methods=['GET'])
def get_all_teams_list():
    """Fetch ALL teams from Jira for debugging - no filtering, simple list format."""
    try:
        sprint = request.args.get('sprint', '')
        auth_context = current_request_auth_context()
        scoped_source, failure = _all_teams_configuration_source(auth_context, sprint)
        if failure is not None:
            return failure

        if scoped_source is not None:
            # Promoted: the admitted configuration's scope, never the unscoped getters.
            scoped_config, scoped_sprint = scoped_source
            jql = scoped_config.base_jql
            if scoped_sprint:
                sprint_number = scoped_config.sprint_field_id.rsplit('_', 1)[-1]
                jql = add_clause_to_jql(jql, f"cf[{sprint_number}] = {scoped_sprint}")
            team_field_id = scoped_config.team_field_id
        else:
            # Build JQL query - remove team filter to get ALL teams
            jql = remove_team_filter_from_jql(build_base_jql())
            if sprint:
                jql = add_clause_to_jql(jql, f"Sprint = {sprint}")
            team_field_id = resolve_team_field_id(None, context=auth_context)

        # Fetch tasks
        fields_list = ['summary', 'status']
        if team_field_id:
            fields_list.append(team_field_id)

        # Paginate through ALL issues using new API
        max_results = 100
        next_page_token = None
        all_issues = []

        while True:
            payload = {
                'jql': jql,
                'maxResults': max_results,
                'fields': fields_list
            }
            if next_page_token:
                payload['nextPageToken'] = next_page_token

            response = jira_search_request(payload)
            if response.status_code != 200:
                log_error(f'Teams fetch failed: status={response.status_code}')
                return jsonify({'error': 'Failed to fetch teams', 'details': f'Jira returned status {response.status_code}'}), response.status_code

            data = response.json()
            issues = data.get('issues', [])

            if not issues:
                break

            all_issues.extend(issues)

            # Check if we've fetched everything (using new pagination API)
            is_last = data.get('isLast', True)
            if is_last:
                break

            next_page_token = data.get('nextPageToken')
            if not next_page_token:
                break

        names_map = data.get('names', {}) or {}
        if not team_field_id:
            team_field_id = next((k for k, v in names_map.items() if str(v).lower() == 'team[team]'), None)

        # Extract unique teams - NO FILTERING
        teams_map = {}
        for issue in all_issues:
            fields = issue.get('fields', {})
            raw_team = None

            if team_field_id and fields.get(team_field_id) is not None:
                raw_team = fields.get(team_field_id)

            if raw_team is not None:
                team_value = build_team_value(raw_team)
                team_id = team_value.get('id') if isinstance(team_value, dict) else None
                team_name = extract_team_name(raw_team)

                if team_id and team_name:
                    teams_map[team_id] = {
                        'id': team_id,
                        'name': team_name
                    }

        # Sort teams by name
        teams_list = sorted(teams_map.values(), key=lambda t: t['name'].lower())

        # Return simple format
        return jsonify({
            'total_teams': len(teams_list),
            'issues_fetched': len(all_issues),
            'sprint': sprint,
            'jql': jql,
            'teams': teams_list
        })

    except AuthError as error:
        return _eng_auth_error_response(error)
    except Exception:
        logger.exception('Failed to fetch all teams')
        return jsonify({'error': 'Failed to fetch all teams', 'details': 'Teams could not be loaded. Try again later.'}), 500


@bp.route('/api/backlog-epics', methods=['GET'])
def get_backlog_epics():
    """Fetch backlog epics for future-planning alerts."""
    try:
        keys_error = epic_refresh.epic_keys_error(request.args, single=True)
        if keys_error:
            return jsonify(keys_error), 400
        epic_key = epic_refresh.single_epic_key(request.args)
        project_filter = request.args.get('project', '').strip().lower()
        team_ids_param = request.args.get('teamIds', '').strip()
        team_ids = normalize_team_ids([t.strip() for t in team_ids_param.split(',') if t.strip()])
        auth_context = current_request_auth_context()
        work_request, work_error = admit_work_request(auth_context)
        if work_error is not None:
            return work_error
        roles = work_request.roles if work_request is not None else None
        if roles is not None and not roles.is_legacy:
            # Initiatives legitimately have no Sprint: the Backlog parent-hygiene panel is retired.
            return jsonify({'epics': []})
        base_jql = roles.base_jql(JQL_QUERY) if roles is not None else None

        if team_ids and JQL_QUERY_TEMPLATE:
            jql = apply_team_ids_to_template(team_ids) or (base_jql if roles is not None else build_base_jql())
        elif team_ids:
            jql = remove_team_filter_from_jql(base_jql if roles is not None else build_base_jql())
            if len(team_ids) == 1:
                jql = add_clause_to_jql(jql, f'"Team[Team]" = "{team_ids[0]}"')
            else:
                quoted_teams = ', '.join(f'"{tid}"' for tid in team_ids)
                jql = add_clause_to_jql(jql, f'"Team[Team]" in ({quoted_teams})')
        else:
            jql = base_jql if roles is not None else build_base_jql()

        if project_filter in ('product', 'tech'):
            typed = roles.projects if roles is not None else get_selected_projects_typed()
            if typed:
                matching_keys = [item['key'] for item in typed if item['type'] == project_filter]
                if matching_keys:
                    jql = remove_project_filter_from_jql(jql)
                    if len(matching_keys) == 1:
                        jql = add_clause_to_jql(jql, f'project = "{matching_keys[0]}"')
                    else:
                        quoted = ', '.join(f'"{key}"' for key in matching_keys)
                        jql = add_clause_to_jql(jql, f'project in ({quoted})')

        if roles is not None:
            jql = add_clause_to_jql(jql, roles.planning_clause())
        else:
            issue_types = get_configured_issue_types()
            if issue_types:
                if len(issue_types) == 1:
                    jql = add_clause_to_jql(jql, f'type = "{issue_types[0]}"')
                else:
                    quoted_types = ', '.join(f'"{issue_type}"' for issue_type in issue_types)
                    jql = add_clause_to_jql(jql, f'type in ({quoted_types})')

        if epic_key:
            jql = add_clause_to_jql(jql, f'issueKey in ("{epic_key}")')

        if roles is not None:
            team_field_id, sprint_field_id = roles.team_field_id, roles.sprint_field_id
            epic_link_field_id = resolve_epic_link_field_id(None, context=auth_context) if roles.uses_epic_link else None
        else:
            team_field_id = resolve_team_field_id(None, context=auth_context)
            epic_link_field_id = resolve_epic_link_field_id(None, context=auth_context)
            sprint_field_id = get_sprint_field_id()
        epics = fetch_backlog_epics_for_alert(
            jql,
            headers=None,
            team_field_id=team_field_id,
            sprint_field_id=sprint_field_id,
            epic_link_field=epic_link_field_id,
            **({'roles': roles} if roles is not None else {})
        )
        return jsonify({'epics': epics})
    except AuthError as error:
        return _eng_auth_error_response(error)
    except Exception:
        logger.exception('Failed to fetch backlog epics')
        return jsonify({'error': 'Failed to fetch backlog epics', 'details': 'Backlog epics could not be loaded. Try again later.'}), 500
