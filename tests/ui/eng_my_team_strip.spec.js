// #311 Task 3: the My Team Team strip. The roster of the selected Team's capacity ticket for the header Sprint: the ticket link
// and Sprint, the lead (48px avatar), the delivery owner (34px) and a stack of five member avatars plus "+N" and "N other
// members"; typed roster states; the duplicate-ticket pick; block states. Synthetic data only; element screenshots go to the
// gitignored tmp/my-team-3/ and are compared by eye against tmp/my-team-mock/screenshots/strip-*.png.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, teamsBody, rosterBody, rosterPerson, rosterMembers, installMyTeamFixture, engMode, myTeamCalls, settle, GROUPS } = require('./my_team_fixture');

const shotDir = path.join(__dirname, '..', '..', 'tmp', 'my-team-3');
const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const view = (page) => page.getByRole('region', { name: 'My Team' });
const strip = (page) => view(page).locator('.my-team-strip');
const selectionLabel = (page) => page.locator('.view-selector .team-dropdown-selection-label');
const refreshButton = (page) => page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' });
const held = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };
const ok = (over = {}) => ({ status: 200, body: rosterBody(over) });
const ID_BOUND = ['/api/tasks-with-team-name', '/api/eng/story-readiness'];
const idBoundCalls = (calls) => calls.filter((call) => ID_BOUND.includes(call.path) || call.path.includes('/planned'));

async function openMyTeam(page, options = {}) {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, ...options });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true');
    return calls;
}

async function pickSprint(page, name) {
    await page.locator('.view-selector .sprint-selector-control .sprint-dropdown-toggle').click();
    await page.locator('.view-selector .sprint-selector-control .sprint-dropdown-option', { hasText: name }).click();
}

// Element-level geometry of every person chip: the avatar box, the name and the role label boxes, and whether the text of
// each is clipped (scrollWidth past clientWidth), plus the members text and the row's own overflow.
const stripFrame = (page) => page.evaluate(() => {
    const tenth = (value) => Math.round(value * 10) / 10;
    const box = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return { left: tenth(r.left), right: tenth(r.right), top: tenth(r.top), bottom: tenth(r.bottom), width: tenth(r.width), height: tenth(r.height) }; };
    const clipped = (node) => Boolean(node) && node.scrollWidth > node.clientWidth + 1;
    const row = document.querySelector('.my-team-strip-people');
    return {
        people: [...document.querySelectorAll('.my-team-strip .my-team-person')].map((node) => ({
            lead: node.classList.contains('my-team-person--lead'),
            box: box(node),
            avatar: box(node.querySelector(':scope > .my-team-avatar')),
            name: box(node.querySelector('.my-team-person-name')), nameText: node.querySelector('.my-team-person-name')?.textContent, nameClipped: clipped(node.querySelector('.my-team-person-name')),
            role: box(node.querySelector('.my-team-role-label')), roleText: node.querySelector('.my-team-role-label')?.textContent, roleClipped: clipped(node.querySelector('.my-team-role-label')),
        })),
        stack: [...document.querySelectorAll('.my-team-strip .my-team-avatar-stack > *')].map((node) => ({ ...box(node), title: node.getAttribute('title'), text: node.textContent, more: node.classList.contains('my-team-more-chip') })),
        members: box(document.querySelector('.my-team-strip-members')), membersClipped: clipped(document.querySelector('.my-team-strip-members')),
        rowOverflow: row ? row.scrollWidth > row.clientWidth + 1 : null,
        row: box(row),
    };
});

function expectPeopleAligned(frame) {
    for (const person of frame.people) {
        expect(person.name, `${person.nameText}: name box`).not.toBeNull();
        expect(person.role, `${person.nameText}: role label box`).not.toBeNull();
        expect(Math.abs(person.name.left - person.role.left), `${person.nameText}: name and role label share a left edge`).toBeLessThanOrEqual(0.5);
        expect(person.role.top, `${person.nameText}: the role label sits under the name`).toBeGreaterThanOrEqual(person.name.bottom - 1);
        expect(person.roleClipped, `${person.roleText}: role label unclipped`).toBe(false);
        const textMid = (person.name.top + person.role.bottom) / 2;
        const avatarMid = (person.avatar.top + person.avatar.bottom) / 2;
        expect(Math.abs(textMid - avatarMid), `${person.nameText}: text block centred on the avatar`).toBeLessThanOrEqual(2);
        expect(person.name.left, `${person.nameText}: text after the avatar`).toBeGreaterThanOrEqual(person.avatar.right);
        expect(person.name.right, `${person.nameText}: name inside its chip`).toBeLessThanOrEqual(person.box.right + 0.5);
    }
    const chips = [...frame.people].sort((a, b) => a.box.left - b.box.left);
    for (let index = 1; index < chips.length; index += 1) {
        if (Math.abs(chips[index].box.top - chips[index - 1].box.top) < 4) expect(chips[index].box.left, 'chips do not overlap').toBeGreaterThanOrEqual(chips[index - 1].box.right);
    }
    expect(frame.rowOverflow, 'the strip row does not overflow').toBe(false);
}

