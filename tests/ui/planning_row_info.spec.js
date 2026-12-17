const path = require('node:path');
const esbuild = require('esbuild');
const { test, expect } = require('@playwright/test');
const root = path.join(__dirname, '..', '..');
const SHOTS = path.join(root, 'tmp/planning-row-info');
let js, css;

// Synthetic data only. SYN-100 is a normal Epic, SYN-200 sums to 0 SP, SYN-300 still lacks Stories for seven Teams.
test.beforeAll(() => {
    js = esbuild.buildSync({ stdin: { resolveDir: root, loader: 'jsx', contents: `
        import * as React from 'react';
        import {createRoot} from 'react-dom/client';
        import PlanningReviewTable from './frontend/src/eng/PlanningReviewTable.jsx';
        import {resolveEntityNames} from './frontend/src/eng/engWorkModel.js';
        const story=(id,points,extra={})=>({id:String(id),key:'SYN-'+id,fields:{summary:'Synthetic child '+id,status:{name:'To Do'},priority:{name:'High'},customfield_10004:points,issuetype:{name:'Story'},...extra}});
        const stories=[story(1,1,{updated:'2026-03-05T12:00:00Z',subtaskSummary:{total:2,done:1,inProgress:1,waiting:0,percentComplete:50,statusCounts:{}}}),story(2,0),story(3,0)];
        const epic=(id,extra={})=>({id:String(id),key:'SYN-'+id,summary:'Synthetic parent '+id,status:'To Do',priority:{name:'High'},issuetype:{name:'Epic'},...extra});
        const teams=['A','B','C','D','E','F','G'].map(letter=>({id:'req-'+letter,team:{id:'team-uuid-'+letter,name:'Team '+letter},sprint:{id:'77',name:'Synthetic Sprint'}}));
        const epics=[
            {key:'SYN-100',epic:epic(100,{updated:'2026-03-04T12:00:00Z'}),tasks:[stories[0],stories[1]],requirements:[]},
            {key:'SYN-200',epic:epic(200),tasks:[stories[2]],requirements:[]},
            {key:'SYN-300',epic:epic(300,{updated:'2026-03-03T12:00:00Z'}),tasks:[],requirements:teams},
        ];
        if(window.delivery) {
            const parent = epics[2].epic;
            parent.priority = {name:'Major',id:'72'};
            parent.components = ['Platform', 'Growth', 'Other'];
            parent.componentIdsByName = {Platform:'53',Growth:'54',Other:'55'};
            teams.forEach(team => { team.epic = parent; });
        }
        const out=(key,n)=>Array.from({length:n},(_,i)=>({key:'SYN-'+(key+i),category:'dependency',direction:'outward'}));
        const dependencies={'SYN-1':[...out(11,7),{key:'SYN-20',category:'dependency',direction:'inward'},{key:'SYN-4',category:'block',prereqKey:'SYN-4',dependentKey:'SYN-1'},{key:'SYN-31',category:'block',prereqKey:'SYN-1',dependentKey:'SYN-31'}]};
        const review={contextKey:'initial-namespace',groupId:'synthetic',sprintId:'101',columns:[],cells:{},layouts:{},capabilities:{canRead:true,canSave:true},schemaRevision:1,isRowReadable:()=>true,changeSchema:()=>true,discard:()=>true};
        function App(){
            const[editing,setEditing]=React.useState('');
            React.useEffect(()=>{window.editSummary=setEditing;},[]);
            const renderFieldEditor=({row,field,value})=>field==='summary'&&editing===row.key?<span className="issue-summary-editor-inline"><textarea className="issue-summary-editor-input" defaultValue={value}/></span>:null;
            return <PlanningReviewTable departmentComponents={window.delivery} workContext={{id:'config',revision:4,quarter:'2027Q1'}}
                entityNames={window.delivery ? resolveEntityNames('rnd_2027',{planning:{name:'Epic',id:'10300'}}) : window.configuredTypeId ? {...resolveEntityNames(null),childTypeId:window.configuredTypeId} : null} epicGroups={epics} visibleTasks={stories} review={review} jiraUrl="https://jira.synthetic.invalid" renderFieldEditor={renderFieldEditor}
                rowDetailsContext={{dependencyData:dependencies,dependencyIncomplete:window.incomplete}}/>;
        }
        createRoot(document.getElementById('root')).render(<App/>);
    ` }, bundle: true, write: false, format: 'iife', define: { 'process.env.NODE_ENV': '"test"' } }).outputFiles[0].text;
    css = esbuild.buildSync({ entryPoints: [path.join(root, 'frontend/src/styles/dashboard.css')], bundle: true, write: false }).outputFiles[0].text;
});

