"""Team group configuration parsing and validation helpers."""

import json

from backend.services.alert_epics import quote_jql_value
from backend.services.allocation_classification import department_allocation_types
from backend.services.team_catalog import flatten_group_team_labels, normalize_group_team_labels


def _noop(*_args, **_kwargs):
    return None


def parse_groups_config_env(raw, log_warning_fn=None):
    log_warning_fn = log_warning_fn or _noop
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception as exc:
        log_warning_fn(f'Failed to parse TEAM_GROUPS_JSON: {exc}')
        return None


def find_comma_scalar_team_label_errors(payload, *, find_comma_scalar_team_labels_fn):
    """Save-only guard over the raw request payload (before normalization):
    reject a legacy scalar Jira label containing a comma for any Team.

    This targets the stale-tab regression described on
    `find_comma_scalar_team_labels_fn` — a joined scalar such as `"a,b"`
    that a pre-deploy browser tab would otherwise persist as if it were a
    normal legacy label. GET, `load_shared_groups`, and import paths stay
    lenient; only the two `POST /api/groups-config` save paths call this.
    """
    errors = []
    if not isinstance(payload, dict):
        return errors
    groups_raw = payload.get('groups')
    if not isinstance(groups_raw, list):
        return errors
    for group in groups_raw:
        if not isinstance(group, dict):
            continue
        name = str(group.get('name') or group.get('id') or '').strip()
        if not name:
            continue
        for team_id in find_comma_scalar_team_labels_fn(group.get('teamLabels')):
            errors.append(
                f'Department "{name}" Team "{team_id}" has a Jira label containing a comma. '
                'Reload the page and save again.'
            )
    return errors


def teamless_group_errors(normalized_groups, existing_groups):
    """Write-strict Team rule: refuse an added or edited Department without Teams.

    A stored legacy Department without Teams that this save leaves unchanged is
    tolerated, so it never blocks a save of another Department.
    """
    existing_by_id = {
        str(group.get('id') or '').strip(): group
        for group in existing_groups or []
        if isinstance(group, dict)
    }
    errors = []
    for group in normalized_groups or []:
        if group.get('teamIds'):
            continue
        stored = existing_by_id.get(group.get('id'))
        if stored is not None and not stored.get('teamIds') and stored == group:
            continue
        errors.append(f'Department "{group.get("name")}" must include at least one Team.')
    return errors


def validate_groups_config(
    payload,
    *,
    allow_empty=False,
    groups_config_version,
    groups_max_teams,
    normalize_team_ids_fn,
    normalize_epic_keys_fn,
    normalize_group_team_labels_fn,
    normalize_group_board_fn,
):
    errors = []
    warnings = []
    if not isinstance(payload, dict):
        errors.append('Config must be an object.')
        return None, errors, warnings

    groups_raw = payload.get('groups')
    if not isinstance(groups_raw, list):
        errors.append('groups must be a list.')
        return None, errors, warnings

    normalized_groups = []
    seen_ids = set()
    seen_names = set()
    for idx, group in enumerate(groups_raw):
        if not isinstance(group, dict):
            errors.append(f'Department at index {idx} must be an object.')
            continue
        group_id = str(group.get('id') or '').strip()
        name = str(group.get('name') or '').strip()
        if not group_id:
            errors.append(f'Department at index {idx} is missing id.')
            continue
        if not name:
            errors.append(f'Department "{group_id}" is missing name.')
            continue
        if group_id.lower() in seen_ids:
            errors.append(f'Duplicate Department id "{group_id}".')
            continue
        if name.lower() in seen_names:
            errors.append(f'Duplicate Department name "{name}".')
            continue
        seen_ids.add(group_id.lower())
        seen_names.add(name.lower())

        team_ids = normalize_team_ids_fn(group.get('teamIds') or [])
        if not team_ids and not allow_empty:
            errors.append(f'Department "{name}" must include at least one Team.')
        if len(team_ids) > groups_max_teams:
            errors.append(f'Department "{name}" exceeds {groups_max_teams} Teams.')
        raw_components = group.get('missingInfoComponents')
        if isinstance(raw_components, list):
            missing_info_components = [str(c).strip() for c in raw_components if str(c).strip()]
        elif isinstance(raw_components, str) and raw_components.strip():
            missing_info_components = [raw_components.strip()]
        else:
            old_single = str(group.get('missingInfoComponent') or '').strip()
            missing_info_components = [old_single] if old_single else []
        raw_excluded_epics = group.get('excludedCapacityEpics')
        if isinstance(raw_excluded_epics, list):
            excluded_capacity_epics = normalize_epic_keys_fn(raw_excluded_epics)
        elif isinstance(raw_excluded_epics, str) and raw_excluded_epics.strip():
            excluded_capacity_epics = normalize_epic_keys_fn([raw_excluded_epics.strip()])
        else:
            excluded_capacity_epics = []
        raw_ad_hoc_epics = group.get('adHocCapacityEpics')
        if isinstance(raw_ad_hoc_epics, list):
            ad_hoc_capacity_epics = normalize_epic_keys_fn(raw_ad_hoc_epics)
        elif isinstance(raw_ad_hoc_epics, str) and raw_ad_hoc_epics.strip():
            ad_hoc_capacity_epics = normalize_epic_keys_fn([raw_ad_hoc_epics.strip()])
        else:
            ad_hoc_capacity_epics = []
        overlapping_epics = sorted(set(excluded_capacity_epics).intersection(ad_hoc_capacity_epics))
        if overlapping_epics:
            errors.append(
                f'Department "{name}" has epic keys in both excludedCapacityEpics and adHocCapacityEpics: '
                f'{", ".join(overlapping_epics)}.'
            )
        team_labels, team_label_errors = normalize_group_team_labels_fn(group.get('teamLabels') or {}, team_ids)
        for team_label_error in team_label_errors:
            errors.append(f'Department "{name}" {team_label_error}')
        board, board_errors, board_warnings = normalize_group_board_fn(group.get('board'))
        for board_error in board_errors:
            errors.append(f'Department "{name}" {board_error}')
        for board_warning in board_warnings:
            warnings.append(f'Department "{name}" {board_warning}')
        try:
            allocation_types = department_allocation_types(group)
        except ValueError as error:
            errors.append(f'Department "{name}" allocationTypes {error}')
            allocation_types = []
        normalized_group = {
            'id': group_id,
            'name': name,
            'teamIds': team_ids,
            'missingInfoComponents': missing_info_components,
            'excludedCapacityEpics': excluded_capacity_epics,
            'adHocCapacityEpics': ad_hoc_capacity_epics,
            'teamLabels': team_labels,
            'allocationTypes': allocation_types,
        }
        if board is not None:
            normalized_group['board'] = board
        normalized_groups.append(normalized_group)

    default_group_id = str(payload.get('defaultGroupId') or '').strip()
    if default_group_id:
        if default_group_id not in {g['id'] for g in normalized_groups}:
            errors.append('defaultGroupId must reference an existing Department.')

    normalized = {
        'version': groups_config_version,
        'groups': normalized_groups,
        'defaultGroupId': default_group_id,
    }
    return normalized, errors, warnings


