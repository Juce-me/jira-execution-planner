"""Viewer-local worklog authorizations and durable Jira append observations."""

from contextlib import nullcontext
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import load_only

from backend.auth.db_context import revalidate_db_request_auth_context
from backend.auth.jira_auth import AuthError
from backend.db import engine as db_engine, models
from backend.services import my_team

Snapshot = models.MyTeamWorklogSnapshot
Target = models.MyTeamWorklogTarget
REPLAY_LIMIT = 64
REPLAY_WINDOW = timedelta(days=1)


def partition(context):
    return my_team.digest(('worklogs-v1', context.workspace_id, context.cloud_id, context.site_url,
                           context.user_id, context.auth_connection_id, context.atlassian_account_id))


def identity(context, session=None):
    """Check current DB grants without binding saved progress to expiring access tokens."""
    with (nullcontext(session) if session is not None else db_engine.session_scope()) as db:
        current = revalidate_db_request_auth_context(context, db_session=db, required_scopes='read:jira-work')
        subject = db.scalar(select(models.User.external_subject).where(models.User.id == current.user_id))
        if not subject or subject != current.atlassian_account_id:
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        epoch = db.scalar(select(models.AuthConnection.identity_epoch).where(
            models.AuthConnection.id == current.auth_connection_id))
        access = models.JiraProjectAccess
        projects = db.execute(select(access.project_type, access.project_key, access.status).where(
            access.connection_id == current.auth_connection_id)).all()
        return my_team.digest((partition(current), epoch, current.granted_scopes_verified,
                               sorted(current.granted_scopes), sorted(tuple(row) for row in projects)))


def targets(context, session=None):
    with (nullcontext(session) if session is not None else db_engine.session_scope()) as db:
        return dict(db.execute(select(Target.issue_id, Target.revision).where(
            Target.partition == partition(context))).all())


def _invalidate(session, viewer, issue_id):
    # Always acquire snapshot locks before target locks, as in publication. Read
    # after locking so a concurrent first publication is invalidated too.
    rows = session.scalars(select(Snapshot).options(load_only(Snapshot.snapshot)).where(Snapshot.partition == viewer)
                           .order_by(Snapshot.key).with_for_update())
    for row in rows:
        if row.snapshot and any(str(issue['issueId']) == issue_id for issue in row.snapshot['verifiedIssues']):
            row.snapshot = row.checked_at = row.expires_at = None


def reserve(context, issue_id):
    viewer = partition(context)
    now = datetime.now(timezone.utc)
    with db_engine.session_scope() as db:
        identity(context, db)
        _invalidate(db, viewer, issue_id)
        db.execute(insert(Target).values(partition=viewer, issue_id=issue_id).on_conflict_do_nothing())
        target = db.get(Target, (viewer, issue_id), with_for_update=True)
        if target.reserved_at:
            if target.reserved_at > now - timedelta(minutes=1):
                raise my_team.MyTeamError('worklog_pending', 409, 'Another save is still in progress.')
            target.uncertain_at = target.reserved_at
        target.reserved_at = now
        target.revision += 1
        return target.revision


def settle(context, issue_id, revision, *, evidence=None, uncertain=False):
    viewer = partition(context)
    with db_engine.session_scope() as db:
        _invalidate(db, viewer, issue_id)
        target = db.get(Target, (viewer, issue_id), with_for_update=True)
        if evidence:
            # Overlap the dispatch instant to include deletions before the Jira reply.
            sent = target.reserved_at or datetime.now(timezone.utc)
            target.pending = [*target.pending, dict(evidence, since=int(sent.timestamp() * 1000) - 120000)]
        if target.revision == revision:
            target.reserved_at = None
        if uncertain:
            target.uncertain_at = datetime.now(timezone.utc)
        target.revision += 1


def uncertain_targets(context, session):
    """Refresh a recently ambiguous append sooner than the ordinary snapshot TTL."""
    since = datetime.now(timezone.utc) - timedelta(minutes=5)
    return set(session.scalars(select(Target.issue_id).where(
        Target.partition == partition(context), (Target.uncertain_at > since) | (Target.reserved_at > since))))