// `backend(pathname, searchParams)` answers the app's own API reads with { status, json }; the default answers 404.
async function install(page, { delivery = null, incomplete = false, configuredTypeId = '', backend = () => ({ status: 404, json: {} }) } = {}) {
    const requests = [];
    page.on('pageerror', error => { throw error; });
    await page.route('https://rowinfo.synthetic.invalid/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<style>${css} *,*::before,*::after{animation:none!important;transition:none!important}</style><div id="root"></div>` });
        requests.push(url.pathname + url.search);
        return route.fulfill(backend(url.pathname, url.searchParams));
    });
    await page.goto('https://rowinfo.synthetic.invalid/');
    await page.evaluate(([value, typeId, components]) => { window.incomplete = value; window.configuredTypeId = typeId; window.delivery = components; }, [incomplete, configuredTypeId, delivery]);
    await page.addScriptTag({ content: js });
    await expect(page.locator('.planning-review-table tbody tr').first()).toBeVisible();
    return requests;
}

const rowOf = (page, key) => page.locator('.planning-review-table tbody tr').filter({ has: page.locator('td', { hasText: new RegExp(`^${key}$`) }) });
const info = (page, key) => rowOf(page, key).locator('[data-planning-row-info]');
const trigger = (page, key) => rowOf(page, key).locator('[data-planning-row-info].planning-review-awaiting-trigger, [data-planning-row-info] button');
const readoutLines = async page => (await page.getByRole('tooltip').innerText()).split('\n').map(line => line.trim()).filter(Boolean);
const dateOf = (page, iso) => page.evaluate(value => new Date(value).toLocaleDateString('en-CA'), iso);
const stories = page => page.getByRole('radio', { name: 'Stories', exact: true }).check();

test('every real row carries exactly one trigger: the pill for missing children, the (i) glyph otherwise', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await install(page);
    for (const key of ['SYN-100', 'SYN-200', 'SYN-300']) await expect(rowOf(page, key).locator('[data-planning-row-info]')).toHaveCount(1);
    await expect(rowOf(page, 'SYN-300').locator('.planning-review-awaiting')).toHaveText('⚠️7');
    await expect(rowOf(page, 'SYN-300').locator('.planning-review-column-action')).toHaveCount(0);
    for (const key of ['SYN-100', 'SYN-200']) {
        await expect(rowOf(page, key).locator('.planning-review-awaiting')).toHaveCount(0);
        await expect(rowOf(page, key).locator('.planning-review-column-action')).toHaveCount(1);
    }
    // The parent whose children all lack points shows the warning icon (a disc with an exclamation mark in the alert ink): an inline SVG, never the (i), the pill's warning sign or a text glyph.
    const glyph = key => rowOf(page, key).locator('[data-planning-row-info] svg').evaluate(node => ({ text: node.parentElement.textContent, fill: node.querySelector('circle').getAttribute('fill'), paths: [...node.querySelectorAll('path')].map(path => path.getAttribute('d')), color: getComputedStyle(node).color }));
    const info100 = await glyph('SYN-100'), alert200 = await glyph('SYN-200');
    expect(info100.fill).toBeNull();
    expect(alert200).toEqual({ text: '', fill: 'currentColor', paths: ['M8 4.6v4.2M8 11.3v.1'], color: 'rgb(250, 140, 22)' });
    expect(alert200.paths).not.toEqual(info100.paths);
    await expect(rowOf(page, 'SYN-200').locator('[data-planning-row-info="alert"] svg')).toHaveCount(1);
    await stories(page);
    for (const key of ['SYN-1', 'SYN-2', 'SYN-3']) await expect(rowOf(page, key).locator('[data-planning-row-info]')).toHaveCount(1);
    for (const key of ['SYN-2', 'SYN-3']) { await expect(rowOf(page, key).locator('[data-planning-row-info="alert"] svg')).toHaveCount(1); await expect(rowOf(page, key).locator('[data-planning-row-info="alert"]')).toHaveText(''); }
    await expect(rowOf(page, 'SYN-1').locator('[data-planning-row-info="alert"]')).toHaveCount(0);
});

