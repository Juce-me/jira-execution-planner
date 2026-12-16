"""Legacy <-> DELIVERY lineage from native Jira ``Relates`` links (plan EXEC-stats-lineage-migration).

Pure model: no Jira I/O, no Flask, no stored state.  A lineage link is a ``Relates`` link between an issue in a
Legacy-only project and one in a DELIVERY-only project, both at the same level (``parent``: Legacy Epic <->
DELIVERY Initiative; ``planning``: Legacy planning item <-> DELIVERY Epic).  The DELIVERY item is the lineage
head, the Legacy items are its sources.  A group is valid with exactly one head, ambiguous with several, and
incomplete while a Legacy member's own links were not read.
"""

from __future__ import annotations

from collections import namedtuple
from datetime import date, datetime

from backend.services import planning_work as pw
from backend.services import work_structure as ws
from backend.services.work_structure import WorkConfigError

LEGACY = 'legacy'
DELIVERY = 'delivery'
LEVELS = ('parent', 'planning')
STATE_VALID = 'valid'
STATE_AMBIGUOUS = 'ambiguous'
STATE_INCOMPLETE = 'incomplete'
TERMINAL_STATUSES = ('Done', 'Killed', 'Incomplete', 'Postponed')

LinkEnd = namedtuple('LinkEnd', 'id key status summary')


def _side_of(entry):
    return LEGACY if entry['model'] == ws.MODEL_LEGACY else DELIVERY


class LineageRoles:
    """Project -> side and issue-type matchers for the entries one request was admitted with."""

    def __init__(self, entries):
        self._sides = {LEGACY: [], DELIVERY: []}
        for entry in entries:
            projects = {str(key).upper() for key in ws.project_keys(entry)}
            # Roles read only the entry's own configuration; the quarter is irrelevant here.
            roles = pw.WorkRoles(ws._context_for(ws.effective_entry(entries, entry), ''))
            self._sides[_side_of(entry)].append((projects, roles))

    @classmethod
    def from_entries(cls, entries):
        """Matchers for the stored entries, or None when there is no Legacy or no DELIVERY entry."""
        entries = list(entries or [])
        sides = {_side_of(entry) for entry in entries}
        if sides != {LEGACY, DELIVERY}:
            return None
        return cls(entries)

    def projects(self, side):
        return set().union(*(projects for projects, _ in self._sides[side]))

    def side_of(self, project):
        """``legacy``, ``delivery``, ``overlap`` (in both scopes) or None for a project in neither."""
        project = str(project or '').upper()
        found = [side for side in (LEGACY, DELIVERY) if project in self.projects(side)]
        if len(found) == 2:
            return 'overlap'
        return found[0] if found else None

    def matches(self, side, level, project, issue_type):
        """True when ``issue_type`` plays ``level`` for ``side`` in a configuration scoping ``project``."""
        if not isinstance(issue_type, dict):
            return False
        project = str(project or '').upper()
        return any(project in projects and _type_matches(roles, level, issue_type)
                   for projects, roles in self._sides[side])


def _name_matches(issue_type, name):
    return str(issue_type.get('name') or '').strip().lower() == str(name).strip().lower()


def _id_matches(issue_type, type_id):
    return bool(type_id) and str(issue_type.get('id') or '') == str(type_id)


def _type_matches(roles, level, issue_type):
    if level == 'parent':
        try:
            kind, value = roles.parent_term()
        except WorkConfigError:
            return False
        return _name_matches(issue_type, value) if kind == 'name' else _id_matches(issue_type, value)
    if level != 'planning':
        return False
    if roles.is_legacy:
        names = roles.legacy_planning_names
        if names is None:
            return _id_matches(issue_type, roles.planning_type_id())
        names = [item.strip() for item in names if item.strip()]
        if names:
            return any(_name_matches(issue_type, name) for name in names)
        level_value = issue_type.get('hierarchyLevel')
        return (isinstance(level_value, int) and not isinstance(level_value, bool) and level_value == 0
                and issue_type.get('subtask') is False)
    return _id_matches(issue_type, roles.planning_type_id())


def _key_project(key):
    return str(key or '').rsplit('-', 1)[0].upper()


def _issue_project(issue):
    project = ((issue.get('fields') or {}).get('project') or {}).get('key')
    return str(project).upper() if project else _key_project(issue.get('key'))


