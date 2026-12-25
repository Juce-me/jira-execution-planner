"""Linear-time lookup and removal of single clauses in user-supplied JQL.

Every search anchors on the literal field name and walks outward from it. The
equivalent regexes start with an unbounded ``\\s+`` or run a value past repeated
clause openers, which takes quadratic time on hostile input. Here each whitespace
run is walked once per pass, and a value terminator shared by several openers is
located once.

This edits text, it does not parse JQL: a list ends at the first ``)`` even inside
quotes, matching the behavior its callers have always had.
"""
from __future__ import annotations

from dataclasses import dataclass
import re


@dataclass(frozen=True)
class JqlClause:
    """``field in (...)``, ``field = "..."`` or, without an opener, ``field = bare``."""
    field: str
    operator: str
    opener: str = ''
    closer: str = ''  # A bare value ends at this character, or at any whitespace when empty.
    space_before_opener: bool = False


TEAM_IN = JqlClause('"Team[Team]"', 'in', '(', ')')
TEAM_EQUALS = JqlClause('"Team[Team]"', '=')
PROJECT_IN = JqlClause('project', 'in', '(', ')')
PROJECT_EQUALS = JqlClause('project', '=', '"', '"')
SPRINT_IN = JqlClause('Sprint', 'in', '(', ')', space_before_opener=True)
SPRINT_EQUALS = JqlClause('Sprint', '=', closer=' ')

_SPRINT_COMPARISON = re.compile(r'''Sprint\s*=\s*(?:"[^"]+"|'[^']+'|[^\s)]+)''', re.IGNORECASE)


def _skip_space(jql, pos):
    while pos < len(jql) and jql[pos].isspace():
        pos += 1
    return pos


def _skip_space_back(jql, pos, floor):
    while pos > floor and jql[pos - 1].isspace():
        pos -= 1
    return pos


def _and_before(jql, start, floor=0):
    """Start of the whitespace-delimited AND that ends at ``start``, or None."""
    word_end = _skip_space_back(jql, start, floor)
    word_start = word_end - 3
    if word_end == start or word_start < floor or jql[word_start:word_end].lower() != 'and':
        return None
    lead = _skip_space_back(jql, word_start, floor)
    return lead if lead < word_start else None


def _and_after(jql, end):
    """End of the whitespace-delimited AND that begins at ``end``, or None."""
    word_start = _skip_space(jql, end)
    word_end = word_start + 3
    if word_start == end or jql[word_start:word_end].lower() != 'and':
        return None
    tail = _skip_space(jql, word_end)
    return tail if tail > word_end else None


def _query_end_after(jql, end):
    """Position of the ORDER BY or end of query that follows ``end``, or None."""
    tail = _skip_space(jql, end)
    return tail if tail == len(jql) or jql[tail:tail + 8].lower() == 'order by' else None


def _value_start(jql, pos, clause):
    operator_start = _skip_space(jql, pos)
    operator_end = operator_start + len(clause.operator)
    if jql[operator_start:operator_end].lower() != clause.operator:
        return None
    if clause.operator == 'in' and operator_start == pos:
        return None
    value = _skip_space(jql, operator_end)
    if clause.space_before_opener and value == operator_end:
        return None
    return value + len(clause.opener) if jql.startswith(clause.opener, value) else None


def _value_end(jql, pos, clause):
    if clause.closer:
        found = jql.find(clause.closer, pos)
        return len(jql) if found < 0 else found
    while pos < len(jql) and not jql[pos].isspace():
        pos += 1
    return pos


def _find_clauses(jql, clause):
    """Yield (clause start, value start, value end, clause end) for each occurrence."""
    field = re.compile(re.escape(clause.field), re.IGNORECASE)
    value_end = -1
    match = field.search(jql)
    while match:
        value = _value_start(jql, match.end(), clause)
        if value is not None:
            if value_end < value:  # Otherwise the terminator already found is still the next one.
                value_end = _value_end(jql, value, clause)
            closed = not clause.opener or value_end < len(jql)
            if closed and value_end > value:
                yield match.start(), value, value_end, value_end + len(clause.opener)
        match = field.search(jql, match.start() + 1)


def remove_and_joined(jql, clause):
    """Remove every occurrence preceded by AND, together with that AND."""
    kept, floor = [], 0
    for start, _value, _value_stop, end in _find_clauses(jql, clause):
        lead = _and_before(jql, start, floor) if start >= floor else None
        if lead is not None:
            kept.append(jql[floor:lead])
            floor = end
    return ''.join(kept) + jql[floor:]


def _remove_with_tail(jql, clause, find_tail):
    """Remove occurrences through the tail ``find_tail`` accepts after them."""
    kept, floor, seen_end, tail = [], 0, -1, None
    for start, value, _value_stop, end in _find_clauses(jql, clause):
        if start < floor:
            continue
        if end != seen_end:  # Nested openers can share one end; walk what follows it once.
            seen_end, tail = end, find_tail(jql, end)
        stop = tail
        if (stop is None and find_tail is _query_end_after and not clause.opener
                and end - 5 > value and jql[end - 5:end + 3].lower() == 'order by'):
            stop = end - 5  # `= "value"ORDER BY`: the bare value swallowed the keyword.
        if stop is not None:
            kept.append(jql[floor:start])
            floor = stop
    return ''.join(kept) + jql[floor:]


def remove_filter(jql, list_clause, equals_clause):
    """Remove a field's filters with one adjoining AND, or before ORDER BY/end when alone."""
    for clause in (list_clause, equals_clause):
        jql = remove_and_joined(jql, clause)
        jql = _remove_with_tail(jql, clause, _and_after)
    for clause in (list_clause, equals_clause):
        jql = _remove_with_tail(jql, clause, _query_end_after)
    return jql.strip()


def first_value(jql, clause):
    """Text of the first matching clause value without its delimiters, or None."""
    for _start, value, value_end, _end in _find_clauses(jql, clause):
        return jql[value:value_end]
    return None


def first_sprint_comparison(jql):
    """Span of the first ``Sprint = value`` that opens the query or follows AND, or None."""
    for field in re.finditer('Sprint', jql, re.IGNORECASE):
        start = field.start()
        if start == 0 or _and_before(jql, start) is not None:
            match = _SPRINT_COMPARISON.match(jql, start)
            if match:
                return match.span()
    return None
