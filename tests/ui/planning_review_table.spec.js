const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { test, expect } = require('@playwright/test');
const { measure, evidenceDir } = require('./design_system_hover_helpers');
const root = path.join(__dirname, '..', '..');
let js, css;
test.beforeAll(() => {
    fs.mkdirSync(path.join(root, 'tmp', '217-ui'), { recursive: true });
    js = esbuild.buildSync({ stdin: { resolveDir: root, loader: 'jsx', contents: `
        import * as React from 'react';
        import { createRoot } from 'react-dom/client';
        import PlanningReviewTable, { PlanningReviewScopeDialog } from './frontend/src/eng/PlanningReviewTable.jsx';
        import { createPlanningSprintReviewController } from './frontend/src/eng/usePlanningSprintReview.js';
        import { recordInheritedHintDismissal } from './frontend/src/eng/usePlanningGroupScope.js';
        const stories = Array.from({length:window.longReview?60:3},(_,i)=>i+1).map(id => ({id:String(id),key:'DEMO-'+id,fields:{summary:'Story '+id,customfield_10004:window.zeroStory&&id===3||[].concat(window.harnessOptions?.zeroChild??[]).includes(id)?null:id,teamId:'alpha',teamName:window.longNames?(id===1?'Research Long Named Alpha Engineering Team':'Research Long Named Beta Engineering Team'):'Alpha',projectKey:'DEMO',status:{name:'To Do'},priority:{name:'High'}}}));
        const epics=[{key:'DEMO-10',epic:{id:'10',key:'DEMO-10',summary:window.longNames?'Automate detailed calculations and adjustments across multiple supported integrations':'Epic summary',status:{name:'To Do'},priority:{name:'High'},teamName:'Own Team',deliveryOwner:{accountId:'owner-1',displayName:'Delivery Owner One'}},tasks:stories.slice(0,2),requirements:window.harnessOptions?.requireOn10?[{id:'required-10',team:{name:'Gamma'}}]:[]},{key:'DEMO-20',epic:{id:'20',key:'DEMO-20',summary:window.longNames?'Readiness Epic with a deliberately long title that must truncate beside its chip':'Readiness Epic'},tasks:[],requirements:[{id:'required',team:{name:'Beta'}}]}];
        const columns=Array.from({length:8},(_,i)=>({id:'cost'+i,rowKind:'story',label:'Cost '+i,type:'number',aggregation:'sum',archived:false,order:i}));
        // Synthetic group-scoped review server: one schema per Department group (the second has no columns), values only for the
        // group's original columns, and a save that stores the controller's columns and layouts under the payload's group.
        // window.harnessOptions switches: viewRevision/inheritedFrom (group-alpha schema response), groupName, sprintNames, derived, groupId, sprintId.
        // window.valuesGate, when a promise, holds every values read until it settles (blank-while-loading checks).
        // window.saveError, when set to an error code, makes the next saves fail with that code (group-blocked and limit checks).
        // options.active=false keeps the review inactive; options.capabilities overrides the stub's capabilities.
        const options=window.harnessOptions||{};
        const capabilities=options.capabilities||{canRead:true,canSave:true};
        const viewKeys={...('viewRevision' in options?{viewRevision:options.viewRevision}:{}),...('inheritedFrom' in options?{inheritedFrom:options.inheritedFrom}:{})};
        const schemas={'group-alpha':{schemaRevision:1,columns,layouts:{},capabilities,...viewKeys},'group-beta':{schemaRevision:1,columns:[],layouts:{},capabilities}};
        const valueColumns={'group-alpha':columns,'group-beta':[]};
        const groupNames={'group-alpha':'Alpha Department','group-beta':'Beta Department'};
        const sprintNames=options.sprintNames===undefined?{'90':'Sprint 90','100':'Sprint 100','110':'Sprint 110'}:options.sprintNames;
        const requests=[]; let saveCount=0; let setHarnessScope=()=>{};
        // Every review read carries the shared plan of its group and Sprint (#331): a saved empty plan unless a test changes it.
        const plans=new Map(); const proof=(groupId,sprintId)=>'synthetic-plan:'+groupId+':'+sprintId;
        const planFor=(groupId,sprintId)=>{const key=groupId+':'+sprintId; if(!plans.has(key)) plans.set(key,{exists:true,revision:1,entries:new Map()}); return plans.get(key);};
        const withPlan=(groupId,sprintId,schema)=>{const plan=planFor(groupId,sprintId); return {...schema,plan:{exists:plan.exists,revision:plan.revision},scopeProof:schema.capabilities.canRead?proof(groupId,sprintId):null,planCapabilities:{canRead:Boolean(schema.capabilities.canRead),canSave:Boolean(schema.capabilities.canSave)}};};
        const normalized=columns=>columns.map((column,index,all)=>({...column,label:column.label.trim(),aggregation:column.aggregation??(column.type==='number'?'sum':'none'),archived:column.archived??false,after:column.after??null,order:column.order??all.slice(0,index).filter(previous=>previous.rowKind===column.rowKind).length}));
        const controller=createPlanningSprintReviewController({fetchSchema:async(_,sprintId,{groupId}={})=>{requests.push({kind:'schema',sprintId,groupId}); return withPlan(groupId,sprintId,schemas[groupId])},readValues:async(_,sprintId,body)=>{requests.push({kind:'values',sprintId,groupId:body.groupId,rowKind:body.rowKind,issueIds:[...body.issueIds]}); if(window.valuesGate) await window.valuesGate; const cells=body.issueIds.flatMap(id=>(valueColumns[body.groupId]||[]).map(column=>({issueId:id,rowKind:body.rowKind,columnId:column.id,value:id==='1'?'2.000':'10.000',revision:1}))); if(!body.includePlan) return {cells}; const plan=planFor(body.groupId,sprintId); return {cells,unavailableIssueIds:[],planRevision:plan.revision,scopeProof:proof(body.groupId,sprintId),planEntries:body.issueIds.map(issueId=>({...(plan.entries.get(issueId)||{issueId,included:false,revision:0})}))}},saveReview:async(_,sprintId,payload)=>{saveCount++; requests.push({kind:'save',sprintId,groupId:payload.groupId,payload}); if(window.saveError){const error=new Error('Review request failed.');error.status=400;error.code=window.saveError;throw error;} const current=schemas[payload.groupId]; const layoutSave=payload.schemaChanges.some(change=>change.action==='layout'); schemas[payload.groupId]={...current,schemaRevision:current.schemaRevision+1,columns:normalized(controller.getState().columns),layouts:controller.getState().layouts,...(layoutSave?{viewRevision:(current.viewRevision||0)+1,inheritedFrom:null}:{})}; const plan=planFor(payload.groupId,sprintId); const inclusionChanges=(payload.inclusionChanges||[]).map(change=>{const previous=plan.entries.get(change.issueId)||{included:false,revision:0}; const entry={issueId:change.issueId,included:change.included,revision:previous.revision+Number(previous.included!==change.included)}; plan.entries.set(change.issueId,entry); return entry;}); plan.revision++; plan.exists=true; return {...schemas[payload.groupId],cells:payload.cellChanges.map(cell=>({...cell,revision:2})),operationId:payload.operationId,plan:{exists:true,revision:plan.revision},inclusionChanges}}});
        window.reviewActions=[]; window.holdCalls=[]; window.harness={state:()=>controller.getState(),saveCount:()=>saveCount,reload:()=>controller.refresh(),actions:()=>window.reviewActions,
            requests:()=>requests,setGroup:groupId=>setHarnessScope(scope=>({...scope,groupId})),setSprint:sprintId=>setHarnessScope(scope=>({...scope,sprintId:String(sprintId)})),
            setSchema:(groupId,patch)=>{schemas[groupId]={...schemas[groupId],...patch}},guard:()=>controller.guardScopeChange(()=>{}),save:()=>controller.save(),dismissals:()=>window.hintDismissals||{}};
        function App(){
            const state=React.useSyncExternalStore(controller.subscribe,controller.getState,controller.getState);
            const [selected,setSelected]=React.useState(new Set());
            const [visible,setVisible]=React.useState(true);
            // Stand-in for the App: a priority edit is pending (originals project the old value) until confirm() commits the new one and raises the confirmed-edit event.
            const [prio,setPrio]=React.useState({});const [pending,setPending]=React.useState(new Map());const [confirmed,setConfirmed]=React.useState(null);
            React.useEffect(()=>{window.heldRows=0;window.priorityEdit={start:(key,name)=>{setPending(map=>new Map(map).set(key,{priority:{name:'High'}}));setPrio(map=>({...map,[key]:name}))},confirm:(key,scrolled=false)=>{setPending(map=>{const next=new Map(map);next.delete(key);return next});setConfirmed(event=>({keys:[...new Set([...(event?.keys||[]),key])],latest:key,scrolled:new Set([...(event?.scrolled||[]),...(scrolled?[key]:[])])}))}}},[]);
            const [points,setPoints]=React.useState({});
            const withPrio=task=>prio[task.key]||points[task.key]!==undefined?{...task,fields:{...task.fields,...(prio[task.key]?{priority:{name:prio[task.key]}}:{}),...(points[task.key]!==undefined?{customfield_10004:points[task.key]}:{})}}:task;
            const [snapshot,replace]=React.useState({revision:0,stories});
            window.harness.accept=(ids,scope='same')=>replace(previous=>({revision:previous.revision+1,scope,stories:ids.map(id=>stories[id-1]||{...stories[0],id:String(id),key:'DEMO-'+id})}));
            const shown=snapshot.stories.map(withPrio);const shownEpics=snapshot.scope==='denied'?[]:epics.map(group=>({...group,tasks:group.tasks.filter(task=>snapshot.stories.includes(task)).map(withPrio)}));
            const [scope,setScope]=React.useState({sprintId:String(options.sprintId||'100'),groupId:options.groupId||'group-alpha'});setHarnessScope=setScope;
            // Hint dismissals live in App state, as in the dashboard, so they survive Sprint and group switches.
            const [dismissals,setDismissals]=React.useState({});window.hintDismissals=dismissals;
            React.useEffect(()=>{controller.setScope({sprintId:scope.sprintId,groupId:scope.groupId,contextKey:'actor',active:options.active!==false,rows:[...stories.map(task=>({issueId:task.id,rowKind:'story'})),...epics.map(group=>({issueId:group.epic.id,rowKind:'epic'}))],planScope:{workspaceId:'workspace-test',groupId:scope.groupId,sprintId:scope.sprintId,namespaceId:null}});},[scope.sprintId,scope.groupId]);
            // Group and Sprint props for the table; derived columns stay off unless a test opts in.
            const groupProps={refreshRevision:snapshot.revision,refreshScope:snapshot.scope||'same',groupName:'groupName' in options?options.groupName:groupNames[scope.groupId],resolveSprintName:sprintId=>sprintNames?.[String(sprintId)],derived:options.derived===true,inheritedHintDismissals:dismissals,onDismissInheritedHint:hint=>setDismissals(map=>recordInheritedHintDismissal(map,hint))};
            return <div className="container"><div id="reference">Header reference</div><button id="layout" onClick={()=>setVisible(!visible)}>Layout</button>{visible&&<PlanningReviewTable epicGroups={shownEpics} visibleTasks={shown} pendingOriginals={pending} confirmedEdit={confirmed} onConfirmedEditHandled={handled=>setConfirmed(event=>{const left=(event?.keys||[]).filter(key=>!handled.includes(key));return left.length?{...event,keys:left}:null})} isRowHeld={()=>window.heldRows>0} selectedStoryKeys={selected} onToggleStory={task=>setSelected(previous=>{const next=new Set(previous);if(next.has(task.key))next.delete(task.key);else next.add(task.key);return next})} onSelectStories={(tasks,on)=>setSelected(previous=>{const next=new Set(previous);tasks.forEach(task=>on?next.add(task.key):next.delete(task.key));return next})} jiraUrl="https://jira.example" review={{...state,...controller}} {...groupProps} onReviewAction={action=>window.reviewActions.push(action)} onHoldRow={key=>window.holdCalls.push(key)} admittedTeamCount={2} admittedProjectCount={2} renderFieldEditor={({row,field,value})=>field==='storyPoints'&&row.rowKind==='story'&&options.pointsEditor?<span className="story-points-editor-wrap"><input className="story-points-editor" aria-label={'points for '+row.key} defaultValue={String(value)} onKeyDown={event=>{if(event.key==='Enter')setPoints(map=>({...map,[row.key]:event.target.value===''?null:Number(event.target.value)}))}} /></span>:field==='assignee'?<input className="issue-person-editor-trigger" aria-label={'assignee for '+row.key} defaultValue={String(value)} />:field==='team'||field==='inclusion'?<button className={field==='inclusion'?'epic-stat-toggle '+(row.key==='DEMO-2'?'':'active'):'planning-action-button'} aria-label={field+' for '+row.key}>{field==='inclusion'?(row.key==='DEMO-2'?'Excluded':'Included'):row.team?.name||'Unknown Team'}</button>:value}/>}<PlanningReviewScopeDialog review={{...state,...controller}}/></div>
        }
        createRoot(document.getElementById('root')).render(<App/>);
    ` }, bundle: true, write: false, format: 'iife', define: { 'process.env.NODE_ENV': '"test"' } }).outputFiles[0].text;
    css = process.env.JEP_HOVER_CSS_PATH ? fs.readFileSync(process.env.JEP_HOVER_CSS_PATH,'utf8') : esbuild.buildSync({ entryPoints: [path.join(root, 'frontend/src/styles/dashboard.css')], bundle: true, write: false }).outputFiles[0].text;
});
// `options` sets window.harnessOptions (see the harness): group and Sprint, view revision and source, group name, Sprint names, derived.
async function install(page, longReview = false, longNames = false, zeroStory = false, motion = false, options = {}) {
    // The app's own API reads (the create-link ids of placeholder rows) go to a synthetic host that always fails: no real server is touched, and rows keep their plain text.
    await page.route('https://backend.synthetic.invalid/**', route => route.abort());
    await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css} ${motion ? '' : '*,*::before,*::after{animation:none!important;transition:none!important}'}</style><div id="root"></div>`);
    await page.evaluate(({longReview,longNames,zeroStory,options}) => {window.longReview=longReview;window.longNames=longNames;window.zeroStory=zeroStory;window.harnessOptions=options;window.BACKEND_URL='https://backend.synthetic.invalid'},{longReview,longNames,zeroStory,options});
    await page.addScriptTag({ content: js });
    await expect(page.getByRole('region', { name: 'Planning Sprint review' })).toBeVisible();
    await expect(page.getByText('Loading review…')).toHaveCount(0);
}

const addDialog = page => page.getByRole('dialog', { name: 'Add review column', exact: true });
// The corner "+" opens the Add popover; its Show hidden list restores a hidden optional column.
async function showHiddenColumn(page, label) {
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    await addDialog(page).getByRole('button', { name: label, exact: true }).click();
    await page.keyboard.press('Escape');
}
async function hideColumn(page, label) {
    await page.getByRole('button', { name: `${label} column options`, exact: true }).click();
    await page.getByRole('dialog', { name: `${label} column options`, exact: true }).getByRole('button', { name: 'Hide column', exact: true }).click();
}

test('real selection and readiness/orphan rows, explicit metadata columns and shared controls', async ({ page }) => {
    await install(page);
    await expect(page.locator('tbody tr')).toHaveCount(3);
    await page.getByRole('checkbox', { name: 'Select DEMO-10', exact: true }).check();
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'Select DEMO-1', exact: true })).toBeChecked();
    await page.getByRole('checkbox', { name: 'Select DEMO-1', exact: true }).uncheck();
    await page.getByRole('radio', { name: 'Epics', exact: true }).click();
    expect(await page.getByRole('checkbox', { name: 'Select DEMO-10', exact: true }).evaluate(node => node.indeterminate)).toBe(true);
    await expect(page.getByRole('checkbox', { name: 'Select No Epic', exact: true })).toBeDisabled();
    await expect(page.getByRole('columnheader', {name:'Fields',exact:true})).toHaveCount(0);
    await expect(page.getByLabel('team for DEMO-10')).toBeVisible();
    await expect(page.getByLabel('inclusion for DEMO-10')).toHaveCount(0);
    await showHiddenColumn(page,'Capacity');
    await expect(page.getByLabel('inclusion for DEMO-10')).toBeVisible();
    const control = page.getByRole('radiogroup', { name: 'Planning review rows' });
    await expect(control).toHaveClass(/eng-mode-control/);
    expect(await control.evaluate(node => getComputedStyle(node).flexWrap)).toBe('nowrap');
    const geometry = await control.locator('button').evaluateAll(nodes => nodes.map(node => {const rect=node.getBoundingClientRect();return {top:rect.top,height:rect.height};}));
    expect(geometry[0].top).toBe(geometry[1].top); expect(geometry[0].height).toBeLessThanOrEqual(42);
});

test('dirty typing survives layout, Escape cancels, sorting waits until blur and save is explicit', async ({ page }) => {
    await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.getByRole('button', { name: 'Cost 0', exact: true }).click();
    const cell = page.getByRole('textbox', { name: 'Cost 0 for DEMO-1', exact: true });
    await cell.fill('99');
    expect(await page.locator('tbody tr').first().innerText()).toContain('DEMO-1');
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(true);
    expect(await page.evaluate(() => window.harness.saveCount())).toBe(0);
    await cell.press('Escape');
    await expect(cell).toHaveValue('2');
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(false);
    await cell.fill('99'); await page.locator('#layout').click(); await page.locator('#layout').click();
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Cost 0 for DEMO-1', exact: true })).toHaveValue('99');
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    expect(await page.evaluate(() => window.harness.saveCount())).toBe(1);
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(false);
});

test('column creation, frozen keys and last-column reachability at desktop and zoom', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page);
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    await page.getByLabel('Column name', { exact: true }).fill('Risk');
    await page.getByRole('button', { name: 'Add column', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Risk for DEMO-10', exact: true })).toBeFocused();
    const overflow = await page.evaluate(() => ({ body:document.documentElement.scrollWidth, width:window.innerWidth }));
    expect(overflow.body).toBeLessThanOrEqual(overflow.width);
    await page.screenshot({ path: path.join(root, 'tmp/217-ui/planning-review-narrow.png'), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const scroller = page.locator('.planning-review-scroll');
    const before = await page.locator('tbody .planning-review-key').first().boundingBox();
    await scroller.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    const after = await page.locator('tbody .planning-review-key').first().boundingBox();
    expect(Math.abs(before.x-after.x)).toBeLessThan(1);
    await expect(page.getByRole('textbox', { name: 'Cost 7 for DEMO-1', exact: true })).toBeInViewport();
    await page.getByRole('button', { name: 'Cost 7', exact: true }).hover();
    // Read the settled hover state: WebKit applies :hover a frame after the pointer arrives.
    await expect.poll(() => page.getByRole('button', { name: 'Cost 7', exact: true }).evaluate(node => ({ background:getComputedStyle(node).backgroundColor,color:getComputedStyle(node).color,transform:getComputedStyle(node).transform,shadow:getComputedStyle(node).boxShadow }))).toEqual({ background:'rgba(0, 0, 0, 0)', color:'rgb(26, 26, 26)', transform:'none', shadow:'none' });
    await expect.poll(() => page.locator('thead th', { has: page.getByRole('button', { name: 'Cost 7', exact: true }) }).evaluate(node => getComputedStyle(node).backgroundImage)).toContain('linear-gradient');
    await page.screenshot({ path: path.join(root, 'tmp/217-ui/planning-review-desktop.png'), fullPage: true });
    // Browser zoom reduces the CSS layout viewport; a body CSS transform does not.
    await page.setViewportSize({ width: Math.round(1280 / 1.5), height: Math.round(900 / 1.5) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('column creation form is compact, reuses the shared segmented control and adds on Enter', async ({page}) => {
    await install(page);
    await page.getByRole('button',{name:'+ Add column',exact:true}).click();
    const popup=page.getByRole('dialog',{name:'Add review column',exact:true});
    const name=popup.getByLabel('Column name',{exact:true});
    await expect(name).toBeFocused();
    expect((await popup.boundingBox()).width).toBeLessThanOrEqual(320);
    const type=popup.getByRole('radiogroup',{name:'Column type',exact:true});
    await expect(type).toHaveClass(/segmented-control/);await expect(type).toHaveClass(/eng-mode-control/);
    await expect(popup.getByRole('button',{name:'Cancel',exact:true})).toHaveCount(0);
    const geometry=await popup.evaluate(node=>{
        const rect=selector=>node.querySelector(selector).getBoundingClientRect();
        const tops=Array.from(node.querySelectorAll('.segmented-control-button'),button=>button.getBoundingClientRect().top);
        const control=rect('.segmented-control'),add=rect('.planning-review-add-row > .planning-action-button'),edge=node.getBoundingClientRect().right;
        return {tops,controlHeight:control.height,addHeight:add.height,controlMid:control.top+control.height/2,addMid:add.top+add.height/2,addRight:add.right,edge};
    });
    expect(Math.max(...geometry.tops)-Math.min(...geometry.tops),JSON.stringify(geometry)).toBeLessThan(1);
    expect(Math.abs(geometry.controlHeight-geometry.addHeight),JSON.stringify(geometry)).toBeLessThan(1);
    expect(Math.abs(geometry.controlMid-geometry.addMid),JSON.stringify(geometry)).toBeLessThan(1);
    expect(geometry.addRight,JSON.stringify(geometry)).toBeLessThanOrEqual(geometry.edge);
    await name.fill('Notes');
    await popup.getByRole('radio',{name:'Text',exact:true}).click();
    await page.screenshot({path:path.join(root,'tmp/217-ui/planning-review-controls.png'),fullPage:true});
    await name.press('Enter');
    await expect(popup).toHaveCount(0);
    await expect(page.getByRole('columnheader',{name:'Notes',exact:true})).toBeVisible();
    expect(await page.evaluate(()=>window.harness.state().columns.find(column=>column.label==='Notes').type)).toBe('text');
});

for (const width of [1280]) test(`page owns vertical scrolling with aligned docked headers and totals at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});await install(page,true);
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const scroll=page.locator('.planning-review-scroll');
    await page.screenshot({path:path.join(root,`tmp/217-ui/planning-single-scroll-${width}.png`),fullPage:false});
    expect(await scroll.evaluate(node=>node.scrollHeight-node.clientHeight)).toBeLessThanOrEqual(1);
    const first=page.locator('tbody tr').first();const before=await first.boundingBox();const startY=await page.evaluate(()=>scrollY);
    await first.hover();await page.mouse.wheel(0,500);
    await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(startY+100);
    const after=await first.boundingBox();const distance=await page.evaluate(()=>scrollY)-startY;expect(before.y-after.y).toBeCloseTo(distance,0);
    expect(await scroll.evaluate(node=>node.scrollTop)).toBe(0);
    const header=page.locator('.planning-review-docked-header'),footer=page.locator('.planning-review-docked-footer');
    await expect(header).toBeInViewport();await expect(footer).toBeInViewport();
    const footerBounds=await footer.boundingBox();expect(footerBounds.y+footerBounds.height).toBeCloseTo(850,0);
    await scroll.evaluate(node=>{node.scrollLeft=500});
    await expect.poll(()=>header.evaluate(node=>node.scrollLeft)).toBe(await scroll.evaluate(node=>node.scrollLeft));
    await expect.poll(()=>footer.evaluate(node=>node.scrollLeft)).toBe(await scroll.evaluate(node=>node.scrollLeft));
    const positions=await page.locator('.planning-review-storyPoints').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().x));
    expect(Math.max(...positions)-Math.min(...positions)).toBeLessThan(1);
    await expect(footer.locator('.planning-review-storyPoints')).toHaveText('1830');
    const keyBefore=await header.locator('.planning-review-key').boundingBox();
    await footer.evaluate(node=>{node.scrollLeft=800});
    await expect.poll(()=>scroll.evaluate(node=>node.scrollLeft)).toBe(await footer.evaluate(node=>node.scrollLeft));
    await expect.poll(()=>header.evaluate(node=>node.scrollLeft)).toBe(await footer.evaluate(node=>node.scrollLeft));
    const keyAfter=await header.locator('.planning-review-key').boundingBox();expect(keyAfter.x).toBeCloseTo(keyBefore.x,0);
    await header.getByRole('button',{name:'Move Cost 0 column',exact:true}).press('ArrowRight');
    await expect.poll(()=>page.evaluate(()=>window.harness.state().layouts.story.order.indexOf('cost1')<window.harness.state().layouts.story.order.indexOf('cost0'))).toBe(true);
    await header.getByRole('button',{name:'Cost 0',exact:true}).click();
    await page.screenshot({path:path.join(root,`tmp/217-ui/planning-single-scroll-${width}.png`),fullPage:false});
    await page.evaluate(()=>scrollTo(0,0));await expect(header).toHaveCount(0);
});