test('Epic readouts name the missing Teams, the next action and the loaded facts', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await install(page);
    await trigger(page, 'SYN-300').hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await expect(trigger(page, 'SYN-300')).toHaveAttribute('aria-label', (await readoutLines(page)).join('. '));
    expect(await readoutLines(page)).toEqual([
        '7 Stories missing: Team A, Team B, Team C, Team D, Team E +2 more',
        `Updated: ${await dateOf(page, '2026-03-03T12:00:00Z')}`,
    ]);
    await page.screenshot({ path: path.join(SHOTS, 'missing-children-readout.png') });
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    // A parent whose children add up to 0 says what is missing and what a click does; the Story row's own alert says where to type.
    await trigger(page, 'SYN-200').hover();
    expect(await readoutLines(page)).toEqual(['1 Story has no Story Points: click to show them']);
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await trigger(page, 'SYN-100').hover();
    expect(await readoutLines(page)).toEqual([`Updated: ${await dateOf(page, '2026-03-04T12:00:00Z')}`]);
    await page.screenshot({ path: path.join(SHOTS, 'normal-row-readout.png') });
});

test('Story readouts list loaded dependencies capped at five keys, subtasks and the update date', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await install(page, { incomplete: true });
    await stories(page);
    await trigger(page, 'SYN-1').hover();
    expect(await readoutLines(page)).toEqual([
        'Depends on: SYN-11, SYN-12, SYN-13, SYN-14, SYN-15, +2 more',
        'Dependents: SYN-20',
        'Blocked by: SYN-4',
        'Blocks: SYN-31 (may be incomplete)',
        'Subtasks: 1 of 2 done',
        `Updated: ${await dateOf(page, '2026-03-05T12:00:00Z')}`,
    ]);
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await trigger(page, 'SYN-2').hover();
    expect(await readoutLines(page)).toEqual(['Missing Story Points: type a number in this row']);
});

test('the incomplete note is absent when the dependency data is complete', async ({ page }) => {
    await install(page);
    await stories(page);
    await trigger(page, 'SYN-1').hover();
    expect((await readoutLines(page)).join('\n')).not.toContain('may be incomplete');
});

test('click pins the readout, a second click closes it, and no dialog or request ever appears', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const requests = await install(page);
    await stories(page);
    const control = trigger(page, 'SYN-1');
    await control.hover();
    await control.click();
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await control.click();
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('[data-planning-row-details]')).toHaveCount(0);
    // Stories view shows the awaiting-creation rows, whose create links read the project and issue type ids (their own test below).
    expect(requests.filter(request => !request.startsWith('/api/projects?') && request !== '/api/issue-types')).toEqual([]);
});

