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
        const story=(id,points,extra={})=>({id:String(id),key:'SYN-'+id,fields:{summary:'Synthetic child '+id,status:{name:'To Do'},priority:{name:'High'},customfield_10004:points,issuetype:{name:'Story'},...extra}});
        const stories=[story(1,1,{updated:'2026-03-05T12:00:00Z',subtaskSummary:{total:2,done:1,inProgress:1,waiting:0,percentComplete:50,statusCounts:{}}}),story(2,0),story(3,0)];
        const epic=(id,extra={})=>({id:String(id),key:'SYN-'+id,summary:'Synthetic parent '+id,status:'To Do',priority:{name:'High'},issuetype:{name:'Epic'},...extra});
        const teams=['A','B','C','D','E','F','G'].map(letter=>({id:'req-'+letter,team:{name:'Team '+letter}}));
        const epics=[
            {key:'SYN-100',epic:epic(100,{updated:'2026-03-04T12:00:00Z'}),tasks:[stories[0],stories[1]],requirements:[]},
            {key:'SYN-200',epic:epic(200),tasks:[stories[2]],requirements:[]},
            {key:'SYN-300',epic:epic(300,{updated:'2026-03-03T12:00:00Z'}),tasks:[],requirements:teams},
        ];
        const out=(key,n)=>Array.from({length:n},(_,i)=>({key:'SYN-'+(key+i),category:'dependency',direction:'outward'}));
        const dependencies={'SYN-1':[...out(11,7),{key:'SYN-20',category:'dependency',direction:'inward'},{key:'SYN-4',category:'block',prereqKey:'SYN-4',dependentKey:'SYN-1'},{key:'SYN-31',category:'block',prereqKey:'SYN-1',dependentKey:'SYN-31'}]};
        const review={contextKey:'initial-namespace',groupId:'synthetic',sprintId:'101',columns:[],cells:{},layouts:{},capabilities:{canRead:true,canSave:true},schemaRevision:1,isRowReadable:()=>true,changeSchema:()=>true,discard:()=>true};
        function App(){
            const[editing,setEditing]=React.useState('');
            React.useEffect(()=>{window.editSummary=setEditing;},[]);
            const renderFieldEditor=({row,field,value})=>field==='summary'&&editing===row.key?<span className="issue-summary-editor-inline"><textarea className="issue-summary-editor-input" defaultValue={value}/></span>:null;
            return <PlanningReviewTable epicGroups={epics} visibleTasks={stories} review={review} jiraUrl="https://jira.synthetic.invalid" renderFieldEditor={renderFieldEditor}
                rowDetailsContext={{dependencyData:dependencies,dependencyIncomplete:window.incomplete}}/>;
        }
        createRoot(document.getElementById('root')).render(<App/>);
    ` }, bundle: true, write: false, format: 'iife', define: { 'process.env.NODE_ENV': '"test"' } }).outputFiles[0].text;
    css = esbuild.buildSync({ entryPoints: [path.join(root, 'frontend/src/styles/dashboard.css')], bundle: true, write: false }).outputFiles[0].text;
});

async function install(page, { incomplete = false } = {}) {
    const requests = [];
    page.on('pageerror', error => { throw error; });
    await page.route('https://rowinfo.synthetic.invalid/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<style>${css} *,*::before,*::after{animation:none!important;transition:none!important}</style><div id="root"></div>` });
        requests.push(url.pathname);
        return route.fulfill({ status: 404, json: {} });
    });
    await page.goto('https://rowinfo.synthetic.invalid/');
    await page.evaluate(value => { window.incomplete = value; }, incomplete);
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
    expect(requests).toEqual([]);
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
