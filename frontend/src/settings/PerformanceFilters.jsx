import * as React from 'react';
import { formatPerformanceCopy, surfaceLabels } from './performanceCopy.js';

// A request change remounts this control. Pending writes can only update their originating view.
function CopyResults({ data, filters }) {
    const trigger = React.useRef(null);
    const [state, setState] = React.useState('');
    const [manual, setManual] = React.useState('');
    React.useEffect(() => {
        if (state !== 'Copied') return;
        const timer = setTimeout(() => setState(''), 2500);
        return () => clearTimeout(timer);
    }, [state]);
    const copy = async () => {
        const captured = formatPerformanceCopy(data, filters);
        if (!captured || state === 'Copying…') return;
        setManual('');
        setState('Copying…');
        try {
            await navigator.clipboard.writeText(captured);
            setState('Copied');
        } catch {
            setState('');
            setManual(captured);
        }
    };
    const close = () => {
        setManual('');
        trigger.current?.focus();
    };
    return <>
        <button type="button" className="secondary compact" data-settings-help="performanceCopy"
            ref={trigger} disabled={!data?.enabled || !(data.summary?.sampleCount > 0)}
            aria-label="Copy latest results" onClick={copy}>
            <span aria-live="polite">{state || 'Copy latest results'}</span>
        </button>
        {manual && <div className="performance-manual" onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        }}>
            <p role="status">Clipboard unavailable. Press Ctrl+C or ⌘C to copy the selected text.</p>
            <textarea className="search-input" readOnly autoFocus aria-label="Performance results to copy"
                value={manual} rows={5} onFocus={event => event.target.select()} />
            <button type="button" className="secondary compact" onClick={close}>Dismiss</button>
        </div>}
    </>;
}

const filterHelp = {
    surface: 'performanceSurface', groupId: 'performanceDepartment', projectId: 'performanceProject',
    scopeType: 'performanceScope', sprintId: 'performanceSprint', cacheState: 'performanceCache',
    revision: 'performanceRevision', scopeCohortDigest: 'performanceCohort',
};

// The service returns workspace-wide choices. Only Board has cohorts and only
const teamScopes = ['initial', 'refresh'];
const boardScopes = ['all_work', 'component', 'allocation', 'sprint'];
const epmScopes = ['active', 'backlog', 'archived'];
function availableFilters({ surface, scopeType }) {
    const epm = surface === 'epm' || epmScopes.includes(scopeType);
    const myTeam = surface === 'my_team' || teamScopes.includes(scopeType);
    const catchUp = surface === 'eng_sprint';
    return {
        groupId: !epm,
        projectId: surface === 'epm',
        scopeType: !catchUp,
        sprintId: !boardScopes.includes(scopeType) || scopeType === 'sprint',
        cacheState: !myTeam && !epm,
        scopeCohortDigest: !myTeam && !epm && !catchUp,
    };
}

function updatedFilters(previous, key, value) {
    const next = { ...previous, [key]: value };
    if (key === 'surface') {
        if ((previous.surface === 'epm') !== (value === 'epm')) next.scopeType = '';
        if (value === 'my_team' || (value === 'eng_board' && !boardScopes.includes(next.scopeType))) next.scopeType = '';
        if (value === 'eng_sprint' && next.cacheState === 'mixed') next.cacheState = '';
    }
    const available = availableFilters(next);
    for (const field of Object.keys(available)) {
        if (!available[field]) next[field] = '';
    }
    return next;
}

export default function PerformanceFilters({ filters, setFilters, options, loading, onRefresh, data, requestKey }) {
    const secondaryActive = ['sprintId', 'cacheState', 'revision', 'scopeCohortDigest'].filter(key => filters[key]).length;
    const available = availableFilters(filters);
    const scopes = filters.surface === 'my_team' ? teamScopes : filters.surface === 'epm' ? epmScopes : boardScopes;
    const scopeOptions = (options.scopeTypes || []).filter(value => !filters.surface || scopes.includes(value));
    const cacheOptions = (options.cacheStates || []).filter(value => filters.surface !== 'eng_sprint' || value !== 'mixed');
    // Options are strings, or {id, name} pairs (EPM projects); the project filter only means something on the EPM surface.
    const renderFilter = ([key, label, values]) => available[key] === false ? null : <div className="stats-control-group" key={key}
        data-settings-help={filterHelp[key]}>
        <label htmlFor={`performance-${key}`}>{label}</label><select id={`performance-${key}`} aria-label={`Performance ${label.toLowerCase()}`} value={filters[key]}
            onChange={event => setFilters(updatedFilters(filters, key, event.target.value))}>
            <option value="">All</option>
            {filters[key] && !(values || []).some(v => (v.id ?? v) === filters[key]) &&
                <option value={filters[key]}>{filters[key]}</option>}
            {(values || []).map(value => typeof value === 'object'
                ? <option key={value.id} value={value.id}>{value.name}</option>
                : <option key={value} value={value}>{key === 'surface' ? surfaceLabels[value] || value : value}</option>)}
        </select>
    </div>;
    return <>
        <div className="performance-filters">
            {[
                ['surface', 'Surface', options.surfaces],
                ['projectId', 'Project', options.projects], ['groupId', 'Department', options.groups],
                ['scopeType', 'Scope', scopeOptions],
            ].map(renderFilter)}
            <button type="button" className="secondary compact" data-settings-help="performanceRefresh" disabled={loading} onClick={() => onRefresh()}>Refresh</button>
            <CopyResults key={requestKey} data={data} filters={filters} />
        </div>
        <details className="performance-more-filters" data-settings-help="performanceFilters" open={secondaryActive > 0 || undefined}>
            <summary>More filters{secondaryActive ? ` \u00b7 ${secondaryActive} active` : ''}</summary>
            <div className="performance-filters">
                {[
                    ['sprintId', 'Sprint', options.sprints], ['cacheState', 'Cache', cacheOptions],
                    ['revision', 'Revision', options.revisions],
                    ['scopeCohortDigest', 'Configuration cohort', options.scopeCohortDigests],
                ].map(renderFilter)}
            </div>
        </details>
    </>;
}
