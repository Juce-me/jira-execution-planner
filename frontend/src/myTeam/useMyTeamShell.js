import * as React from 'react';
import { chooseDefaultMyTeam, myTeamCatalogAttempt, myTeamReadGate, orderTeams } from './myTeamModeState.js';
import { readRememberedTeam, rememberExplicitTeamPick } from './rememberedTeam.js';
import { useMyTeamTeams } from './useMyTeamTeams.js';
import { useMyTeamRoster } from './useMyTeamRoster.js';
import { useMyTeamTasks } from './useMyTeamTasks.js';
import { useMyTeamStoredCapacity } from './useMyTeamStoredCapacity.js';
import { admitSprintContext, sprintContextKey, sprintPhase } from './sprintContext.js';
import { aggregateCohort, buildPeopleRows, cohortCompleteness, computeBars } from './capacityBars.js';
import { myTeamCapacity, pencilState } from './myTeamCapacity.js';
import { readPendingAuthenticationRequired } from '../api/authRequired.js';
import { buildMyTeamHandoffState } from '../shareView/captureState.js';
import { encodeShareView } from '../shareView/codec.js';
import { resolveMyTeamSprint } from '../shareView/resolver.js';
import { postShareViewNotice } from '../shareView/store.js';

// The My Team shell controller (#311 Task 2b, spec section 4): read gates, the `teams` read, Team names, the default Team rule,
// the single-Team picker model for the shared Teams control and the hand-off links. Kept out of dashboard.jsx.
const SPRINT_VALUE = /^[0-9]{4}Q[1-4]$/;
const NO_SPRINTS = [];
// Board ignores Team scope (`teamsApply` is false), so its hand-off says it keeps the Sprint and Department only (spec section 4).
const HANDOFFS = [['catch-up', 'Catch Up'], ['planning', 'Planning'], ['board', 'Board', 'Board keeps the Sprint and Department, not the Team.'], ['statistics', 'Statistics']];