for(const width of [1280]) test(`column tools open as anchored popups without moving the table at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});await install(page);
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const table=page.locator('.planning-review-scroll');const before=await table.boundingBox();
    const add=page.getByRole('button',{name:'+ Add column',exact:true});
    await add.click();const creation=addDialog(page);await expect(creation).toBeVisible();
    expect(Math.abs((await table.boundingBox()).y-before.y)).toBeLessThan(1);
    await expect(creation.getByLabel('Column name',{exact:true})).toBeFocused();
    await creation.getByLabel('Column name',{exact:true}).fill('Risk');
    const popup=await creation.boundingBox();expect(popup.x).toBeGreaterThanOrEqual(0);expect(popup.x+popup.width).toBeLessThanOrEqual(width);expect(popup.y+popup.height).toBeLessThanOrEqual(850);
    expect(popup.width).toBeLessThanOrEqual(320);
    const frontOfCreation=await creation.evaluate(node=>{const r=node.getBoundingClientRect();return node.contains(document.elementFromPoint(r.left+12,r.top+12));});expect(frontOfCreation).toBe(true);
    await page.screenshot({path:path.join(root,`tmp/217-ui/planning-review-column-popup-${width}.png`),fullPage:true});
    await creation.getByLabel('Column name',{exact:true}).press('Escape');await expect(creation).toHaveCount(0);await expect(add).toBeFocused();
    // A column menu replaces the Add popover and is anchored the same way.
    await add.click();
    const chevron=page.getByRole('button',{name:'Priority column options',exact:true});await chevron.scrollIntoViewIfNeeded();await chevron.click();
    const management=page.getByRole('dialog',{name:'Priority column options',exact:true});await expect(management).toBeVisible();await expect(creation).toHaveCount(0);
    expect(Math.abs((await table.boundingBox()).y-before.y)).toBeLessThan(1);
    const front=await management.evaluate(node=>{const r=node.getBoundingClientRect();return node.contains(document.elementFromPoint(r.left+12,r.top+12));});expect(front).toBe(true);
    const managerBounds=await management.boundingBox();expect(managerBounds.x).toBeGreaterThanOrEqual(0);expect(managerBounds.x+managerBounds.width).toBeLessThanOrEqual(width);
    expect(managerBounds.y).toBeGreaterThanOrEqual(0);expect(managerBounds.y+managerBounds.height).toBeLessThanOrEqual(850);
    expect(managerBounds.width).toBeLessThanOrEqual(320);
    await page.keyboard.press('Escape');await expect(management).toHaveCount(0);await expect(chevron).toBeFocused();
});

 test('drag custom columns between Jira columns, keyboard reorder and shared visibility survive reload', async ({page}) => {
    await page.setViewportSize({width:2400,height:900});
    await install(page);
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const headers=()=>page.locator('thead th').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')).filter(label=>label&&label!=='Select'));
    await page.getByRole('button',{name:'Move Cost 0 column',exact:true}).dragTo(page.getByRole('columnheader',{name:'Status',exact:true}),{targetPosition:{x:4,y:15}});
    expect((await headers()).slice(0,4)).toEqual(['Key','Summary','Cost 0','Status']);
    expect(await page.evaluate(()=>window.harness.saveCount())).toBe(0);
    await page.getByRole('button',{name:'Move Cost 0 column',exact:true}).focus();
    await page.keyboard.press('ArrowRight');
    expect((await headers()).slice(0,4)).toEqual(['Key','Summary','Status','Cost 0']);
    await hideColumn(page,'Assignee');
    await expect(page.getByRole('columnheader',{name:'Assignee',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Save plan',exact:true}).click();
    await page.evaluate(()=>window.harness.reload());
    expect((await headers()).slice(0,4)).toEqual(['Key','Summary','Status','Cost 0']);
    await expect(page.getByRole('columnheader',{name:'Assignee',exact:true})).toHaveCount(0);
    const value=page.getByRole('textbox',{name:'Cost 0 for DEMO-1',exact:true});
    await expect(value).toHaveValue('2');
    await page.screenshot({path:path.join(root,'tmp/217-ui/drag-shared-layout.png'),fullPage:true});
 });

// Measures, per column, the edge its heading label shares with the values and totals below it
// (left edge for text columns, right edge for numeric ones) and where the drag grip sits.
const alignmentAudit = () => {
    const table = document.querySelector('.planning-review-table');
    const heads = [...table.tHead.rows[0].cells], foot = [...table.tFoot.rows[0].cells];
    const row = [...table.tBodies[0].rows].find(item => !item.classList.contains('planning-review-synthetic'));
    const edgeOf = (cell, side) => {
        let edge = null;
        const take = value => { edge = edge === null ? value : side === 'left' ? Math.min(edge, value) : Math.max(edge, value); };
        const walk = node => {
            for (const child of node.childNodes) {
                if (child.nodeType === 3) { if (child.textContent.trim()) { const range = document.createRange(); range.selectNodeContents(child); const rect = range.getBoundingClientRect(); take(side === 'left' ? rect.left : rect.right); } }
                else if (child.nodeType === 1 && child.tagName === 'INPUT') { const rect = child.getBoundingClientRect(); take(side === 'left' ? rect.left : rect.right); }
                else if (child.nodeType === 1 && (child.tagName.toLowerCase() === 'svg' || (!child.children.length && !child.textContent.trim()))) { const rect = child.getBoundingClientRect(); if (rect.width) take(side === 'left' ? rect.left : rect.right); }
                else if (child.nodeType === 1) {
                    const style = getComputedStyle(child);
                    if (style.borderTopStyle !== 'none' && style.borderTopWidth !== '0px' || style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.borderRadius !== '0px') { const rect = child.getBoundingClientRect(); take(side === 'left' ? rect.left : rect.right); }
                    else walk(child);
                }
            }
        };
        walk(cell);
        return edge;
    };
    return heads.map((th, index) => {
        if (th.classList.contains('planning-review-selection')) return null;
        const label = th.querySelector('.planning-review-heading'), grip = th.querySelector('.planning-review-drag');
        const range = document.createRange(); range.selectNodeContents(label);
        const text = range.getBoundingClientRect(), box = th.getBoundingClientRect(), thStyle = getComputedStyle(th);
        const contentLeft = box.left + parseFloat(thStyle.paddingLeft), contentRight = box.right - parseFloat(thStyle.paddingRight);
        const side = th.classList.contains('planning-review-numeric') ? 'right' : 'left';
        const head = side === 'left' ? text.left : text.right;
        const body = edgeOf(row.cells[index], side), total = edgeOf(foot[index], side);
        const gripBox = grip?.getBoundingClientRect();
        return { column: th.getAttribute('aria-label'), custom: th.classList.contains('planning-review-custom'), side, bodyDelta: body === null ? null : body - head, totalDelta: total === null ? null : total - head,
            gripSide: gripBox ? (gripBox.left >= text.right - 0.5 ? 'right' : 'other') : null,
            // The grip lives in the right-hand padding gutter, outside the content box that headings and values share.
            gripInGutter: gripBox ? gripBox.left >= contentRight - 0.5 && gripBox.right <= box.right + 0.5 : null,
            gripDy: gripBox ? gripBox.top + gripBox.height / 2 - (text.top + text.height / 2) : null,
            // How far a custom input's box pokes outside the content box (never under the grip).
            inputOvershoot: (() => { const input = row.cells[index].querySelector('input'); if (!input) return null; const rect = input.getBoundingClientRect(); return Math.max(contentLeft - rect.left, rect.right - contentRight, 0); })() };
    }).filter(Boolean);
};

test('the select header shows no title and the total cell shows a sigma, both keeping accessible names', async ({page}) => {
    await page.setViewportSize({width:2400,height:900});await install(page);
    const select=page.locator('thead th.planning-review-selection'),total=page.locator('tfoot th.planning-review-selection');
    // Select is the cell's accessible name; the only visible mark is the corner "+" button, which has no title text of its own.
    await expect(select).toHaveAttribute('aria-label','Select');
    await expect(select).toHaveText('');
    expect(await select.evaluate(node=>({children:[...node.children].map(child=>child.tagName+'.'+child.className.replace(/\s+/g,'.')),text:node.textContent.trim()}))).toEqual({children:[expect.stringMatching(/^SPAN\.planning-review-popover-anchor$/)],text:''});
    await expect(select.getByRole('button',{name:'+ Add column',exact:true})).toBeVisible();
    await expect(total).toHaveText('ΣTotal');
    expect(await total.evaluate(node=>({visible:node.firstElementChild.textContent,hiddenFromAT:node.firstElementChild.getAttribute('aria-hidden'),overflow:node.scrollWidth>node.clientWidth}))).toEqual({visible:'Σ',hiddenFromAT:'true',overflow:false});
    // Every column heading uses one typography.
    const typography=await page.locator('thead .planning-review-heading').evaluateAll(nodes=>[...new Set(nodes.map(node=>{const s=getComputedStyle(node);return [s.textTransform,s.fontWeight,s.fontSize,s.fontFamily].join('|');}))]);
    expect(typography).toHaveLength(1);
});

for (const mode of ['Epics', 'Stories']) test(`every ${mode} column shares one edge between its heading, values and totals, with the grip in the right gutter`, async ({page}) => {
    await page.setViewportSize({width:2400,height:900});await install(page);
    await page.getByRole('radio',{name:mode,exact:true}).click();
    if (mode === 'Epics') for (const [label,type] of [['Effort','Number'],['Notes','Text']]) {
        await page.getByRole('button',{name:'+ Add column',exact:true}).click();
        const dialog=page.getByRole('dialog',{name:'Add review column',exact:true});
        await dialog.getByLabel('Column name',{exact:true}).fill(label);await dialog.getByRole('radio',{name:type,exact:true}).click();
        await dialog.getByRole('button',{name:'Add column',exact:true}).click();
    }
    await page.getByRole('button',{name:'+ Add column',exact:true}).click();
    for (const name of ['Project','Component','Capacity','Project Track']) { const row=addDialog(page).getByRole('button',{name,exact:true}); if (await row.count()) await row.click(); }
    await page.keyboard.press('Escape');
    if (mode === 'Epics') { await page.getByRole('textbox',{name:'Effort for DEMO-10',exact:true}).fill('12.5');await page.getByRole('textbox',{name:'Notes for DEMO-10',exact:true}).fill('hello');await page.locator('#reference').click(); }
    const columns=await page.evaluate(alignmentAudit);
    expect(columns.length).toBeGreaterThan(10);
    for (const column of columns) {
        const detail=JSON.stringify(column);
        if (column.bodyDelta !== null) expect(Math.abs(column.bodyDelta),detail).toBeLessThan(1);
        if (column.totalDelta !== null) expect(Math.abs(column.totalDelta),detail).toBeLessThan(1);
        if (column.gripSide) expect(column.gripSide,detail).toBe('right');
        if (column.gripInGutter !== null) expect(column.gripInGutter,detail).toBe(true);
        if (column.gripDy !== null) expect(Math.abs(column.gripDy),detail).toBeLessThan(2);
        if (column.inputOvershoot !== null) expect(column.inputOvershoot,detail).toBeLessThan(1);
    }
    expect(columns.filter(column => column.gripSide).length).toBeGreaterThan(8);
    await page.screenshot({path:path.join(root,`tmp/217-ui/column-alignment-${mode}.png`)});
});

test('only Story-kind rows without points tint their Summary and points cells red; parents, placeholders and groups never do', async ({page}) => {
    await install(page,false,false,true);
    const tint='rgb(255, 241, 240)';
    const state=()=>page.locator('tbody tr').evaluateAll(rows=>rows.map(row=>{const bg=cell=>cell?getComputedStyle(cell).backgroundColor:null;const marked=[...row.cells].filter(cell=>cell.classList.contains('planning-review-summary')||cell.classList.contains('planning-review-storyPoints'));return {text:row.textContent.slice(0,40),tinted:bg(row.querySelector('td.planning-review-summary')),pointsTinted:bg(row.querySelector('td.planning-review-storyPoints')),othersPlain:[...row.cells].filter(cell=>!marked.includes(cell)).every(cell=>bg(cell)!=="rgb(255, 241, 240)"),synthetic:row.classList.contains('planning-review-synthetic')};}));
    // Epics: DEMO-10 has points, the readiness Epic rolls up 0 and the No Epic group is synthetic; none of these is an error the row can fix.
    let rows=await state();
    expect(rows.map(row=>row.tinted===tint),JSON.stringify(rows)).toEqual([false,false,false]);
    expect(rows.every(row=>row.pointsTinted!==tint&&row.othersPlain),JSON.stringify(rows)).toBe(true);
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    rows=await state();
    const tinted=rows.filter(row=>row.tinted===tint);
    expect(tinted.map(row=>row.text.includes('DEMO-3')),JSON.stringify(rows)).toEqual([true]);
    expect(tinted.every(row=>row.pointsTinted===tint&&row.othersPlain),JSON.stringify(rows)).toBe(true);
    expect(rows.filter(row=>row.synthetic).every(row=>row.tinted!==tint),JSON.stringify(rows)).toBe(true);
    await page.screenshot({path:path.join(root,'tmp/217-ui/zero-sp-tint.png'),fullPage:false});
});

// Children of a parent (Epics view): its points value is the one toggle; DEMO-10 owns DEMO-1 and DEMO-2, DEMO-20 has none, DEMO-3 is the No Epic group.
const openToggle = (page,key='DEMO-10') => page.getByRole('button',{name:`Show Stories of ${key}`,exact:true});
const closeToggle = (page,key='DEMO-10') => page.getByRole('button',{name:`Hide Stories of ${key}`,exact:true});
const reviewRows = page => page.locator('tbody tr').evaluateAll(rows=>rows.map(row=>row.dataset.reviewRow));
const textLeft = (row,selector) => row.locator(selector).first().evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);return range.getBoundingClientRect().left;});

test('a parent\'s expander at the start of its Summary line opens its children in the same table, indented, with one control', async ({page}) => {
    await page.setViewportSize({width:1440,height:900});await install(page);
    const parent=page.locator('tbody tr[data-review-row="epic:10"]');
    await expect(openToggle(page)).toHaveAttribute('aria-expanded','false');
    expect(await reviewRows(page)).toEqual(['epic:10','epic:20','group:no-epic']);
    await openToggle(page).click();
    await expect(closeToggle(page)).toHaveAttribute('aria-expanded','true');
    expect(await reviewRows(page)).toEqual(['epic:10','story:1','story:2','epic:20','group:no-epic']);
    const children=page.locator('tbody tr.planning-review-child-row');
    await expect(children).toHaveCount(2);
    expect(await children.evaluateAll(rows=>rows.map(row=>[row.dataset.rowKind,row.dataset.epicKey,row.dataset.issueKey,row.dataset.planningRowKey]))).toEqual([['story','DEMO-10','DEMO-1',undefined],['story','DEMO-10','DEMO-2',undefined]]);
    // The chevron is left of the title's ink on the same row; children's titles start to the right of the parent's.
    const titleInk='td.planning-review-summary .planning-review-truncated-value';
    const parentLeft=await textLeft(parent,titleInk);
    const chevron=await closeToggle(page).evaluate(node=>node.getBoundingClientRect());
    expect(chevron.left).toBeLessThan(parentLeft-8);
    expect(await closeToggle(page).evaluate(node=>node.closest('td').classList.contains('planning-review-summary'))).toBe(true);
    for (const index of [0,1]) expect(await textLeft(children.nth(index),titleInk)-parentLeft).toBeGreaterThanOrEqual(12);
    await page.screenshot({path:path.join(root,'tmp/217-ui/children-open.png')});
    // One control: the expander is the only button for it; the points cell is a plain number; rows without children keep an inert slot.
    await expect(page.locator('tbody button.planning-review-expand')).toHaveCount(2);   // DEMO-10 (children) and DEMO-20 (awaited children only)
    await expect(page.locator('tbody td.planning-review-storyPoints button')).toHaveCount(0);
    expect(await parent.locator('td.planning-review-storyPoints').innerText()).toBe('3');
    await expect(page.locator('tbody td.planning-review-selection button')).toHaveCount(0);
    await expect(page.locator('tbody tr[data-review-row="group:no-epic"] .planning-review-expand')).toHaveCount(0);
    expect(await textLeft(page.locator('tbody tr[data-review-row="epic:20"]'),titleInk)).toBeCloseTo(parentLeft,0);
    // Child rows are the Stories rows: key link, Status pill, selection, plain points; only native columns carry values.
    const first=children.first();
    await expect(first.locator('.planning-review-key a')).toHaveText('DEMO-1');
    await expect(first.locator('.planning-review-status .status-pill')).toHaveText('To Do');
    await expect(first.getByRole('checkbox',{name:'Select DEMO-1',exact:true})).toBeVisible();
    expect(await first.locator('td.planning-review-storyPoints').innerText()).toBe('1');
    await expect(first.getByLabel('team for DEMO-1')).toHaveCount(0);
    expect((await first.locator('td.planning-review-teamsInScope').innerText()).trim()).toBe('');
    await closeToggle(page).click();
    await expect(openToggle(page)).toHaveAttribute('aria-expanded','false');
    expect(await reviewRows(page)).toEqual(['epic:10','epic:20','group:no-epic']);
});

test('a child without points tints its Summary and points cells and carries the alert; its parent does not', async ({page}) => {
    await page.setViewportSize({width:1440,height:900});
    await install(page,false,false,false,false,{zeroChild:2,pointsEditor:true});
    const tint='rgb(255, 241, 240)';
    await openToggle(page).click();
    const bg=(row,selector)=>row.locator(selector).evaluate(node=>getComputedStyle(node).backgroundColor);
    const parent=page.locator('tbody tr[data-review-row="epic:10"]'),zero=page.locator('tbody tr[data-review-row="story:2"]'),normal=page.locator('tbody tr[data-review-row="story:1"]');
    expect(await bg(zero,'td.planning-review-summary')).toBe(tint);expect(await bg(zero,'td.planning-review-storyPoints')).toBe(tint);
    expect(await zero.locator('td').evaluateAll(cells=>cells.filter(cell=>!cell.classList.contains('planning-review-summary')&&!cell.classList.contains('planning-review-storyPoints')).every(cell=>getComputedStyle(cell).backgroundColor!=='rgb(255, 241, 240)'))).toBe(true);
    for (const row of [parent,normal]) { expect(await bg(row,'td.planning-review-summary')).not.toBe(tint);expect(await bg(row,'td.planning-review-storyPoints')).not.toBe(tint); }
    await expect(zero).toHaveClass(/planning-review-zero-sp/);await expect(parent).not.toHaveClass(/planning-review-zero-sp/);
    // The Story row's alert says where to act; the parent (total 1) and the other child show none.
    await expect(zero.locator('[data-planning-row-info="alert"] svg')).toHaveCount(1);await expect(zero.locator('[data-planning-row-info="alert"]')).toHaveText('');
    await expect(parent.locator('[data-planning-row-info="alert"]')).toHaveCount(0);await expect(normal.locator('[data-planning-row-info="alert"]')).toHaveCount(0);
    await zero.locator('[data-planning-row-info="alert"] button').hover();
    await expect(page.getByRole('tooltip')).toHaveText('Missing Story Points: type a number in this row');
    await page.waitForTimeout(300);await page.screenshot({path:path.join(root,'tmp/217-ui/alert-hover.png')});
    // Clicking it opens that row's own points input for typing.
    await zero.locator('[data-planning-row-info="alert"] button').click();
    await expect(page.getByLabel('points for DEMO-2',{exact:true})).toBeFocused();
});

test('a parent whose children all lack points shows the alert at the right of its Summary cell; clicking it shows them', async ({page}) => {
    await page.setViewportSize({width:1440,height:900});
    await install(page,false,false,false,false,{zeroChild:[1,2]});
    const parent=page.locator('tbody tr[data-review-row="epic:10"]');
    const alert=parent.locator('[data-planning-row-info="alert"] button');
    await expect(alert.locator('svg circle')).toHaveCount(1);await expect(alert).toHaveText('');
    expect(await parent.locator('td.planning-review-storyPoints').innerText()).toBe('0');
    await expect(parent).not.toHaveClass(/planning-review-zero-sp/);
    await alert.hover();
    await expect(page.getByRole('tooltip')).toHaveText('2 Stories have no Story Points: click to show them');
    await expect(openToggle(page)).toHaveAttribute('aria-expanded','false');
    await alert.click();
    await expect(closeToggle(page)).toHaveAttribute('aria-expanded','true');
    await expect(page.locator('tbody tr.planning-review-child-row')).toHaveCount(2);
    // A second click collapses them again, and a third opens them once more.
    await alert.click();
    await expect(openToggle(page)).toHaveAttribute('aria-expanded','false');
    await expect(page.locator('tbody tr.planning-review-child-row')).toHaveCount(0);
    await alert.click();
    await expect(closeToggle(page)).toHaveAttribute('aria-expanded','true');
    await expect(page.locator('tbody tr.planning-review-child-row')).toHaveCount(2);
    await page.mouse.move(0,0);await page.waitForTimeout(300);await page.screenshot({path:path.join(root,'tmp/217-ui/alert-parent-open.png')});
    // The readout now points at the rows below; the readiness Epic (no children, one pill) is untouched.
    await alert.hover();
    await expect(page.getByRole('tooltip')).toHaveText('2 Stories have no Story Points: type a number in each row below, click to hide them');
    await expect(page.locator('tbody tr[data-review-row="epic:20"] [data-planning-row-info="alert"]')).toHaveCount(0);
});

test('the row trigger is pinned to the right edge of the Summary cell and the expander leads the title, on short and long titles', async ({page}) => {
    await page.setViewportSize({width:1440,height:900});
    await install(page,false,true,false,false,{zeroChild:[1,2]});   // long titles; DEMO-10 shows the alert, DEMO-20 the pill
    for (const key of ['epic:10','epic:20']) {
        const row=page.locator(`tbody tr[data-review-row="${key}"]`);
        const geometry=await row.evaluate(node=>{const cell=node.querySelector('td.planning-review-summary'),trigger=node.querySelector('[data-planning-row-info] button, [data-planning-row-info].planning-review-awaiting-trigger'),title=node.querySelector('.planning-review-truncated-value');
            return {gap:cell.getBoundingClientRect().right-trigger.getBoundingClientRect().right,titleClipped:title.scrollWidth>title.clientWidth,titleRight:title.getBoundingClientRect().right,triggerLeft:trigger.getBoundingClientRect().left};});
        expect(geometry.gap,key).toBeGreaterThanOrEqual(0);expect(geometry.gap,key).toBeLessThanOrEqual(12);
        expect(geometry.titleRight,key).toBeLessThanOrEqual(geometry.triggerLeft+1);
        expect(geometry.titleClipped,key).toBe(true);   // long titles stay one ellipsized line
    }
    // The same pin on a short title.
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const storyRow=page.locator('tbody tr[data-review-row="story:1"]');
    await expect(storyRow.locator('[data-planning-row-info="alert"]')).toHaveCount(1);
    const gap=await storyRow.evaluate(node=>node.querySelector('td.planning-review-summary').getBoundingClientRect().right-node.querySelector('[data-planning-row-info] button').getBoundingClientRect().right);
    expect(gap).toBeGreaterThanOrEqual(0);expect(gap).toBeLessThanOrEqual(12);
    await page.screenshot({path:path.join(root,'tmp/217-ui/alert-stories-view.png')});
});

test('editing a child\'s points updates its parent\'s number; totals count parents only, collapsed or open', async ({page}) => {
    await install(page,false,false,false,false,{pointsEditor:true});
    const total=()=>page.locator('tfoot td.planning-review-storyPoints:not(.planning-review-docked-table *)').first().innerText();
    const parentPoints=()=>page.locator('tbody tr[data-review-row="epic:10"] td.planning-review-storyPoints').innerText();
    expect(await total()).toBe('6');   // DEMO-10 (3) + readiness Epic (0) + No Epic group (3)
    await openToggle(page).click();
    expect(await total()).toBe('6');
    const points=page.getByLabel('points for DEMO-1',{exact:true});
    await points.fill('5');await points.press('Enter');
    expect(await parentPoints()).toBe('7');
    expect(await total()).toBe('10');
    await closeToggle(page).click();
    expect(await parentPoints()).toBe('7');
    expect(await total()).toBe('10');
});

test('a child\'s checkbox selects that Story alone; the parent checkbox still selects all its children', async ({page}) => {
    await install(page);await openToggle(page).click();
    const box=key=>page.getByRole('checkbox',{name:`Select ${key}`,exact:true});
    await box('DEMO-1').check();
    await expect(box('DEMO-2')).not.toBeChecked();
    expect(await box('DEMO-10').evaluate(node=>node.indeterminate)).toBe(true);
    await box('DEMO-10').check();
    await expect(box('DEMO-1')).toBeChecked();await expect(box('DEMO-2')).toBeChecked();
});

test('sorting keeps each open parent\'s children right under it, in the sorted child order', async ({page}) => {
    await install(page);await openToggle(page).click();
    await page.getByRole('button',{name:/^Sprint SP/}).first().click();
    expect(await reviewRows(page)).toEqual(['epic:20','epic:10','story:1','story:2','group:no-epic']);
    await page.getByRole('button',{name:/^Sprint SP/}).first().click();
    expect(await reviewRows(page)).toEqual(['epic:10','story:2','story:1','group:no-epic','epic:20']);
});

test('opening children changes neither the header, nor any row height, nor the table or page width', async ({page}) => {
    await page.setViewportSize({width:1440,height:900});await install(page);
    const measureAll=()=>page.evaluate(()=>{const table=document.querySelector('.planning-review-table:not(.planning-review-docked-table)');const rect=node=>node.getBoundingClientRect();
        return {head:rect(table.tHead).height,headerCells:[...table.tHead.rows[0].cells].map(cell=>Math.round(rect(cell).width)),parent:rect(table.querySelector('tr[data-review-row="epic:10"]')).height,plain:rect(table.querySelector('tr[data-review-row="epic:20"]')).height,
            table:rect(table).width,scroll:document.querySelector('.planning-review-scroll').scrollWidth,page:document.documentElement.scrollWidth,children:[...table.querySelectorAll('tr.planning-review-child-row')].map(row=>rect(row).height)};});
    const before=await measureAll();
    expect(before.parent).toBe(before.plain);
    await openToggle(page).click();
    const after=await measureAll();
    expect({...after,children:[]}).toEqual({...before,children:[]});
    for (const height of after.children) expect(height).toBeLessThanOrEqual(before.parent);
    // Hover paints inside the control's own box: an inset ring, no transform, no layout change.
    await closeToggle(page).hover();await page.waitForTimeout(300);
    const hover=await closeToggle(page).evaluate(node=>{const style=getComputedStyle(node);return {shadow:style.boxShadow,transform:style.transform,transition:style.transitionProperty};});
    expect(hover.shadow).toContain('inset');expect(hover.transform).toBe('none');expect(hover.transition).not.toBe('all');
    expect(await measureAll()).toEqual(after);
});

test('Add column popover is a compact form in the shared popover grammar with a single-line Show hidden list', async ({page}) => {
    await page.setViewportSize({width:1280,height:850});await install(page);
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    await page.getByRole('button',{name:'+ Add column',exact:true}).click();
    const popup=addDialog(page);
    await expect(popup.getByLabel('Column name',{exact:true})).toBeFocused();
    await expect(popup.locator('.pop-opt:focus-visible')).toHaveCount(0);
    expect((await popup.boundingBox()).width).toBeLessThanOrEqual(320);
    await expect(popup.locator('.pop-subject')).toHaveText('Add column · Stories');
    await expect(popup.locator('.pop-facet')).toHaveText(['Show hidden']);
    await expect(popup.getByText('Shared with everyone in this Department group.',{exact:true})).toBeVisible();
    await expect(popup.getByRole('button',{name:/^Move /})).toHaveCount(0);
    await expect(popup.getByRole('button',{name:'Done',exact:true})).toHaveCount(0);
    await expect(popup.getByRole('textbox')).toHaveCount(1);
    const hidden=await popup.locator('.pop-list > button').evaluateAll(nodes=>nodes.map(node=>({text:node.textContent.trim(),pressed:node.getAttribute('aria-pressed'),height:node.getBoundingClientRect().height})));
    expect(hidden.map(row=>row.text),JSON.stringify(hidden)).toEqual(['Project','Component','Capacity','Project Track']);
    expect(hidden.every(row=>row.pressed==='false')).toBe(true);
    expect(Math.max(...hidden.map(row=>row.height)),JSON.stringify(hidden)).toBeLessThan(32);
    expect(Math.max(...hidden.map(row=>row.height))-Math.min(...hidden.map(row=>row.height)),JSON.stringify(hidden)).toBeLessThan(3);
    // Archived review columns are not listed and cannot be restored here.
    await page.keyboard.press('Escape');
    await hideColumn(page,'Cost 7');await page.getByRole('button',{name:'Cost 6 column options',exact:true}).click();
    await page.getByRole('dialog',{name:'Cost 6 column options',exact:true}).getByRole('button',{name:'Archive column…',exact:true}).click();
    await page.getByRole('button',{name:'Archive',exact:true}).click();
    await page.getByRole('button',{name:'+ Add column',exact:true}).click();
    await expect(popup.getByRole('button',{name:'Cost 7',exact:true})).toHaveCount(1);
    await expect(popup.getByRole('button',{name:'Cost 6',exact:true})).toHaveCount(0);
    await expect(popup.getByText('archived',{exact:false})).toHaveCount(0);
    await page.screenshot({path:path.join(root,'tmp/217-ui/add-popover-after.png'),fullPage:true});
    await page.getByRole('radio',{name:'Epics',exact:true}).click();
    await expect(popup).toHaveCount(0);
    await page.getByRole('button',{name:'+ Add column',exact:true}).click();
    await expect(addDialog(page).locator('.pop-subject')).toHaveText('Add column · Epics');
});

test('Show hidden restores and the header menu hides Jira and review columns as a draft layout change', async ({page}) => {
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    for(const name of ['Assignee','Cost 3']) {
        await expect(page.getByRole('columnheader',{name,exact:true})).toHaveCount(1);
        await hideColumn(page,name);
        await expect(page.getByRole('columnheader',{name,exact:true})).toHaveCount(0);
        await page.getByRole('button',{name:'+ Add column',exact:true}).click();
        await addDialog(page).getByRole('button',{name,exact:true}).click();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('columnheader',{name,exact:true})).toHaveCount(1);
    }
    await hideColumn(page,'Cost 3');
    await expect(page.getByRole('columnheader',{name:'Cost 3',exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>({dirty:window.harness.state().dirty,saves:window.harness.saveCount()}))).toEqual({dirty:true,saves:0});
});

test('review column rename is inline: Enter and blur save, Escape cancels and keeps the menu open', async ({page}) => {
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const label=id=>page.evaluate(columnId=>window.harness.state().columns.find(column=>column.id===columnId).label,id);
    const open=async name=>{await page.getByRole('button',{name:`${name} column options`,exact:true}).click();const popup=page.getByRole('dialog',{name:`${name} column options`,exact:true});await popup.getByRole('button',{name:'Rename',exact:true}).click();return popup;};
    const field=(popup,name)=>popup.getByRole('textbox',{name:`Name for ${name}`,exact:true});
    let popup=await open('Cost 0');await expect(field(popup,'Cost 0')).toBeFocused();
    await field(popup,'Cost 0').fill('Cost estimate');await field(popup,'Cost 0').press('Enter');
    await expect(popup.getByRole('textbox')).toHaveCount(0);
    expect(await label('cost0')).toBe('Cost estimate');
    await expect(page.getByRole('columnheader',{name:'Cost estimate',exact:true})).toBeVisible();
    expect(await page.evaluate(()=>({dirty:window.harness.state().dirty,actions:window.harness.actions()}))).toEqual({dirty:true,actions:expect.arrayContaining(['column_renamed'])});
    await page.keyboard.press('Escape');
    popup=await open('Cost 1');await field(popup,'Cost 1').fill('Discarded');await field(popup,'Cost 1').press('Escape');
    await expect(popup).toBeVisible();await expect(popup.getByRole('textbox')).toHaveCount(0);
    expect(await label('cost1')).toBe('Cost 1');
    await page.keyboard.press('Escape');
    popup=await open('Cost 2');await field(popup,'Cost 2').fill('Saved on blur');await popup.locator('.pop-subject').click();
    expect(await label('cost2')).toBe('Saved on blur');
    await page.keyboard.press('Escape');
    popup=await open('Cost 3');await field(popup,'Cost 3').fill('   ');await field(popup,'Cost 3').press('Enter');
    await expect(popup.getByRole('alert')).toContainText('1–80');
    expect(await label('cost3')).toBe('Cost 3');
    await page.keyboard.press('Escape');
    popup=await open('Cost 4');await field(popup,'Cost 4').fill('Saved outside');await page.locator('#reference').click();
    await expect(popup).toHaveCount(0);
    expect(await label('cost4')).toBe('Saved outside');
});

test('keyboard reorder steps over hidden optional columns instead of swapping with them', async ({page}) => {
    await page.setViewportSize({width:2400,height:900});
    await install(page);
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const headers=()=>page.locator('thead th').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')).filter(label=>label&&label!=='Select'));
    const before=await headers();
    expect(before.indexOf('Cost 0'),JSON.stringify(before)).toBe(before.indexOf('Assignee')+1);
    await page.getByRole('button',{name:'Move Cost 0 column',exact:true}).focus();
    await page.keyboard.press('ArrowLeft');
    const after=await headers();
    expect(after.indexOf('Cost 0'),JSON.stringify(after)).toBe(after.indexOf('Assignee')-1);
    await page.keyboard.press('ArrowRight');
    const back=await headers();
    expect(back.indexOf('Cost 0'),JSON.stringify(back)).toBe(back.indexOf('Assignee')+1);
});

test('Delivery Owner is a hidden Epic column showing the owner or Not set, and Assignee cells carry the person mark (#336)', async({page})=>{
    await install(page);
    await page.getByRole('radio',{name:'Epics',exact:true}).click();
    await expect(page.getByRole('columnheader',{name:'Delivery Owner',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'+ Add column',exact:true}).click();
    await addDialog(page).getByRole('button',{name:'Delivery Owner',exact:true}).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('columnheader',{name:'Delivery Owner',exact:true})).toHaveCount(1);
    const owner=id=>page.locator(`tr[data-review-row="epic:${id}"] td.planning-review-deliveryOwner`);
    await expect(owner('10')).toHaveText('Delivery Owner One');
    await expect(owner('20')).toHaveText('Not set');
    for(const id of ['10','20']) {
        const mark=owner(id).locator('.task-assignee-icon');
        await expect(mark).toHaveCount(1);
        expect(await mark.evaluate(node=>{const r=node.getBoundingClientRect(),cell=node.closest('td').getBoundingClientRect();return r.width===14&&r.height===14&&r.top>=cell.top&&r.bottom<=cell.bottom;})).toBe(true);
    }
    await expect(page.locator('tr[data-review-row="epic:10"] td.planning-review-assignee .task-assignee-icon')).toHaveCount(1);
});

for(const mode of ['Epics','Stories']) test(`optional metadata hidden by default and explicit visibility persists in ${mode}`,async({page})=>{
    await install(page);
    await page.getByRole('radio',{name:mode,exact:true}).click();
    // Delivery Owner is an Epic-row column (#336).
    const optional=[...(mode==='Epics'?['Delivery Owner']:[]),'Component','Project','Capacity','Project Track'];
    for(const name of optional) await expect(page.getByRole('columnheader',{name,exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'+ Add column',exact:true}).click();
    const popup=addDialog(page);
    for(const name of optional) await expect(popup.getByRole('button',{name,exact:true})).toHaveAttribute('aria-pressed','false');
    for(const name of ['Key','Summary','Status','Priority']) await expect(popup.getByRole('button',{name,exact:true})).toHaveCount(0);
    for(const name of optional) await popup.getByRole('button',{name,exact:true}).click();
    await expect(popup.locator('.pop-facet')).toHaveCount(0);
    await page.keyboard.press('Escape');
    for(const name of optional) await expect(page.getByRole('columnheader',{name,exact:true})).toHaveCount(1);
    await page.getByRole('button',{name:'Save plan',exact:true}).click();await page.evaluate(()=>window.harness.reload());
    for(const name of optional) await expect(page.getByRole('columnheader',{name,exact:true})).toHaveCount(1);
    for(const name of optional) await hideColumn(page,name);
    await page.getByRole('button',{name:'Save plan',exact:true}).click();await page.evaluate(()=>window.harness.reload());
    for(const name of optional) await expect(page.getByRole('columnheader',{name,exact:true})).toHaveCount(0);
    await page.screenshot({path:path.join(root,`tmp/217-ui/optional-columns-${mode}.png`),fullPage:true});
});

test('Capacity hover and keyboard focus retain readable light Included and Excluded chips',async({page})=>{
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    await showHiddenColumn(page,'Capacity');
    for(const [key,background,color] of [['DEMO-1','rgb(236, 253, 245)','rgb(22, 101, 52)'],['DEMO-2','rgb(241, 245, 249)','rgb(102, 102, 102)']]){
        const control=page.getByRole('button',{name:'inclusion for '+key,exact:true});
        await control.hover();await expect(control).toHaveCSS('background-color',background);await expect(control).toHaveCSS('color',color);
        await expect(control).toHaveCSS('transform','none');await expect(control).toHaveCSS('box-shadow','rgb(47, 128, 237) 0px 0px 0px 1px inset, rgba(47, 128, 237, 0.25) 0px 0px 0px 3px inset');await expect(control).toHaveCSS('filter','none');
        await page.mouse.move(0,0);await page.keyboard.press('Tab');await control.focus();
        await expect(control).toBeFocused();await expect(control).toHaveCSS('outline-style','solid');
        expect(await control.evaluate(node=>getComputedStyle(node).backgroundColor)).not.toBe('rgb(17, 17, 17)');
    }
    await page.getByRole('button',{name:'inclusion for DEMO-1',exact:true}).hover();
    await page.screenshot({path:path.join(root,'tmp/217-ui/capacity-hover-readable.png'),fullPage:true});
});

test('an Epic awaiting a Story keeps a one-line row with a chip beside its title, even for a long title', async ({page}) => {
    await page.setViewportSize({width:1500,height:900});await install(page,false,true);
    const rows=page.locator('tbody tr');
    const heights=await rows.evaluateAll(nodes=>nodes.slice(0,2).map(node=>node.getBoundingClientRect().height));
    expect(Math.abs(heights[0]-heights[1]),JSON.stringify(heights)).toBeLessThan(1.5);
    await expect(rows.nth(1).locator('.planning-review-awaiting')).toHaveText('⚠️1');
    const geometry=await rows.nth(1).evaluate(row=>{
        const cell=row.querySelector('td.planning-review-summary'),title=cell.querySelector('.planning-review-truncated-value'),chip=cell.querySelector('.planning-review-awaiting');
        const t=title.getBoundingClientRect(),c=chip.getBoundingClientRect(),w=cell.getBoundingClientRect();
        return {sameLine:c.top<t.bottom&&c.bottom>t.top,chipInside:c.left>=w.left&&c.right<=w.right,truncated:title.scrollWidth>title.clientWidth,secondLine:Boolean(cell.querySelector('.planning-review-requirement'))};
    });
    expect(geometry).toEqual({sameLine:true,chipInside:true,truncated:true,secondLine:false});
    await page.screenshot({path:path.join(root,'tmp/217-ui/awaiting-chip-long-title.png')});
});

test('an orphan Story keeps the normal row height and names its Epic only in the Epic column', async ({page}) => {
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const rows=page.locator('tbody tr');
    const orphan=rows.filter({hasText:'DEMO-3'}),neighbour=rows.filter({hasText:'DEMO-1'});
    const heights=[(await orphan.boundingBox()).height,(await neighbour.boundingBox()).height];
    expect(Math.abs(heights[0]-heights[1]),JSON.stringify(heights)).toBeLessThan(1.5);
    await expect(orphan.locator('td.planning-review-summary')).not.toContainText('No Epic');
    await expect(orphan.locator('td.planning-review-epic')).toHaveText('No Epic');
});

test('heading click cycles ascending, descending, off and the index appears only with several criteria', async ({page}) => {
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const cost0=page.locator('.planning-review-heading',{hasText:/^Cost 0/}),cost1=page.locator('.planning-review-heading',{hasText:/^Cost 1/});
    await cost0.click();await expect(cost0).toHaveText('Cost 0 ↑');
    await cost0.click();await expect(cost0).toHaveText('Cost 0 ↓');
    await cost0.click();await expect(cost0).toHaveText('Cost 0');
    await cost0.click();await cost1.click({modifiers:['Shift']});
    await expect(cost0).toHaveText('Cost 0 1↑');await expect(cost1).toHaveText('Cost 1 2↑');
});

test('Discard and Save review appear only while the review has changes', async ({page}) => {
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const save=page.getByRole('button',{name:'Save plan',exact:true}),discard=page.getByRole('button',{name:'Discard changes',exact:true});
    await expect(save).toHaveCount(0);await expect(discard).toHaveCount(0);
    await expect(page.getByText('Unsaved',{exact:true})).toHaveCount(0);
    const toolbar=page.locator('.planning-review-controls');
    const clean=(await toolbar.boundingBox()).height;
    await page.getByRole('textbox',{name:'Cost 0 for DEMO-1',exact:true}).fill('99');
    await expect(save).toBeVisible();await expect(discard).toBeVisible();
    expect((await toolbar.boundingBox()).height).toBe(clean);
    await discard.click();await page.getByRole('button',{name:'Keep',exact:true}).click();
    expect(await page.evaluate(()=>window.harness.state().dirty)).toBe(true);
    await discard.click();await discard.click();
    expect(await page.evaluate(()=>window.harness.state().dirty)).toBe(false);
    await expect(save).toHaveCount(0);await expect(discard).toHaveCount(0);
});

test('Save review sends one save and the review actions disappear', async ({page}) => {
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    await page.getByRole('textbox',{name:'Cost 0 for DEMO-1',exact:true}).fill('99');
    await page.getByRole('button',{name:'Save plan',exact:true}).click();
    await expect(page.getByRole('button',{name:'Save plan',exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>window.harness.saveCount())).toBe(1);
    expect(await page.evaluate(()=>window.harness.state().dirty)).toBe(false);
});

test('Key and Epic links use the ENG neutral link style instead of the browser default', async ({page}) => {
    await install(page);
    const style=link=>link.evaluate(node=>({link:getComputedStyle(node).color,cell:getComputedStyle(node.closest('td')).color,line:getComputedStyle(node).textDecorationLine}));
    const key=page.getByRole('link',{name:'DEMO-10',exact:true});
    await expect(key).toHaveClass(/task-key-link/);
    const keyStyle=await style(key);expect(keyStyle.link).toBe(keyStyle.cell);expect(keyStyle.line).toBe('none');
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const epic=page.getByRole('link',{name:'Epic summary',exact:true}).first();
    await expect(epic).toHaveClass(/task-key-link/);
    const epicStyle=await style(epic);expect(epicStyle.link).toBe(epicStyle.cell);expect(epicStyle.line).toBe('none');
});

const pillOf=(page,key)=>page.locator(`tbody tr[data-review-row="epic:${key}"] .planning-review-awaiting-trigger`);
const awaitedRows=page=>page.locator('tbody tr.planning-review-requirement-row');
const footerTotal=page=>page.locator('tfoot').innerText();
test('the missing-children pill opens one placeholder per uncovered Team in place, and a parent with only awaited children expands too',async({page})=>{
    await page.setViewportSize({width:1440,height:900});await install(page);
    const totalBefore=await footerTotal(page);
    await page.mouse.move(0,0);await page.waitForTimeout(300);await page.screenshot({path:path.join(root,'tmp/217-ui/collapsed.png')});
    // The parent with no real children still has a chevron; the pill and the chevron do the same thing.
    await expect(openToggle(page,'DEMO-20')).toHaveAttribute('aria-expanded','false');
    await pillOf(page,'20').click();
    await expect(closeToggle(page,'DEMO-20')).toHaveAttribute('aria-expanded','true');
    expect(await reviewRows(page)).toEqual(['epic:10','epic:20','requirement:required','group:no-epic']);
    await expect(page.getByRole('tooltip')).toHaveText('1 Story missing: Beta');   // the readout stays pinned
    // A second click on the pill hides the placeholders again; a third shows them.
    await pillOf(page,'20').click();
    expect(await reviewRows(page)).toEqual(['epic:10','epic:20','group:no-epic']);
    await expect(openToggle(page,'DEMO-20')).toHaveAttribute('aria-expanded','false');
    await pillOf(page,'20').click();
    expect(await reviewRows(page)).toEqual(['epic:10','epic:20','requirement:required','group:no-epic']);
    await expect(closeToggle(page,'DEMO-20')).toHaveAttribute('aria-expanded','true');
    const placeholder=awaitedRows(page);
    // Same wording as the Stories view's requirement row, no key, never selectable or editable, outside the totals.
    const summary=(await placeholder.locator('td.planning-review-summary').innerText()).trim();
    expect(summary).toBe('Readiness Epic: Story awaiting creation for Beta');
    await expect(placeholder.locator('td.planning-review-key')).toHaveText('Not created');
    await expect(placeholder.locator('td.planning-review-status')).toHaveText('Awaiting creation');
    await expect(placeholder.getByRole('checkbox')).toBeDisabled();
    await expect(placeholder.locator('input, textarea, select, a, button')).toHaveCount(1);   // only the disabled checkbox
    expect(await placeholder.evaluate(row=>[row.dataset.planningRowKey,row.dataset.issueKey,row.dataset.epicKey,row.classList.contains('planning-review-synthetic'),row.classList.contains('planning-review-zero-sp')])).toEqual([undefined,undefined,undefined,true,false]);
    expect(await footerTotal(page)).toBe(totalBefore);
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    expect((await page.locator('tbody tr[data-review-row="requirement:required"] td.planning-review-summary').innerText()).trim()).toBe(summary);
    await page.getByRole('radio',{name:'Epics',exact:true}).click();
    // The view switch keeps it open; the chevron closes it and opens it again from the collapsed parent.
    await expect(awaitedRows(page)).toHaveCount(1);
    await closeToggle(page,'DEMO-20').click();
    await expect(awaitedRows(page)).toHaveCount(0);
    await openToggle(page,'DEMO-20').click();
    await expect(awaitedRows(page)).toHaveCount(1);
});

test('awaited children follow the real children, indent like them and carry the Stories Required alert tint',async({page})=>{
    await page.setViewportSize({width:1440,height:900});await install(page,false,false,false,false,{requireOn10:true,zeroChild:[1,2]});
    const totalBefore=await footerTotal(page);
    const parent=page.locator('tbody tr[data-review-row="epic:10"]');
    const titleInk='td.planning-review-summary .planning-review-truncated-value';
    // Zero total and an awaited child: the pill is the one trigger; its readout leads with the zero-points line, then names the Team.
    await expect(parent.locator('[data-planning-row-info="alert"]')).toHaveCount(0);
    await pillOf(page,'10').hover();
    expect((await page.getByRole('tooltip').innerText()).split('\n').map(line=>line.trim()).filter(Boolean)).toEqual(['2 Stories have no Story Points: click to show them','1 Story missing: Gamma']);
    await pillOf(page,'10').click();
    expect(await reviewRows(page)).toEqual(['epic:10','story:1','story:2','requirement:required-10','epic:20','group:no-epic']);
    const real=page.locator('tbody tr[data-review-row="story:1"]'),placeholder=awaitedRows(page);
    await expect(placeholder).toHaveCount(1);
    expect(await textLeft(placeholder,titleInk)).toBeCloseTo(await textLeft(real,titleInk),0);
    expect(await textLeft(placeholder,titleInk)).toBeGreaterThan(await textLeft(parent,titleInk)+12);
    // The tint is the Stories Required alert's: the Missing Story Points ink at 10% over the page background, on every cell; never the red tint.
    const paint=await placeholder.locator('td').evaluateAll(cells=>cells.map(cell=>{const style=getComputedStyle(cell);return {image:style.backgroundImage,color:style.backgroundColor};}));
    expect(paint).toHaveLength(await placeholder.locator('td').count());
    for (const cell of paint) {
        const match=/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\)/.exec(cell.image);
        expect(match,cell.image).not.toBeNull();
        expect([+match[1]*255,+match[2]*255,+match[3]*255]).toEqual([expect.closeTo(250,0),expect.closeTo(140,0),expect.closeTo(22,0)]);
        expect(+match[4]).toBeCloseTo(0.1,2);
        expect(cell.color).not.toBe('rgba(0, 0, 0, 0)');expect(cell.color).not.toBe('rgb(255, 241, 240)');
    }
    // Real children never take it; totals are the real rows only; the placeholder takes no checkbox, editor or reading anchor.
    expect(await real.locator('td').evaluateAll(cells=>cells.some(cell=>getComputedStyle(cell).backgroundImage.includes('color(srgb')))).toBe(false);
    expect(await footerTotal(page)).toBe(totalBefore);
    await expect(placeholder.getByRole('checkbox')).toBeDisabled();
    expect(await placeholder.getAttribute('data-planning-row-key')).toBeNull();
    await page.screenshot({path:path.join(root,'tmp/217-ui/pill-expanded-placeholders.png')});
    // Geometry: only the added row changes the table; the parent keeps its height.
    expect(await parent.evaluate(row=>row.getBoundingClientRect().height)).toBe(await page.locator('tbody tr[data-review-row="epic:20"]').evaluate(row=>row.getBoundingClientRect().height));
});

test.describe('warning icon at 2x',()=>{
    test.use({deviceScaleFactor:2});
    test('the zero-points warning is a disc with an exclamation mark in the alert ink, distinct from the (i)',async({page})=>{
        await page.setViewportSize({width:1440,height:900});await install(page,false,false,false,false,{zeroChild:[1,2]});
        const alert=page.locator('tbody tr[data-review-row="epic:10"] [data-planning-row-info="alert"] button');
        const shape=await alert.evaluate(node=>{const svg=node.querySelector('svg'),box=svg.getBoundingClientRect(),style=getComputedStyle(node);return {w:box.width,h:box.height,color:style.color,disc:svg.querySelector('circle').getAttribute('fill'),mark:getComputedStyle(svg.querySelector('path')).stroke,radius:style.borderRadius,buttonW:node.getBoundingClientRect().width};});
        expect(shape).toMatchObject({w:14,h:14,color:'rgb(250, 140, 22)',disc:'currentColor',radius:'50%',buttonW:24});
        expect(shape.mark).not.toBe(shape.color);
        await page.mouse.move(0,0);await page.waitForTimeout(300);
        await alert.screenshot({path:path.join(root,'tmp/217-ui/alert-glyph-rest-2x.png')});
        await page.locator('tbody tr[data-review-row="epic:10"]').screenshot({path:path.join(root,'tmp/217-ui/alert-collapsed-2x.png')});
        await alert.hover();await page.waitForTimeout(300);
        await alert.screenshot({path:path.join(root,'tmp/217-ui/alert-glyph-hover-2x.png')});
        await page.locator('tbody tr[data-review-row="epic:10"]').screenshot({path:path.join(root,'tmp/217-ui/alert-glyph-2x.png')});
        await page.screenshot({path:path.join(root,'tmp/217-ui/alert-hover.png')});
    });
});

test('uncreated Epic appears and its awaiting Story has a linked, noneditable placeholder',async({page})=>{
    await install(page);
    const epic=page.locator('tbody tr').filter({has:page.getByRole('link',{name:'DEMO-20',exact:true})});
    await expect(epic.getByLabel('1 Story missing: Beta')).toHaveText('⚠️1');await expect(epic.getByRole('checkbox')).toBeDisabled();
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const placeholder=page.locator('tbody tr').filter({hasText:'Story awaiting creation for Beta'});
    await expect(placeholder).toHaveCount(1);await expect(placeholder).toContainText('Not created');await expect(placeholder).toContainText('Awaiting creation');
    await expect(placeholder.getByRole('link',{name:'Readiness Epic',exact:true})).toHaveAttribute('href','https://jira.example/browse/DEMO-20');
    await expect(placeholder.getByRole('checkbox')).toBeDisabled();await expect(placeholder.getByRole('textbox')).toHaveCount(0);
    await expect(placeholder.locator('.planning-review-storyPoints')).toHaveText('—');await expect(page.locator('tfoot .planning-review-storyPoints')).toHaveText('6');
    await page.screenshot({path:path.join(root,'tmp/217-ui/uncreated-story-placeholder.png'),fullPage:true});
});

for (const width of [1440, 2400]) test(`column widths fit their content instead of spreading sparse fields at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:900});await install(page);
    await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const cells=await page.locator('thead th').evaluateAll(nodes=>Object.fromEntries(nodes.map(node=>[node.getAttribute('aria-label')||node.textContent,{width:node.getBoundingClientRect().width,scroll:node.scrollWidth,client:node.clientWidth}])));
    await page.screenshot({path:path.join(root,`tmp/217-ui/column-widths-${width}.png`),fullPage:true});
    expect(cells.Status.width).toBeLessThanOrEqual(150);
    expect(cells.Priority.width).toBeLessThanOrEqual(110);
    expect(cells['Project Track']).toBeUndefined();
    expect(cells['Cost 0'].width).toBeLessThanOrEqual(132);   // the 112px editor column plus the 20px column-menu lane
    for(const [name,cell] of Object.entries(cells)) expect(cell.scroll,name).toBeLessThanOrEqual(cell.client+1);
});

