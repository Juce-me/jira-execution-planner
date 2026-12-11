"""Helpers for ENG alert epic payloads."""


class AlertEpicScopeTooLarge(RuntimeError):
    """The complete alert Epic scope exceeds its unique-Epic or page ceiling."""


def quote_jql_value(value):
    text = str(value or "").strip()
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def fetch_complete_alert_epic_issues(payload, search_request):
    """Read a complete bounded Epic scope; never return a partial result."""
    issues = []
    seen_keys = set()
    seen_tokens = set()
    next_page_token = None
    for _ in range(101):
        if next_page_token:
            payload['nextPageToken'] = next_page_token
        response = search_request(payload)
        if response.status_code != 200:
            raise RuntimeError(f'Alert Epic search failed: status={response.status_code}')
        try:
            data = response.json()
        except (TypeError, ValueError) as error:
            raise RuntimeError('Alert Epic search returned malformed JSON') from error
        if not isinstance(data, dict) or not isinstance(data.get('issues'), list) or len(data['issues']) > 100 or not isinstance(data.get('isLast'), bool):
            raise RuntimeError('Alert Epic search returned a malformed page')
        for issue in data['issues']:
            if not isinstance(issue, dict) or not isinstance(issue.get('key'), str) or not issue['key'] or not isinstance(issue.get('fields'), dict):
                raise RuntimeError('Alert Epic search returned a malformed issue')
            if issue['key'] not in seen_keys:
                seen_keys.add(issue['key'])
                issues.append(issue)
                if len(seen_keys) > 2000:
                    raise AlertEpicScopeTooLarge('Alert Epic search exceeded the Epic limit')
        if data['isLast']:
            return issues
        next_page_token = data.get('nextPageToken')
        if not isinstance(next_page_token, str) or not next_page_token or next_page_token in seen_tokens:
            raise RuntimeError('Alert Epic search returned an invalid continuation token')
        seen_tokens.add(next_page_token)
    raise AlertEpicScopeTooLarge('Alert Epic search exceeded the page limit')


def classify_search_page(data, seen_tokens):
    """Classify one enhanced-search page by the strict terminal-page rule (#311 spec section 7).

    Returns ``('terminal', None)`` for a valid page with ``isLast is True`` and no continuation token, ``('nonfinal', token)``
    for a valid nonempty page with ``isLast is False`` and a nonempty string token not in ``seen_tokens``, and
    ``('malformed', None)`` for anything else (a non-object body, ``issues`` not a list, a non-boolean ``isLast``, a terminal page
    carrying a token, an empty nonfinal page, or a missing, empty, non-string or repeated token). A short page proves nothing.
    """
    if not isinstance(data, dict) or not isinstance(data.get('issues'), list) or not isinstance(data.get('isLast'), bool):
        return 'malformed', None
    token = data.get('nextPageToken')
    if data['isLast']:
        return ('terminal', None) if token is None or token == '' else ('malformed', None)
    if not data['issues'] or not isinstance(token, str) or not token or token in seen_tokens:
        return 'malformed', None
    return 'nonfinal', token


def build_alert_epic_payloads(issues, team_field_id, sprint_field_id=None, *, build_team_value, extract_team_name,
                              allocation_field_id=None, allocation_value=None, always_components=False):
    epics = []
    for issue in issues or []:
        fields = issue.get("fields", {}) or {}
        raw_team = fields.get(team_field_id) if team_field_id and fields.get(team_field_id) is not None else None
        team_value = build_team_value(raw_team) if raw_team is not None else None
        team_name = extract_team_name(raw_team) if raw_team is not None else None
        assignee = fields.get("assignee") or {}
        status = fields.get("status") or {}
        entry = {
            "key": issue.get("key"),
            "summary": fields.get("summary"),
            "status": {"name": status.get("name")} if status else None,
            "assignee": {
                "accountId": assignee.get("accountId"), "displayName": assignee.get("displayName")
            } if assignee else None,
            "labels": fields.get("labels") or [],
            "team": team_value,
            "teamName": team_name,
            "teamId": team_value.get("id") if isinstance(team_value, dict) else None,
            "fields": {
                "customfield_10101": fields.get(sprint_field_id) if sprint_field_id else None
            },
        }
        if allocation_field_id or always_components:
            # DELIVERY tag check: the Initiative's own Component names and Allocation Category value.
            entry["components"] = [c.get("name") for c in (fields.get("components") or []) if c.get("name")]
        if allocation_field_id:
            entry["allocation"] = allocation_value(fields.get(allocation_field_id)) if allocation_value else None
        epics.append(entry)
    return epics