export function useMyTeamShell({
    active, linkApplying, backendUrl, scope, groupId, teamIds, catalogNames, configSettled, sprintValue, sprintLabel, sprintCatalogState,
    sprintCatalogReady, selectedSprint, workspaceId, sessionKey, pickerOpen, openPicker, closePicker, trackFilterChanged, onRefresh, openSettings, jiraUrl,
    workContext = null, boardColumns = [], siblingSprints = NO_SPRINTS, siblingsSettled = false, sprintsLoading = false, onFallbackSprint = null,
}) {
    // A My Team link with no admitted Team settles on the default rule before its Stage B shows the mode, so the shell also
    // reads while that apply runs (latched until the mode shows or the apply ends, so the hand-over sends no second read).
    const linkRef = React.useRef(false);
    if (scope.source === 'link' && !scope.settled) linkRef.current = true;
    if (active || !linkApplying) linkRef.current = false;
    const reading = active || linkRef.current;
    // Each entry into My Team reads `teams` once; a gate that closes and reopens inside one entry does not.
    const entryRef = React.useRef({ reading: false, entry: 0 });
    if (reading && !entryRef.current.reading) entryRef.current.entry += 1;
    entryRef.current.reading = reading;
    const catalogAttempt = myTeamCatalogAttempt(sprintCatalogState);
    // The one read gate: every My Team read waits for the validated catalog to hold the selected Sprint id.
    const authLocked = Boolean(readPendingAuthenticationRequired());
    const gateOpen = myTeamReadGate({ configSettled, authLocked, groupId, sprintValue, sprintCatalogReady });
    const hasTeams = teamIds.length > 0;
    // A remembered Sprint value that no catalog holds opens on the current Sprint with the not-found notice (a link does the same
    // in its apply); a value a catalog holds is left to the ordinary Sprint selection.
    const availableSprints = sprintCatalogState?.availableSprints || NO_SPRINTS;
    React.useEffect(() => {
        if (!active || linkApplying || sprintsLoading || catalogAttempt !== 'validated' || sprintCatalogReady || !SPRINT_VALUE.test(String(sprintValue ?? ''))) return;
        const found = resolveMyTeamSprint(sprintValue, { sprints: availableSprints, siblingSprints, siblingsSettled });
        if (!found?.fellBack) return;
        onFallbackSprint?.(found);
        postShareViewNotice(['sprintNotFound']);
    }, [active, linkApplying, sprintsLoading, catalogAttempt, sprintCatalogReady, sprintValue, availableSprints, siblingSprints, siblingsSettled]);
    const guard = !groupId || !hasTeams;
    // A failed or validated-empty catalog has no current Sprint to open on: the blocked state with Retry, and nothing loads.
    const catalogBlocked = reading && !guard && (catalogAttempt === 'failed' || (catalogAttempt === 'validated' && !availableSprints.length));
    // A Sprint with no `YYYYQn` value (a legacy name) cannot key the reads: ask for a Sprint instead of loading forever.
    const readBlocked = reading && !guard && !SPRINT_VALUE.test(String(sprintValue ?? ''))
        && (String(sprintLabel ?? '').trim() !== '' || catalogAttempt === 'validated' || catalogAttempt === 'failed');
    const teams = useMyTeamTeams({ backendUrl, enabled: reading && !guard && gateOpen, groupId, sprintValue, sessionKey, entry: entryRef.current.entry, read: scope.read, freshnessRef: scope.freshnessRef });
    const namesSettled = teams.settled || readBlocked || catalogBlocked;

    // Names: the Team catalog first, then the `teams` read where the name resolved; never an id.
    const names = React.useMemo(() => {
        const out = {};
        teamIds.forEach((id) => { const name = catalogNames?.[id] || teams.names[id]; if (name) out[id] = name; });
        return out;
    }, [teamIds, catalogNames, teams.names]);
    const rolesUsable = teams.status === 'ready' && teams.rolesComplete && teams.sprintState === 'current';

    const defaultKeyRef = React.useRef('');
    const { teamId, source, settled, selectTeam } = scope;
    React.useEffect(() => {
        if (!reading || !groupId) return;
        const key = `${groupId}|${sprintValue}`;
        const valid = Boolean(teamId) && teamIds.includes(teamId);
        if (valid && (source !== 'default' || defaultKeyRef.current === key)) return;
        // "Choose a Team" re-runs once a name arrives (the Team catalog can load after the rule settled).
        if (!teamId && settled && defaultKeyRef.current === key && !Object.keys(names).length) return;
        if (!hasTeams) {
            defaultKeyRef.current = key;
            selectTeam(null, 'default');
            return;
        }
        if (!teams.settled && !readBlocked) return;
        const result = chooseDefaultMyTeam({
            teamIds, names, namesSettled, roleTeamIds: teams.roleTeamIds, rolesUsable,
            rememberedTeamId: readRememberedTeam({ workspaceId, groupId, teamIds }),
            pickedTeamId: source === 'pick' || source === 'link' ? teamId : null,
        });
        if (result.status === 'waiting') return;
        defaultKeyRef.current = key;
        if (!result.teamId && !teamId && settled) return;
        selectTeam(result.teamId, result.status === 'picked' ? source : 'default');
    }, [reading, groupId, sprintValue, teamIds, names, namesSettled, teams.settled, teams.roleTeamIds, rolesUsable, readBlocked, hasTeams, teamId, source, settled, workspaceId]);

    // An open picker defers the automatic refresh (freshness guard).
    React.useEffect(() => {
        scope.freshnessRef.current.interaction = Boolean(active && pickerOpen);
    }, [active, pickerOpen, scope.freshnessRef]);

    // "Choose a Team" opens the picker once per Department and Sprint value (spec section 12), only after the default rule has
    // settled on no Team with every name read; a name that arrives later picks the Team and closes the picker it opened.
    const choosing = active && !guard && !readBlocked && settled && !teamId && teams.settled && !Object.keys(names).length;
    const openedRef = React.useRef({ key: '', open: false });
    React.useEffect(() => {
        const key = `${groupId}|${sprintValue}`;
        if (choosing && openedRef.current.key !== key) {
            openedRef.current = { key, open: true };
            openPicker?.();
        } else if (teamId && openedRef.current.open) {
            openedRef.current = { ...openedRef.current, open: false };
            if (pickerOpen && source === 'default') closePicker?.();
        }
    }, [choosing, groupId, sprintValue, teamId, source, pickerOpen]);

    const onPick = React.useCallback((id) => {
        selectTeam(id, 'pick');
        rememberExplicitTeamPick({ workspaceId, groupId, teamId: id });
        trackFilterChanged?.('team', { feature_name: 'my_team', source_surface: 'my_team', selection_count_bucket: '1' });
        closePicker?.();
    }, [selectTeam, workspaceId, groupId, trackFilterChanged, closePicker]);

    const options = orderTeams(teamIds, names).map((id) => ({
        id, label: names[id] || null, placeholder: names[id] ? null : (namesSettled ? 'Team name unavailable' : 'Loading name'),
    }));
    const selectionLabel = !groupId ? 'Team' : !hasTeams ? 'No Teams' : teamId ? (names[teamId] || (namesSettled ? 'Team name unavailable' : 'Loading name')) : (settled ? 'Choose a Team' : catalogBlocked ? 'Team' : 'Loading…');
    const widthLabel = options.reduce((longest, option) => {
        const label = option.label || option.placeholder;
        return label.length > longest.length ? label : longest;
    }, selectionLabel);

    // Task 3: the selected Team's roster under the same gate (`roster` also needs the Team), after the `teams` read.
    const rosterGate = myTeamReadGate({ configSettled, authLocked, groupId, sprintValue, sprintCatalogReady, teamId }, 'roster');
    const roster = useMyTeamRoster({ backendUrl, enabled: reading && !guard && rosterGate, groupId, sprintValue, teamId, teams });

    const links = gateOpen && teamId ? HANDOFFS.map(([destination, label, disclosure]) => {
        const encoded = encodeShareView(buildMyTeamHandoffState({ destination, groupId, sprintId: selectedSprint, teamId }));
        return encoded?.ok ? { label: `${label} →`, ariaLabel: `Open in ${label}`, disclosure: disclosure || '', href: `${window.location.pathname}?${encoded.query}` } : null;
    }).filter(Boolean) : [];

    // Task 4: the Team cohort and the stored number under the same gate, read and settled under one admitted context.
    const blocksEnabled = reading && !guard && !readBlocked && gateOpen && Boolean(teamId);
    const sprintId = gateOpen ? selectedSprint : null;
    const context = React.useMemo(() => admitSprintContext({
        sprintValue, sprintId, teamId, workConfiguration: workContext ? { id: workContext.id, revision: workContext.revision } : null,
    }), [sprintValue, sprintId, teamId, workContext?.id, workContext?.revision]);
    const cohort = useMyTeamTasks({ backendUrl, enabled: blocksEnabled, context, groupId, read: scope.read, teams });
    const stored = useMyTeamStoredCapacity({ backendUrl, enabled: blocksEnabled, context, read: scope.read, teams });
    const [peopleSort, setPeopleSort] = React.useState('name');
    // Derived each render from the held reads (at most 250 items): no request, storage or write.
    const capacityModel = (() => {
        if (!teamId || guard || readBlocked || !gateOpen) return null;
        const teamRow = (teams.payload?.teams || []).find((row) => String(row?.catalogTeamId ?? '') === String(teamId)) || null;
        const rosterPayload = roster.payload;
        const candidates = rosterPayload
            ? (rosterPayload.ticketKey ? [{ ticketKey: rosterPayload.ticketKey, capacity: rosterPayload.capacity ?? null }] : rosterPayload.candidates || [])
            : teamRow?.candidates || [];
        const capacityConfigured = teams.capacityProjectVisible === false ? 'capacity_unavailable' : teams.capacityState || 'ok';
        const capacity = myTeamCapacity({
            candidates, capacityConfigured, sprints: sprintCatalogState?.availableSprints || [],
            // A `candidates_unavailable` roster reply lands as the hook's error (no payload): capacity is then unavailable.
            rolesState: { rowState: teamRow?.state || null, rosterStatus: rosterPayload?.rosterStatus || (roster.error?.code === 'candidates_unavailable' ? 'candidates_unavailable' : null) },
            stored: stored.doc,
        });
        const phase = sprintPhase(sprintValue, teams.payload?.activeSprint) || 'current';
        const issues = cohort.payload?.issues || [];
        const aggregate = aggregateCohort(issues, { boardColumns });
        const rows = buildPeopleRows({ roster: rosterPayload, cohort: aggregate, rosterPending: !rosterPayload && roster.status !== 'error' });
        const unassigned = rows.find((row) => row.unassigned) || null;
        const state = cohort.status === 'error' && !cohort.payload ? 'error' : cohort.payload ? 'ready' : 'loading';
        return {
            scopeKey: sprintContextKey(context), state, sprintValue, phase, teamName: names[teamId] || null, cohort, stored, capacity, rows,
            pencil: pencilState({ sprintId: context.sprintId, capabilities: stored.doc?.capabilities || null }),
            bars: computeBars({ buckets: aggregate.team, people: rows, unassigned, capacity: capacity.value, phase }),
            completeness: cohortCompleteness(cohort.payload?.meta, issues.length),
            sort: peopleSort, onSort: setPeopleSort, viewerAccountId: rosterPayload?.viewerAccountId || null,
            catchUpHref: links.find((link) => link.ariaLabel === 'Open in Catch Up')?.href || '',
        };
    })();

    return {
        teams, teamId, settled, guard, readBlocked, catalogBlocked, onRefresh, openSettings, capacity: capacityModel,
        strip: { roster, jiraUrl, sprintValue, teamName: teamId ? names[teamId] || null : null },
        handoff: { links },
        // The picker that opens by itself for "Choose a Team" keeps the focus where the user has it.
        picker: { options, selectedId: teamId, selectionLabel, widthLabel, disabled: guard, autoFocus: !choosing, onPick },
    };
}
