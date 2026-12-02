import unittest

from backend.services.alert_epics import build_alert_epic_payloads


class AlertEpicIdentityTests(unittest.TestCase):
    def test_alert_epic_assignee_retains_account_id_and_display_name(self):
        payload = build_alert_epic_payloads([{
            'key': 'DEMO-1',
            'fields': {
                'summary': 'Synthetic epic',
                'assignee': {'accountId': 'account-owner', 'displayName': 'Same Name'},
            },
        }], None, None, build_team_value=lambda value: value, extract_team_name=lambda value: '')

        self.assertEqual(payload[0]['assignee'], {
            'accountId': 'account-owner', 'displayName': 'Same Name',
        })

    def test_alert_epic_carries_components_and_allocation_only_when_the_field_is_requested(self):
        issue = {'key': 'DEMO-2', 'fields': {
            'summary': 'Synthetic initiative', 'components': [{'name': 'Alpha'}, {}],
            'customfield_90001': {'value': 'Run'}}}
        kwargs = dict(build_team_value=lambda value: value, extract_team_name=lambda value: '')

        plain = build_alert_epic_payloads([issue], None, None, **kwargs)[0]
        delivery = build_alert_epic_payloads(
            [issue], None, None, allocation_field_id='customfield_90001',
            allocation_value=lambda raw: raw.get('value'), **kwargs)[0]

        self.assertNotIn('components', plain)
        self.assertNotIn('allocation', plain)
        self.assertEqual(delivery['components'], ['Alpha'])
        self.assertEqual(delivery['allocation'], 'Run')


if __name__ == '__main__':
    unittest.main()