test('strip: the lead avatar is 48px against the 34px delivery owner, a stack of five plus "+N", "N other members", the ticket link and the Sprint', async ({ page }) => {
    const watchers = rosterMembers(13);
    const calls = await openMyTeam(page, { roster: () => ok({ watchers, watcherCount: 13 }) });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('13 other members');
    const link = strip(page).locator('.my-team-ticket-link');
    await expect(link).toHaveText('Ticket ↗');
    await expect(link).toHaveAttribute('href', 'https://jira.example/browse/TKT-101');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveClass(/(^|\s)alert-action(\s|$)/);
    await expect(strip(page).locator('.my-team-strip-period')).toHaveText('· 2026Q4');
    await settle(page);
    const frame = await stripFrame(page);
    expect(frame.people.map((person) => [person.nameText, person.roleText, person.lead])).toEqual([['Person A', 'Lead', true], ['Person B', 'Delivery owner', false]]);
    expect([frame.people[0].avatar.width, frame.people[0].avatar.height]).toEqual([48, 48]);
    expect([frame.people[1].avatar.width, frame.people[1].avatar.height]).toEqual([34, 34]);
    expect(frame.people.every((person) => !person.nameClipped)).toBe(true);
    expectPeopleAligned(frame);
    // Five 30px member avatars with the member's name as the hover title, then the "+8" chip naming the rest.
    expect(frame.stack.map((item) => item.title)).toEqual(['Person C', 'Person D', 'Person E', 'Person F', 'Person G', 'Person H, Person I, Person J, Person K, Person L, Person M, Person N, Person O']);
    expect(frame.stack.map((item) => [item.width, item.height])).toEqual(Array(6).fill([30, 30]));
    expect(frame.stack.at(-1)).toMatchObject({ more: true, text: '+8' });
    for (let index = 1; index < frame.stack.length; index += 1) expect(frame.stack[index].left, 'the stack overlaps left to right').toBeLessThan(frame.stack[index - 1].right);
    expect(frame.membersClipped).toBe(false);
    expect(frame.members.left).toBeGreaterThan(frame.stack.at(-1).right);
    // No strip switcher: the header picker is the only Team control.
    await expect(strip(page).locator('select, [role="radio"], [role="listbox"], .team-dropdown-toggle, .sprint-dropdown')).toHaveCount(0);
    const roster = myTeamCalls(calls, 'roster');
    expect(roster).toHaveLength(1);
    expect(roster[0].params).toEqual({ group: 'grp-a', sprint: '2026Q4', team: 'team-a2' });
    expect(calls.indexOf(roster[0])).toBeGreaterThan(calls.indexOf(myTeamCalls(calls, 'teams')[0]));
    await strip(page).screenshot({ path: path.join(shotDir, 'strip-current.png') });
    await view(page).screenshot({ path: path.join(shotDir, 'page-current-sprint.png') });
});

test('strip: the viewer is listed first in the stack', async ({ page }) => {
    const watchers = [...rosterMembers(4), rosterPerson('viewer', 'Zara Viewer')];
    await openMyTeam(page, { roster: () => ok({ watchers }) });
    await expect(strip(page).locator('.my-team-avatar-stack > *').first()).toHaveAttribute('title', 'Zara Viewer');
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('5 other members');
    await expect(strip(page).locator('.my-team-more-chip')).toHaveCount(0);
});

test('strip: settled hover underlines the ticket link; the "+N" chip and the avatars stay passive and carry name titles', async ({ page }) => {
    await openMyTeam(page, { roster: () => ok({ watchers: rosterMembers(9) }) });
    const link = strip(page).locator('.my-team-ticket-link');
    await expect(link).toBeVisible();
    const look = (locator) => locator.evaluate((node) => { const style = getComputedStyle(node); return { decoration: style.textDecorationLine, background: style.backgroundColor, border: style.borderTopColor, shadow: style.boxShadow, cursor: style.cursor, width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height }; });
    const before = await look(link);
    expect(before.decoration).toBe('none');
    await link.hover();
    await settle(page);
    const after = await look(link);
    expect(after.decoration).toBe('underline');
    expect([after.width, after.height]).toEqual([before.width, before.height]);
    for (const locator of [strip(page).locator('.my-team-more-chip'), strip(page).locator('.my-team-avatar-stack > .my-team-avatar').first(), strip(page).locator('.my-team-person--lead .my-team-avatar')]) {
        const rest = await look(locator);
        await locator.hover();
        await settle(page);
        expect(await look(locator), 'passive: hover changes nothing').toEqual(rest);
        expect(rest.cursor).not.toBe('pointer');
        expect(await locator.getAttribute('title')).toBeTruthy();
    }
    await expect(strip(page).locator('.my-team-more-chip')).toHaveAttribute('title', 'Person H, Person I, Person J, Person K');
});

test('strip: long names ellipsize inside their chip with the full name as the title, and labels stay aligned at laptop width', async ({ page }) => {
    const lead = rosterPerson('a', 'Person A with a remarkably long display name for the platform services Team');
    const owner = rosterPerson('b', 'Person B with another very long display name across regions');
    await openMyTeam(page, { viewport: { width: 1060, height: 900 }, roster: () => ok({ lead, deliveryOwner: owner, watchers: rosterMembers(7) }) });
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('7 other members');
    await settle(page);
    const frame = await stripFrame(page);
    expectPeopleAligned(frame);
    expect(frame.people.every((person) => person.nameClipped), 'the long names ellipsize').toBe(true);
    await expect(strip(page).locator('.my-team-person-name').first()).toHaveAttribute('title', lead.displayName);
    expect(frame.membersClipped).toBe(false);
    expectHeadAtRowEnd(await headFrame(page));
    await strip(page).screenshot({ path: path.join(shotDir, 'strip-long-names.png') });
});

