"""Linear-time lookup and removal of single clauses in user-supplied JQL.

A regex that starts with ``\\s+`` or runs a value past repeated clause openers takes
quadratic time on hostile input. Here patterns start on a fixed character, a value
terminator shared by several openers is located once, and each whitespace run around
a clause is walked once per pass.

This edits text, it does not parse JQL: a list ends at the first ``)`` even inside
quotes, matching the behavior its callers have always had.
"""
from __future__ import annotations

import re
from typing import NamedTuple


class JqlClause(NamedTuple):
    head: str  # Pattern for everything before the value.
    terminator: str  # Pattern for the one character that ends the value.
    delimited: bool = True  # The terminator is required and belongs to the clause.


TEAM_IN = JqlClause(r'"Team\[Team\]"\s+in\s*\(', r'\)')
TEAM_EQUALS = JqlClause(r'"Team\[Team\]"\s*=\s*', r'\s', delimited=False)
PROJECT_IN = JqlClause(r'project\s+in\s*\(', r'\)')
PROJECT_EQUALS = JqlClause(r'project\s*=\s*"', r'"')
SPRINT_IN = JqlClause(r'Sprint\s+in\s+\(', r'\)')
SPRINT_EQUALS = JqlClause(r'Sprint\s*=\s*', r' ', delimited=False)

_SPRINT_COMPARISON = re.compile(
    r'''(?:^|\sAND\s+)(Sprint\s*=\s*(?:"[^"]+"|'[^']+'|[^\s)]+))''', re.IGNORECASE)
_AND = re.compile(r'AND\s+', re.IGNORECASE)
_QUERY_END = re.compile(r'ORDER BY|\Z', re.IGNORECASE)
_SPACE_END = re.compile(r'\S|\Z')


def _find_clauses(jql, clause, prefix=''):
    """Yield (start, value start, value end, clause end) for each non-empty clause."""
    terminator = re.compile(clause.terminator)
    value_end = -1
    for head in re.finditer(prefix + clause.head, jql, re.IGNORECASE):
        value = head.end()
        if value_end < value:  # Otherwise the terminator already found is still the next one.
            found = terminator.search(jql, value)
            value_end = found.start() if found else len(jql)
        if value_end == value or (clause.delimited and value_end == len(jql)):
            continue
        yield head.start(), value, value_end, value_end + 1 if clause.delimited else value_end


def remove_and_joined(jql, clause):
    """Remove every occurrence preceded by AND, together with that AND."""
    kept, floor = [], 0
    for start, _value, _value_end, end in _find_clauses(jql, clause, prefix=r'\sAND\s+'):
        if start < floor:
            continue
        while start > floor and jql[start - 1].isspace():
            start -= 1
        kept.append(jql[floor:start])
        floor = end
    return ''.join(kept) + jql[floor:]


def _after_and(jql, _value, end):
    """Position after the whitespace-delimited AND that begins at ``end``, or None."""
    word = _SPACE_END.search(jql, end).start()
    joiner = _AND.match(jql, word)
    return joiner.end() if joiner and word > end else None


def _before_query_end(jql, value, end):
    """Position of the ORDER BY or end of query that follows ``end``, or None."""
    rest = _SPACE_END.search(jql, end).start()
    if _QUERY_END.match(jql, rest):
        return rest
    # `= "value"ORDER BY`: the undelimited value ran into the keyword.
    glued = end - len('ORDER')
    return glued if glued > value and _QUERY_END.match(jql, glued) else None


def _remove_through(jql, clause, find_tail):
    """Remove occurrences together with the tail that ``find_tail`` accepts after them."""
    kept, floor, rejected = [], 0, -1
    for start, value, _value_end, end in _find_clauses(jql, clause):
        if start < floor or end == rejected:  # Nested openers share one end; check it once.
            continue
        tail = find_tail(jql, value, end)
        if tail is None:
            rejected = end
            continue
        kept.append(jql[floor:start])
        floor = tail
    return ''.join(kept) + jql[floor:]


def remove_filter(jql, list_clause, equals_clause):
    """Remove a field's filters with one adjoining AND, or before ORDER BY/end when alone."""
    for clause in (list_clause, equals_clause):
        jql = remove_and_joined(jql, clause)
        jql = _remove_through(jql, clause, _after_and)
    for clause in (list_clause, equals_clause):
        jql = _remove_through(jql, clause, _before_query_end)
    return jql.strip()


def first_value(jql, clause):
    """Text of the first matching clause value without its delimiters, or None."""
    for _start, value, value_end, _end in _find_clauses(jql, clause):
        return jql[value:value_end]
    return None


def first_sprint_comparison(jql):
    """Span of the first ``Sprint = value`` that opens the query or follows AND, or None."""
    match = _SPRINT_COMPARISON.search(jql)
    return match.span(1) if match else None