def _node_id(item):
    """Node identity: the upper-cased key, so a stub and the read issue of one item are the same node."""
    return str(item.get('key') or '').upper()


def _is_relates(link):
    return str(((link or {}).get('type') or {}).get('name') or '').strip().lower() == 'relates'


def _end_of(link):
    end = link.get('outwardIssue') or link.get('inwardIssue')
    return end if isinstance(end, dict) and end.get('key') else None


def _possible_sides(side):
    return (LEGACY, DELIVERY) if side == 'overlap' else (side,)


def _scan(issue, level, side, roles):
    """``(ends, overlap_pairs)``: lineage ends of ``issue`` and the Relates links skipped for overlapping projects.

    A link is counted as skipped only when it would match the level were the overlapping project on the right
    side (Relates, opposite sides, both issue types right), so counts of different levels never overlap.
    """
    other = DELIVERY if side == LEGACY else LEGACY
    fields = issue.get('fields') or {}
    project = _issue_project(issue)
    own_side = roles.side_of(project)
    ends, overlaps = [], set()
    own_ok = own_side == side and roles.matches(side, level, project, fields.get('issuetype'))
    for link in fields.get('issuelinks') or []:
        end = _end_of(link) if _is_relates(link) else None
        if end is None:
            continue
        end_project = _key_project(end['key'])
        end_side = roles.side_of(end_project)
        if end_side is None or own_side is None:
            continue
        end_fields = end.get('fields') or {}
        if 'overlap' in (own_side, end_side):
            if any(a != b and roles.matches(a, level, project, fields.get('issuetype'))
                   and roles.matches(b, level, end_project, end_fields.get('issuetype'))
                   for a in _possible_sides(own_side) for b in _possible_sides(end_side)):
                overlaps.add(frozenset((_node_id(issue), _node_id(end))))
            continue
        if not (own_ok and end_side == other and roles.matches(other, level, end_project, end_fields.get('issuetype'))):
            continue
        status = (end_fields.get('status') or {}).get('name')
        summary = end_fields.get('summary')
        ends.append(LinkEnd(str(end.get('id') or _node_id(end)), str(end['key']), status,
                            summary if isinstance(summary, str) else None))
    return list({end.id: end for end in ends}.values()), overlaps


def lineage_links(issue, *, level, side, roles):
    """The related items of ``issue`` (on ``side``) at ``level``, from its own ``issuelinks``."""
    return _scan(issue, level, side, roles)[0]


def other_type_links(read_issues, *, level, roles, touching=None):
    """``(pairs, type names)`` of Legacy <-> DELIVERY pairs at ``level`` linked only by a type other than Relates.

    Uses the side and level test of the Relates path (both ends on opposite, non-overlapping sides, both issue types
    right); an unordered pair counts once across directions and types, and a pair with a Relates link in either
    direction is never counted.  ``touching`` (keys) keeps only pairs with an end among them.  Never joins work.
    """
    relates, other = set(), {}
    touching = None if touching is None else {str(key).upper() for key in touching}
    for issue in read_issues:
        fields = issue.get('fields') or {}
        project = _issue_project(issue)
        side = roles.side_of(project)
        for link in fields.get('issuelinks') or []:
            end = _end_of(link)
            if end is None:
                continue
            pair = frozenset((_node_id(issue), _node_id(end)))
            if _is_relates(link):
                relates.add(pair)
                continue
            end_project = _key_project(end['key'])
            end_side = roles.side_of(end_project)
            if side not in (LEGACY, DELIVERY) or end_side not in (LEGACY, DELIVERY) or side == end_side:
                continue
            if not (roles.matches(side, level, project, fields.get('issuetype'))
                    and roles.matches(end_side, level, end_project, (end.get('fields') or {}).get('issuetype'))):
                continue
            if touching is not None and not pair & touching:
                continue
            name = str((link.get('type') or {}).get('name') or '').strip()
            other.setdefault(pair, set()).update([name] if name else [])
    kept = [names for pair, names in other.items() if pair not in relates]
    return len(kept), sorted(set().union(*kept))