// 2026-12-11 operator fix: the ticket link and the Sprint ("Ticket ↗ · <Sprint>", `my-team-strip-head`) no longer take a row
// of their own above the people; they close the people row at its right end, so the strip keeps one row's height from the
// loading skeleton on and nothing below it jumps when the roster arrives, is held after a failed refresh, or reads as unset.
const headFrame = (page) => page.evaluate(() => {
    const tenth = (value) => Math.round(value * 10) / 10;
    const box = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return { left: tenth(r.left), right: tenth(r.right), top: tenth(r.top), bottom: tenth(r.bottom), width: tenth(r.width), height: tenth(r.height) }; };
    const stripNode = document.querySelector('.my-team-strip');
    const head = document.querySelector('.my-team-strip-head');
    const row = document.querySelector('.my-team-strip-people');
    const stripRight = stripNode.getBoundingClientRect().right;
    const parts = head ? [...head.children] : [];
    return {
        strip: box(stripNode), head: box(head), row: box(row), others: box(document.querySelector('.my-team-strip-others')),
        headInRow: Boolean(row && head && row.contains(head)),
        parts: parts.map((node) => node.textContent),
        clipped: parts.filter((node) => node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > stripRight + 0.5).map((node) => node.textContent),
        rowOverflow: row ? row.scrollWidth > row.clientWidth + 1 : null,
    };
});

function expectHeadAtRowEnd(frame) {
    expect(frame.headInRow, 'the ticket link and Sprint share the people row').toBe(true);
    expect(Math.abs(frame.head.right - frame.strip.right), 'the head closes the row at the strip\'s right edge').toBeLessThanOrEqual(0.5);
    expect(Math.abs((frame.head.top + frame.head.bottom) / 2 - (frame.row.top + frame.row.bottom) / 2), 'the head is centred in the row').toBeLessThanOrEqual(1);
    expect(frame.row.top, 'no row above the people').toBeLessThanOrEqual(frame.strip.top + 0.5);
    if (frame.others) expect(frame.head.left, 'the head stays clear of the members').toBeGreaterThanOrEqual(frame.others.right);
    expect(frame.clipped, 'no head label is clipped').toEqual([]);
    expect(frame.rowOverflow, 'the row does not overflow').toBe(false);
}

test('strip: the ticket link and Sprint close the people row at its right edge, unclipped, with the settled link hover', async ({ page }) => {
    await openMyTeam(page, { roster: () => ok({ watchers: rosterMembers(13), watcherCount: 13 }) });
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('13 other members');
    await settle(page);
    const frame = await headFrame(page);
    expect(frame.parts).toEqual(['Ticket ↗', '· 2026Q4']);
    expectHeadAtRowEnd(frame);
    expect(frame.row.height, 'one row: the 48px lead chip sets the strip height').toBe(48);
    expect(frame.strip.height).toBe(48);
    const link = strip(page).locator('.my-team-ticket-link');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toHaveAttribute('aria-label', 'Open the capacity ticket in Jira');
    await link.hover();
    await settle(page);
    expect(await link.evaluate((node) => getComputedStyle(node).textDecorationLine)).toBe('underline');
    expect(await headFrame(page), 'hover moves nothing').toEqual(frame);
});

test('strip: the strip height and the capacity block top hold across loading, settled, held and unset', async ({ page }) => {
    const gate = held();
    let answer = 'ok';
    await openMyTeam(page, {
        roster: async () => {
            await gate.promise;
            if (answer === 'fail') return { status: 502, body: { error: 'jira_my_team_failed', status: 'error' } };
            if (answer === 'unset') return ok({ rosterStatus: 'empty', lead: null, deliveryOwner: null, watchers: [], watcherCount: 0 });
            return ok();
        },
    });
    const capacity = view(page).locator('.my-team-capacity');
    const measure = async () => {
        await settle(page);
        const stripBox = await strip(page).boundingBox();
        const capacityBox = await capacity.boundingBox();
        return { stripTop: stripBox.y, stripHeight: stripBox.height, capacityTop: capacityBox.y };
    };
    await expect(view(page).getByLabel('Loading Team')).toBeVisible();
    await expect(capacity).toBeVisible();
    const loading = await measure();
    gate.release();
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    const settled = await measure();
    const settledHead = await headFrame(page);
    expectHeadAtRowEnd(settledHead);
    expect(settled, 'the roster arriving moves nothing').toEqual(loading);
    answer = 'fail';
    await refreshButton(page).click();
    await expect(strip(page).locator('.my-team-strip-note')).toHaveText(/^Last updated \d{2}:\d{2}$/);
    expect(await measure(), 'the held strip moves nothing').toEqual(settled);
    const heldHead = await headFrame(page);
    expectHeadAtRowEnd(heldHead);
    expect(heldHead.parts.slice(0, 2)).toEqual(['Ticket ↗', '· 2026Q4']);
    await strip(page).screenshot({ path: path.join(shotDir, 'strip-held-head-row.png') });
    answer = 'unset';
    await strip(page).getByRole('button', { name: 'Retry' }).click();
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('Members not set yet');
    await expect(strip(page).locator('.my-team-person-name')).toHaveText(['Not set', 'Not set']);
    expect(await measure(), 'the unset roster moves nothing').toEqual(settled);
    const unsetHead = await headFrame(page);
    expectHeadAtRowEnd(unsetHead);
    expect(unsetHead.head, 'the head keeps its slot').toEqual(settledHead.head);
    await strip(page).screenshot({ path: path.join(shotDir, 'strip-unset-head-row.png') });
});