for(const width of [1440]) test(`review toolbar holds only the row switch and its popups do not shift the table at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:900});await install(page);
    const toolbar=page.locator('.planning-review-controls');
    await expect(toolbar.getByText('Rows',{exact:true})).toHaveCount(0);
    await expect(page.getByText('Drag column handles to reorder.',{exact:false})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Refresh review',exact:true})).toHaveCount(0);
    await expect(toolbar.getByRole('button',{name:'Save plan',exact:true})).toHaveCount(0);
    await expect(toolbar.getByRole('button',{name:'Review options',exact:true})).toHaveCount(0);
    // Column work lives in the header: no toolbar "+ Column" or "Columns" buttons and no management dialog.
    await expect(toolbar.getByRole('button',{name:'+ Column',exact:true})).toHaveCount(0);
    await expect(toolbar.getByRole('button',{name:'Columns',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Columns',exact:true})).toHaveCount(0);
    await expect(toolbar.locator('button.planning-action-button')).toHaveCount(0);
    await expect(toolbar.getByRole('radiogroup',{name:'Planning review rows'})).toHaveClass(/eng-mode-control/);
    const table=page.locator('.planning-review-scroll'),before=await table.boundingBox();
    const corner=page.getByRole('button',{name:'+ Add column',exact:true});
    await corner.hover();
    expect(await corner.evaluate(node=>getComputedStyle(node).transform)).toBe('none');
    await corner.click();
    const popup=addDialog(page);await expect(popup).toBeVisible();
    expect((await table.boundingBox()).y).toBe(before.y);
    expect(await popup.evaluate(node=>{const r=node.getBoundingClientRect();return node.contains(document.elementFromPoint(r.left+10,r.top+10));})).toBe(true);
    await page.keyboard.press('Escape');await expect(corner).toBeFocused();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:path.join(root,`tmp/217-ui/simple-toolbar-${width}.png`),fullPage:true});
    await corner.click();
    await page.getByLabel('Column name',{exact:true}).fill('Draft field');
    await page.getByRole('button',{name:'Add column',exact:true}).click();
    await expect(toolbar.getByRole('button',{name:'Save plan',exact:true})).toBeEnabled();
    await page.screenshot({path:path.join(root,`tmp/217-ui/review-cluster-${width}.png`)});
    await toolbar.getByRole('button',{name:'Discard changes',exact:true}).click();
    await toolbar.getByRole('button',{name:'Discard changes',exact:true}).click();
    await expect(toolbar.getByRole('button',{name:'Save plan',exact:true})).toHaveCount(0);
    await expect(page.getByRole('columnheader',{name:'Draft field',exact:true})).toHaveCount(0);
});

test('numeric headers, values, editors and totals align right; text aligns left',async({page})=>{
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    await page.getByRole('button',{name:'+ Add column',exact:true}).click();
    await page.getByLabel('Column name',{exact:true}).fill('Notes');await page.getByRole('dialog',{name:'Add review column',exact:true}).getByRole('radio',{name:'Text',exact:true}).click();
    await page.getByRole('button',{name:'Add column',exact:true}).click();
    for(const [selector,alignment] of [['.planning-review-numeric','right'],['.planning-review-text','left']]){
        const values=await page.locator('.planning-review-table '+selector).evaluateAll(nodes=>nodes.flatMap(node=>[getComputedStyle(node).textAlign,...Array.from(node.querySelectorAll('input')).map(input=>getComputedStyle(input).textAlign)]));
        expect(values.length).toBeGreaterThan(0);for(const value of values)expect(value).toBe(alignment);
    }
    await page.screenshot({path:path.join(root,'tmp/217-ui/table-number-alignment.png'),fullPage:true});
});

for(const width of [1280]) test(`Summary and Teams in scope show full clipped values on hover and focus at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:900});await install(page,false,true);
    for(const column of ['summary','teamsInScope']){
        const value=page.locator(`tbody .planning-review-${column} .planning-review-truncated-value`).first();
        await value.scrollIntoViewIfNeeded();const full=await value.textContent();
        expect(await value.evaluate(node=>node.scrollWidth>node.clientWidth+1)).toBe(true);
        await value.hover();const readout=page.getByRole('tooltip').filter({hasText:full});await expect(readout).toBeVisible();
        await value.focus();await expect(readout).toBeVisible();await value.press('Escape');await expect(readout).toHaveCount(0);
    }
    await page.locator('tbody .planning-review-summary .planning-review-truncated-value').first().hover();
    await page.screenshot({path:`tmp/217-ui/review-trimmed-${width}.png`,fullPage:false});
});