test('the trigger keeps the 32px row and the Summary title width, pinned or not', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await install(page);
    const measure = () => page.locator('.planning-review-table tbody tr[data-planning-row-key]').evaluateAll(nodes => nodes.map(node => ({
        height: node.getBoundingClientRect().height, title: node.querySelector('.planning-review-summary .planning-review-truncated-value').getBoundingClientRect().width })));
    const before = await measure();
    expect(before.map(item => item.height)).toEqual([32, 32, 32]);
    for (const key of ['SYN-100', 'SYN-300']) {
        await trigger(page, key).click();   // pinning one readout dismisses the other: only one is ever open
        await expect(page.getByRole('tooltip')).toHaveCount(1);
        expect(await measure()).toEqual(before);
    }
    // The (i) glyph and the pill occupy their own slot beside the title: neither overlaps it.
    expect(await page.locator('.planning-review-table tbody tr[data-planning-row-key]').evaluateAll(nodes => nodes.map(node => {
        const title = node.querySelector('.planning-review-summary .planning-review-truncated-value').getBoundingClientRect();
        const control = node.querySelector('[data-planning-row-info] button, [data-planning-row-info].planning-review-awaiting-trigger').getBoundingClientRect();
        return control.left >= title.right - 1;
    }))).toEqual([true, true, true]);
});

test('the missing-children pill shows one placeholder per uncovered Team after the parent, keeps its readout and the 32px rows', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await install(page);
    const total = () => page.locator('.planning-review-table tfoot').innerText();
    const totalBefore = await total();
    await trigger(page, 'SYN-300').click();
    await expect(page.getByRole('tooltip')).toHaveCount(1);
    const awaited = page.locator('.planning-review-table tbody tr.planning-review-requirement-row');
    await expect(awaited).toHaveCount(7);
    expect(await awaited.evaluateAll(rows => rows.map(row => [row.dataset.reviewRow, row.querySelector('td.planning-review-summary').innerText.trim(), row.querySelector('td.planning-review-key').innerText.trim(), row.getBoundingClientRect().height]))).toEqual(
        ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(letter => [`requirement:req-${letter}`, `Synthetic parent 300: Story awaiting creation for Team ${letter}`, 'Not created', 32]));
    // They follow their parent directly and the totals still count the real rows only.
    expect(await page.locator('.planning-review-table tbody tr').evaluateAll(rows => rows.map(row => row.dataset.reviewRow).slice(2, 4))).toEqual(['epic:300', 'requirement:req-A']);
    expect(await total()).toBe(totalBefore);
    // A second click hides them, a third shows them again, and the readout still names the Teams.
    await trigger(page, 'SYN-300').click();
    await expect(awaited).toHaveCount(0);
    await trigger(page, 'SYN-300').click();
    await expect(awaited).toHaveCount(7);
    await trigger(page, 'SYN-300').hover();
    expect((await readoutLines(page))[0]).toBe('7 Stories missing: Team A, Team B, Team C, Team D, Team E +2 more');
    // The chevron hides them again.
    await page.getByRole('button', { name: 'Hide Stories of SYN-300', exact: true }).click();
    await expect(awaited).toHaveCount(0);
});

const ids = { projects: [{ key: 'SYNX', name: 'Other', id: '9' }, { key: 'SYN', name: 'Synthetic', id: '10100' }], issueTypes: [{ id: '10201', name: 'Story', subtask: true }, { id: '10200', name: 'Story' }, { id: '10300', name: 'Epic' }] };
const idsBackend = pathname => pathname === '/api/projects' ? { json: { projects: ids.projects } } : pathname === '/api/issue-types' ? { json: { issueTypes: ids.issueTypes } } : { status: 404, json: {} };
const awaitedRows = page => page.locator('.planning-review-table tbody tr.planning-review-requirement-row');