def build_default_groups_config(
    *,
    base_jql,
    missing_info_component,
    groups_config_version,
    groups_max_teams,
    normalize_team_ids_fn,
    extract_team_ids_from_jql_fn,
):
    warnings = []
    team_ids = normalize_team_ids_fn(extract_team_ids_from_jql_fn(base_jql))
    if len(team_ids) > groups_max_teams:
        warnings.append(f'Found more than {groups_max_teams} teams in JQL_QUERY; truncated to first {groups_max_teams}.')
        team_ids = team_ids[:groups_max_teams]
    if not team_ids:
        warnings.append('No teams found in JQL_QUERY. Default group is empty; add teams manually.')

    config = {
        'version': groups_config_version,
        'groups': [{
            'id': 'default',
            'name': 'Default',
            'teamIds': team_ids,
            'missingInfoComponents': [missing_info_component] if missing_info_component else [],
            'excludedCapacityEpics': [],
            'adHocCapacityEpics': [],
            'allocationTypes': [],
            # No 'board' key: matches normalize_group_board_fn's None (no
            # configured board), not {'columns': []} (see group_board.py).
        }],
        'defaultGroupId': 'default',
    }
    return config, warnings


def build_epic_alert_scope_clause(scope_team_ids=None, scope_team_labels=None, normalize_team_ids_fn=None):
    normalize_team_ids_fn = normalize_team_ids_fn or (lambda values: [str(value or '').strip() for value in values or [] if str(value or '').strip()])
    clauses = []
    team_ids = normalize_team_ids_fn(scope_team_ids or [])
    labels = []
    seen_labels = set()
    for label in scope_team_labels or []:
        value = str(label or '').strip()
        if value and value.lower() not in seen_labels:
            seen_labels.add(value.lower())
            labels.append(value)
    if team_ids:
        quoted = ', '.join(f'"{team_id}"' for team_id in team_ids)
        clauses.append(f'"Team[Team]" in ({quoted})' if len(team_ids) > 1 else f'"Team[Team]" = "{team_ids[0]}"')
    if labels:
        quoted = ', '.join(quote_jql_value(label) for label in labels)
        clauses.append(f'labels in ({quoted})' if len(labels) > 1 else f'labels = {quote_jql_value(labels[0])}')
    return f'({" OR ".join(clauses)})' if len(clauses) > 1 else (clauses[0] if clauses else '')


def resolve_group_team_label_values(groups_config, group_id, team_ids, normalize_team_ids_fn=None):
    """Flatten the saved aliases of the requested Teams from an effective groups config."""
    if not group_id or not team_ids:
        return []
    groups = (groups_config or {}).get('groups') or []
    group = next((item for item in groups if isinstance(item, dict) and str(item.get('id') or '').strip() == group_id), None)
    if not group:
        return []
    mapping, _errors = normalize_group_team_labels(group.get('teamLabels'), team_ids, normalize_team_ids_fn)
    return flatten_group_team_labels(mapping, team_ids, normalize_team_ids_fn)


def merge_team_label_values(*sources):
    """Sorted, case-insensitively distinct union; the first spelling of a label wins."""
    merged = {}
    for source in sources:
        for label in source or []:
            value = str(label or '').strip()
            if value:
                merged.setdefault(value.lower(), value)
    return sorted(merged.values(), key=lambda value: (value.lower(), value))