test('strip: "Not set" for a missing lead and delivery owner, with the ticket link kept, and "Members not set yet" for an empty readable list', async ({ page }) => {
    await openMyTeam(page, { roster: () => ok({ rosterStatus: 'empty', lead: null, deliveryOwner: null, watchers: [], watcherCount: 0 }) });
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('Members not set yet');
    await expect(strip(page).locator('.my-team-person-name')).toHaveText(['Not set', 'Not set']);
    await expect(strip(page).locator('.my-team-role-label')).toHaveText(['Lead', 'Delivery owner']);
    await expect(strip(page).locator('.my-team-ticket-link')).toBeVisible();
    await expect(strip(page).locator('.my-team-avatar-stack')).toHaveCount(0);
    await settle(page);
    expectPeopleAligned(await stripFrame(page));
    await strip(page).screenshot({ path: path.join(shotDir, 'strip-empty-roster.png') });
});

test('strip: a readable empty list keeps the lead and delivery owner rows', async ({ page }) => {
    await openMyTeam(page, { roster: () => ok({ rosterStatus: 'empty', watchers: [], watcherCount: 0 }) });
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('Members not set yet');
    await expect(strip(page).locator('.my-team-person-name')).toHaveText(['Person A', 'Person B']);
});

test('strip: a restricted watcher list says "Roster unavailable" and keeps the lead and delivery owner', async ({ page }) => {
    await openMyTeam(page, { roster: () => ok({ rosterStatus: 'restricted', watchers: [], watcherCount: 6 }) });
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('Roster unavailable');
    await expect(strip(page).locator('.my-team-person-name')).toHaveText(['Person A', 'Person B']);
    await expect(strip(page)).not.toContainText('Members not set yet');
    await settle(page);
    await strip(page).screenshot({ path: path.join(shotDir, 'strip-restricted-roster.png') });
});

test('strip: a partial roster says "Showing N of M members" and never reads as complete', async ({ page }) => {
    await openMyTeam(page, { roster: () => ok({ rosterStatus: 'partial', watchers: rosterMembers(3), watcherCount: 8 }) });
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('Showing 3 of 8 members');
    await expect(strip(page).locator('.my-team-avatar-stack > .my-team-avatar')).toHaveCount(3);
    await expect(strip(page)).not.toContainText('other members');
});

test('strip: candidates_unavailable re-reads teams once and then roster; a second one shows Retry, which reads both again', async ({ page }) => {
    let rosterCount = 0;
    const calls = await openMyTeam(page, {
        roster: () => { rosterCount += 1; return rosterCount <= 2 ? ok({ rosterStatus: 'candidates_unavailable', candidatesReason: 'evicted' }) : ok(); },
    });
    await expect(view(page)).toContainText('Roster unavailable');
    const retry = strip(page).getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    await page.waitForTimeout(400);
    const teams = myTeamCalls(calls, 'teams');
    expect(teams, 'one teams re-read').toHaveLength(2);
    expect(teams[1].params.refresh, 'the recovery read is an ordinary read').toBeUndefined();
    expect(myTeamCalls(calls, 'roster')).toHaveLength(2);
    expect(calls.indexOf(myTeamCalls(calls, 'roster')[1])).toBeGreaterThan(calls.indexOf(teams[1]));
    await settle(page);
    await strip(page).screenshot({ path: path.join(shotDir, 'strip-candidates-unavailable.png') });
    await retry.click();
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    expect(myTeamCalls(calls, 'teams')).toHaveLength(3);
    expect(myTeamCalls(calls, 'roster')).toHaveLength(3);
});

test('strip: "Roles may be incomplete" shows with Retry above a rendered strip', async ({ page }) => {
    await openMyTeam(page, { teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, status: 'partial', rolesComplete: false, rolesReason: 'incomplete' }) }) });
    await expect(view(page)).toContainText('Roles may be incomplete');
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    await expect(view(page).getByRole('button', { name: 'Retry' })).toHaveCount(1);
    // Task 4's capacity block below the strip reuses `my-team-message` for its own states; this is the roles line.
    const message = await view(page).locator('.my-team-message').filter({ hasText: 'Roles may be incomplete' }).boundingBox();
    const stripBox = await strip(page).boundingBox();
    expect(message.y + message.height).toBeLessThanOrEqual(stripBox.y);
});