test('a placeholder row links to Jira\'s create screen with the Team, Sprint and parent filled in, and asks for the ids only once a placeholder shows', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const requests = await install(page, { backend: idsBackend });
    await expect(awaitedRows(page)).toHaveCount(0);
    expect(requests).toEqual([]);   // nothing is read while no placeholder is on screen
    await trigger(page, 'SYN-300').click();
    await expect(awaitedRows(page)).toHaveCount(7);
    const links = awaitedRows(page).locator('td.planning-review-key a');
    await expect(links).toHaveCount(7);
    await expect(links.first()).toHaveText('Create in Jira');
    expect([...requests].sort()).toEqual(['/api/issue-types', '/api/projects?query=SYN&limit=25']);
    const first = links.first();
    expect(await first.getAttribute('target')).toBe('_blank');
    expect(await first.getAttribute('rel')).toBe('noopener noreferrer');
    expect(await first.getAttribute('title')).toBe('Open Jira\'s create screen with this Team, Sprint and parent filled in');
    await expect(first).toHaveClass(/task-key-link/);
    const parsed = await links.evaluateAll(nodes => nodes.map(node => { const url = new URL(node.href); return { origin: url.origin, pathname: url.pathname, params: Object.fromEntries(url.searchParams) }; }));
    expect(parsed.map(item => [item.origin, item.pathname])).toEqual(Array(7).fill(['https://jira.synthetic.invalid', '/secure/CreateIssueDetails!init.jspa']));
    expect(parsed[0].params).toEqual({
        pid: '10100', issuetype: '10200',
        summary: '[A] Synthetic parent 300', customfield_10608: '[A] Synthetic parent 300',
        description: 'Part of SYN-300: Synthetic parent 300\nTeam: Team A\nSprint: Synthetic Sprint\nCreated from Planning: this Epic has no Story for this Team in this Sprint.',
        customfield_30101: 'team-uuid-A', customfield_10101: '77', parent: 'SYN-300',
    });
    expect(parsed.map(item => item.params.customfield_30101)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(letter => `team-uuid-${letter}`));
    // Still synthetic: no selection, no reading anchor, a normal 32px row, and the link fits the Key column.
    expect(await awaitedRows(page).evaluateAll(rows => rows.map(row => [row.dataset.planningRowKey, row.querySelector('input[type=checkbox]').disabled, row.getBoundingClientRect().height]))).toEqual(Array(7).fill([undefined, true, 32]));
    expect(await awaitedRows(page).locator('td.planning-review-key').evaluateAll(cells => cells.every(cell => cell.scrollWidth <= cell.clientWidth))).toBe(true);
    await expect(rowOf(page, 'SYN-300').locator('td.planning-review-key a')).toHaveCount(1);   // the parent keeps its own Jira link
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(SHOTS, 'placeholder-create-link.png') });
    // The Stories view builds the same link from the same rows, without another read.
    const epicsHref = await first.getAttribute('href');
    await stories(page);
    await expect(page.locator('.planning-review-table tbody tr[data-row-kind="requirement"]')).toHaveCount(7);
    const storiesView = await page.locator('.planning-review-table tbody tr[data-review-row="requirement:req-A"] td.planning-review-key a').getAttribute('href');
    expect(storiesView).toBe(epicsHref);
    expect(requests).toHaveLength(2);
});

test('a failed or unusable id lookup leaves the plain Not created text, asked once per mount, with nothing thrown', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const requests = await install(page, { backend: () => ({ status: 500, json: {} }) });
    await trigger(page, 'SYN-300').click();
    await expect.poll(() => requests.length).toBe(2);
    await expect(awaitedRows(page)).toHaveCount(7);
    expect(await awaitedRows(page).locator('td.planning-review-key').evaluateAll(cells => cells.map(cell => [cell.textContent.trim(), cell.querySelectorAll('a').length]))).toEqual(Array(7).fill(['Not created', 0]));
    await page.getByRole('button', { name: 'Hide Stories of SYN-300', exact: true }).click();
    await page.getByRole('button', { name: 'Show Stories of SYN-300', exact: true }).click();
    await stories(page);
    await expect(page.locator('.planning-review-table tbody tr[data-row-kind="requirement"]')).toHaveCount(7);
    expect(requests).toHaveLength(4);   // a failure is not kept: the remount asks again, once (the same two requests)
});

