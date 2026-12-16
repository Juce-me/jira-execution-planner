import * as React from 'react';
import { searchAllocationOptions } from '../api/jiraCatalogApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';

// The saved DELIVERY metadata is the only catalog source, independent of the viewed quarter.
export function savedAllocationSource(bundle) {
    const entry = bundle?.configurations?.find(item => item.model === 'rnd_2027');
    const fieldId = entry?.fields?.allocation?.fieldId || '';
    return fieldId ? { fieldId, projectKey: entry.scope?.projects?.[0]?.key || '', issueTypeId: entry.hierarchy?.parentIssueTypeId || '' } : null;
}

const MAX_ALLOCATION_VALUES = 200;

// Whether the section shows at all is decided at the render site (TeamGroupsSettings); `bundleLoading` only
// holds the administrator sentence back while the saved bundle is still being read, so no wrong message flashes.
export default function AllocationTypeSelector({ backendUrl, group, savedWorkConfigurations, setGroupDraft, bundleLoading = false }) {
    const [query, setQuery] = React.useState('');
    const [open, setOpen] = React.useState(false);
    const [catalog, setCatalog] = React.useState({ options: [], complete: false, loading: false, query: '', sourceKey: '' });
    const source = savedAllocationSource(savedWorkConfigurations);
    const sourceKey = JSON.stringify(source);
    const typed = query.trim();
    React.useEffect(() => {
        setCatalog({ options: [], complete: false, loading: Boolean(source && typed), query: typed, sourceKey });
        if (!source || !typed) return undefined;
        const controller = new AbortController();
        const timer = window.setTimeout(async () => {
            try {
                const response = await searchAllocationOptions(backendUrl, { ...source, query: typed, signal: controller.signal });
                if (!response.ok) throw new Error('Allocation values unavailable');
                const payload = await response.json();
                if (!controller.signal.aborted) setCatalog({ options: payload.options || [], complete: payload.complete === true, loading: false, query: typed, sourceKey });
            } catch (error) {
                if (!controller.signal.aborted && !isAuthenticationRequiredError(error)) setCatalog({ options: [], complete: false, loading: false, query: typed, sourceKey });
            }
        }, 220);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [backendUrl, group.id, typed, sourceKey]);
    const items = group.allocationTypes || [];
    const mapped = new Set(items.map(item => item.value));
    const atCap = items.length >= MAX_ALLOCATION_VALUES;
    const current = catalog.query === typed && catalog.sourceKey === sourceKey ? catalog : { options: [], complete: false, loading: true };
    const options = current.options.filter(item => typeof item.value === 'string' && !mapped.has(item.value) && item.value.toLowerCase().includes(typed.toLowerCase())).slice(0, 20);
    if (typed && typed.length <= 255 && !current.complete && !current.loading && !mapped.has(typed) && !options.some(item => item.value === typed)) options.push({ value: typed });
    const patch = update => setGroupDraft(previous => ({ ...previous, groups: (previous?.groups || []).map(candidate => candidate.id === group.id ? { ...candidate, allocationTypes: update(candidate.allocationTypes || []) } : candidate) }));
    const add = (value, type) => {
        patch(previous => previous.length >= MAX_ALLOCATION_VALUES || previous.some(item => item.value === value) ? previous : [...previous, { value, type }]);
        setQuery(''); setOpen(false);
    };
    const helper = source || bundleLoading ? '' : 'Ask an administrator to save the DELIVERY Allocation field in Project config → Field mapping to list its values.';
    return <div className="group-projects-subsection" data-allocation-types data-settings-help="deptAllocation">
        <div className="team-selector-label">DELIVERY Allocation</div>
        {helper && <div className="group-field-helper">{helper}</div>}
        <div className="settings-two-col-grid">
            {[
                { type: 'product', label: 'Product', empty: "No Product values: none of this Department's values count as Product." },
                { type: 'tech', label: 'Tech', empty: 'No Tech values.' },
            ].map(({ type, label, empty }) => {
                const listed = items.filter(item => item.type === type);
                return <div key={type} className="group-projects-subsection" data-allocation-type={type}>
                    <div className="team-selector-label">{label}</div>
                    {listed.length === 0 ? <div className="team-selector-empty">{empty}</div> : <div className="selected-teams-list">
                        {listed.map(item => <div key={item.value} className={`selected-team-chip is-wrapping ${type}-chip`}>
                            <button
                                type="button"
                                data-reclassify=""
                                className={`project-type-btn ${type}`}
                                aria-label={`Move ${item.value} to ${type === 'tech' ? 'Product' : 'Tech'}`}
                                onClick={() => patch(previous => previous.map(current => current.value === item.value
                                    ? { ...current, type: type === 'tech' ? 'product' : 'tech' }
                                    : current))}
                            >{label}</button>
                            <span className="team-name"><strong>{item.value}</strong></span>
                            <button className="remove-btn" type="button" title="Remove value" aria-label={`Remove ${type} value ${item.value}`} onClick={() => patch(previous => previous.filter(value => value.value !== item.value))}>&times;</button>
                        </div>)}
                    </div>}
                </div>;
            })}
        </div>
        {source && (atCap ? <div className="group-field-helper">{MAX_ALLOCATION_VALUES} of {MAX_ALLOCATION_VALUES} values selected.</div> : <div className="team-search-wrapper"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
            onKeyDown={event => {
                if (event.key !== 'Escape' || !open) return;
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.querySelector('input').focus();
                setOpen(false);
            }}>
            <input type="text" className="team-search-input" placeholder="Type to search Allocation values" aria-label="Search Allocation values" value={query} maxLength={255}
                onChange={event => { setQuery(event.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
            {open && typed && <div className="team-search-results" onMouseDown={event => event.preventDefault()}>
                {current.loading ? <div className="team-search-result-item is-empty">Searching Allocation values...</div> : options.length === 0 ? <div className="team-search-result-item is-empty">No values found</div> : options.map(option => <div key={option.value} className="team-search-result-item">
                    <span className="project-result-label"><strong>{option.value}</strong></span>
                    <span className="project-result-actions">
                        <button type="button" className="project-type-btn product" onClick={() => add(option.value, 'product')}>Product</button>
                        <button type="button" className="project-type-btn tech" onClick={() => add(option.value, 'tech')}>Tech</button>
                    </span>
                </div>)}
            </div>}
        </div>)}
        {typed && !current.loading && !current.complete && <div className="group-field-helper">Jira listed only some values here; type a value to add it.</div>}
    </div>;
}