test('review number cells show no trailing zeros and reject more than one decimal place', async ({page}) => {
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const input=page.getByRole('textbox',{name:'Cost 0 for DEMO-1',exact:true});
    await expect(input).toHaveValue('2');
    await expect(page.getByRole('textbox',{name:'Cost 0 for DEMO-2',exact:true})).toHaveValue('10');
    await input.fill('1.25');
    await expect(page.getByRole('alert').filter({hasText:'one decimal place'})).toBeVisible();
    await input.fill('1.2');
    await expect(page.getByRole('alert').filter({hasText:'one decimal place'})).toHaveCount(0);
    await input.press('Enter');
    await expect(input).toHaveValue('1.2');
    expect(await page.evaluate(()=>window.harness.state().drafts)).toEqual(expect.objectContaining({}));
    await expect(page.locator('tfoot .planning-review-cost0')).toHaveText('21.2');
});

test('a trailing dot while typing a review number is not an error and drops on commit', async ({page}) => {
    await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const input=page.getByRole('textbox',{name:'Cost 0 for DEMO-1',exact:true});
    await input.click();await input.fill('1.');
    await expect(input).toHaveValue('1.');
    await expect(page.getByRole('alert').filter({hasText:'one decimal place'})).toHaveCount(0);
    await expect(input).toHaveAttribute('aria-invalid','false');
    await input.press('Enter');
    await expect(input).toHaveValue('1');
    await expect(page.locator('tfoot .planning-review-cost0')).toHaveText('21');
});

for(const width of [1280]) test(`custom number editors stay inside stable compact rows at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:900});await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const input=page.getByRole('textbox',{name:'Cost 0 for DEMO-1',exact:true});
    const geometry=()=>input.evaluate(node=>{const cell=node.closest('td'),row=cell.parentElement,r=node.getBoundingClientRect(),c=cell.getBoundingClientRect();return {inputHeight:r.height,height:row.getBoundingClientRect().height,width:c.width,inside:r.left>=c.left&&r.right<=c.right,shadow:getComputedStyle(node).boxShadow};});
    const before=await geometry();
    await input.click();await input.fill('-999999999.9');
    const after=await geometry();expect(after.inside).toBe(true);expect(after.height).toBe(before.height);expect(after.width).toBe(before.width);
    expect(after.inputHeight).toBeLessThanOrEqual(21);expect(after.shadow).toBe('none');
    // The widest valid value fits its field without clipping, so no abbreviation is needed.
    expect(await input.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({path:path.join(root,`tmp/217-ui/custom-input-stable-${width}.png`),fullPage:false});
});


// Header lane: the grip and the column menu chevron live in the cell's right padding and show on hover or focus.
const headings = page => page.locator('thead th').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')).filter(label => label !== 'Select'));
const columnMenuButton = (page, label) => page.getByRole('button', { name: `${label} column options`, exact: true });
const columnMenu = (page, label) => page.getByRole('dialog', { name: `${label} column options`, exact: true });
const menuItems = popup => popup.locator('button.pop-opt .pop-opt-label').allTextContents();
function contrastRatio(foreground, background) {
    const luminance = rgb => { const [r, g, b] = rgb.map(value => { const channel = value / 255; return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [hi, lo] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
}

test('lane controls are hidden at rest and revealed by hover without changing the header or table size', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const cell = page.getByRole('columnheader', { name: 'Priority', exact: true });
    const lane = cell.locator('.planning-review-colmenu, .planning-review-drag');
    await page.mouse.move(0, 0);
    await expect(lane).toHaveCount(2);
    for (const node of await lane.all()) expect(await node.evaluate(element => getComputedStyle(element).opacity)).toBe('0');
    const table = page.locator('table.planning-review-table').first();
    const before = { width: (await table.boundingBox()).width, header: (await cell.boundingBox()).height };
    expect(before.header).toBe(32);
    await cell.hover();
    for (const node of await lane.all()) await expect.poll(() => node.evaluate(element => getComputedStyle(element).opacity)).toBe('1');
    expect({ width: (await table.boundingBox()).width, header: (await cell.boundingBox()).height }).toEqual(before);
    await page.screenshot({ path: path.join(root, 'tmp/217-ui/column-lane-hover-1440.png'), clip: { x: 440, y: 140, width: 720, height: 60 } });
    // Summary is pinned and always visible: no lane. Key is pinned first but hideable: a menu, never a drag grip.
    await expect(page.getByRole('columnheader', { name: 'Summary', exact: true }).locator('.planning-review-colmenu, .planning-review-drag')).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Key', exact: true }).locator('.planning-review-drag')).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Key', exact: true }).locator('.planning-review-colmenu')).toHaveCount(1);
});

test('column menu items follow the column kind and opening it is reported', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await columnMenuButton(page, 'Priority').click();
    const popup = columnMenu(page, 'Priority');
    await expect(popup).toBeVisible();
    // The menu is anchored under its own heading, so it does not repeat the column name or a usage hint; actions start at the left edge.
    await expect(popup.locator('.pop-subject')).toHaveCount(0);
    await expect(popup.locator('.pop-opt .box')).toHaveCount(0);
    const inset = await popup.evaluate(node => { const label = node.querySelector('.pop-opt-label').getBoundingClientRect(); return label.left - node.getBoundingClientRect().left; });
    expect(inset).toBeLessThan(30);
    await page.screenshot({ path: path.join(root, 'tmp/217-ui/column-menu-jira.png'), clip: { x: 0, y: 120, width: 1000, height: 200 } });
    expect(await menuItems(popup)).toEqual(['Move left', 'Move right', 'Hide column']);
    await expect(popup).not.toContainText('Shift-click');
    await page.keyboard.press('Escape'); await expect(popup).toHaveCount(0);
    // Key is pinned first: it only hides.
    await columnMenuButton(page, 'Key').click();
    expect(await menuItems(columnMenu(page, 'Key'))).toEqual(['Hide column']);
    await page.keyboard.press('Escape'); await expect(popup).toHaveCount(0);
    await showHiddenColumn(page, 'Component');
    await columnMenuButton(page, 'Component').click();
    expect(await menuItems(columnMenu(page, 'Component'))).toEqual(['Move left', 'Move right', 'Hide column']);
    expect(await page.evaluate(() => window.harness.actions())).toContain('columns_opened');
});

test('Move left and Move right reorder like dragging and stay disabled at the ends', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const order = async () => (await headings(page)).filter(label => ['Status', 'Priority', 'Story Points'].includes(label));
    expect(await order()).toEqual(['Status', 'Priority', 'Story Points']);
    await columnMenuButton(page, 'Status').click();
    const first = columnMenu(page, 'Status');
    await expect(first.getByRole('button', { name: 'Move left', exact: true })).toBeDisabled();
    await first.getByRole('button', { name: 'Move right', exact: true }).click();
    expect(await order()).toEqual(['Priority', 'Status', 'Story Points']);
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(true);
    expect(await page.evaluate(() => window.harness.actions())).toContain('columns_reordered');
    await expect(first).toBeVisible();
    await first.getByRole('button', { name: 'Move left', exact: true }).click();
    expect(await order()).toEqual(['Status', 'Priority', 'Story Points']);
    await page.keyboard.press('Escape');
    // The last visible movable column cannot move right.
    const last = (await headings(page)).at(-1);
    await columnMenuButton(page, last).click();
    await expect(columnMenu(page, last).getByRole('button', { name: 'Move right', exact: true })).toBeDisabled();
});

test('dragging a header edge resizes the column into the layout draft, clamped to 80 to 720 px', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const head = page.getByRole('columnheader', { name: 'Priority', exact: true });
    const grip = head.locator('.planning-review-resize');
    const before = (await head.boundingBox()).width;
    const edge = await grip.boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + 24);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 + 60, edge.y + 24, { steps: 4 });
    await page.mouse.up();
    expect(Math.round((await head.boundingBox()).width)).toBe(Math.round(before + 60));
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(true);
    const layout = () => page.evaluate(() => window.harness.state().schemaChanges.filter(change => change.action === 'layout' && change.rowKind === 'story').at(-1));
    expect((await layout()).widths).toEqual({ priority: Math.round(before + 60) });
    const moved = await grip.boundingBox();
    await page.mouse.move(moved.x + moved.width / 2, moved.y + 24);
    await page.mouse.down();
    await page.mouse.move(moved.x - 600, moved.y + 24, { steps: 4 });
    await page.mouse.up();
    expect(Math.round((await head.boundingBox()).width)).toBe(80);
    expect((await layout()).widths).toEqual({ priority: 80 });
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save plan', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(false);
    await expect(head).toHaveAttribute('style', /width: 80px/);
    expect(await page.evaluate(() => window.harness.actions())).toContain('column_resized');
});

test('double-clicking the resize handle clears that column width and keeps the others', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const widthsOf = () => page.evaluate(() => window.harness.state().schemaChanges.filter(change => change.action === 'layout' && change.rowKind === 'story').at(-1)?.widths);
    const resize = async (name, dx) => {
        const edge = await page.getByRole('columnheader', { name, exact: true }).locator('.planning-review-resize').boundingBox();
        const x = edge.x + edge.width / 2, y = edge.y + 24;
        await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y, { steps: 3 }); await page.mouse.up();
    };
    await resize('Priority', 40); await resize('Status', 30);
    const head = page.getByRole('columnheader', { name: 'Priority', exact: true });
    const natural = (await head.boundingBox()).width;
    expect(Object.keys(await widthsOf()).sort()).toEqual(['priority', 'status']);
    await head.locator('.planning-review-resize').dblclick({ position: { x: 2, y: 3 } });
    expect(Object.keys(await widthsOf())).toEqual(['status']);
    expect((await head.boundingBox()).width).toBeLessThan(natural);
    await expect(head).not.toHaveAttribute('style', /width/);
    expect(await page.evaluate(() => window.harness.actions())).toContain('column_resized');
});

test('the resize handle spans the whole header edge, shows on header hover, and yields only to the + dot at its top', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const head = page.getByRole('columnheader', { name: 'Priority', exact: true });
    const grip = head.locator('.planning-review-resize');
    const cell = await head.boundingBox(), edge = await grip.boundingBox();
    expect(Math.abs(edge.height - cell.height)).toBeLessThanOrEqual(1);
    expect(Math.round(edge.x + edge.width)).toBe(Math.round(cell.x + cell.width));
    expect(await grip.evaluate(node => getComputedStyle(node).cursor)).toBe('col-resize');
    await page.mouse.move(cell.x + cell.width - 1, cell.y + cell.height / 2, { steps: 2 });
    await expect(page.locator('.planning-review-boundary-hit')).toBeVisible();
    const hitAt = y => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.planning-review-boundary-hit'), { x: cell.x + cell.width - 1, y });
    const resizeAt = y => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.planning-review-resize'), { x: cell.x + cell.width - 1, y });
    expect(await hitAt(cell.y - 4)).toBe(true); expect(await hitAt(cell.y + 4)).toBe(true);
    for (const offset of [12, 20, 26, cell.height - 3]) { expect(await hitAt(cell.y + offset), `+ at ${offset}`).toBe(false); expect(await resizeAt(cell.y + offset), `resize at ${offset}`).toBe(true); }
});

test('a fractional pointer drag stores an integer width the server accepts', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const head = page.getByRole('columnheader', { name: 'Priority', exact: true });
    const edge = await head.locator('.planning-review-resize').boundingBox();
    const x = edge.x + edge.width / 2, y = edge.y + 24;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 40.5, y, { steps: 3 }); await page.mouse.up();
    const widths = await page.evaluate(() => window.harness.state().schemaChanges.filter(change => change.action === 'layout' && change.rowKind === 'story').at(-1).widths);
    expect(Number.isInteger(widths.priority)).toBe(true);
});

test('Hide column hides an optional column, marks the draft and reports it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await showHiddenColumn(page, 'Component');
    await expect(page.getByRole('columnheader', { name: 'Component', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save plan', exact: true }).click(); expect(await page.evaluate(() => window.harness.state().dirty)).toBe(false);
    await columnMenuButton(page, 'Component').click();
    await columnMenu(page, 'Component').getByRole('button', { name: 'Hide column', exact: true }).click();
    await expect(columnMenu(page, 'Component')).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Component', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.harness.state().layouts.story.hidden)).toContain('components');
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(true);
    expect(await page.evaluate(() => window.harness.actions())).toContain('column_visibility_changed');
});

test('lane icon buttons keep a readable hover instead of the global dark surface', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const cell = page.getByRole('columnheader', { name: 'Priority', exact: true });
    for (const [label, locator] of [['column menu chevron', columnMenuButton(page, 'Priority')], ['column grip', page.getByRole('button', { name: 'Move Priority column', exact: true })]]) {
        await cell.hover(); await locator.hover();
        const read = () => locator.evaluate(node => {
            const parse = value => (value.match(/[\d.]+/g) || []).map(Number);
            let surface = node; let background = parse(getComputedStyle(surface).backgroundColor);
            while ((background[3] ?? 1) === 0 && surface.parentElement) { surface = surface.parentElement; background = parse(getComputedStyle(surface).backgroundColor); }
            const style = getComputedStyle(node);
            return { background, color: parse(style.color), transform: style.transform, shadow: style.boxShadow, spacing: style.letterSpacing };
        });
        await expect.poll(async () => { const { background, color } = await read(); return (background[3] ?? 1) === 1 ? contrastRatio(color.slice(0, 3), background.slice(0, 3)) : 0; }, { message: `${label} hover contrast`, timeout: 2000 }).toBeGreaterThanOrEqual(4.5);
        const settled = await read();
        expect(settled.transform, `${label} does not lift`).toBe('none');
        expect(settled.shadow, `${label} has no drop shadow`).toBe('none');
        expect(['normal', '0px'], `${label} letter spacing`).toContain(settled.spacing);
    }
    // The menu rows reuse the Filters .pop-opt grammar and must not turn dark on hover either.
    await columnMenuButton(page, 'Priority').click();
    const option = columnMenu(page, 'Priority').getByRole('button', { name: 'Move right', exact: true });
    await option.hover();
    await expect.poll(() => option.evaluate(node => {
        const parse = value => (value.match(/[\d.]+/g) || []).map(Number);
        const style = getComputedStyle(node), background = parse(style.backgroundColor), color = parse(style.color);
        return { dark: (background[3] ?? 1) !== 0 && background.slice(0, 3).every(channel => channel < 100), color: color.slice(0, 3).some(channel => channel < 100), transform: style.transform, shadow: style.boxShadow };
    })).toEqual({ dark: false, color: true, transform: 'none', shadow: 'none' });
});

test('the column menu opens from the docked header and from the last column at maximum scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 }); await install(page, true); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const scroller = page.locator('.planning-review-scroll');
    await scroller.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    const last = (await headings(page)).at(-1);
    await columnMenuButton(page, last).hover(); await columnMenuButton(page, last).click();
    const popup = columnMenu(page, last);
    await expect(popup).toBeVisible();
    const box = await popup.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(1280);
    await page.keyboard.press('Escape');
    await page.evaluate(() => scrollTo(0, 400));
    const docked = page.locator('.planning-review-docked-header');
    await expect(docked).toBeVisible();
    // The real copy is out of the tab order and hidden from assistive technology while its clone is shown.
    const real = page.locator('table.planning-review-table:not(.planning-review-docked-table) thead .planning-review-colmenu').first();
    await expect(real).toHaveAttribute('aria-hidden', 'true'); await expect(real).toHaveAttribute('tabindex', '-1');
    const chevron = docked.getByRole('button', { name: `${last} column options`, exact: true });
    await docked.locator('th', { hasText: last }).hover(); await chevron.click();
    const dockedPopup = columnMenu(page, last);
    await expect(dockedPopup).toBeVisible();
    const front = await dockedPopup.evaluate(node => { const r = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(r.left + 12, r.top + 12)); });
    expect(front).toBe(true);
    // Flipping the dock closes the menu instead of leaving it on a vanished trigger.
    await page.evaluate(() => scrollTo(0, 0));
    await expect(columnMenu(page, last)).toHaveCount(0);
});

test.describe('touch', () => {
    test.use({ hasTouch: true, viewport: { width: 1280, height: 900 } });
    test('the lane shows without hover and every menu action works by tap', async ({ page }) => {
        await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
        expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
        const chevron = columnMenuButton(page, 'Priority');
        await chevron.scrollIntoViewIfNeeded();
        expect(await chevron.evaluate(node => getComputedStyle(node).opacity)).toBe('1');
        expect(await page.getByRole('button', { name: 'Move Priority column', exact: true }).evaluate(node => getComputedStyle(node).opacity)).toBe('1');
        await chevron.tap();
        const popup = columnMenu(page, 'Priority');
        await expect(popup).toBeVisible();
        const before = (await headings(page)).indexOf('Priority');
        await popup.getByRole('button', { name: 'Move right', exact: true }).tap();
        expect((await headings(page)).indexOf('Priority')).toBe(before + 1);
    });
    test('the corner + opens the Add popover by tap and Show hidden restores a column by tap', async ({ page }) => {
        await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
        await page.getByRole('button', { name: '+ Add column', exact: true }).tap();
        const popup = addDialog(page);
        await expect(popup).toBeVisible();
        const box = await popup.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(1280);
        await popup.getByRole('button', { name: 'Capacity', exact: true }).tap();
        await expect(page.getByRole('columnheader', { name: 'Capacity', exact: true })).toHaveCount(1);
    });
    test('no boundary + is rendered under touch', async ({ page }) => {
        await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
        expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
        const boundary = await page.locator('.planning-review-boundary').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).display));
        expect(boundary).toEqual(['none']);
    });
});

for (const mode of ['Epics', 'Stories']) test(`grip and chevron sit side by side in the cell's padding lane, clear of every heading, in ${mode} mode`, async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await install(page); await page.getByRole('radio', { name: mode, exact: true }).click();
    await showHiddenColumn(page, 'Capacity');
    const lanes = await page.locator('thead th.planning-review-movable').evaluateAll(cells => cells.map(th => {
        const box = th.getBoundingClientRect(), style = getComputedStyle(th), label = th.querySelector('.planning-review-heading');
        const range = document.createRange(); range.selectNodeContents(label); const text = range.getBoundingClientRect();
        const grip = th.querySelector('.planning-review-drag').getBoundingClientRect(), chevron = th.querySelector('.planning-review-colmenu').getBoundingClientRect();
        return { column: th.getAttribute('aria-label'), height: box.height, textRight: text.right, contentRight: box.right - parseFloat(style.paddingRight), lane: parseFloat(style.paddingRight),
            gripLeft: grip.left, gripRight: grip.right, chevronLeft: chevron.left, chevronRight: chevron.right, chevronWidth: chevron.width, chevronHeight: chevron.height,
            chevronDy: chevron.top + chevron.height / 2 - (box.top + box.height / 2), cellRight: box.right, clipped: label.scrollWidth > label.clientWidth + 1 };
    }));
    expect(lanes.length).toBeGreaterThan(5);
    for (const lane of lanes) {
        const note = JSON.stringify(lane);
        expect(lane.lane, note).toBe(34); expect(lane.height, note).toBe(32);
        expect(lane.textRight, note).toBeLessThanOrEqual(lane.contentRight + 0.5);
        expect(lane.gripLeft, note).toBeGreaterThanOrEqual(lane.contentRight - 0.5);
        expect(lane.chevronLeft, note).toBeGreaterThanOrEqual(lane.gripRight - 0.5);
        expect(lane.chevronRight, note).toBeLessThanOrEqual(lane.cellRight + 0.5);
        expect([lane.chevronWidth, lane.chevronHeight], note).toEqual([24, 24]);
        expect(Math.abs(lane.chevronDy), note).toBeLessThan(1);
        expect(lane.clipped, note).toBe(false);
    }
});