test('issue types without ids (the unscoped catalog) or a project that is not found keep Not created', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const backend of [
        pathname => pathname === '/api/projects' ? { json: { projects: ids.projects } } : { json: { issueTypes: [{ name: 'Story', subtask: false, iconUrl: '' }] } },
        pathname => pathname === '/api/projects' ? { json: { projects: [{ key: 'SYNX', name: 'Other', id: '9' }] } } : { json: { issueTypes: ids.issueTypes } },
        // Three types share the name "Epic" (a real site does): which one the project uses is unknown, so no link is built.
        pathname => pathname === '/api/projects' ? { json: { projects: ids.projects } } : { json: { issueTypes: [{ id: '11709', name: 'Epic' }, { id: '14423', name: 'Epic' }, { id: '6', name: 'Epic' }] } },
    ]) {
        const requests = await install(page, { backend });
        await trigger(page, 'SYN-300').click();
        await expect.poll(() => requests.length).toBe(2);
        await expect(awaitedRows(page)).toHaveCount(7);
        await page.waitForTimeout(200);
        expect(await awaitedRows(page).locator('td.planning-review-key a').count()).toBe(0);
        await expect(awaitedRows(page).first().locator('td.planning-review-key')).toHaveText('Not created');
        await page.reload();
    }
});

test('the saved configuration\'s issue type id is used as is, and the issue-types list is not requested', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const requests = await install(page, { configuredTypeId: '6', backend: pathname => pathname === '/api/projects' ? { json: { projects: ids.projects } } : { status: 404, json: {} } });
    await trigger(page, 'SYN-300').click();
    await expect(awaitedRows(page).locator('td.planning-review-key a')).toHaveCount(7);
    expect(requests).toEqual(['/api/projects?query=SYN&limit=25']);
    const params = await awaitedRows(page).first().locator('td.planning-review-key a').evaluate(node => Object.fromEntries(new URL(node.href).searchParams));
    expect(params.pid).toBe('10100');
    expect(params.issuetype).toBe('6');
});

test('editing the Summary hides the trigger', async ({ page }) => {
    await install(page);
    await expect(info(page, 'SYN-100')).not.toHaveCSS('display', 'none');
    await expect(info(page, 'SYN-300')).not.toHaveCSS('display', 'none');
    await page.evaluate(() => window.editSummary('SYN-100'));
    await expect(rowOf(page, 'SYN-100').locator('.issue-summary-editor-inline')).toBeVisible();
    await expect(info(page, 'SYN-100')).toHaveCSS('display', 'none');
    await expect(info(page, 'SYN-300')).not.toHaveCSS('display', 'none');
    await page.evaluate(() => window.editSummary('SYN-300'));
    await expect(info(page, 'SYN-300')).toHaveCSS('display', 'none');
});

for (const [mode, delivery, expected] of [
    ['matching', ['Core', 'growth', 'Platform'], '54'],
    ['fallback', ['Core', 'Unknown'], '81'],
    ['wrong project', ['Core'], null],
    ['unconfigured', [], null],
]) test(`DELIVERY Epic placeholder inherits Initiative priority and the ${mode} Department component`, async ({ page }) => {
    const requests = await install(page, { delivery, backend: pathname => pathname === '/api/components'
        ? { json: { components: [{ id: '81', name: 'Core', projectKey: mode === 'wrong project' ? 'OTHER' : 'SYN' }] } }
        : idsBackend(pathname) });
    expect(requests).toEqual([]);
    await trigger(page, 'SYN-300').click();
    const links = page.locator('tr[data-row-kind="requirement"] a.task-key-link');
    await expect(links).toHaveCount(7);
    const first = await links.first().getAttribute('href');
    const params = new URL(first).searchParams;
    expect(params.get('parent')).toBe('SYN-300');
    expect(params.get('priority')).toBe('72');
    expect(params.get('issuetype')).toBe('10300');
    expect(params.getAll('components')).toEqual(expected ? [expected] : []);
    await page.getByRole('radio', { name: 'Epics', exact: true }).check();
    await expect(links.first()).toHaveAttribute('href', first);
    expect(requests.filter(path => path.startsWith('/api/components'))).toEqual(
        ['matching', 'unconfigured'].includes(mode) ? [] : ['/api/components?query=Core&limit=15&configurationId=config&configurationRevision=4&quarter=2027Q1']);
});