def fetch_epics_for_alert_scope(
    epic_jql, team_field_id, epic_name_field, sprint_field_id, *,
    search_request, parent_name_field_default, build_team_value,
    extract_team_name, complete_alert_scope=False, log_warning_fn=None,
    allocation_field_id=None, allocation_value=None, with_completeness=False,
):
    """``with_completeness`` (#311) returns ``{epics, complete}`` from the same single read: ``complete`` only when its one
    page is terminal by the strict rule of ``classify_search_page``; the request and the entries stay unchanged."""
    fields_list = ['summary', 'status', 'assignee', 'labels', epic_name_field or parent_name_field_default]
    if allocation_field_id:
        fields_list += ['components', allocation_field_id]
    if team_field_id and team_field_id not in fields_list:
        fields_list.append(team_field_id)
    if sprint_field_id and sprint_field_id not in fields_list:
        fields_list.append(sprint_field_id)
    payload = {
        'jql': epic_jql,
        'maxResults': 100 if complete_alert_scope else 250,
        'fields': fields_list,
    }
    complete = True
    if complete_alert_scope:
        issues = fetch_complete_alert_epic_issues(payload, search_request)
    else:
        response = search_request(payload)
        if response.status_code != 200:
            if log_warning_fn:
                log_warning_fn(f'Epic empty-state fetch failed: status={response.status_code}')
            return {'epics': [], 'complete': False} if with_completeness else []
        data = response.json()
        issues = (data or {}).get('issues', []) or []
        complete = classify_search_page(data, set())[0] == 'terminal'
    epics = build_alert_epic_payloads(
        issues, team_field_id, sprint_field_id,
        build_team_value=build_team_value,
        extract_team_name=extract_team_name,
        allocation_field_id=allocation_field_id, allocation_value=allocation_value,
    )
    return {'epics': epics, 'complete': complete} if with_completeness else epics


def fetch_epics_for_alert_scope_paged(
    epic_jql, team_field_id, epic_name_field, sprint_field_id, *,
    search_request, parent_name_field_default, build_team_value,
    extract_team_name, allocation_field_id=None, allocation_value=None, page_size=100, max_pages=10,
):
    """Additive sibling of ``fetch_epics_for_alert_scope`` returning ``{epics, complete}`` (#311 spec section 7).

    It pages by the strict terminal-page rule and reports ``complete`` only when the last page read was terminal; a non-200, a
    malformed page or the page limit ends it incomplete with the Initiatives already read. It always requests and serializes
    ``components`` (Missing Labels inputs) and requests and serializes ``allocation`` only when that field is mapped.
    """
    fields_list = ['summary', 'status', 'assignee', 'labels', epic_name_field or parent_name_field_default, 'components']
    if allocation_field_id:
        fields_list.append(allocation_field_id)
    if team_field_id and team_field_id not in fields_list:
        fields_list.append(team_field_id)
    if sprint_field_id and sprint_field_id not in fields_list:
        fields_list.append(sprint_field_id)
    issues = []
    seen_tokens = set()
    next_page_token = None
    complete = False
    for _ in range(max_pages):
        payload = {'jql': epic_jql, 'maxResults': page_size, 'fields': fields_list}
        if next_page_token:
            payload['nextPageToken'] = next_page_token
        response = search_request(payload)
        if response.status_code != 200:
            break
        try:
            data = response.json()
        except (TypeError, ValueError):
            break
        state, token = classify_search_page(data, seen_tokens)
        if isinstance(data, dict) and isinstance(data.get('issues'), list):
            issues.extend(issue for issue in data['issues'] if isinstance(issue, dict))
        if state != 'nonfinal':
            complete = state == 'terminal'
            break
        seen_tokens.add(token)
        next_page_token = token
    epics = build_alert_epic_payloads(
        issues, team_field_id, sprint_field_id,
        build_team_value=build_team_value, extract_team_name=extract_team_name,
        allocation_field_id=allocation_field_id, allocation_value=allocation_value, always_components=True,
    )
    return {'epics': epics, 'complete': complete}


def fetch_epics_by_keys_for_alert(
    epic_keys,
    jql,
    team_field_id,
    epic_name_field,
    sprint_field_id=None,
    *,
    search_request,
    derive_epic_jql,
    remove_team_filter_from_jql,
    add_clause_to_jql,
    parent_name_field_default,
    build_team_value,
    extract_team_name,
    log_warning_fn=None,
):
    keys = sorted({str(key or "").strip() for key in (epic_keys or []) if str(key or "").strip()})
    if not keys:
        return []

    epic_jql = derive_epic_jql(remove_team_filter_from_jql(jql), [])
    quoted_keys = ", ".join(quote_jql_value(key) for key in keys)
    epic_jql = add_clause_to_jql(epic_jql, f"issueKey in ({quoted_keys})")
    fields_list = ["summary", "status", "assignee", "labels", epic_name_field or parent_name_field_default]
    if team_field_id and team_field_id not in fields_list:
        fields_list.append(team_field_id)
    if sprint_field_id and sprint_field_id not in fields_list:
        fields_list.append(sprint_field_id)

    response = search_request({"jql": epic_jql, "maxResults": min(len(keys), 250), "fields": fields_list})
    if response.status_code != 200:
        if log_warning_fn:
            log_warning_fn(f"Ready-to-close epic key fetch failed: status={response.status_code}")
        return []

    return build_alert_epic_payloads(
        (response.json() or {}).get("issues") or [],
        team_field_id,
        sprint_field_id,
        build_team_value=build_team_value,
        extract_team_name=extract_team_name,
    )