test('strip: a Sprint change keeps the selected Team and shows the previous Sprint\'s roster as Jira lists it, with no history label', async ({ page }) => {
    const calls = await openMyTeam(page);
    await expect(strip(page).locator('.my-team-strip-period')).toHaveText('· 2026Q4');
    await pickSprint(page, '2026Q3');
    await expect(strip(page).locator('.my-team-strip-period')).toHaveText('· 2026Q3');
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    await expect(strip(page)).not.toContainText(/history|as of|previous|past|was/i);
    const roster = myTeamCalls(calls, 'roster');
    expect(roster.at(-1).params).toEqual({ group: 'grp-a', sprint: '2026Q3', team: 'team-a2' });
    expect(myTeamCalls(calls, 'teams').at(-1).params).toEqual({ group: 'grp-a', sprint: '2026Q3' });
});

test('strip: a Sprint with no ticket for the Team says "No capacity ticket for <Sprint>" with the searched summary, and no ticket link', async ({ page }) => {
    await openMyTeam(page, { roster: (url) => (url.searchParams.get('sprint') === '2026Q3' ? ok({ rosterStatus: 'missing_ticket', sprint: '2026Q3' }) : ok()) });
    await expect(strip(page).locator('.my-team-ticket-link')).toBeVisible();
    await pickSprint(page, '2026Q3');
    await expect(strip(page)).toContainText('No capacity ticket for 2026Q3');
    await expect(strip(page)).toContainText('Expected summary “Team info 2026Q3 - Team Alpha”.');
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect(strip(page).locator('.my-team-ticket-link')).toHaveCount(0);
    await expect(strip(page).locator('.my-team-person')).toHaveCount(0);
    await settle(page);
    await strip(page).screenshot({ path: path.join(shotDir, 'strip-no-ticket.png') });
});

// 2026-12-11: no name-keyed exception. A failed or validated-empty catalog has no current Sprint: nothing My Team-specific loads.
for (const [title, options] of [['a validated-empty catalog', { sprints: [] }], ['a failed catalog', { sprintsStatus: 500 }]]) {
    test(`strip: with ${title}, My Team shows the catalog-blocked state and sends no teams, roster or id-bound read`, async ({ page }) => {
        const calls = await installMyTeamFixture(page, { ...options, prefs: { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false } });
        await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('region', { name: 'My Team' })).toContainText('Sprint catalog unavailable', { timeout: 15000 });
        await expect(page.getByRole('region', { name: 'My Team' }).getByRole('button', { name: 'Retry' })).toBeVisible();
        await expect(strip(page)).toHaveCount(0);
        await expect(selectionLabel(page), 'the picker is not stuck on Loading').toHaveText('Team');
        await page.waitForTimeout(500);
        expect(myTeamCalls(calls)).toEqual([]);
        expect(idBoundCalls(calls)).toEqual([]);
    });
}

test('strip: the duplicate state lists the server\'s candidates; the pick is sent as ticket=, kept for the session, and cleared when the server refuses it', async ({ page }) => {
    let refuse = false;
    const candidates = [{ ticketKey: 'TKT-101', capacity: 10 }, { ticketKey: 'TKT-187', capacity: null }];
    const calls = await openMyTeam(page, {
        roster: (url) => {
            const ticket = url.searchParams.get('ticket');
            if (!ticket) return ok({ rosterStatus: 'duplicate', candidates });
            if (refuse) return { status: 400, body: { error: 'invalid_input', status: 'error', message: 'The ticket is not one of this Team\'s candidates.' } };
            return ok({ ticketKey: ticket, candidates, watchers: rosterMembers(2) });
        },
    });
    const duplicate = strip(page).locator('.my-team-duplicate-select');
    await expect(duplicate).toContainText('2 capacity tickets match Team Alpha for 2026Q4. Choose the one to use for this session.');
    await expect(strip(page).locator('.my-team-person')).toHaveCount(0);
    await expect(strip(page).locator('.my-team-ticket-link')).toHaveCount(0);
    const toggle = duplicate.locator('.sprint-dropdown-toggle');
    await expect(toggle).toHaveText('Choose a ticket');
    await toggle.click();
    const options = duplicate.locator('.sprint-dropdown-option');
    await expect(options).toHaveText(['TKT-101', 'TKT-187']);
    await settle(page);
    const panel = await duplicate.locator('.sprint-dropdown-panel').boundingBox();
    const stripBox = await strip(page).boundingBox();
    await page.screenshot({ path: path.join(shotDir, 'strip-duplicate.png'), clip: { x: stripBox.x, y: stripBox.y, width: stripBox.width, height: Math.max(stripBox.height, panel.y + panel.height - stripBox.y + 8) } });
    await options.filter({ hasText: 'TKT-187' }).click();
    await expect(strip(page).locator('.my-team-ticket-link')).toHaveAttribute('href', 'https://jira.example/browse/TKT-187');
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('2 other members');
    await expect(toggle).toHaveText('TKT-187');
    expect(myTeamCalls(calls, 'roster').at(-1).params).toEqual({ group: 'grp-a', sprint: '2026Q4', team: 'team-a2', ticket: 'TKT-187' });
    // Session-only: leaving My Team and coming back sends the same pick.
    await engMode(page, 'Catch Up').click();
    await engMode(page, 'My Team').click();
    await expect.poll(() => myTeamCalls(calls, 'roster').length).toBeGreaterThanOrEqual(3);
    expect(myTeamCalls(calls, 'roster').at(-1).params.ticket).toBe('TKT-187');
    await expect(strip(page).locator('.my-team-ticket-link')).toHaveAttribute('href', 'https://jira.example/browse/TKT-187');
    // A pick the candidate set no longer holds: the server's 400 clears it, the duplicate state shows again and teams is re-read.
    refuse = true;
    const teamsBefore = myTeamCalls(calls, 'teams').length;
    await refreshButton(page).click();
    await expect(toggle).toHaveText('Choose a ticket');
    await expect(strip(page).locator('.my-team-person')).toHaveCount(0);
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(teamsBefore + 2);
    expect(myTeamCalls(calls, 'roster').at(-1).params.ticket).toBeUndefined();
    expect(localStorageHasTicket(await page.evaluate(() => JSON.stringify({ ...window.localStorage })))).toBe(false);
});

