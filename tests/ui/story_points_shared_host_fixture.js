// #311 Task 6 review (C1, I1): the shared inline Story Points editor keeps its pre-#311 behaviour in every non-alert host
// (Catch Up card, Planning, Board). Synthetic Jira only: the first save meets a stale conflict (Jira now holds `after`), the
// second a definite rejection. Routes registered here take precedence over a spec's catch-all `**/api/**` handler.
const { expect } = require('@playwright/test');

async function stubStaleThenRejected(page, issueKey, { before, after, mappingRevision = 'synthetic' }) {
    const state = { jira: before, posts: [] };
    const fulfill = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route(new RegExp(`/api/issues/${issueKey}/editable-fields(\\?.*)?$`), (route) => fulfill(route, 200, {
        issueKey, field: 'storyPoints', editable: true, currentValue: state.jira, baseUpdated: `updated-${state.jira}`, mappingRevision, me: null,
    }));
    await page.route(new RegExp(`/api/issues/${issueKey}/field$`), (route) => {
        state.posts.push(route.request().postDataJSON());
        if (state.posts.length === 1) {
            state.jira = after;
            return fulfill(route, 409, { error: 'stale_issue', issueKey, field: 'storyPoints', currentValue: after, baseUpdated: `updated-${after}`, mappingRevision });
        }
        return fulfill(route, 409, { error: 'jira_field_rejected' });
    });
    return state;
}

// A stale 409 re-seeds the open editor with Jira's value (Enter is then `unchanged`: no overwrite), and blur after a rejected
// save closes the editor and drops the typed value, as before #311.
async function expectSharedHostStoryPoints(input, state, { after }) {
    await input.click();
    await expect(input).toBeEditable();
    await input.fill('5');
    await input.press('Enter');
    await expect.poll(() => state.posts.length).toBe(1);
    await expect(input, 'the conflict reload re-seeds the editor with Jira\'s value').toHaveValue(String(after));
    await expect(input).toBeEditable();
    await input.press('Enter');
    await input.page().waitForTimeout(300);
    expect(state.posts, 'an unchanged Enter after the reload never overwrites Jira').toHaveLength(1);

    await input.click();
    await expect(input).toBeEditable();
    await input.fill('9');
    await input.press('Enter');
    await expect.poll(() => state.posts.length).toBe(2);
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await input.evaluate((node) => node.blur());
    await expect(input, 'blur after an error closes the shared editor').not.toBeEditable();
    await expect(input).not.toHaveValue('9');
}

module.exports = { stubStaleThenRejected, expectSharedHostStoryPoints };