// Confirmed Planning edits (issue #250): the explicit confirmed-edit event, not an order change, drives the slide, the blink and the reveal.
const reviewOrder = page => page.locator('tbody tr[data-issue-key]').evaluateAll(rows => rows.map(row => row.dataset.issueKey));
async function sortedByPriority(page, longReview = false, motion = true) {
    await install(page, longReview, false, false, motion);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.locator('.planning-review-heading').filter({ hasText: 'Priority' }).first().click();
}
// Confirms in the page and reports, two frames later, what the Table did with it.
const confirmAndProbe = (page, keys, scrolled = false) => page.evaluate(({ keys, scrolled }) => new Promise((resolve) => {
    keys.forEach(key => window.priorityEdit.confirm(key, scrolled));
    requestAnimationFrame(() => requestAnimationFrame(() => {
        const animations = document.getAnimations();
        const slid = animations.filter(a => a.effect?.getKeyframes?.().some(frame => frame.transform && frame.transform !== 'none'));
        const row = key => document.querySelector(`tbody tr[data-issue-key="${key}"]`);
        resolve({
            slidRows: [...new Set(slid.map(a => a.effect.target.closest('tr')?.dataset.issueKey))].sort(),
            blinking: animations.filter(a => a.animationName === 'epicFlash').length,
            blinkRows: keys.filter(key => row(key)?.classList.contains('planning-review-confirmed')),
            raised: keys.map(key => {
                if (!row(key)) return null; // a key with no row on screen
                const cell = selector => getComputedStyle(row(key).querySelector(selector));
                return { moving: row(key)?.classList.contains('planning-review-moving'), cell: [cell('.planning-review-priority').zIndex, cell('.planning-review-priority').position], pinned: [cell('.planning-review-key').zIndex, cell('.planning-review-key').position] };
            }),
        });
    }));
}), { keys, scrolled });

test('a confirmed edit slides the displaced rows, raises and blinks the edited row, and a pending edit moves nothing', async ({ page }) => {
    await sortedByPriority(page);
    expect(await reviewOrder(page)).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3']);
    await page.evaluate(() => window.priorityEdit.start('DEMO-3', 'Highest'));
    expect(await reviewOrder(page), 'pending: the row keeps its place').toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3']);
    await page.locator('.planning-review-scroll').screenshot({ path: path.join(root, 'tmp/217-ui/confirmed-edit-pending.png') });

    const probe = await confirmAndProbe(page, ['DEMO-3']);
    expect(await reviewOrder(page)).toEqual(['DEMO-3', 'DEMO-1', 'DEMO-2']);
    expect(probe.slidRows, 'the edited row and the rows it displaced slide, as cells').toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3']);
    expect(probe.blinkRows).toEqual(['DEMO-3']);
    expect(probe.blinking, 'the shared epicFlash tint is actually running on the edited row').toBeGreaterThan(0);
    expect(probe.raised[0], 'the edited cells sit above the rows they pass, the pinned ones above the rest').toEqual({ moving: true, cell: ['4', 'relative'], pinned: ['5', 'sticky'] });
    await expect(page.locator('tbody tr[data-issue-key="DEMO-3"]')).not.toHaveClass(/planning-review-moving/);
    await expect(page.locator('tbody tr[data-issue-key="DEMO-3"]')).not.toHaveClass(/planning-review-confirmed/);
    await page.locator('.planning-review-scroll').screenshot({ path: path.join(root, 'tmp/217-ui/confirmed-edit-settled.png') });
});

test('mid-slide, every cell of the edited row is displaced together by its Story\'s distance and the pinned cells stay pinned', async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 800 });
    await sortedByPriority(page);
    await page.evaluate(() => { document.querySelector('.planning-review-scroll').scrollLeft = 120; window.priorityEdit.start('DEMO-3', 'Highest'); });
    const scrollLeft = await page.evaluate(() => document.querySelector('.planning-review-scroll').scrollLeft);
    const sample = await page.evaluate(() => new Promise((resolve) => {
        window.priorityEdit.confirm('DEMO-3');
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const slides = document.getAnimations().filter(a => a.effect?.getKeyframes?.().some(frame => frame.transform && frame.transform !== 'none'));
            slides.forEach((animation) => { animation.pause(); animation.currentTime = 100; });
            const rowOf = key => document.querySelector(`tbody tr[data-issue-key="${key}"]`);
            const lift = (cell, row) => ({ shift: Math.round((cell.getBoundingClientRect().top - row.getBoundingClientRect().top) * 10) / 10, transform: getComputedStyle(cell).transform });
            const edited = rowOf('DEMO-3');
            const key = edited.querySelector('.planning-review-key');
            const scroller = document.querySelector('.planning-review-scroll').getBoundingClientRect();
            resolve({
                edited: Array.from(edited.cells, cell => lift(cell, edited)),
                displaced: Array.from(rowOf('DEMO-1').cells, cell => lift(cell, rowOf('DEMO-1'))),
                pinnedLeft: Math.round(key.getBoundingClientRect().left - scroller.left),
                pinnedZ: getComputedStyle(key).zIndex,
            });
        }));
    }));
    expect(new Set(sample.edited.map(cell => cell.shift)).size, 'the whole edited row is displaced by one distance').toBe(1);
    expect(new Set(sample.displaced.map(cell => cell.shift)).size, 'and so is each displaced row').toBe(1);
    expect(sample.edited[0].shift, 'the edited row is still coming up from below its final place').toBeGreaterThan(0);
    expect(sample.displaced[0].shift, 'the displaced row is still going down').toBeLessThan(0);
    expect(sample.edited[0].transform).not.toBe('none');
    expect(scrollLeft, 'the table was scrolled sideways for this check').toBeGreaterThan(0);
    expect(sample.pinnedLeft, 'the pinned Key cell keeps its sticky position (selection column plus the sheet border) while the row slides').toBeGreaterThanOrEqual(46);
    expect(sample.pinnedLeft).toBeLessThanOrEqual(48);
    expect(sample.pinnedZ).toBe('5');
    await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
    expect(await reviewOrder(page)).toEqual(['DEMO-3', 'DEMO-1', 'DEMO-2']);
});

test('consecutive confirmations supersede earlier motion, and an edit for a row that is not shown is handled and forgotten', async ({ page }) => {
    await sortedByPriority(page);
    await page.evaluate(() => { window.priorityEdit.start('DEMO-3', 'Highest'); window.priorityEdit.start('DEMO-2', 'Highest'); });
    await confirmAndProbe(page, ['DEMO-3']);
    const second = await confirmAndProbe(page, ['DEMO-2']);
    expect(second.blinkRows).toEqual(['DEMO-2']);
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter(a => a.effect?.getKeyframes?.().some(frame => frame.transform && frame.transform !== 'none')).length)).toBe(0);
    expect(await reviewOrder(page)).toEqual(['DEMO-2', 'DEMO-3', 'DEMO-1']);
    expect(await page.locator('tbody td').evaluateAll(cells => cells.map(cell => getComputedStyle(cell).transform).filter(transform => transform !== 'none'))).toEqual([]);

    const unknown = await confirmAndProbe(page, ['NOT-SHOWN-1']);
    expect(unknown.blinkRows).toEqual([]);
    expect(unknown.slidRows).toEqual([]);
    await page.evaluate(() => window.priorityEdit.start('DEMO-1', 'Highest'));
    expect((await confirmAndProbe(page, ['DEMO-1'])).blinkRows, 'the next real confirmation is still handled').toEqual(['DEMO-1']);
});

test('reduced motion jumps to the final order with a brief static tint and no sliding', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await sortedByPriority(page);
    await page.evaluate(() => window.priorityEdit.start('DEMO-3', 'Highest'));
    const probe = await confirmAndProbe(page, ['DEMO-3']);
    expect(await reviewOrder(page)).toEqual(['DEMO-3', 'DEMO-1', 'DEMO-2']);
    expect(probe.slidRows).toEqual([]);
    expect(probe.blinkRows).toEqual(['DEMO-3']);
    const tint = await page.locator('tbody tr[data-issue-key="DEMO-3"] td').first().evaluate(cell => ({ name: getComputedStyle(cell, '::after').animationName, background: getComputedStyle(cell, '::after').backgroundColor }));
    expect(tint).toEqual({ name: 'none', background: 'rgba(255, 255, 0, 0.25)' });
});

test('an open editor skips the slide, the blink and the reveal instead of deferring them', async ({ page }) => {
    await sortedByPriority(page);
    await page.evaluate(() => { window.heldRows = 1; window.priorityEdit.start('DEMO-3', 'Highest'); });
    const probe = await confirmAndProbe(page, ['DEMO-3']);
    expect(await reviewOrder(page)).toEqual(['DEMO-3', 'DEMO-1', 'DEMO-2']);
    expect(probe.slidRows).toEqual([]);
    expect(probe.blinkRows).toEqual([]);
});

test('the page scrolls to a moved row only when it would be off-screen, never after the user scrolled, and only for the latest edit', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    await sortedByPriority(page, true, false);
    const visible = key => page.locator(`tbody tr[data-issue-key="${key}"]`).evaluate((row) => {
        const rect = row.getBoundingClientRect();
        const header = document.querySelector('.planning-review-docked-header')?.getBoundingClientRect().bottom || 0;
        return rect.top >= header - 1 && rect.bottom <= window.innerHeight + 1;
    });

    // Already visible: edit a row near the top while the page is at the top. The page does not move.
    await page.evaluate(() => { window.scrollTo(0, 0); window.priorityEdit.start('DEMO-3', 'Highest'); });
    await confirmAndProbe(page, ['DEMO-3']);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Off-screen: the page is at the bottom and the edited row jumps to the top of the table.
    await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); window.priorityEdit.start('DEMO-60', 'Highest'); });
    const before = await page.evaluate(() => window.scrollY);
    expect(await visible('DEMO-60')).toBe(true);
    await confirmAndProbe(page, ['DEMO-60']);
    await expect.poll(() => visible('DEMO-60')).toBe(true);
    expect(await page.evaluate(() => window.scrollY), 'the page moved up to the row').toBeLessThan(before);
    // Visibility can become true before the prior smooth reveal finishes; settle it before the independent user-scroll case.
    await page.evaluate(() => new Promise(resolve => {
        let previous = window.scrollY;
        let stableFrames = 0;
        const sample = () => {
            const current = window.scrollY;
            stableFrames = current === previous ? stableFrames + 1 : 0;
            previous = current;
            if (stableFrames >= 3) resolve(); else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
    }));

    // The user scrolled since the click: the row blinks but the page stays where the user left it.
    await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); window.priorityEdit.start('DEMO-59', 'Highest'); });
    const stay = await page.evaluate(() => window.scrollY);
    const probe = await confirmAndProbe(page, ['DEMO-59'], true);
    expect(probe.blinkRows).toEqual(['DEMO-59']);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.scrollY)).toBe(stay);

    // Rapid edits: both blink, only the latest is scrolled to.
    await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); window.priorityEdit.start('DEMO-58', 'Highest'); window.priorityEdit.start('DEMO-57', 'Highest'); });
    const rapid = await confirmAndProbe(page, ['DEMO-58', 'DEMO-57']);
    expect(rapid.blinkRows.sort()).toEqual(['DEMO-57', 'DEMO-58']);
    await expect.poll(() => visible('DEMO-57')).toBe(true);
});

// A focused review cell holds its row so an App-level reorder or filter change cannot unmount the input; blur (valid or not) and unmount release it.
test('a focused review cell holds its row and releases it on blur, on an invalid blur and when the table unmounts', async ({ page }) => {
    await install(page);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    await page.getByLabel('Column name', { exact: true }).fill('Effort');
    await page.getByRole('dialog', { name: 'Add review column', exact: true }).getByRole('radio', { name: 'Number', exact: true }).click();
    await page.getByRole('button', { name: 'Add column', exact: true }).click();
    const input = key => page.getByRole('textbox', { name: `Effort for ${key}`, exact: true });
    const holds = () => page.evaluate(() => window.holdCalls.slice());

    await input('DEMO-1').focus();
    expect(await holds()).toEqual(['DEMO-1']);
    await input('DEMO-1').blur();
    expect(await holds()).toEqual(['DEMO-1', null]);

    await input('DEMO-2').focus();
    await input('DEMO-2').fill('not a number');
    await input('DEMO-2').blur();
    expect((await holds()).slice(-2), 'an invalid draft does not keep the row held').toEqual(['DEMO-2', null]);

    await input('DEMO-3').focus();
    await page.locator('#layout').evaluate(button => button.click());
    expect((await holds()).slice(-2), 'unmounting a focused cell releases its hold').toEqual(['DEMO-3', null]);
});

// Review (custom) columns: Rename, Show total and Archive live in the same header menu.
async function addTextColumn(page, name) {
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    await page.getByLabel('Column name', { exact: true }).fill(name);
    await page.getByRole('dialog', { name: 'Add review column', exact: true }).getByRole('radio', { name: 'Text', exact: true }).click();
    await page.getByRole('button', { name: 'Add column', exact: true }).click();
}

test('review column menus list Rename, Show total (numbers only), moves, Hide and Archive', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await columnMenuButton(page, 'Cost 0').click();
    const popup = columnMenu(page, 'Cost 0');
    // Review columns say what is special about them (shared with everyone) instead of repeating their name.
    await expect(popup.locator('.pop-subject')).toHaveText('Shared review column');
    await expect(popup.locator('.pop-opt .box')).toHaveCount(6);   // the Show total toggle keeps all six rows aligned
    await page.screenshot({ path: path.join(root, 'tmp/217-ui/column-menu-review.png'), clip: { x: 0, y: 120, width: 1000, height: 300 } });
    expect(await menuItems(popup)).toEqual(['Rename', 'Show total', 'Move left', 'Move right', 'Hide column', 'Archive column…']);
    await expect(popup.getByRole('button', { name: 'Show total', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await addTextColumn(page, 'Notes');
    await columnMenuButton(page, 'Notes').click();
    expect(await menuItems(columnMenu(page, 'Notes'))).toEqual(['Rename', 'Move left', 'Move right', 'Hide column', 'Archive column…']);
    await expect(columnMenu(page, 'Notes').locator('.pop-opt .box')).toHaveCount(0);
});

test('Show total toggles the footer total and reports it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const total = page.locator('tfoot .planning-review-cost0');
    await expect(total).toHaveText('22');
    await columnMenuButton(page, 'Cost 0').click();
    const toggle = columnMenu(page, 'Cost 0').getByRole('button', { name: 'Show total', exact: true });
    await toggle.click();
    await expect(total).toHaveText(''); await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(total).toHaveText('22'); await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.harness.actions().filter(action => action === 'column_aggregation_changed').length)).toBe(2);
});

test('Archive column… asks first, Cancel keeps the column and Archive removes it and closes the menu', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await columnMenuButton(page, 'Cost 7').click();
    const popup = columnMenu(page, 'Cost 7');
    await popup.getByRole('button', { name: 'Archive column…', exact: true }).click();
    await expect(popup.getByText('Archive “Cost 7”? It leaves this table in every Sprint for Alpha Department and cannot be restored here.', { exact: true })).toBeVisible();
    await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(popup.getByText('Archive “Cost 7”?')).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Cost 7', exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.harness.state().columns.find(column => column.id === 'cost7').archived)).toBe(false);
    await popup.getByRole('button', { name: 'Archive column…', exact: true }).click();
    await popup.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(popup).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Cost 7', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.harness.state().columns.find(column => column.id === 'cost7').archived)).toBe(true);
    expect(await page.evaluate(() => window.harness.actions())).toContain('column_archived');
});

test('every column menu row keeps a readable hover, including the locked and pressed rows', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await columnMenuButton(page, 'Cost 0').click();
    const rows = columnMenu(page, 'Cost 0').locator('button.pop-opt');
    expect(await rows.count()).toBe(6);
    for (let index = 0; index < 6; index += 1) {
        const row = rows.nth(index); await row.hover();
        await expect.poll(() => row.evaluate(node => {
            const parse = value => (value.match(/[\d.]+/g) || []).map(Number);
            const style = getComputedStyle(node), background = parse(style.backgroundColor), color = parse(style.color);
            return { darkSurface: (background[3] ?? 1) !== 0 && background.slice(0, 3).every(channel => channel < 100), darkInk: color.slice(0, 3).every(channel => channel > 200), transform: style.transform, shadow: style.boxShadow, spacing: style.letterSpacing };
        }), { message: `row ${index}` }).toMatchObject({ darkSurface: false, darkInk: false, transform: 'none', shadow: 'none' });
    }
});


// Corner "+": the one place to add a column and to show hidden ones.
test('the corner + sits in the select header cell, stays reachable at both scroll ends and keeps the header 32px', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const corner = page.getByRole('button', { name: '+ Add column', exact: true });
    const cell = page.locator('thead th.planning-review-selection');
    await expect(cell).toContainText('');
    await expect(corner).toBeInViewport({ ratio: 1 });
    expect((await cell.boundingBox()).height).toBe(32);
    const scroller = page.locator('.planning-review-scroll');
    await scroller.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    await expect(corner).toBeInViewport({ ratio: 1 });
    const [box, host] = [await corner.boundingBox(), await cell.boundingBox()];
    expect([box.width, box.height]).toEqual([24, 24]);
    expect(box.x).toBeGreaterThanOrEqual(host.x); expect(box.x + box.width).toBeLessThanOrEqual(host.x + host.width);
    expect(Math.abs(box.y + box.height / 2 - (host.y + host.height / 2))).toBeLessThan(1);
});

test('the Add popover holds the form, the shared note and Show hidden, and adding at the corner appends', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    const popup = addDialog(page);
    await expect(popup.getByLabel('Column name', { exact: true })).toBeFocused();
    const type = popup.getByRole('radiogroup', { name: 'Column type', exact: true });
    await expect(type).toHaveClass(/eng-mode-control/);
    await expect(popup.getByRole('button', { name: 'Add column', exact: true })).toBeVisible();
    await expect(popup.getByText('Shared with everyone in this Department group.', { exact: true })).toBeVisible();
    await popup.getByRole('button', { name: 'Capacity', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Capacity', exact: true })).toBeVisible();
    await expect(popup.getByRole('button', { name: 'Capacity', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.harness.state().layouts.story.hidden)).not.toContain('capacity');
    expect(await page.evaluate(() => window.harness.actions())).toEqual(expect.arrayContaining(['add_column_opened', 'column_visibility_changed']));
    await popup.getByLabel('Column name', { exact: true }).fill('Risk');
    await popup.getByRole('button', { name: 'Add column', exact: true }).click();
    await expect(popup).toHaveCount(0);
    expect((await headings(page)).at(-1)).toBe('Risk');
    expect(await page.evaluate(() => window.harness.actions())).toContain('column_added');
});

test('the corner + keeps a readable hover', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page);
    const corner = page.getByRole('button', { name: '+ Add column', exact: true });
    await corner.hover();
    const read = () => corner.evaluate(node => {
        const parse = value => (value.match(/[\d.]+/g) || []).map(Number);
        const style = getComputedStyle(node), background = parse(style.backgroundColor), color = parse(style.color);
        return { dark: (background[3] ?? 1) !== 0 && background.slice(0, 3).every(channel => channel < 100), light: color.slice(0, 3).every(channel => channel > 200), transform: style.transform, shadow: style.boxShadow, spacing: style.letterSpacing };
    });
    await expect.poll(read).toMatchObject({ dark: false, light: false, transform: 'none', shadow: 'none' });
    expect(['normal', '0px']).toContain((await read()).spacing);
});

// Boundary "+": a pointer-only accelerator that opens the Add popover at a header boundary.
const liveBoundaries = page => page.evaluate(() => {
    const docked = document.querySelector('.planning-review-docked-header');
    const row = (docked ? docked.querySelector('thead tr') : document.querySelector('table.planning-review-table thead tr'));
    return [...row.cells].filter(cell => cell.dataset.columnId && cell.dataset.columnId !== 'key').map(cell => {
        const rect = cell.getBoundingClientRect();
        return { id: cell.dataset.columnId, label: cell.getAttribute('aria-label'), right: rect.right, top: rect.top, height: rect.height };
    });
});
// The overlay container is zero-width, so visibility is read from its hit area.
const overlay = page => page.locator('.planning-review-boundary-hit');
const overlayHit = page => page.locator('.planning-review-boundary-hit');
async function moveToBoundary(page, boundary, dx) {
    await page.mouse.move(boundary.right + dx, boundary.top + boundary.height / 2, { steps: 2 });
}

for (const mode of ['Epics', 'Stories']) test(`a boundary + appears within 5px of every valid boundary in ${mode} mode, covers the edge on both sides and hides at 10px`, async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await install(page); await page.getByRole('radio', { name: mode, exact: true }).click();
    // Fonts differ by engine: where the table is wider than the scroller, edges beyond its right side are off screen and not offered.
    const scrollerRight = await page.locator('.planning-review-scroll').evaluate(node => node.getBoundingClientRect().right);
    const boundaries = (await liveBoundaries(page)).filter(item => item.right <= scrollerRight);
    expect(boundaries.length).toBeGreaterThan(6);
    expect(boundaries[0].id).toBe('summary');
    for (const boundary of boundaries) {
        const note = JSON.stringify(boundary);
        await page.mouse.move(boundary.right + 10, boundary.top + 16);
        await expect(overlay(page), note).toBeHidden();
        await moveToBoundary(page, boundary, 3);
        await expect(overlay(page), note).toBeVisible();
        const hit = await overlayHit(page).boundingBox();
        expect(Math.abs(hit.width - 16), note).toBeLessThan(0.5); expect(Math.abs(hit.height - 16), note).toBeLessThan(0.5);
        expect(Math.abs(hit.x + hit.width / 2 - boundary.right), note).toBeLessThan(1);
        // The glyph itself sits inside the dot, which sits inside the hit area.
        const glyph = await overlayHit(page).evaluate(node => { const dot = node.querySelector('.planning-review-boundary-dot'), range = document.createRange(); range.selectNodeContents(dot); const text = range.getBoundingClientRect(), box = dot.getBoundingClientRect(); return { text: dot.textContent, inside: text.left >= box.left - 0.5 && text.right <= box.right + 0.5 && text.top >= box.top - 2 && text.bottom <= box.bottom + 2, aria: dot.getAttribute('aria-hidden') }; });
        expect(glyph, note).toEqual({ text: '+', inside: true, aria: 'true' });
        for (const side of [-4, 4]) {
            const hitTarget = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.planning-review-boundary-hit'), { x: boundary.right + side, y: boundary.top + 2 });
            expect(hitTarget, `${note} ${side}`).toBe(true);
        }
        // The left cell marks itself and gives up its chevron while the + owns the edge.
        const left = page.locator(`table.planning-review-table thead th[data-column-id="${boundary.id}"]`);
        await expect(left, note).toHaveClass(/planning-review-boundary-hot/);
        const chevron = left.locator('.planning-review-colmenu');
        if (await chevron.count()) expect(await chevron.evaluate(node => getComputedStyle(node).opacity), note).toBe('0');
        // 10px away: absent again, and the hysteresis keeps it at 8px once engaged.
        await page.mouse.move(boundary.right + 8, boundary.top + 16);
        await expect(overlay(page), note).toBeVisible();
        await page.mouse.move(boundary.right + 10, boundary.top + 16);
        await expect(overlay(page), note).toBeHidden();
        await expect(left, note).not.toHaveClass(/planning-review-boundary-hot/);
    }
});

test('clicking a boundary + opens the Add popover and the new column lands directly after the left neighbour', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const order = async () => (await headings(page)).filter(label => label !== 'Key' && label !== 'Summary');
    const boundary = id => liveBoundaries(page).then(list => list.find(item => item.id === id));
    // After Priority.
    await moveToBoundary(page, await boundary('priority'), 2);
    await overlayHit(page).click();
    const popup = addDialog(page);
    await expect(popup).toBeVisible(); await expect(overlay(page)).toBeHidden();
    expect(await page.evaluate(() => window.harness.actions())).toContain('add_column_opened');
    const popupBox = await popup.boundingBox(), edge = (await boundary('priority')).right;
    expect(popupBox.x).toBeLessThanOrEqual(edge + 1); expect(popupBox.x + popupBox.width).toBeGreaterThan(edge);
    await popup.getByLabel('Column name', { exact: true }).fill('Risk'); await popup.getByRole('button', { name: 'Add column', exact: true }).click();
    const afterPriority = await order();
    expect(afterPriority.slice(0, 4)).toEqual(['Status', 'Priority', 'Risk', 'Story Points']);
    // After Summary: first movable column.
    await moveToBoundary(page, await boundary('summary'), -2);
    await overlayHit(page).click();
    await addDialog(page).getByLabel('Column name', { exact: true }).fill('First'); await addDialog(page).getByRole('button', { name: 'Add column', exact: true }).click();
    expect((await order()).slice(0, 3)).toEqual(['First', 'Status', 'Priority']);
    // Show hidden from a boundary also places the restored column there.
    await moveToBoundary(page, await boundary('status'), 2);
    await overlayHit(page).click();
    await addDialog(page).getByRole('button', { name: 'Capacity', exact: true }).click();
    expect((await order()).slice(0, 4)).toEqual(['First', 'Status', 'Capacity', 'Priority']);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(true);
    // The corner still appends.
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    await addDialog(page).getByLabel('Column name', { exact: true }).fill('Last'); await addDialog(page).getByRole('button', { name: 'Add column', exact: true }).click();
    expect((await headings(page)).at(-1)).toBe('Last');
});