def group_lineages(read_issues, *, level, roles):
    """Connected lineage groups among ``read_issues`` (issues whose ``issuelinks`` were read).

    Returns ``{valid, ambiguous, incomplete, overlap_skipped}``.  A group with several heads is ambiguous (even
    when a member is unread); with one head it is incomplete while a Legacy member was not read, else valid.
    Each group is ``{id, state, head_key, head_keys, member_keys, source_keys, unread_keys, members}``.
    """
    read_map = {_node_id(issue): issue for issue in read_issues}
    read_ids = set(read_map)
    nodes, adjacent, overlaps = {}, {}, set()

    def register(node_id, key, side, status, summary):
        info = nodes.setdefault(node_id, {'id': node_id, 'key': key, 'side': side, 'status': None, 'summary': None})
        own = (read_map.get(node_id) or {}).get('fields') or {}
        info['status'] = (own.get('status') or {}).get('name') or info['status'] or status
        info['summary'] = own.get('summary') or info['summary'] or summary
        adjacent.setdefault(node_id, set())
        return info

    for issue in read_issues:
        project = _issue_project(issue)
        side = roles.side_of(project)
        if side not in (LEGACY, DELIVERY):
            _, found = _scan(issue, level, LEGACY, roles)
            overlaps |= found
            continue
        ends, found = _scan(issue, level, side, roles)
        overlaps |= found
        if not ends:
            continue
        node_id = _node_id(issue)
        register(node_id, str(issue.get('key')), side, ((issue.get('fields') or {}).get('status') or {}).get('name'),
                 (issue.get('fields') or {}).get('summary'))
        for end in ends:
            register(_node_id({'key': end.key}), end.key, DELIVERY if side == LEGACY else LEGACY, end.status, end.summary)
            end_node = _node_id({'key': end.key})
            adjacent[node_id].add(end_node)
            adjacent[end_node].add(node_id)

    result = {STATE_VALID: [], STATE_AMBIGUOUS: [], STATE_INCOMPLETE: [], 'overlap_skipped': len(overlaps)}
    seen = set()
    for start in sorted(nodes, key=lambda item: nodes[item]['key']):
        if start in seen:
            continue
        component, queue = [], [start]
        seen.add(start)
        while queue:
            current = queue.pop()
            component.append(current)
            for neighbour in adjacent[current] - seen:
                seen.add(neighbour)
                queue.append(neighbour)
        group = _build_group([nodes[item] for item in component], read_ids)
        result[group['state']].append(group)
    return result


def _build_group(members, read_ids):
    heads = sorted(item['key'] for item in members if item['side'] == DELIVERY)
    sources = sorted(item['key'] for item in members if item['side'] == LEGACY)
    unread = sorted(item['key'] for item in members if item['side'] == LEGACY and item['id'] not in read_ids)
    unread_heads = sorted(item['key'] for item in members if item['side'] == DELIVERY and item['id'] not in read_ids)
    if len(heads) > 1:
        state = STATE_AMBIGUOUS
    elif unread:
        state = STATE_INCOMPLETE
    else:
        state = STATE_VALID
    keys = sorted(heads + sources)
    return {
        'id': ','.join(keys), 'state': state, 'head_key': heads[0] if state == STATE_VALID else None,
        'head_keys': heads, 'member_keys': keys, 'source_keys': sources, 'unread_keys': unread,
        'unread_heads': unread_heads, 'head_read': len(heads) == 1 and not unread_heads,
        'members': {item['key']: {'id': item['id'], 'side': item['side'], 'status': item['status'],
                                  'summary': item['summary']} for item in members},
    }


def issue_lineage_group(issue, *, level, side, roles):
    """Catch Up group of one issue from its own links only, independent of what else is loaded.

    Valid with one or more related ends (a Legacy item with one head, or a DELIVERY item with its sources),
    ambiguous for a Legacy item with two or more heads, None without related ends.
    """
    ends = lineage_links(issue, level=level, side=side, roles=roles)
    if not ends:
        return None
    fields = issue.get('fields') or {}
    own = {'id': str(issue.get('id') or ''), 'side': side, 'status': (fields.get('status') or {}).get('name'),
           'summary': fields.get('summary')}
    members = {str(issue['key']): own}
    for end in ends:
        members[end.key] = {'id': end.id, 'side': DELIVERY if side == LEGACY else LEGACY,
                            'status': end.status, 'summary': end.summary}
    heads = sorted(key for key, info in members.items() if info['side'] == DELIVERY)
    keys = sorted(members)
    return {
        'id': ','.join(keys), 'state': STATE_AMBIGUOUS if len(heads) > 1 else STATE_VALID,
        'head_key': heads[0] if len(heads) == 1 else None, 'head_keys': heads, 'member_keys': keys,
        'source_keys': sorted(key for key, info in members.items() if info['side'] == LEGACY),
        'unread_keys': [], 'unread_heads': [] if side == DELIVERY else heads,
        'head_read': side == DELIVERY, 'members': members,
    }