const localStorageHasTicket = (dump) => dump.includes('TKT-187');

test('strip: a late roster response for another Team is discarded', async ({ page }) => {
    const gate = held();
    await openMyTeam(page, {
        roster: async (url) => {
            if (url.searchParams.get('team') === 'team-a2') { await gate.promise; return ok({ lead: rosterPerson('alpha', 'Alpha Lead') }); }
            return ok({ lead: rosterPerson('beta', 'Beta Lead') });
        },
    });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await expect(strip(page).locator('.my-team-person-name').first()).toHaveText('Beta Lead');
    gate.release();
    await page.waitForTimeout(500);
    await expect(strip(page).locator('.my-team-person-name').first()).toHaveText('Beta Lead');
});

test('block states: the strip loads independently of the page states and hand-offs', async ({ page }) => {
    const gate = held();
    await openMyTeam(page, { roster: async () => { await gate.promise; return ok(); } });
    await expect(view(page).getByLabel('Loading Team')).toBeVisible();
    await expect(view(page).getByRole('link', { name: 'Open in Catch Up' }), 'the hand-off row does not wait for the roster').toBeVisible();
    await expect(view(page).getByLabel('Loading My Team')).toHaveCount(0);
    await settle(page);
    await view(page).screenshot({ path: path.join(shotDir, 'strip-loading.png') });
    gate.release();
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    await expect(view(page).getByLabel('Loading Team')).toHaveCount(0);
});

test('block states: a failed roster refresh keeps the held strip with "Last updated" and a Retry that re-reads only roster', async ({ page }) => {
    let fail = false;
    const calls = await openMyTeam(page, { roster: () => (fail ? { status: 502, body: { error: 'jira_my_team_failed', status: 'error' } } : ok()) });
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    fail = true;
    await refreshButton(page).click();
    await expect(strip(page).locator('.my-team-strip-note')).toHaveText(/^Last updated \d{2}:\d{2}$/);
    await expect(strip(page).locator('.my-team-person-name')).toHaveText(['Person A', 'Person B']);
    await expect(view(page).getByRole('link', { name: 'Open in Catch Up' }), 'the other blocks keep their data').toBeVisible();
    const teamsBefore = myTeamCalls(calls, 'teams').length;
    const rosterBefore = myTeamCalls(calls, 'roster').length;
    fail = false;
    await strip(page).getByRole('button', { name: 'Retry' }).click();
    await expect(strip(page).locator('.my-team-strip-note')).toHaveCount(0);
    expect(myTeamCalls(calls, 'roster')).toHaveLength(rosterBefore + 1);
    expect(myTeamCalls(calls, 'roster').at(-1).params.refresh).toBeUndefined();
    expect(myTeamCalls(calls, 'teams'), 'Retry re-reads only the strip').toHaveLength(teamsBefore);
});

test('block states: a roster 429 names the wait and offers Retry; a failure with no held data keeps the hand-offs', async ({ page }) => {
    let answer = { status: 429, body: { error: 'jira_rate_limited', status: 'error', retryAfterSeconds: 12 }, headers: { 'Retry-After': '12' } };
    await openMyTeam(page, { roster: () => answer });
    await expect(strip(page)).toContainText('Too many requests. Jira asks you to wait 12 s.');
    await expect(view(page).getByRole('link', { name: 'Open in Catch Up' })).toBeVisible();
    answer = { status: 502, body: { error: 'jira_my_team_failed', status: 'error' } };
    await strip(page).getByRole('button', { name: 'Retry' }).click();
    await expect(strip(page)).toContainText('The Team roster could not be read.');
    answer = ok();
    await strip(page).getByRole('button', { name: 'Retry' }).click();
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
});