test('the boundary + is suspended while a popover is open, after scrolling and while a grip is dragged', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const target = (await liveBoundaries(page)).find(item => item.id === 'priority');
    await moveToBoundary(page, target, 2); await expect(overlay(page)).toBeVisible();
    // Dragging a grip: hidden for the whole drag, back after it ends.
    const grip = page.getByRole('button', { name: 'Move Status column', exact: true });
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await grip.dispatchEvent('dragstart', { dataTransfer: transfer });
    await expect(overlay(page)).toBeHidden();
    await page.mouse.move(target.right + 2, target.top + 15); await page.mouse.move(target.right + 3, target.top + 16);
    await expect(overlay(page)).toBeHidden();
    await grip.dispatchEvent('dragend', { dataTransfer: transfer });
    await page.mouse.move(target.right + 2, target.top + 15); await page.mouse.move(target.right + 3, target.top + 16);
    await expect(overlay(page)).toBeVisible();
    // Scrolling the table hides it until the pointer moves again.
    await page.locator('.planning-review-scroll').evaluate(node => { node.scrollLeft += 1; node.dispatchEvent(new Event('scroll')); });
    await expect(overlay(page)).toBeHidden();
    // A column menu keeps it away.
    await page.getByRole('button', { name: 'Status column options', exact: true }).click();
    await moveToBoundary(page, target, 2); await expect(overlay(page)).toBeHidden();
    await page.keyboard.press('Escape');
    // Outside the header row it never shows.
    await page.mouse.move(target.right + 1, target.top + 120); await expect(overlay(page)).toBeHidden();
});

test('the boundary + keeps a readable, flat hover', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const target = (await liveBoundaries(page)).find(item => item.id === 'status');
    await moveToBoundary(page, target, 1); await expect(overlay(page)).toBeVisible();
    const center = await overlayHit(page).boundingBox(); await page.mouse.move(center.x + 8, center.y + 12);
    const read = () => overlayHit(page).evaluate(node => { const style = getComputedStyle(node), dot = getComputedStyle(node.querySelector('.planning-review-boundary-dot')); return { background: style.backgroundColor, transform: style.transform, shadow: style.boxShadow, spacing: style.letterSpacing, dotBackground: dot.backgroundColor, dotColor: dot.color, dotSpacing: dot.letterSpacing }; });
    await expect.poll(read).toMatchObject({ background: 'rgba(0, 0, 0, 0)', transform: 'none', shadow: 'none', dotBackground: 'rgb(59, 130, 246)', dotColor: 'rgb(255, 255, 255)' });
    const settled = await read(); expect(['normal', '0px']).toContain(settled.spacing); expect(['normal', '0px']).toContain(settled.dotSpacing);
    await page.screenshot({ path: path.join(root, 'tmp/217-ui/boundary-plus-2400.png'), clip: { x: Math.max(0, target.right - 300), y: target.top - 8, width: 600, height: 60 } });
});

test('the boundary + works on the docked header', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 700 }); await install(page, true); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.evaluate(() => scrollTo(0, 400));
    await expect(page.locator('.planning-review-docked-header')).toBeVisible();
    const target = (await liveBoundaries(page)).find(item => item.id === 'priority');
    await moveToBoundary(page, target, 2); await expect(overlay(page)).toBeVisible();
    const hit = await overlayHit(page).boundingBox();
    expect(Math.abs(hit.y + 8 - target.top)).toBeLessThan(1);
    await overlayHit(page).click();
    const popup = addDialog(page); await expect(popup).toBeVisible();
    expect(await popup.evaluate(node => { const r = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(r.left + 12, r.top + 12)); })).toBe(true);
    await popup.getByLabel('Column name', { exact: true }).fill('Docked'); await popup.getByRole('button', { name: 'Add column', exact: true }).click();
    const list = (await headings(page)).filter(label => label !== 'Key' && label !== 'Summary');
    expect(list.slice(0, 3)).toEqual(['Status', 'Priority', 'Docked']);
});

// Review follow-ups for the boundary + and the menus.
test('the boundary + never appears over columns scrolled under the frozen Key and Summary columns', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.locator('.planning-review-scroll').evaluate(node => { node.scrollLeft = 500; });
    const frozen = await page.evaluate(() => {
        const row = document.querySelector('table.planning-review-table thead tr');
        return Math.max(...[...row.cells].filter(cell => getComputedStyle(cell).left !== 'auto').map(cell => cell.getBoundingClientRect().right));
    });
    const boundaries = await liveBoundaries(page);
    const covered = boundaries.filter(item => item.right < frozen - 2), visible = boundaries.filter(item => item.right > frozen + 12 && item.right < 1260);
    expect(covered.length, JSON.stringify({ frozen, boundaries })).toBeGreaterThan(0); expect(visible.length).toBeGreaterThan(0);
    for (const item of covered) { await page.mouse.move(0, 0); await moveToBoundary(page, item, 1); await expect(overlay(page), JSON.stringify(item)).toBeHidden(); }
    await page.mouse.move(0, 0); await moveToBoundary(page, visible[0], 1); await expect(overlay(page)).toBeVisible();
});

test('the boundary + is offered after the last column even at maximum scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.locator('.planning-review-scroll').evaluate(node => { node.scrollLeft = node.scrollWidth; });
    const last = (await liveBoundaries(page)).at(-1);
    await moveToBoundary(page, last, -1); await expect(overlay(page), JSON.stringify(last)).toBeVisible();
});

test('a focused cell still gives its chevron to the boundary +', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    // Focus inside the cell (after a sort click or an Escape from its menu) keeps the lane revealed via :focus-within.
    await page.getByRole('button', { name: 'Priority', exact: true }).focus();
    const chevron = columnMenuButton(page, 'Priority');
    await page.mouse.move(0, 0);
    expect(await chevron.evaluate(node => getComputedStyle(node).opacity)).toBe('1');
    const target = (await liveBoundaries(page)).find(item => item.id === 'priority');
    await moveToBoundary(page, target, 2); await expect(overlay(page)).toBeVisible();
    await expect.poll(() => chevron.evaluate(node => getComputedStyle(node).opacity)).toBe('0');
    expect(await chevron.evaluate(node => getComputedStyle(node).pointerEvents)).toBe('none');
});

test('a drag that ends with its docked grip gone does not leave the boundary + switched off', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 700 }); await install(page, true); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.evaluate(() => scrollTo(0, 400));
    const docked = page.locator('.planning-review-docked-header');
    await expect(docked).toBeVisible();
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await docked.getByRole('button', { name: 'Move Status column', exact: true }).dispatchEvent('dragstart', { dataTransfer: transfer });
    await page.evaluate(() => scrollTo(0, 0));
    await expect(docked).toHaveCount(0);
    const target = (await liveBoundaries(page)).find(item => item.id === 'priority');
    await page.mouse.move(0, 0); await moveToBoundary(page, target, 2);
    await expect(overlay(page)).toBeVisible();
});

test('a failed archive is not reported and leaves its explanation visible', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.getByRole('textbox', { name: 'Cost 0 for DEMO-1', exact: true }).fill('99');
    await columnMenuButton(page, 'Cost 0').click();
    const popup = columnMenu(page, 'Cost 0');
    await popup.getByRole('button', { name: 'Archive column…', exact: true }).click();
    await popup.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Cost 0', exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.harness.state().columns.find(column => column.id === 'cost0').archived)).toBe(false);
    expect(await page.evaluate(() => window.harness.actions())).not.toContain('column_archived');
    await expect(page.getByRole('alert').filter({ hasText: 'Save or discard this column’s draft cells before archiving it.' })).toBeVisible();
});

test('a validation error from one menu does not outlive a header dock flip', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 700 }); await install(page, true); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await columnMenuButton(page, 'Cost 0').click();
    let popup = columnMenu(page, 'Cost 0');
    await popup.getByRole('button', { name: 'Rename', exact: true }).click();
    const field = popup.getByRole('textbox', { name: 'Name for Cost 0', exact: true }); await field.fill('  '); await field.press('Enter');
    await expect(popup.getByRole('alert')).toBeVisible();
    // Scrolling across the dock threshold closes the menu without going through its own close handler.
    await page.evaluate(() => scrollTo(0, 400));
    await expect(page.locator('.planning-review-docked-header')).toBeVisible(); await expect(popup).toHaveCount(0);
    const docked = page.locator('.planning-review-docked-header');
    await docked.locator('th', { hasText: 'Cost 1' }).hover();
    await docked.getByRole('button', { name: 'Cost 1 column options', exact: true }).click();
    popup = columnMenu(page, 'Cost 1');
    await expect(popup).toBeVisible(); await expect(popup.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: 'Enter a column name' })).toHaveCount(0);
});

// Planned SP (formerly Accepted, #331): the points of the Stories the user has ticked, per row, with the sum in the footer.
test('Planned SP shows a Story\'s points only while it is ticked and totals the ticked Stories', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Planned SP', exact: true })).toBeVisible();
    const cell = key => page.locator('tbody tr', { has: page.getByRole('checkbox', { name: `Select ${key}`, exact: true }) }).locator('td.planning-review-accepted');
    const total = page.locator('tfoot td.planning-review-accepted');
    await expect(cell('DEMO-1')).toHaveText(''); await expect(total).toHaveText('0');
    await page.getByRole('checkbox', { name: 'Select DEMO-1', exact: true }).check();
    await expect(cell('DEMO-1')).toHaveText('1'); await expect(cell('DEMO-2')).toHaveText(''); await expect(total).toHaveText('1');
    await page.getByRole('checkbox', { name: 'Select DEMO-2', exact: true }).check();
    await expect(total).toHaveText('3');
    await page.getByRole('checkbox', { name: 'Select DEMO-1', exact: true }).uncheck();
    await expect(cell('DEMO-1')).toHaveText(''); await expect(total).toHaveText('2');
    // Right-aligned like every number column, and the cell is never an editor.
    expect(await cell('DEMO-2').evaluate(node => getComputedStyle(node).textAlign)).toBe('right');
    await expect(cell('DEMO-2').locator('input, button')).toHaveCount(0);
    // Selection is not a review edit.
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(false);
});

test('in Epics mode an Epic\'s Planned SP is the sum of its ticked Stories and the footer is the sum over rows', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page);
    const epic = page.locator('tbody tr', { has: page.getByRole('checkbox', { name: 'Select DEMO-10', exact: true }) }).locator('td.planning-review-accepted');
    const total = page.locator('tfoot td.planning-review-accepted');
    await expect(epic).toHaveText(''); await expect(total).toHaveText('0');
    await page.getByRole('checkbox', { name: 'Select DEMO-10', exact: true }).check();
    await expect(epic).toHaveText('3'); await expect(total).toHaveText('3');
    await page.getByRole('checkbox', { name: 'Select DEMO-10', exact: true }).uncheck();
    await expect(epic).toHaveText(''); await expect(total).toHaveText('0');
});

test('Planned SP hides from its header menu, persists through the shared layout save and comes back via Show hidden', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await columnMenuButton(page, 'Planned SP').click();
    expect(await menuItems(columnMenu(page, 'Planned SP'))).toEqual(['Move left', 'Move right', 'Hide column']);
    await columnMenu(page, 'Planned SP').getByRole('button', { name: 'Hide column', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Planned SP', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.harness.state().layouts.story.hidden)).toContain('accepted');
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    expect(await page.evaluate(() => window.harness.saveCount())).toBe(1);
    expect(await page.evaluate(() => window.harness.state().dirty)).toBe(false);
    await page.evaluate(() => window.harness.reload());
    await expect(page.getByRole('columnheader', { name: 'Planned SP', exact: true })).toHaveCount(0);
    await showHiddenColumn(page, 'Planned SP');
    const order = await headings(page);
    expect(order[order.indexOf('Story Points') + 1]).toBe('Planned SP');
});


// Visual coherence (C4): neutral ink for editable triggers, shared tokens for surfaces.
const rgbOf = value => (value.match(/[\d.]+/g) || []).map(Number);
test('editable triggers keep neutral ink and underline on hover', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const trigger = page.getByRole('textbox', { name: 'assignee for DEMO-1', exact: true });
    const read = () => trigger.evaluate(node => { const s = getComputedStyle(node); return { color: s.color, weight: s.fontWeight }; });
    await page.mouse.move(0, 0);
    expect(await read()).toEqual({ color: 'rgb(26, 26, 26)', weight: '400' });
    await page.locator('.planning-review-scroll').screenshot({ path: path.join(root, 'tmp/217-ui/c4-table-ink-1440.png') });
    await trigger.hover();
    await expect(trigger).toHaveCSS('border-bottom-color','rgb(26, 26, 26)');
    await expect(trigger).toHaveCSS('box-shadow','none');
    await expect.poll(async () => (await read()).color).toBe('rgb(26, 26, 26)');
    await page.mouse.move(0, 0);
    await trigger.focus();
    await expect.poll(async () => (await read()).color).toBe('rgb(212, 136, 6)');
    expect((await read()).weight).toBe('400');
});

test('review table surfaces and borders use the shared tokens, not slate literals or undefined variables', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const tokens = await page.evaluate(() => { const root = getComputedStyle(document.documentElement); const probe = document.createElement('div'); document.body.append(probe); const resolve = name => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; }; const out = { bgPrimary: resolve('--bg-primary'), bgSecondary: resolve('--bg-secondary'), border: resolve('--border'), textSecondary: resolve('--text-secondary'), textPrimary: resolve('--text-primary') }; probe.remove(); return out; });
    const styles = await page.evaluate(() => {
        const css = (selector, prop) => getComputedStyle(document.querySelector(selector))[prop];
        return {
            headBg: css('table.planning-review-table thead th.planning-review-status', 'backgroundColor'),
            footBg: css('table.planning-review-table tfoot td.planning-review-status', 'backgroundColor'),
            cellBg: css('table.planning-review-table tbody td.planning-review-status', 'backgroundColor'),
            cellBorder: css('table.planning-review-table tbody td.planning-review-status', 'borderBottomColor'),
            scrollBorder: css('.planning-review-scroll', 'borderTopColor'),
            scrollBg: css('.planning-review-scroll', 'backgroundColor'),
            synthetic: css('tbody tr.planning-review-synthetic td.planning-review-summary', 'backgroundColor'),
            syntheticInk: css('tbody tr.planning-review-synthetic td.planning-review-summary', 'color'),
            keyEdge: css('table.planning-review-table tbody td.planning-review-key', 'boxShadow'),
        };
    });
    expect(styles.headBg).toBe(tokens.bgPrimary); expect(styles.footBg).toBe(tokens.bgPrimary);
    expect(styles.cellBg).toBe(tokens.bgSecondary); expect(styles.scrollBg).toBe(tokens.bgSecondary);
    expect(styles.cellBorder).toBe(tokens.border); expect(styles.scrollBorder).toBe(tokens.border);
    await page.getByRole('radio', { name: 'Epics', exact: true }).click();
    const synthetic = await page.evaluate(() => { const row = document.querySelector('tbody tr.planning-review-synthetic'); if (!row) return null; const cell = row.querySelector('td.planning-review-summary'); const s = getComputedStyle(cell); return { bg: s.backgroundColor, ink: s.color }; });
    if (synthetic) { expect(synthetic.bg).toBe(tokens.bgPrimary); expect(synthetic.ink).toBe(tokens.textSecondary); }
    expect(styles.keyEdge).toContain(tokens.border);
    // The popover uses the same tokens.
    await page.getByRole('button', { name: 'Priority column options', exact: true }).click();
    const popover = await page.getByRole('dialog', { name: 'Priority column options', exact: true }).evaluate(node => { const s = getComputedStyle(node); return { bg: s.backgroundColor, border: s.borderTopColor, ink: s.color }; });
    expect(popover).toEqual({ bg: tokens.bgSecondary, border: tokens.border, ink: tokens.textPrimary });
});

test('heading hover highlights its header cell without framing the heading or changing its fill', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const heading = page.locator('.planning-review-heading', { hasText: /^Status/ });
    const cell = page.locator('thead th.planning-review-status');
    expect(await cell.evaluate(node => getComputedStyle(node).backgroundImage)).toBe('none');
    await heading.hover();
    await expect.poll(() => cell.evaluate(node => getComputedStyle(node).backgroundImage)).toContain('linear-gradient');
    const settled = await heading.evaluate(node => { const s = getComputedStyle(node); return { bg: s.backgroundColor, color: s.color, transform: s.transform, shadow: s.boxShadow }; });
    expect(settled).toEqual({ bg: 'rgba(0, 0, 0, 0)', color: 'rgb(26, 26, 26)', transform: 'none', shadow: 'none' });
});

test('on a wide display the sheet shrinks to its columns and sits centred with no blank frame to its right', async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 900 }); await install(page);
    for (const mode of ['Epics', 'Stories']) {
        await page.getByRole('radio', { name: mode, exact: true }).click();
        const geometry = await page.evaluate(() => {
            const scroll = document.querySelector('.planning-review-scroll'), table = scroll.querySelector('table'), region = document.querySelector('.planning-review-region');
            const frame = scroll.getBoundingClientRect(), sheet = table.getBoundingClientRect(), bounds = region.getBoundingClientRect();
            return { frameWidth: frame.width, sheetWidth: sheet.width, borders: scroll.clientLeft * 2, left: frame.left - bounds.left, right: bounds.right - frame.right, scrolls: scroll.scrollWidth > scroll.clientWidth };
        });
        await page.screenshot({ path: path.join(root, 'tmp/245/wide-' + mode + '.png') });
        const note = `${mode} ${JSON.stringify(geometry)}`;
        expect(geometry.scrolls, note).toBe(false);
        expect(Math.abs(geometry.frameWidth - geometry.sheetWidth - geometry.borders), note).toBeLessThanOrEqual(1);
        expect(Math.abs(geometry.left - geometry.right), note).toBeLessThanOrEqual(1);
        if (mode === 'Epics') expect(geometry.left, note).toBeGreaterThan(100);
    }
    // A sheet wider than the region still fills it and scrolls horizontally.
    await page.setViewportSize({ width: 900, height: 900 });
    const narrow = await page.evaluate(() => { const scroll = document.querySelector('.planning-review-scroll'), region = document.querySelector('.planning-review-region'); return { frame: scroll.getBoundingClientRect().width, region: region.getBoundingClientRect().width, scrolls: scroll.scrollWidth > scroll.clientWidth }; });
    expect(narrow.scrolls).toBe(true);
    expect(Math.abs(narrow.frame - narrow.region)).toBeLessThanOrEqual(1);
});

test('every column but Summary hides; Key becomes a Jira icon link in Summary and returns first from Show hidden', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Summary', exact: true }).locator('.planning-review-colmenu')).toHaveCount(0);
    await hideColumn(page, 'Key');
    await expect(page.getByRole('columnheader', { name: 'Key', exact: true })).toHaveCount(0);
    const cell = page.locator('tbody .planning-review-summary').first();
    const link = cell.getByRole('link', { name: /^Open DEMO-\d+ in Jira$/ });
    await expect(link).toHaveAttribute('href', /^https:\/\/jira\.example\/browse\/DEMO-\d+$/);
    await expect(link).toHaveAttribute('target', '_blank');
    await page.locator('.planning-review-scroll').screenshot({ path: path.join(root, 'tmp/245/key-hidden.png') });
    expect(await link.evaluate(node => { const rect = node.querySelector('svg').getBoundingClientRect(); return { width: rect.width, height: rect.height }; })).toEqual({ width: 14, height: 14 });
    // Summary now freezes straight after the selection column and the saved order never names Key.
    expect(await page.locator('thead .planning-review-summary').evaluate(node => getComputedStyle(node).left)).toBe('46px');
    const layout = await page.evaluate(() => window.harness.state().layouts.story);
    expect(layout.hidden).toContain('key'); expect(layout.order).not.toContain('key');
    await showHiddenColumn(page, 'Key');
    expect(await page.locator('thead th').evaluateAll(nodes => nodes.slice(1, 3).map(node => node.getAttribute('aria-label')))).toEqual(['Key', 'Summary']);
    await expect(cell.getByRole('link')).toHaveCount(0);
    expect(await page.locator('thead .planning-review-summary').evaluate(node => getComputedStyle(node).left)).toBe('142px');
    expect((await page.evaluate(() => window.harness.state().layouts.story)).order).not.toContain('key');
});

test('hiding the Jira columns keeps selection, totals, sorting and editing working', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const heading = label => page.getByRole('columnheader', { name: label, exact: true }).locator('.planning-review-heading');
    await heading('Status').click();
    await expect(heading('Status')).toContainText('↑');
    for (const label of ['Key', 'Status', 'Priority', 'Story Points', 'Team', 'Epic']) await hideColumn(page, label);
    for (const label of ['Key', 'Status', 'Priority', 'Story Points', 'Team', 'Epic']) await expect(page.getByRole('columnheader', { name: label, exact: true })).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Summary', exact: true })).toBeVisible();
    // Selection and totals do not depend on the hidden columns.
    const box = page.locator('tbody tr').first().locator('.planning-review-selection input[type="checkbox"]');
    await box.check(); await expect(box).toBeChecked();
    await expect(page.locator('tfoot')).toBeVisible();
    // The sort on a hidden column is dropped, not kept in secret.
    await showHiddenColumn(page, 'Status');
    await expect(heading('Status')).not.toContainText('↑');
    // The sheet still fits its header cells.
    expect(await page.locator('thead th').evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.getAttribute('aria-label')))).toEqual([]);
});

test('status pills use the Catch Up capital Plex Mono typography', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page);
    for (const mode of ['Epics', 'Stories']) {
        await page.getByRole('radio', { name: mode, exact: true }).click();
        const read = await page.evaluate(() => {
            const probe = document.createElement('div'); probe.className = 'task-meta'; document.body.append(probe);
            const meta = getComputedStyle(probe), pill = document.querySelector('tbody .planning-review-status .status-pill'), own = getComputedStyle(pill);
            const result = { pill: { family: own.fontFamily, transform: own.textTransform, spacing: own.letterSpacing, size: own.fontSize }, meta: { family: meta.fontFamily, transform: meta.textTransform, spacing: meta.letterSpacing, size: meta.fontSize } };
            probe.remove(); return result;
        });
        expect({ family: read.pill.family, transform: read.pill.transform }, mode).toEqual({ family: read.meta.family, transform: read.meta.transform });
        const heights = await page.evaluate(() => ({ pill: document.querySelector('tbody .planning-review-status .status-pill').getBoundingClientRect().height, key: document.querySelector('tbody .planning-review-key .task-key-link').getBoundingClientRect().height }));
        expect(heights.pill, mode).toBeLessThanOrEqual(heights.key + 4);
        await page.locator('.planning-review-scroll').screenshot({ path: path.join(root, `tmp/245/status-${mode}.png`) });
    }
});


test('custom Planning cell hover underlines without moving its field',async({page},testInfo)=>{
    await page.setViewportSize({width:1440,height:900});await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const input=page.getByRole('textbox',{name:'Cost 0 for DEMO-1',exact:true});
    await input.scrollIntoViewIfNeeded();await page.mouse.move(1,1);
    const rest=await measure(input);
    const restBottom=await input.evaluate(node=>getComputedStyle(node).borderBottomColor);
    await input.evaluate(node=>{node.__pointerEvents=[];for(const name of ['pointerenter','pointermove'])node.addEventListener(name,event=>node.__pointerEvents.push({x:event.clientX,y:event.clientY,targetInside:node.contains(event.target)}));});
    await input.hover();
    const pointer=await input.evaluate(node=>{const event=node.__pointerEvents.at(-1);return {seen:Boolean(event),...event,hitInside:Boolean(event&&node.contains(document.elementFromPoint(event.x,event.y)))};});
    expect(pointer.seen).toBe(true);expect(pointer.targetInside).toBe(true);expect(pointer.hitInside).toBe(true);
    const hover=await measure(input);
    const hoverBottom=await input.evaluate(node=>getComputedStyle(node).borderBottomColor);
    const proof={rest,hover,restBottom,hoverBottom,pointer,textContrast:contrastRatio(hover.text,hover.fill)};
    expect(hover.box).toEqual(rest.box);expect(hover.ranges).toEqual(rest.ranges);expect(hover.font).toBe(rest.font);
    fs.writeFileSync(path.join(evidenceDir(testInfo),'planning-table-custom-input.json'),JSON.stringify(proof,null,2));
    await input.screenshot({path:path.join(evidenceDir(testInfo),'planning-table-custom-input.png'),animations:'disabled'});
    if(process.env.JEP_HOVER_CAPTURE_ONLY!=='1') {
        await expect(input).toHaveCSS('border-bottom-color',proof.rest.color);
        expect(hoverBottom).not.toBe(restBottom);
        expect(proof.hover.shadow).toBe('none');
        expect(proof.hover.background).toBe(proof.rest.background);
        expect(proof.textContrast).toBeGreaterThanOrEqual(4.5);
    }
});