def compact_lineage(group, *, surface):
    """The response shape of one group, or None when the surface shows nothing for it.

    ``tasks`` (Catch Up) takes the per-issue group of ``issue_lineage_group`` (own links only), shows valid and
    ambiguous ones and adds ``state`` and the stub summaries; the Statistics surfaces (``cohort``, ``stats``)
    take ``group_lineages`` groups and show valid ones only.
    """
    state = group['state']
    if state == STATE_INCOMPLETE or (state == STATE_AMBIGUOUS and surface != 'tasks'):
        return None
    head = group['head_key']
    shape = {
        'id': group['id'], 'headKey': head,
        'headStatus': group['members'][head]['status'] if head else None,
        'memberKeys': list(group['member_keys']), 'sourceKeys': list(group['source_keys']),
    }
    if surface == 'tasks':
        shape['state'] = state
        if state == STATE_AMBIGUOUS:
            shape['headKeys'] = list(group['head_keys'])
        summaries = {key: info['summary'] for key, info in group['members'].items() if info['summary']}
        if summaries:
            shape['summaries'] = summaries
    return shape


def _to_date(value):
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str) and len(value) >= 10:
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def _canonical_status(value):
    text = str(value or '').strip().lower()
    return next((status for status in TERMINAL_STATUSES if status.lower() == text), None)


def lineage_summary(group, rows, *, today, period_of):
    """Lead time of a valid group (D-L2/D-L3), or None when the head's row is missing.

    ``rows`` maps member key -> ``{key, createdDate, terminalDate, status, projectKey?, terminalDateSource?,
    capacityType?, inFetchedSet?}`` (or is an iterable of such rows).  ``period_of(day, 'quarter'|'month')`` is
    the caller's period assigner.
    """
    if not isinstance(rows, dict):
        rows = {row['key']: row for row in rows}
    head = rows.get(group['head_key'])
    if head is None:
        return None
    members = [rows[key] for key in group['member_keys'] if key in rows]
    created = [day for day in (_to_date(row.get('createdDate')) for row in members) if day]
    start = min(created) if created else None
    legacy_done = [(day, row) for row in members if row['key'] in group['source_keys']
                   and _canonical_status(row.get('status')) == 'Done'
                   for day in [_to_date(row.get('terminalDate'))] if day]
    head_status = _canonical_status(head.get('status'))
    head_end = _to_date(head.get('terminalDate'))
    end, end_row, status = None, None, head.get('status')
    if head_status is None:
        pass
    elif head_status == 'Done':
        candidates = ([(head_end, head)] if head_end else []) + legacy_done
        status = 'Done'
        if candidates:
            end, end_row = max(candidates, key=lambda pair: pair[0])
    elif legacy_done:
        status = 'Done'
        end, end_row = max(legacy_done, key=lambda pair: pair[0])
    else:
        status = head_status
        end, end_row = head_end, head
    if start is None:
        lead_time = None
    elif head_status is None:
        lead_time = max(0, (_to_date(today) - start).days)
    else:
        lead_time = max(0, (end - start).days) if end else None
    return {
        'startDate': start.isoformat() if start else None,
        'startQuarter': period_of(start, 'quarter') if start else None,
        'startMonth': period_of(start, 'month') if start else None,
        'endDate': end.isoformat() if end else None,
        'status': status, 'leadTimeDays': lead_time,
        'terminalDateSource': (end_row or {}).get('terminalDateSource'),
        'members': [_member(row) for row in members],
    }


def _member(row):
    member = {
        'key': row['key'], 'projectKey': row.get('projectKey') or _key_project(row['key']),
        'createdDate': _iso(row.get('createdDate')), 'terminalDate': _iso(row.get('terminalDate')),
        'status': row.get('status'),
    }
    if row.get('capacityType'):
        member['capacityType'] = row['capacityType']
    member['inFetchedSet'] = row.get('inFetchedSet', True)
    return member


def _iso(value):
    day = _to_date(value)
    return day.isoformat() if day else None