test('block states: a same-scope Refresh keeps the scroll position and the focus and never flashes loading', async ({ page }) => {
    const calls = await openMyTeam(page);
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    await page.evaluate(() => {
        document.querySelector('.compact-sticky-header').parentElement.style.minHeight = '3000px';
        window.__stripLoadingSeen = false;
        new MutationObserver(() => { if (document.querySelector('[aria-label="Loading Team"], [aria-label="Loading My Team"]')) window.__stripLoadingSeen = true; })
            .observe(document.body, { childList: true, subtree: true });
    });
    await page.evaluate(() => window.scrollTo(0, 120));
    const link = strip(page).locator('.my-team-ticket-link');
    await link.focus();
    const scrollBefore = await page.evaluate(() => window.scrollY);
    const rosterBefore = myTeamCalls(calls, 'roster').length;
    await page.evaluate(() => document.querySelector('[aria-label="Refresh tasks and sprints from Jira"]').click());
    await expect.poll(() => myTeamCalls(calls, 'roster').length).toBe(rosterBefore + 1);
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls, 'roster').at(-1).params.refresh).toBe('true');
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
    expect(await link.evaluate((node) => node === document.activeElement), 'the ticket link keeps the focus').toBe(true);
    expect(await page.evaluate(() => window.__stripLoadingSeen), 'no loading flash').toBe(false);
});

test('strip: with the Sprint state unavailable the banner comes first and the strip still renders from the Sprint value', async ({ page }) => {
    await openMyTeam(page, { teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, sprintState: 'unavailable', sprintStateReason: 'catalog_pending', rolesComplete: false, status: 'partial' }) }) });
    await expect(view(page)).toContainText('Sprint state unavailable');
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    await settle(page);
    await view(page).screenshot({ path: path.join(shotDir, 'strip-sprint-state-unavailable.png') });
});

// Fix round 1 (review task-3-review.md).
const CONTEXT_UNSUPPORTED = { status: 503, body: { error: 'my_team_context_unsupported', status: 'error', message: 'My Team is not available for this sign-in.' } };
const teamsWithRow = (teamId, over, bodyOver = {}) => () => {
    const body = teamsBody({ teamIds: GROUPS[0].teamIds, ...bodyOver });
    body.teams = body.teams.map((team) => (team.catalogTeamId === teamId ? { ...team, ...over } : team));
    return { status: 200, body };
};