test('boundary feedback paints only the visible dot without moving the placement hit region',async({page},testInfo)=>{
    await page.setViewportSize({width:2400,height:900});await install(page);await page.getByRole('radio',{name:'Stories',exact:true}).click();
    const target=(await liveBoundaries(page)).find(item=>item.id==='status');
    await page.mouse.move(target.right+1,target.top+12);await expect(overlay(page)).toBeVisible();
    const hit=overlayHit(page),dot=hit.locator('.planning-review-boundary-dot');
    expect(await page.evaluate(({x,y})=>Boolean(document.elementFromPoint(x,y)?.closest('.planning-review-boundary-hit')),{x:target.right+1,y:target.top+12})).toBe(false);
    const rest={hit:await measure(hit),dot:await measure(dot)};
    await hit.evaluate(node=>{node.__pointerEvents=[];for(const name of ['pointerenter','pointermove'])node.addEventListener(name,event=>node.__pointerEvents.push({x:event.clientX,y:event.clientY,targetInside:node.contains(event.target)}));});
    const hitBox=await hit.boundingBox();await page.mouse.move(hitBox.x+hitBox.width/2,hitBox.y+hitBox.height/2,{steps:2});
    const pointer=await hit.evaluate(node=>{const event=node.__pointerEvents.at(-1);return {seen:Boolean(event),...event,hitInside:Boolean(event&&node.contains(document.elementFromPoint(event.x,event.y)))};});
    expect(pointer.seen).toBe(true);expect(pointer.targetInside).toBe(true);expect(pointer.hitInside).toBe(true);
    const hover={hit:await measure(hit),dot:await measure(dot)};
    const dir=evidenceDir(testInfo);fs.writeFileSync(path.join(dir,'planning-boundary-dot.json'),JSON.stringify({rest,hover,pointer},null,2));
    const box=hover.dot.box;const png=await page.screenshot({clip:{x:box[0]-3,y:box[1]-3,width:box[2]+6,height:box[3]+6},animations:'disabled'});
    fs.writeFileSync(path.join(dir,'planning-boundary-dot-ring.png'),png);
    const outside=await page.evaluate(async data=>{const img=new Image();img.src=data;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;let count=0;for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){if(x>=3&&x<canvas.width-3&&y>=3&&y<canvas.height-3)continue;const i=(y*canvas.width+x)*4;if(pixels[i]>=35&&pixels[i]<=65&&pixels[i+1]>=105&&pixels[i+1]<=145&&pixels[i+2]>=210&&pixels[i+2]<=250)count++;}return count;},'data:image/png;base64,'+png.toString('base64'));
    if(process.env.JEP_HOVER_CAPTURE_ONLY==='1')return;
    expect(hover.hit.box).toEqual(rest.hit.box);expect(hover.dot.box).toEqual(rest.dot.box);expect(hover.dot.ranges).toEqual(rest.dot.ranges);expect(hover.dot.font).toBe(rest.dot.font);
    expect(hover.hit.shadow).toBe('none');expect(hover.hit.background).toBe('rgba(0, 0, 0, 0)');
    expect(hover.dot.background).toBe(rest.dot.background);expect(hover.dot.color).toBe(rest.dot.color);expect(rest.dot.shadow).toBe('none');expect(hover.dot.shadow).toContain('rgb(47, 128, 237)');expect(outside).toBeGreaterThan(4);
});

// Derived columns (#267): a Story number sum shown read-only on Epic rows (marker S) and an Epic column shown on its
// Stories (marker E). The harness keeps them off unless a test passes `derived: true`.
const derivedInstall = (page, options = {}) => { const { longReview = false, ...rest } = options; return install(page, longReview, false, false, false, { derived: true, ...rest }); };
const realHeader = page => page.locator('table.planning-review-table:not(.planning-review-docked-table) thead');
const derivedHeading = (page, name) => realHeader(page).locator('th', { has: page.locator(`.planning-review-derived-marker[aria-label="${name}"]`) });
const markerIn = th => th.locator('.planning-review-derived-marker');
const STORY_SENTENCE = "Story property, summed from this Epic's Stories in this Sprint and the current filters";
const EPIC_SENTENCE = 'Epic property, inherited from the parent Epic';
async function addReviewColumn(page, name, type) {
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    const dialog = addDialog(page);
    await dialog.getByLabel('Column name', { exact: true }).fill(name);
    await dialog.getByRole('radio', { name: type, exact: true }).click();
    await dialog.getByRole('button', { name: 'Add column', exact: true }).click();
    await expect(dialog).toHaveCount(0);
}
// Epic columns Risk (number) and Notes (text) with values on DEMO-10, so the Story view shows them as derived columns.
async function addEpicSources(page, notes = 'Detailed rollout notes for the integration Epic that run far past the column width') {
    await addReviewColumn(page, 'Risk', 'Number');
    await page.getByRole('textbox', { name: 'Risk for DEMO-10', exact: true }).fill('7');
    await addReviewColumn(page, 'Notes', 'Text');
    await page.getByRole('textbox', { name: 'Notes for DEMO-10', exact: true }).fill(notes);
    await page.locator('#reference').click();
}
const derivedCell = (page, rowKey, columnId) => page.locator(`tbody tr[data-review-row="${rowKey}"] td.planning-review-${columnId}`);
const columnIdOf = (page, label) => page.evaluate(name => window.harness.state().columns.find(column => column.label === name).id, label);

test('derived Story sums come last on Epic rows, read-only, with a leading S marker, the No Epic sum and rollup totals', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await derivedInstall(page);
    const names = Array.from({ length: 8 }, (_, index) => `Cost ${index}, Story property`);
    expect((await headings(page)).slice(-8)).toEqual(names);
    const th = derivedHeading(page, 'Cost 0, Story property');
    await expect(th).toHaveClass(/planning-review-custom/); await expect(th).toHaveClass(/planning-review-numeric/);
    // The marker leads a right-aligned label and sits beside the heading button, not inside it.
    expect(await th.evaluate(node => [...node.querySelector('.planning-review-head').children].filter(child => !child.classList.contains('planning-review-sr-only')).map(child => child.className.split(' ')[0]))).toEqual(['planning-review-derived-marker', 'planning-review-heading', 'planning-review-drag', 'planning-review-popover-anchor']);
    await expect(markerIn(th)).toHaveText('S');
    expect(await th.locator('.planning-review-heading .planning-review-derived-marker').count()).toBe(0);
    await expect(derivedCell(page, 'epic:10', 'cost0')).toHaveText('12');
    await expect(derivedCell(page, 'group:no-epic', 'cost0')).toHaveText('10');
    await expect(derivedCell(page, 'epic:20', 'cost0')).toHaveText('');
    await expect(page.locator('tfoot .planning-review-cost0')).toHaveText('22');
    await expect(page.locator('tbody td.planning-review-custom').first()).toHaveClass(/planning-review-numeric/);
    // Read-only: no input, editor, button or editable text in any derived cell; no native title on the marker or heading.
    expect(await page.locator('tbody td.planning-review-custom :is(input, textarea, button, [contenteditable])').count()).toBe(0);
    expect(await th.evaluate(node => [node, node.querySelector('.planning-review-derived-marker'), node.querySelector('.planning-review-heading')].some(item => item.hasAttribute('title')))).toBe(false);
    // Built-in parent columns in the Story view stay unmarked, and Story columns show no marker in their own view.
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    for (const label of ['Capacity', 'Project Track']) await addDialog(page).getByRole('button', { name: label, exact: true }).click();
    await addDialog(page).getByLabel('Column name', { exact: true }).press('Escape');
    for (const name of ['Epic', 'Capacity', 'Project Track', 'Cost 0']) await expect(realHeader(page).getByRole('columnheader', { name, exact: true })).toHaveCount(1);
    await expect(page.locator('thead .planning-review-derived-marker')).toHaveCount(0);
    // Turning the Story column's total off removes its rollup.
    await columnMenuButton(page, 'Cost 0').click();
    await columnMenu(page, 'Cost 0').getByRole('button', { name: 'Show total', exact: true }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('radio', { name: 'Epics', exact: true }).click();
    expect(await headings(page)).not.toContain('Cost 0, Story property');
    expect((await headings(page)).slice(-7)).toEqual(names.slice(1));
});

test('derived Epic columns come last on Story rows with an E marker before numeric and after text names, and no total', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await derivedInstall(page);
    await addEpicSources(page);
    const [risk, notes] = [await columnIdOf(page, 'Risk'), await columnIdOf(page, 'Notes')];
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    expect((await headings(page)).slice(-2)).toEqual(['Risk, Epic property', 'Notes, Epic property']);
    const order = th => th.evaluate(node => [...node.querySelector('.planning-review-head').children].filter(child => !child.classList.contains('planning-review-sr-only')).map(child => child.className.split(' ')[0]).slice(0, 2));
    expect(await order(derivedHeading(page, 'Risk, Epic property'))).toEqual(['planning-review-derived-marker', 'planning-review-heading']);
    expect(await order(derivedHeading(page, 'Notes, Epic property'))).toEqual(['planning-review-heading', 'planning-review-derived-marker']);
    await expect(markerIn(derivedHeading(page, 'Notes, Epic property'))).toHaveText('E');
    expect(await markerIn(derivedHeading(page, 'Notes, Epic property')).evaluate(node => document.getElementById(node.getAttribute('aria-describedby'))?.textContent)).toBe(EPIC_SENTENCE);
    // Each Story repeats its Epic's (unsaved) value; an orphan Story and the awaiting-creation placeholder stay blank.
    for (const row of ['story:1', 'story:2']) await expect(derivedCell(page, row, risk)).toHaveText('7');
    await expect(derivedCell(page, 'story:3', risk)).toHaveText('');
    await expect(derivedCell(page, 'requirement:required', risk)).toHaveText('');
    await expect(page.locator(`tfoot .planning-review-${risk}`)).toHaveText('');
    expect(await page.locator(`tbody :is(td.planning-review-${risk}, td.planning-review-${notes}) :is(input, textarea, button, [contenteditable])`).count()).toBe(0);
    // Derived text is bounded by its column and ellipsized, with the full value in the in-app readout.
    const text = derivedCell(page, 'story:1', notes).locator('.planning-review-truncated-value');
    const bounds = await text.evaluate(node => { const cell = node.closest('td').getBoundingClientRect(), style = getComputedStyle(node.closest('td')), rect = node.getBoundingClientRect(); return { clipped: node.scrollWidth > node.clientWidth + 1, inside: rect.right <= cell.right - parseFloat(style.paddingRight) + 0.5, cellWidth: cell.width, overflow: style.textOverflow || getComputedStyle(node).textOverflow }; });
    expect(bounds.clipped, JSON.stringify(bounds)).toBe(true); expect(bounds.inside, JSON.stringify(bounds)).toBe(true); expect(bounds.cellWidth, JSON.stringify(bounds)).toBeLessThanOrEqual(200);
    expect(await text.evaluate(node => getComputedStyle(node).textOverflow)).toBe('ellipsis');
    await text.hover();
    await expect(page.getByRole('tooltip').filter({ hasText: 'Detailed rollout notes' })).toBeVisible();
});

for (const width of [1280]) test(`derived headings stay 32px with a 24px marker hit area and shared value edges at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); await derivedInstall(page);
    await expect(derivedCell(page, 'epic:10', 'cost0')).toHaveText('12');
    await expect(page.locator('tfoot .planning-review-cost0')).toHaveText('22');
    const audit = async () => (await page.evaluate(alignmentAudit)).filter(column => /, (Story|Epic) property$/.test(column.column));
    const check = columns => { for (const column of columns) { const detail = JSON.stringify(column); expect(column.bodyDelta, detail).not.toBeNull(); expect(Math.abs(column.bodyDelta), detail).toBeLessThan(1); } };
    const epicColumns = await audit();
    expect(epicColumns).toHaveLength(8); check(epicColumns);
    for (const column of epicColumns) { expect(column.totalDelta, JSON.stringify(column)).not.toBeNull(); expect(Math.abs(column.totalDelta), JSON.stringify(column)).toBeLessThan(1); }
    expect([...new Set(await realHeader(page).locator('th').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height)))]).toEqual([32]);
    const th = derivedHeading(page, 'Cost 0, Story property');
    await th.scrollIntoViewIfNeeded();
    // The hit area is the marker's 24x24 ::before: every point inside reaches the marker, points beside it do not.
    const hit = await markerIn(th).evaluate(node => {
        const box = node.getBoundingClientRect(), before = getComputedStyle(node, '::before');
        const top = box.top + parseFloat(before.top), left = box.left + parseFloat(before.left), size = [parseFloat(before.width), parseFloat(before.height)];
        const reaches = (x, y) => document.elementFromPoint(x, y)?.closest('.planning-review-derived-marker') === node;
        const misses = []; for (const dx of [1, 6, 12, 18, 23]) for (const dy of [1, 6, 12, 18, 23]) if (!reaches(left + dx, top + dy)) misses.push([dx, dy, document.elementFromPoint(left + dx, top + dy)?.className]);
        const cell = node.closest('th').getBoundingClientRect();
        return { box: [box.width, box.height], size, inside: misses.length ? misses : true, left: reaches(left - 2, top + 12), withinCell: top >= cell.top - 0.5 && top + size[1] <= cell.bottom + 0.5 };
    });
    expect(hit, JSON.stringify(hit)).toEqual({ box: [24, 0], size: [24, 24], inside: true, left: false, withinCell: true });
    await th.screenshot({ path: path.join(root, `tmp/267-ui/derived-story-heading-${width}.png`), animations: 'disabled' });
    await page.locator('.planning-review-scroll').screenshot({ path: path.join(root, `tmp/267-ui/derived-epic-view-${width}.png`), animations: 'disabled' });
    // The Story view: E markers on a numeric (leading) and a text (trailing) Epic column.
    await page.getByRole('radio', { name: 'Epics', exact: true }).click();
    await addEpicSources(page, 'ok');
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await expect(derivedCell(page, 'story:1', await columnIdOf(page, 'Risk'))).toHaveText('7');
    const storyColumns = await audit();
    expect(storyColumns.map(column => column.column)).toEqual(['Risk, Epic property', 'Notes, Epic property']); check(storyColumns);
    expect([...new Set(await realHeader(page).locator('th').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height)))]).toEqual([32]);
    const notes = derivedHeading(page, 'Notes, Epic property'); await notes.scrollIntoViewIfNeeded();
    await notes.screenshot({ path: path.join(root, `tmp/267-ui/derived-epic-heading-${width}.png`), animations: 'disabled' });
    await page.locator('.planning-review-scroll').screenshot({ path: path.join(root, `tmp/267-ui/derived-story-view-${width}.png`), animations: 'disabled' });
});

test('the derived marker names its column everywhere and opens its readout by hover, click pin and focus-visible', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await derivedInstall(page);
    const name = 'Cost 0, Story property', th = derivedHeading(page, name), marker = markerIn(th), letter = marker.locator('span');
    await th.scrollIntoViewIfNeeded();
    await expect(th).toHaveAttribute('aria-label', name);
    await expect(th.locator('.planning-review-heading')).toHaveAttribute('aria-label', name);
    await expect(marker).toHaveAttribute('aria-label', name);
    await expect(page.getByRole('button', { name: `Move ${name} column`, exact: true })).toHaveCount(1);
    expect(await marker.evaluate(node => document.getElementById(node.getAttribute('aria-describedby'))?.textContent)).toBe(STORY_SENTENCE);
    const tooltip = page.getByRole('tooltip');
    // Mouse hover opens it and leaving closes it.
    await letter.hover(); await expect(tooltip).toHaveText(STORY_SENTENCE);
    // Settled hover paints a tinted circle on the hit area only: no lift, no shadow, the header stays 32px.
    await expect.poll(() => marker.evaluate(node => getComputedStyle(node, '::before').backgroundImage)).toContain('radial-gradient');
    expect(await marker.evaluate(node => ({ transform: getComputedStyle(node).transform, shadow: getComputedStyle(node).boxShadow, height: node.closest('th').getBoundingClientRect().height }))).toEqual({ transform: 'none', shadow: 'none', height: 32 });
    await page.mouse.move(5, 5); await expect(tooltip).toHaveCount(0);
    // A click pins it past the pointer leaving; a second click unpins; an outside pointer-down closes a pinned one.
    await letter.click(); await page.mouse.move(5, 5); await page.waitForTimeout(200); await expect(tooltip).toHaveCount(1);
    await letter.click(); await page.mouse.move(5, 5); await expect(tooltip).toHaveCount(0);
    await letter.click(); await page.mouse.move(5, 5); await page.locator('#reference').click(); await expect(tooltip).toHaveCount(0);
    // Keyboard focus (focus-visible) opens it; Escape closes it.
    await th.locator('.planning-review-heading').focus(); await page.keyboard.press('Shift+Tab');
    await expect(marker).toBeFocused(); await expect(tooltip).toHaveText(STORY_SENTENCE);
    await page.keyboard.press('Escape'); await expect(tooltip).toHaveCount(0);
    // The column menu and its popover carry the same name.
    await columnMenuButton(page, name).click();
    await expect(columnMenu(page, name)).toBeVisible();
    await page.keyboard.press('Escape');
});

test('one focusable marker and one readout exist across the real and docked headers', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 }); await derivedInstall(page, { longReview: true });
    // The Story view is the long one: an Epic column shown on its Stories.
    await addReviewColumn(page, 'Risk', 'Number'); await page.locator('#reference').click();
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const name = 'Risk, Epic property';
    const markers = page.locator(`.planning-review-derived-marker[aria-label="${name}"]`);
    const focusable = () => markers.evaluateAll(nodes => nodes.filter(node => node.tabIndex >= 0 && node.getAttribute('aria-hidden') !== 'true').length);
    await expect(markers).toHaveCount(1); expect(await focusable()).toBe(1);
    const real = markerIn(derivedHeading(page, name));
    await derivedHeading(page, name).scrollIntoViewIfNeeded();
    // A readout pinned on the real header closes when the header docks; the real copy leaves the tab order.
    await real.locator('span').click(); await expect(page.getByRole('tooltip')).toHaveCount(1);
    await page.evaluate(() => scrollTo(0, 500));
    const docked = page.locator('.planning-review-docked-header');
    await expect(docked).toBeVisible();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(markers).toHaveCount(2); expect(await focusable()).toBe(1);
    await expect(real).toHaveAttribute('tabindex', '-1'); await expect(real).toHaveAttribute('aria-hidden', 'true');
    const dockedMarker = docked.locator(`.planning-review-derived-marker[aria-label="${name}"]`);
    await dockedMarker.locator('span').hover(); await expect(page.getByRole('tooltip')).toHaveCount(1);
    await dockedMarker.locator('span').click(); await page.mouse.move(5, 5); await page.waitForTimeout(200); await expect(page.getByRole('tooltip')).toHaveCount(1);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(docked).toHaveCount(0); await expect(page.getByRole('tooltip')).toHaveCount(0);
    expect(await focusable()).toBe(1);
});

test('a derived column menu offers only moves and Hide, and Hide is separate per view', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await derivedInstall(page);
    const name = 'Cost 0, Story property';
    await columnMenuButton(page, name).click();
    const popup = columnMenu(page, name);
    expect(await menuItems(popup)).toEqual(['Move left', 'Move right', 'Hide column']);
    await expect(popup.locator('.pop-subject')).toHaveCount(0);
    await expect(popup).not.toContainText('Shared review column');
    // A saved order can place a derived column; it survives the save and a reload.
    const before = (await headings(page)).indexOf(name);
    await popup.getByRole('button', { name: 'Move left', exact: true }).click();
    expect((await headings(page)).indexOf(name)).toBe(before - 1);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.harness.state().dirty)).toBe(false);
    await page.evaluate(() => window.harness.reload());
    expect((await headings(page)).indexOf(name)).toBe(before - 1);
    // Hiding it in the Epic view leaves the Story view alone.
    await hideColumn(page, name);
    expect(await headings(page)).not.toContain(name);
    expect(await page.evaluate(() => window.harness.state().layouts.epic.hidden)).toContain('cost0');
    expect(await page.evaluate(() => window.harness.state().layouts.story?.hidden || [])).not.toContain('cost0');
    expect(await page.evaluate(() => window.harness.actions())).toContain('column_visibility_changed');
    // Show hidden names it and shows its superscript.
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    const row = addDialog(page).getByRole('button', { name, exact: true });
    await expect(row).toHaveCount(1); await expect(row.locator('sup')).toHaveText('S');
    await page.keyboard.press('Escape');
    await addReviewColumn(page, 'Risk', 'Number');
    const risk = await columnIdOf(page, 'Risk');
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await expect(realHeader(page).getByRole('columnheader', { name: 'Cost 0', exact: true })).toHaveCount(1);
    // And hiding a derived column in the Story view leaves the Epic view alone.
    const epicHidden = await page.evaluate(() => window.harness.state().layouts.epic.hidden);
    await hideColumn(page, 'Risk, Epic property');
    expect(await page.evaluate(() => window.harness.state().layouts.story.hidden)).toContain(risk);
    expect(await page.evaluate(() => window.harness.state().layouts.epic.hidden)).toEqual(epicHidden);
    await page.getByRole('radio', { name: 'Epics', exact: true }).click();
    await expect(realHeader(page).getByRole('columnheader', { name: 'Risk', exact: true })).toHaveCount(1);
});

test('derived values stay blank until their sources load and during a manual refresh', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await derivedInstall(page);
    const cell = derivedCell(page, 'epic:10', 'cost0'), noEpic = derivedCell(page, 'group:no-epic', 'cost0'), total = page.locator('tfoot .planning-review-cost0');
    await expect(cell).toHaveText('12'); await expect(total).toHaveText('22');
    const hold = () => page.evaluate(() => { window.valuesGate = new Promise(resolve => { window.releaseValues = resolve; }); });
    const release = () => page.evaluate(() => { window.valuesGate = null; window.releaseValues(); });
    await hold();
    await page.evaluate(() => { window.refreshing = window.harness.reload(); });
    await expect.poll(() => page.evaluate(() => window.harness.state().forceLoading)).toBe(true);
    await expect(cell).toHaveText(''); await expect(noEpic).toHaveText(''); await expect(total).toHaveText('');
    await release(); await page.evaluate(() => window.refreshing);
    await expect(cell).toHaveText('12'); await expect(noEpic).toHaveText('10'); await expect(total).toHaveText('22');
    // A scope change reloads every row: nothing shows until the Stories are loaded again. The shared plan (#331) publishes
    // the new scope's columns together with its plan projection, so the derived column is absent until then.
    await hold();
    await page.evaluate(() => window.harness.setSprint('110'));
    await expect.poll(() => page.evaluate(() => window.harness.requests().filter(item => item.kind === 'values' && item.sprintId === '110').length)).toBeGreaterThan(0);
    await expect(cell).toHaveCount(0); await expect(total).toHaveCount(0);
    await release();
    await expect(cell).toHaveText('12'); await expect(total).toHaveText('22');
});

test('derived columns add no requests: switching rows reads nothing and Story sums do not change the values reads', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await derivedInstall(page);
    await expect(derivedCell(page, 'epic:10', 'cost0')).toHaveText('12');
    const before = await page.evaluate(() => window.harness.requests().length);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click(); await page.getByRole('radio', { name: 'Epics', exact: true }).click();
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.harness.requests().length)).toBe(before);
    const reads = () => page.evaluate(() => window.harness.requests().filter(item => item.kind !== 'save').map(item => `${item.kind}:${item.rowKind || ''}:${(item.issueIds || []).length}`));
    const withSums = await reads();
    await derivedInstall(page, { groupId: 'group-beta' });
    await expect(page.locator('thead .planning-review-derived-marker')).toHaveCount(0);
    expect(await reads()).toEqual(withSums);
});

test.describe('touch derived marker', () => {
    test.use({ hasTouch: true, viewport: { width: 1280, height: 900 } });
    test('one tap opens the readout, a second tap closes it and an outside tap closes it', async ({ page }) => {
        await derivedInstall(page);
        const th = derivedHeading(page, 'Cost 0, Story property'), letter = markerIn(th).locator('span'), tooltip = page.getByRole('tooltip');
        await th.scrollIntoViewIfNeeded();
        await letter.tap(); await expect(tooltip).toHaveText(STORY_SENTENCE);
        await page.waitForTimeout(200); await expect(tooltip).toHaveCount(1);
        await letter.tap(); await expect(tooltip).toHaveCount(0);
        await page.waitForTimeout(200); await expect(tooltip).toHaveCount(0);
        await letter.tap(); await expect(tooltip).toHaveCount(1);
        await page.locator('#reference').tap(); await expect(tooltip).toHaveCount(0);
        await page.screenshot({ path: path.join(root, 'tmp/267-ui/derived-marker-touch-desktop.png'), fullPage: false, animations: 'disabled' });
    });
});

// #267: group-wide copy, the sent add anchor, the inherited-view hint and group-blocked saves.
const inheritedView = { viewRevision: 0, inheritedFrom: { sprintId: '90', viewRevision: 3 } };
const hintRow = page => page.locator('.planning-review-hint');
const dismissHint = page => page.getByRole('button', { name: 'Dismiss layout hint', exact: true });
const longGroupName = 'Platform Reliability and Developer Experience Engineering Department';
const longColumnLabel = 'Customer commitment confidence after the quarterly dependency review with vendor';   // 80 characters

test('the Archive confirmation names the group, with "this group" when the group has no name', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page, false, false, false, false, { groupName: '' });
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await columnMenuButton(page, 'Cost 7').click();
    await columnMenu(page, 'Cost 7').getByRole('button', { name: 'Archive column…', exact: true }).click();
    await expect(columnMenu(page, 'Cost 7').locator('.planning-review-column-confirm > span').first()).toHaveText('Archive “Cost 7”? It leaves this table in every Sprint for this group and cannot be restored here.');
});

for (const width of [1280]) test(`the Archive confirmation wraps inside the menu for the longest label and a long group name at ${width}px`, async ({ page }) => {
    expect(Array.from(longColumnLabel)).toHaveLength(80);
    await page.setViewportSize({ width, height: 900 }); await install(page, false, false, false, false, { groupName: longGroupName });
    await page.evaluate(label => { window.harness.setSchema('group-alpha', { columns: window.harness.state().columns.map(column => column.id === 'cost7' ? { ...column, label } : column) }); return window.harness.reload(); }, longColumnLabel);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const button = columnMenuButton(page, longColumnLabel); await button.scrollIntoViewIfNeeded(); await button.hover(); await button.click();
    const popup = columnMenu(page, longColumnLabel);
    await popup.getByRole('button', { name: 'Archive column…', exact: true }).click();
    const text = popup.locator('.planning-review-column-confirm > span').first();
    await expect(text).toHaveText(`Archive “${longColumnLabel}”? It leaves this table in every Sprint for ${longGroupName} and cannot be restored here.`);
    const fit = await popup.evaluate(node => {
        const panel = node.getBoundingClientRect(), span = node.querySelector('.planning-review-column-confirm > span'), box = span.getBoundingClientRect();
        const actions = [...node.querySelectorAll('.planning-review-column-confirm-actions button')].map(item => item.getBoundingClientRect());
        return { inside: box.left >= panel.left - 0.5 && box.right <= panel.right + 0.5, clipped: span.scrollWidth - span.clientWidth, panelOverflow: node.scrollWidth - node.clientWidth, inViewport: panel.left >= 0 && panel.right <= innerWidth,
            actionsInside: actions.every(item => item.left >= panel.left && item.right <= panel.right && item.top >= box.bottom - 0.5) };
    });
    expect(fit).toEqual({ inside: true, clipped: 0, panelOverflow: 0, inViewport: true, actionsInside: true });
    await popup.screenshot({ path: path.join(root, `tmp/267-ui/archive-confirm-${width}.png`), animations: 'disabled' });
});

test('an Epics-mode corner add anchors on the last native column, so the column lands before the derived block in every Sprint', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await derivedInstall(page);
    const derivedIds = await page.locator('table.planning-review-table thead th').evaluateAll(nodes => nodes.filter(node => node.querySelector('.planning-review-derived-marker')).map(node => node.dataset.columnId));
    expect(derivedIds).toHaveLength(8);
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    await addDialog(page).getByLabel('Column name', { exact: true }).fill('Risk'); await addDialog(page).getByRole('button', { name: 'Add column', exact: true }).click();
    const changes = await page.evaluate(() => window.harness.state().schemaChanges);
    const add = changes.find(change => change.action === 'add'), layout = changes.find(change => change.action === 'layout');
    expect(layout.rowKind).toBe('epic');
    expect(typeof add.column.after).toBe('string'); expect(derivedIds).not.toContain(add.column.after); expect(['key', 'summary']).not.toContain(add.column.after);
    // The creating Sprint's layout inserts after the same sent anchor, ahead of the derived columns.
    const index = layout.order.indexOf(add.column.id);
    expect(layout.order[index - 1]).toBe(add.column.after);
    expect(layout.order.slice(index + 1)).toEqual(derivedIds);
    const visible = await headings(page); expect(visible[visible.indexOf('Risk') + 1]).toBe('Cost 0, Story property');
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.harness.state().dirty)).toBe(false);
    const saved = (await page.evaluate(() => window.harness.requests())).filter(request => request.kind === 'save').at(-1);
    expect(saved.payload.schemaChanges.find(change => change.action === 'add').column.after).toBe(add.column.after);
});

test('a boundary + after a derived column opens at that column but anchors on the nearest preceding native column', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 900 }); await derivedInstall(page);
    const boundary = (await liveBoundaries(page)).find(item => item.id === 'cost1');
    expect(boundary, 'the cost1 boundary is on screen').toBeTruthy();
    await moveToBoundary(page, boundary, 2); await overlayHit(page).click();
    const popup = addDialog(page); await expect(popup).toBeVisible();
    const box = await popup.boundingBox();
    expect(box.x).toBeLessThanOrEqual(boundary.right + 1); expect(box.x + box.width).toBeGreaterThan(boundary.right);
    await popup.getByLabel('Column name', { exact: true }).fill('Mid'); await popup.getByRole('button', { name: 'Add column', exact: true }).click();
    const changes = await page.evaluate(() => window.harness.state().schemaChanges);
    const add = changes.find(change => change.action === 'add'), layout = changes.find(change => change.action === 'layout');
    expect(add.column.after).not.toMatch(/^cost/);
    const index = layout.order.indexOf(add.column.id);
    expect(layout.order[index - 1]).toBe(add.column.after);
    expect(layout.order[index + 1]).toBe('cost0');
});

test('the inherited-view hint names its source Sprint in one sentence, after every message line, only for an inherited view', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page, false, false, false, false, inheritedView);
    await expect(hintRow(page)).toHaveCount(1);
    await expect(hintRow(page).locator('p.planning-review-guidance')).toHaveText('Layout inherited from Sprint 90.');
    expect(await hintRow(page).evaluate(node => node.textContent.split('.').length - 1)).toBe(1);
    await expect(dismissHint(page)).toHaveClass(/icon-button--sm/);
    expect(await hintRow(page).evaluate(node => [node, ...node.querySelectorAll('*')].some(item => item.hasAttribute('title')))).toBe(false);
    // Every capability, error, form-error and recovery line renders before it; it sits directly above the spreadsheet.
    expect(await hintRow(page).evaluate(node => node.nextElementSibling?.classList.contains('planning-review-scroll'))).toBe(true);
    for (const options of [{}, { viewRevision: 2, inheritedFrom: null }]) {
        await install(page, false, false, false, false, options);
        await expect(hintRow(page)).toHaveCount(0);
    }
    await install(page, false, false, false, false, { ...inheritedView, sprintNames: null });
    await expect(hintRow(page).locator('p')).toHaveText('Layout inherited from an earlier Sprint.');
});

test('the hint hides while a layout action is pending or another message line shows, and returns after Discard', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page, false, false, false, false, inheritedView);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const discard = async () => { await page.getByRole('button', { name: 'Discard changes', exact: true }).click(); await page.getByRole('button', { name: 'Discard changes', exact: true }).click(); };
    await hideColumn(page, 'Priority');
    await expect(hintRow(page)).toHaveCount(0);
    await discard(); await expect(hintRow(page)).toHaveCount(1);
    // A cell edit is not a layout action.
    await page.getByRole('textbox', { name: 'Cost 0 for DEMO-1', exact: true }).fill('3');
    await expect(hintRow(page)).toHaveCount(1);
    await page.evaluate(() => { window.saveError = 'review_unexpected'; });
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Review could not be saved. Your draft is preserved.' })).toBeVisible();
    await expect(hintRow(page)).toHaveCount(0);
    await page.evaluate(() => { window.saveError = null; });
    await discard(); await expect(hintRow(page)).toHaveCount(1);
    await install(page, false, false, false, false, { ...inheritedView, capabilities: { canRead: true, canSave: false } });
    await expect(page.getByText('Review saving is unavailable in this deployment.', { exact: true })).toBeVisible();
    await expect(hintRow(page)).toHaveCount(0);
});

test('"Review saving is unavailable" never shows while the review is inactive', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page, false, false, false, false, { active: false });
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => window.harness.state().schemaLoaded)).toBe(false);
    await expect(page.getByText('Review saving is unavailable in this deployment.', { exact: true })).toHaveCount(0);
});

for (const width of [1280]) test(`the hint row keeps one line with a 24px dismiss control and a settled flat hover at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); await install(page, false, false, false, false, inheritedView);
    const geometry = () => hintRow(page).evaluate(node => {
        const row = node.getBoundingClientRect(), text = node.querySelector('p'), range = document.createRange(); range.selectNodeContents(text);
        const ink = range.getBoundingClientRect(), button = node.querySelector('button').getBoundingClientRect(), region = node.closest('.planning-review-region').getBoundingClientRect();
        return { rowHeight: Math.round(row.height), lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size, textClipped: text.scrollWidth - text.clientWidth, textBeforeButton: ink.right <= button.left, button: [button.width, button.height],
            centred: Math.abs((button.top + button.height / 2) - (ink.top + ink.height / 2)) < 1.5, inside: row.left >= region.left - 0.5 && row.right <= region.right + 0.5 && button.right <= innerWidth, pageOverflow: document.documentElement.scrollWidth - document.documentElement.getBoundingClientRect().width };
    });
    const rest = await geometry();
    expect(rest).toEqual({ rowHeight: 24, lines: 1, textClipped: 0, textBeforeButton: true, button: [24, 24], centred: true, inside: true, pageOverflow: 0 });
    await page.screenshot({ path: path.join(root, `tmp/267-ui/hint-shown-${width}.png`), fullPage: false, animations: 'disabled' });
    await dismissHint(page).hover();
    await expect.poll(() => dismissHint(page).evaluate(node => getComputedStyle(node).backgroundImage)).toContain('radial-gradient');
    const hover = await dismissHint(page).evaluate(node => { const style = getComputedStyle(node); return { transform: style.transform, shadow: style.boxShadow, spacing: style.letterSpacing }; });
    expect(hover.transform).toBe('none'); expect(hover.shadow).toBe('none'); expect(['normal', '0px']).toContain(hover.spacing);
    expect(await geometry()).toEqual(rest);
    await dismissHint(page).click();
    await expect(hintRow(page)).toHaveCount(0);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(root, `tmp/267-ui/hint-dismissed-${width}.png`), fullPage: false, animations: 'disabled' });
});