def origin(scope):
    return my_team.digest((scope.configuration[0], scope.sprint_id))


def missing_deletions(context, scope, result, receipts):
    """Only ask for positive deletion evidence for missing IDs in verified issues."""
    ids = {item['issueId'] for item in result['verifiedIssues']}
    evidence = set(result['receiptDigests'])
    requested = {my_team.digest(receipt) for receipt in receipts if receipt not in evidence}
    since, missing = None, {}
    now = datetime.now(timezone.utc).timestamp()
    with db_engine.session_scope() as db:
        rows = db.execute(select(Target.issue_id, Target.pending, Target.confirmed)
                          .where(Target.partition == partition(context)))
        for issue_id, pending, confirmed in rows:
            if issue_id not in ids:
                continue
            unresolved = [item for item in pending
                          if scope.start.date().isoformat() <= item['date'] < scope.end.date().isoformat()]
            unresolved.extend(item for item in confirmed if item['expires'] > now and item['receipt'] in requested)
            for item in unresolved:
                if item['identity'] not in evidence:
                    missing.setdefault(issue_id, set()).add(item['identity'])
                    since = item['since'] if since is None else min(since, item['since'])
    return since, missing


def _departed(item, issue_id, departed, scope):
    return issue_id in departed and scope is not None and item.get('origin') == origin(scope)


def accepted_receipts(context, session, observed, digests, receipts, *, departed=(), scope=None):
    """A later correction may change the tuple, but never substitutes another log ID."""
    evidence = set(digests)
    missing = {my_team.digest(receipt) for receipt in receipts if receipt not in evidence}
    if not missing:
        return True
    now = datetime.now(timezone.utc).timestamp()
    rows = session.execute(select(Target.issue_id, Target.pending, Target.confirmed)
                           .where(Target.partition == partition(context)))
    for issue_id, pending, confirmed in rows:
        for item in pending + confirmed:
            if item.get('expires', now + 1) <= now:
                continue
            if ((issue_id in observed and item['identity'] in evidence)
                    or _departed(item, issue_id, departed, scope)):
                missing.discard(item['receipt'])
    return not missing


def confirm(context, targets, receipt_digests, *, session, eligible=True, scope=None, departed=()):
    """Compare revisions for this scan's issue set under the snapshot publication lock."""
    observed = set(receipt_digests)
    receipt_hashes = {my_team.digest(value) for value in observed}
    viewer = partition(context)
    now = datetime.now(timezone.utc)
    since = now - timedelta(minutes=1)
    rows = session.scalars(select(Target).where(Target.partition == viewer)
                           .order_by(Target.issue_id).with_for_update())
    remaining = {}
    for row in rows:
        if row.issue_id not in targets and row.issue_id not in departed:
            continue
        if ((row.issue_id in targets and targets[row.issue_id] != row.revision)
                or (row.reserved_at and row.reserved_at > since)):
            return False
        # Publication and receipt retirement share one transaction. A lost
        # response can be replayed only against the same freshly observed ID.
        replay = [entry for entry in row.confirmed if entry['expires'] > now.timestamp()]
        keep = []
        if eligible and row.pending:
            for entry in row.pending:
                if scope and not scope.start.date().isoformat() <= entry['date'] < scope.end.date().isoformat():
                    keep.append(entry)
                elif row.issue_id in departed and not _departed(entry, row.issue_id, departed, scope):
                    keep.append(entry)
                elif row.issue_id not in departed and entry['receipt'] not in receipt_hashes and entry['identity'] not in observed:
                    return False
                else:
                    replay.append({'receipt': entry['receipt'], 'identity': entry['identity'],
                                   'origin': entry.get('origin'), 'since': entry['since'],
                                   'expires': (now + REPLAY_WINDOW).timestamp()})
        remaining[row] = (keep if eligible else row.pending, replay[-REPLAY_LIMIT:])
    for row, (pending, confirmed) in remaining.items():
        row.pending, row.confirmed = pending, confirmed
    return True