test('strip: a roster 503 my_team_context_unsupported shows the page-level sign-in state with no Retry and sends no further My Team request until the Sprint changes', async ({ page }) => {
    const calls = await openMyTeam(page, { roster: () => CONTEXT_UNSUPPORTED });
    await expect(view(page)).toContainText('My Team is not available for this sign-in');
    await expect(view(page).getByRole('button', { name: 'Sign in again' })).toBeVisible();
    await expect(view(page)).toContainText('If this persists, ask a tool administrator.');
    await expect(view(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await expect(strip(page)).toHaveCount(0);
    await expect(view(page)).not.toContainText('Roster unavailable');
    await page.waitForTimeout(300);
    const before = myTeamCalls(calls).length;
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    expect(myTeamCalls(calls, 'roster')).toHaveLength(1);
    await refreshButton(page).click();
    await page.waitForTimeout(600);
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await page.waitForTimeout(600);
    expect(myTeamCalls(calls), 'no further My Team request after the refusal (Refresh, Team switch)').toHaveLength(before);
    await expect(view(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await pickSprint(page, '2026Q3');
    await expect.poll(() => myTeamCalls(calls, 'teams').length, 'a Sprint change reads again').toBe(2);
});

test('strip: a Refresh while the selected Team has no readable row does not make the next Team pick bypass the cache', async ({ page }) => {
    const calls = await openMyTeam(page, { teams: teamsWithRow('team-a2', { state: 'incomplete' }) });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect(strip(page)).toContainText('Capacity ticket search incomplete');
    await page.waitForTimeout(300);
    expect(myTeamCalls(calls, 'roster')).toHaveLength(0);
    await refreshButton(page).click();
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(2);
    expect(myTeamCalls(calls, 'teams')[1].params.refresh).toBe('true');
    await page.waitForTimeout(300);
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await expect.poll(() => myTeamCalls(calls, 'roster').length).toBe(1);
    expect(myTeamCalls(calls, 'roster')[0].params, 'an ordinary Team switch never sends refresh=true').toEqual({ group: 'grp-a', sprint: '2026Q4', team: 'team-a1' });
});

test('strip: an incomplete-search row offers its own Retry when no page state above shows one', async ({ page }) => {
    const calls = await openMyTeam(page, { teams: teamsWithRow('team-a2', { state: 'incomplete' }, { sprintState: 'unavailable', sprintStateReason: 'catalog_pending', rolesComplete: false, status: 'partial' }) });
    await expect(view(page)).toContainText('Sprint state unavailable');
    await expect(strip(page)).toContainText('Capacity ticket search incomplete');
    await expect(strip(page)).not.toContainText('above');
    const retry = strip(page).getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    await page.waitForTimeout(300);
    const teamsBefore = myTeamCalls(calls, 'teams').length;
    await retry.click();
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(teamsBefore + 1);
    expect(myTeamCalls(calls, 'teams').at(-1).params.refresh).toBeUndefined();
});

test('strip: with "Roles may be incomplete" above, an incomplete-search row points at that Retry and adds none', async ({ page }) => {
    await openMyTeam(page, { teams: teamsWithRow('team-a2', { state: 'incomplete' }, { rolesComplete: false, rolesReason: 'incomplete', status: 'partial' }) });
    await expect(view(page)).toContainText('Roles may be incomplete');
    await expect(strip(page)).toContainText('Use Retry above to search again.');
    await expect(view(page).getByRole('button', { name: 'Retry' })).toHaveCount(1);
    await expect(strip(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

test('strip: a failed read for a new duplicate pick never shows the previous ticket\'s roster under the new key, and the pick can be changed again', async ({ page }) => {
    const candidates = [{ ticketKey: 'TKT-101', capacity: 10 }, { ticketKey: 'TKT-187', capacity: null }];
    await openMyTeam(page, {
        roster: (url) => {
            const ticket = url.searchParams.get('ticket');
            if (!ticket) return ok({ rosterStatus: 'duplicate', candidates });
            if (ticket === 'TKT-101') return { status: 502, body: { error: 'jira_my_team_failed', status: 'error' } };
            return ok({ ticketKey: ticket, candidates, watchers: rosterMembers(2) });
        },
    });
    const duplicate = strip(page).locator('.my-team-duplicate-select');
    const toggle = duplicate.locator('.sprint-dropdown-toggle');
    await toggle.click();
    await duplicate.locator('.sprint-dropdown-option', { hasText: 'TKT-187' }).click();
    await expect(strip(page).locator('.my-team-ticket-link')).toHaveAttribute('href', 'https://jira.example/browse/TKT-187');
    await toggle.click();
    await duplicate.locator('.sprint-dropdown-option', { hasText: 'TKT-101' }).click();
    await expect(toggle).toHaveText('TKT-101');
    await expect(strip(page)).toContainText('The Team roster could not be read.');
    await expect(strip(page).locator('.my-team-ticket-link'), 'no link to the previous ticket').toHaveCount(0);
    await expect(strip(page).locator('.my-team-person'), 'no roster of the previous ticket').toHaveCount(0);
    await expect(strip(page).locator('.my-team-strip-note')).toHaveCount(0);
    await toggle.click();
    await duplicate.locator('.sprint-dropdown-option', { hasText: 'TKT-187' }).click();
    await expect(strip(page).locator('.my-team-ticket-link')).toHaveAttribute('href', 'https://jira.example/browse/TKT-187');
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('2 other members');
});

test('strip: with no Jira URL configured the ticket is not a link (no href="#" new tab)', async ({ page }) => {
    await openMyTeam(page, { jiraUrl: '' });
    await expect(strip(page).locator('.my-team-strip-members')).toHaveText('3 other members');
    await expect(strip(page).locator('a')).toHaveCount(0);
    await expect(strip(page).locator('.my-team-strip-period')).toHaveText('2026Q4');
});

// Painted checks: decode an element screenshot in the page and read pixels (as in design_system_hover_helpers.js).
async function paintOf(page, locator) {
    const box = await locator.boundingBox();
    const png = await page.screenshot({ clip: box });
    return page.evaluate(async ({ data, width, height }) => {
        const img = new Image(); img.src = data; await img.decode();
        const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
        const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
        const scale = canvas.width / width;
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const at = (x, y) => { const i = (Math.round(y * scale) * canvas.width + Math.round(x * scale)) * 4; return [pixels[i], pixels[i + 1], pixels[i + 2]]; };
        const fill = at(width * 0.2, height * 0.5);
        let ink = 0;
        for (let y = Math.round(height * 0.3 * scale); y < height * 0.7 * scale; y += 1) {
            for (let x = Math.round(width * 0.3 * scale); x < width * 0.75 * scale; x += 1) {
                const i = (y * canvas.width + x) * 4;
                if ((fill[0] + fill[1] + fill[2]) - (pixels[i] + pixels[i + 1] + pixels[i + 2]) > 180) ink += 1;
            }
        }
        return { fill, ink };
    }, { data: `data:image/png;base64,${png.toString('base64')}`, width: box.width, height: box.height });
}
const rgbOf = (css) => css.match(/\d+/g).slice(0, 3).map(Number);

test('strip: painted — a stack avatar fills with its tint and paints its initials; the "+N" chip paints its count', async ({ page }) => {
    await openMyTeam(page, { roster: () => ok({ watchers: rosterMembers(13), watcherCount: 13 }) });
    await expect(strip(page).locator('.my-team-more-chip')).toHaveText('+8');
    await settle(page);
    for (const locator of [strip(page).locator('.my-team-avatar-stack > .my-team-avatar').first(), strip(page).locator('.my-team-person--lead > .my-team-avatar')]) {
        const expected = rgbOf(await locator.evaluate((node) => getComputedStyle(node).backgroundColor));
        expect(expected, 'a tinted fill, not the page background').not.toEqual(rgbOf(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)));
        const paint = await paintOf(page, locator);
        paint.fill.forEach((value, index) => expect(Math.abs(value - expected[index]), 'painted tint matches the avatar background').toBeLessThanOrEqual(3));
        expect(paint.ink, 'initials ink painted').toBeGreaterThan(8);
    }
    const chip = strip(page).locator('.my-team-more-chip');
    const chipFill = rgbOf(await chip.evaluate((node) => getComputedStyle(node).backgroundColor));
    const chipPaint = await paintOf(page, chip);
    chipPaint.fill.forEach((value, index) => expect(Math.abs(value - chipFill[index])).toBeLessThanOrEqual(3));
    expect(chipPaint.ink, '"+8" ink painted').toBeGreaterThan(8);
});