test('the docked header and the reading position hold when the hint appears or disappears on refresh, a layout draft and save', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 }); await install(page, true, false, false, false, inheritedView);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await expect(hintRow(page)).toHaveCount(1);
    await page.evaluate(() => scrollTo(0, 900));
    const docked = page.locator('.planning-review-docked-header'); await expect(docked).toBeVisible();
    const row = page.locator('tbody tr[data-issue-key="DEMO-30"]');
    const top = () => row.evaluate(node => Math.round(node.getBoundingClientRect().top));
    const dockAligned = () => page.evaluate(() => { const head = document.querySelector('.planning-review-docked-header'), real = document.querySelector('table.planning-review-table:not(.planning-review-docked-table) thead th:nth-child(3)'), copy = head?.querySelector('thead th:nth-child(3)'); return Boolean(head) && Math.abs(head.getBoundingClientRect().top) < 1 && Math.abs(real.getBoundingClientRect().left - copy.getBoundingClientRect().left) < 1; });
    const before = await top(); expect(await dockAligned()).toBe(true);
    // Refresh: the source is gone, then back.
    await page.evaluate(() => { window.harness.setSchema('group-alpha', { inheritedFrom: null, viewRevision: 1 }); return window.harness.reload(); });
    await expect(hintRow(page)).toHaveCount(0);
    await expect.poll(top).toBe(before); await expect.poll(dockAligned).toBe(true);
    await page.evaluate(() => { window.harness.setSchema('group-alpha', { inheritedFrom: { sprintId: '90', viewRevision: 3 }, viewRevision: 0 }); return window.harness.reload(); });
    await expect(hintRow(page)).toHaveCount(1);
    await expect.poll(top).toBe(before); await expect.poll(dockAligned).toBe(true);
    // A layout draft from the docked header hides it; saving keeps it hidden (the Sprint now has its own view).
    await docked.locator('th', { hasText: 'Priority' }).hover(); await docked.getByRole('button', { name: 'Priority column options', exact: true }).click();
    await columnMenu(page, 'Priority').getByRole('button', { name: 'Hide column', exact: true }).click();
    await expect(hintRow(page)).toHaveCount(0);
    await expect.poll(top).toBe(before); await expect.poll(dockAligned).toBe(true);
    expect(await page.evaluate(() => window.harness.save())).toBe(true);
    await expect(hintRow(page)).toHaveCount(0);
    await expect.poll(top).toBe(before); await expect.poll(dockAligned).toBe(true);
});

for (const [code, message, draft] of [['review_group_unknown', 'This Department group is no longer configured.', 'cell'], ['review_view_limit', 'This group has reached its limit of saved Sprint views.', 'column']]) test(`${code} keeps the draft, disables Save and leaves Discard as the exit`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page, false, false, false, false, draft === 'column' ? inheritedView : {});
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.evaluate(value => { window.saveError = value; }, code);
    if (draft === 'cell') await page.getByRole('textbox', { name: 'Cost 0 for DEMO-1', exact: true }).fill('3');
    else { await page.getByRole('button', { name: '+ Add column', exact: true }).click(); await addDialog(page).getByLabel('Column name', { exact: true }).fill('Risk'); await addDialog(page).getByRole('button', { name: 'Add column', exact: true }).click(); }
    const save = page.getByRole('button', { name: 'Save plan', exact: true });
    await save.click();
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible();
    await expect(save).toBeDisabled();
    expect(await page.evaluate(() => ({ blocked: window.harness.state().groupBlocked, dirty: window.harness.state().dirty }))).toEqual({ blocked: true, dirty: true });
    await page.screenshot({ path: path.join(root, `tmp/267-ui/group-blocked-${code}-1280.png`), fullPage: false, animations: 'disabled' });
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click(); await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(save).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: message })).toHaveCount(0);
    expect(await page.evaluate(() => window.harness.state().groupBlocked)).toBe(false);
    if (draft === 'column') await expect(hintRow(page)).toHaveCount(1);
});

test('a group-blocked Save stays disabled until a group change or a successful reload', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const save = page.getByRole('button', { name: 'Save plan', exact: true });
    const block = async () => {
        await page.evaluate(() => { window.saveError = 'review_group_unknown'; });
        await page.getByRole('textbox', { name: 'Cost 0 for DEMO-1', exact: true }).fill('3');
        await save.click(); await expect(save).toBeDisabled();
        await page.evaluate(() => { window.saveError = null; });
    };
    await block();
    await page.evaluate(() => window.harness.reload());
    await expect(save).toBeEnabled(); expect(await page.evaluate(() => window.harness.state().groupBlocked)).toBe(false);
    await save.click(); await expect(save).toHaveCount(0);
    await block();
    // A shared plan's draft guards the scope (#331): the group change asks first, and discarding the draft lets it through.
    await page.evaluate(() => { window.groupGuard = window.harness.guard(); });
    await page.getByRole('dialog').getByRole('button', { name: 'Discard changes', exact: true }).click();
    expect(await page.evaluate(() => window.groupGuard)).toBe(true);
    await page.evaluate(() => window.harness.setGroup('group-beta'));
    await expect.poll(() => page.evaluate(() => ({ group: window.harness.state().groupId, blocked: window.harness.state().groupBlocked, error: window.harness.state().error }))).toEqual({ group: 'group-beta', blocked: false, error: '' });
});

test('limit messages say "per group"', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); await install(page);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    // Twenty-two more Story columns reach the 30 active columns of this row kind for the group.
    await page.evaluate(() => { const columns = window.harness.state().columns; window.harness.setSchema('group-alpha', { columns: [...columns, ...Array.from({ length: 22 }, (_, i) => ({ id: `extra${i}`, rowKind: 'story', label: `Extra ${i}`, type: 'number', aggregation: 'sum', archived: false, order: 8 + i }))] }); return window.harness.reload(); });
    await page.getByRole('button', { name: '+ Add column', exact: true }).click();
    await addDialog(page).getByLabel('Column name', { exact: true }).fill('One more'); await addDialog(page).getByRole('button', { name: 'Add column', exact: true }).click();
    await expect(addDialog(page).getByRole('alert')).toHaveText('This row mode supports up to 30 active custom columns per group.');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.saveError = 'review_schema_limit'; });
    await page.getByRole('textbox', { name: 'Cost 0 for DEMO-1', exact: true }).fill('3');
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Review columns are limited to 240 per group, archived ones included.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save plan', exact: true })).toBeEnabled();
});

test.describe('hint by touch', () => {
    test.use({ hasTouch: true, viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    test('a tap dismisses the hint for this group and Sprint; it survives Sprint and group switches and returns when the source is re-saved', async ({ page }) => {
        await install(page, false, false, false, false, inheritedView);
        await expect(hintRow(page)).toHaveCount(1);
        await dismissHint(page).tap();
        await expect(hintRow(page)).toHaveCount(0);
        expect(await page.evaluate(() => window.harness.dismissals())).toEqual({ '100:group-alpha': { sourceSprintId: '90', viewRevision: 3 } });
        await page.evaluate(() => window.harness.setSprint('110'));
        await expect(hintRow(page)).toHaveCount(1);
        await page.evaluate(() => window.harness.setSprint('100'));
        await expect.poll(() => page.evaluate(() => window.harness.state().schemaLoaded && window.harness.state().sprintId)).toBe('100');
        await expect(hintRow(page)).toHaveCount(0);
        await page.evaluate(() => window.harness.setGroup('group-beta'));
        await expect.poll(() => page.evaluate(() => window.harness.state().schemaLoaded && window.harness.state().groupId)).toBe('group-beta');
        await page.evaluate(() => window.harness.setGroup('group-alpha'));
        await expect.poll(() => page.evaluate(() => window.harness.state().schemaLoaded && window.harness.state().groupId)).toBe('group-alpha');
        await expect(hintRow(page)).toHaveCount(0);
        await page.evaluate(() => { window.harness.setSchema('group-alpha', { inheritedFrom: { sprintId: '90', viewRevision: 4 } }); return window.harness.reload(); });
        await expect(hintRow(page)).toHaveCount(1);
    });
});

// Painted ink of the hint's dismiss glyph inside its 24px hover frame. Glyph placement is only representative headed:
// run with `--headed` in Firefox and WebKit, the engines the app is reviewed in, at the 2x device scale set here.
async function paintedInk(page, locator, inset = 3) {
    const rect = await locator.evaluate(node => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, w: box.width, h: box.height }; });
    const x0 = Math.floor(rect.x) - 2, y0 = Math.floor(rect.y) - 2, width = Math.ceil(rect.x + rect.w) + 2 - x0, height = Math.ceil(rect.y + rect.h) + 2 - y0;
    const image = await page.screenshot({ clip: { x: x0, y: y0, width, height }, animations: 'disabled' });
    return page.evaluate(async ({ base64, x0: originX, y0: originY, rect: box, inset: edge, width: clipWidth }) => {
        const img = new Image(); img.src = `data:image/png;base64,${base64}`; await img.decode();
        const scale = img.width / clipWidth, canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
        const context = canvas.getContext('2d'); context.drawImage(img, 0, 0);
        const data = context.getImageData(0, 0, img.width, img.height).data, pixel = (x, y) => { const o = (y * img.width + x) * 4; return [data[o], data[o + 1], data[o + 2]]; };
        const left = Math.ceil((box.x + edge - originX) * scale), top = Math.ceil((box.y + edge - originY) * scale), right = Math.floor((box.x + box.w - edge - originX) * scale), bottom = Math.floor((box.y + box.h - edge - originY) * scale);
        const ground = pixel(left, top); let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
        for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) { const p = pixel(x, y); if (Math.max(...p.map((channel, i) => Math.abs(channel - ground[i]))) > 30) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); } }
        return { painted: maxX >= 0, scale, dx: originX + ((minX + maxX + 1) / 2) / scale - (box.x + box.w / 2), dy: originY + ((minY + maxY + 1) / 2) / scale - (box.y + box.h / 2) };
    }, { base64: image.toString('base64'), x0, y0, rect, inset, width });
}

test.describe('hint dismiss glyph', () => {
    test.use({ deviceScaleFactor: 2 });
    test('the dismiss glyph is centred in its hover frame at rest and on hover', async ({ page }, testInfo) => {
        test.skip(testInfo.project.use.headless !== false, 'Glyph ink placement is only representative headed.');
        await page.setViewportSize({ width: 1280, height: 900 }); await install(page, false, false, false, false, inheritedView);
        const button = dismissHint(page);
        for (const state of ['rest', 'hover']) {
            if (state === 'hover') await button.hover(); else await page.mouse.move(2, 2);
            await page.waitForTimeout(300);
            const ink = await paintedInk(page, button);
            console.log(JSON.stringify({ browser: testInfo.project.name, state, ...ink }));
            expect(ink.painted, state).toBe(true); expect(ink.scale, state).toBe(2);
            expect(Math.abs(ink.dx), `${state} horizontal offset`).toBeLessThanOrEqual(0.75);
            expect(Math.abs(ink.dy), `${state} vertical offset`).toBeLessThanOrEqual(0.75);
        }
        // A deliberate 3px shift must fail the same tolerance.
        await button.evaluate(node => { node.querySelector('svg').style.transform = 'translateX(3px)'; });
        expect(Math.abs((await paintedInk(page, button)).dx)).toBeGreaterThan(0.75);
    });
});

test('the Summary column can be dragged wider, not narrower than its default, and the title uses the room', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 }); await install(page); await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const head = page.getByRole('columnheader', { name: 'Summary', exact: true });
    const before = (await head.boundingBox()).width;
    const drag = async dx => { const edge = await head.locator('.planning-review-resize').boundingBox(); const x = edge.x + edge.width / 2, y = edge.y + 24;
        await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y, { steps: 4 }); await page.mouse.up(); };
    await drag(120);
    expect(Math.round((await head.boundingBox()).width)).toBe(Math.round(before + 120));
    const layout = () => page.evaluate(() => window.harness.state().schemaChanges.filter(change => change.action === 'layout' && change.rowKind === 'story').at(-1));
    expect((await layout()).widths).toEqual({ summary: Math.round(before + 120) });
    const room = await page.locator('tbody tr').first().evaluate(row => { const cell = row.querySelector('td.planning-review-summary'); const line = cell.querySelector('.planning-review-summary-line, .planning-review-truncated-value'); return { cell: cell.getBoundingClientRect().width, line: line.getBoundingClientRect().width }; });
    expect(room.line).toBeGreaterThan(room.cell - 60);
    await drag(-600);
    expect(Math.round((await head.boundingBox()).width)).toBe(220);
});

test('accepted refresh preserves a departing editor and caret until blur then removes all actions and clears feedback', async ({ page }) => {
    await install(page);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const cell = page.getByRole('textbox', { name: 'Cost 0 for DEMO-1', exact: true });
    await cell.fill('123');
    await cell.evaluate(node => { window.original = node; node.setSelectionRange(1, 2); window.harness.accept([3, 2, 4]); });
    await expect(page.locator('[data-refresh="added"]')).toHaveAttribute('data-issue-key', 'DEMO-4');
    expect(await cell.evaluate(node => [node === window.original, node === document.activeElement, node.selectionStart, node.selectionEnd, node.value])).toEqual([true, true, 1, 2, '123']);
    await cell.blur();
    await expect(page.locator('[data-refresh="removed"]')).toContainText('DEMO-1');
    await expect(page.locator('[data-refresh="removed"] :is(button,input,a)')).toHaveCount(0);
    await expect(page.locator('[data-refresh]')).toHaveCount(0);
    await expect(cell).toHaveCount(0);
    await page.evaluate(() => window.harness.accept([3, 2, 4]));
    await expect(page.locator('[data-refresh]')).toHaveCount(0);
});

test('accepted refresh falls forward then back in the same column and skips feedback on denial', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await install(page);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const checkbox = id => page.getByRole('checkbox', { name: 'Select DEMO-' + id, exact: true });
    await checkbox(2).focus();
    await page.evaluate(() => window.harness.accept([1, 3]));
    await expect(checkbox(3)).toBeFocused();
    await expect(page.locator('[data-refresh="removed"]')).toHaveCount(1);
    await page.evaluate(() => window.harness.accept([1]));
    await expect(checkbox(1)).toBeFocused();
    expect(await page.locator('tbody').evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
    await page.evaluate(() => window.harness.accept([], 'denied'));
    await expect(page.locator('tbody tr')).toHaveCount(0);
});

test('accepted refresh preserves a scrolled anchor after inserting a row above it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await install(page, true);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const anchor = page.locator('[data-issue-key="DEMO-26"]');
    await anchor.evaluate(node => { node.scrollIntoView({ block: 'center' }); node.closest('.planning-review-scroll').scrollLeft = 250; });
    const read = () => anchor.evaluate(node => [node.getBoundingClientRect().top, node.closest('.planning-review-scroll').scrollLeft]);
    const [top, left] = await read();
    await page.evaluate(() => window.harness.accept([61, ...Array.from({ length: 60 }, (_, i) => i + 1)]));
    await expect(page.locator('[data-refresh="added"]')).toHaveCount(1);
    await expect(page.locator('[data-refresh="added"]')).toHaveCount(0);
    const [after, scroll] = await read();
    expect(Math.abs(after - top)).toBeLessThanOrEqual(1);
    expect(scroll).toBe(left);
});
