"""Viewer isolation, live grant validation and write checkpoints on PostgreSQL."""

from dataclasses import replace

from backend.auth.jira_auth import AuthError
from backend.db import engine as db_engine, models
from backend.services import my_team, my_team_snapshot_store as store
from tests.test_my_team_roles import MyTeamRouteCase, VIEWER


class SnapshotStoreTests(MyTeamRouteCase):
    def test_token_rotation_keeps_digest_but_reconnect_does_not(self):
        original = store.identity(self.context)
        with db_engine.session_scope() as db:
            db.get(models.AuthConnection, self.context.auth_connection_id).token_version += 1
        self.assertEqual(store.identity(self.context), original)
        fresh = self.sign_in(VIEWER)
        self.assertEqual(fresh.auth_connection_id, self.context.auth_connection_id)
        self.assertNotEqual(store.identity(fresh), original)

    def test_revalidate_live_subject_and_disabled_status_even_with_warm_request(self):
        store.identity(self.context)
        with self.assertRaises(AuthError):
            store.identity(replace(self.context, atlassian_account_id='other'))
        with db_engine.session_scope() as db:
            db.get(models.User, self.context.user_id).status = 'disabled'
        with self.assertRaises(AuthError):
            store.identity(self.context)

    def test_revision_and_receipts_are_scoped_and_survive_snapshot_invalidation(self):
        viewer = store.partition(self.context)
        other = self.sign_in('acc-other')
        with db_engine.session_scope() as db:
            for key, partition, issue_id in [('mine', viewer, '101'), ('elsewhere', viewer, '102'),
                                             ('foreign', store.partition(other), '101')]:
                owner = self.context if partition == viewer else other
                db.add(store.Snapshot(key=key, partition=partition, connection_id=owner.auth_connection_id,
                                      known=[issue_id], snapshot={'verifiedIssues': [{'issueId': issue_id}]}))
        revision = store.reserve(self.context, '101')
        with self.assertRaises(my_team.MyTeamError):
            store.reserve(self.context, '101')
        with db_engine.session_scope() as db:
            self.assertIsNone(db.get(store.Snapshot, 'mine').snapshot)
            self.assertEqual(db.get(store.Snapshot, 'mine').known, ['101'])
            self.assertIsNotNone(db.get(store.Snapshot, 'elsewhere').snapshot)
            self.assertIsNotNone(db.get(store.Snapshot, 'foreign').snapshot)
            self.assertFalse(store.confirm(self.context, {'101': revision}, [], session=db))
        store.settle(self.context, '101', revision,
                     evidence={'date': '2026-10-12', 'receipt': my_team.digest('digest'), 'identity': 'id'})
        revisions = store.targets(self.context)
        self.assertEqual(revisions, {'101': revision + 1})
        self.assertEqual(store.targets(other), {})
        with db_engine.session_scope() as db:
            self.assertFalse(store.confirm(self.context, {'101': revision}, ['digest'], session=db))
            self.assertFalse(store.confirm(self.context, revisions, [], session=db))
            self.assertFalse(store.accepted_receipts(self.context, db, revisions, ['wrong'], ['digest']))
            self.assertFalse(store.accepted_receipts(other, db, revisions, ['id'], ['digest']))
            self.assertTrue(store.accepted_receipts(self.context, db, revisions, ['id'], ['digest']))
            self.assertTrue(store.confirm(self.context, revisions, ['id'], session=db))
        with db_engine.session_scope() as db:
            self.assertTrue(store.confirm(self.context, revisions, [], session=db))

    def test_confirmed_receipt_replay_is_bounded_and_requires_live_matching_evidence(self):
        viewer = store.partition(self.context)
        count = store.REPLAY_LIMIT + 1
        pending = [dict(date='2026-10-12', since=1, receipt=my_team.digest(str(i)), identity=f'id-{i}')
                   for i in range(count)]
        with db_engine.session_scope() as db:
            db.add(store.Target(partition=viewer, issue_id='123', revision=1, pending=pending))
        observed = {'123': 1}
        with db_engine.session_scope() as db:
            self.assertTrue(store.confirm(self.context, observed, [item['identity'] for item in pending], session=db))
        with db_engine.session_scope() as db:
            row = db.get(store.Target, (viewer, '123'))
            self.assertEqual(row.pending, [])
            self.assertEqual(len(row.confirmed), store.REPLAY_LIMIT)
            self.assertFalse(store.accepted_receipts(self.context, db, observed, ['id-0'], ['0']))
            self.assertFalse(store.accepted_receipts(self.context, db, observed, ['id-2'], ['1']))
            self.assertTrue(store.accepted_receipts(self.context, db, observed, ['id-1'], ['1']))
            row.confirmed = [dict(entry, expires=0) for entry in row.confirmed]
        with db_engine.session_scope() as db:
            self.assertFalse(store.accepted_receipts(self.context, db, observed, ['id-1'], ['1']))
            self.assertTrue(store.confirm(self.context, observed, [], session=db))
        with db_engine.session_scope() as db:
            self.assertEqual(db.get(store.Target, (viewer, '123')).confirmed, [])

    def test_ambiguous_dispatch_marks_only_its_own_issue_for_recheck(self):
        revision = store.reserve(self.context, '101')
        store.settle(self.context, '101', revision, uncertain=True)
        other = self.sign_in('acc-other')
        with db_engine.session_scope() as db:
            self.assertEqual(store.uncertain_targets(self.context, db), {'101'})
            self.assertEqual(store.uncertain_targets(other, db), set())
            self.assertTrue(store.confirm(self.context, store.targets(self.context, db), [], session=db))
