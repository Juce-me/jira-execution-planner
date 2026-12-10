import * as React from 'react';
import { chooseDefaultMyTeam, myTeamCatalogAttempt, myTeamReadGates, orderTeams } from './myTeamModeState.js';
import { readRememberedTeam, rememberExplicitTeamPick } from './rememberedTeam.js';
import { useMyTeamTeams } from './useMyTeamTeams.js';
import { useMyTeamRoster } from './useMyTeamRoster.js';
import { readPendingAuthenticationRequired } from '../api/authRequired.js';
import { buildMyTeamHandoffState } from '../shareView/captureState.js';
import { encodeShareView } from '../shareView/codec.js';

// The My Team shell controller (#311 Task 2b, spec section 4): read gates, the `teams` read, Team names, the default Team rule,
// the single-Team picker model for the shared Teams control and the hand-off links. Kept out of dashboard.jsx.
const SPRINT_VALUE = /^[0-9]{4}Q[1-4]$/;
// Board ignores Team scope (`teamsApply` is false), so its hand-off says it keeps the Sprint and Department only (spec section 4).
const HANDOFFS = [['catch-up', 'Catch Up'], ['planning', 'Planning'], ['board', 'Board', 'Board keeps the Sprint and Department, not the Team.'], ['statistics', 'Statistics']];
const VALUE_ONLY_NOTE = 'Open in Catch Up, Planning, Board and Statistics need a Sprint from your catalog. Use Refresh in the header.';

export function useMyTeamShell({
    active, linkApplying, backendUrl, scope, groupId, teamIds, catalogNames, configSettled, sprintValue, sprintLabel, sprintCatalogState,
    sprintCatalogReady, selectedSprint, workspaceId, sessionKey, pickerOpen, openPicker, closePicker, trackFilterChanged, onRefresh, openSettings, jiraUrl,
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
    const gates = myTeamReadGates({ configSettled, authLocked: Boolean(readPendingAuthenticationRequired()), groupId, sprintValue, catalogAttempt, sprintCatalogReady });
    const hasTeams = teamIds.length > 0;
    const guard = !groupId || !hasTeams;
    // A Sprint with no `YYYYQn` value (a legacy name) cannot key the reads: ask for a Sprint instead of loading forever.
    const readBlocked = reading && !guard && !SPRINT_VALUE.test(String(sprintValue ?? ''))
        && (String(sprintLabel ?? '').trim() !== '' || catalogAttempt === 'validated' || catalogAttempt === 'failed');
    const teams = useMyTeamTeams({ backendUrl, enabled: reading && !guard && gates.nameKeyed, groupId, sprintValue, sessionKey, entry: entryRef.current.entry, read: scope.read, freshnessRef: scope.freshnessRef });
    const namesSettled = teams.settled || readBlocked;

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
    const selectionLabel = !groupId ? 'Team' : !hasTeams ? 'No Teams' : teamId ? (names[teamId] || (namesSettled ? 'Team name unavailable' : 'Loading name')) : (settled ? 'Choose a Team' : 'Loading…');
    const widthLabel = options.reduce((longest, option) => {
        const label = option.label || option.placeholder;
        return label.length > longest.length ? label : longest;
    }, selectionLabel);

    // Task 3: the selected Team's roster under the name-keyed gate (`roster` also needs the Team), after the `teams` read.
    const rosterGate = myTeamReadGates({ configSettled, authLocked: Boolean(readPendingAuthenticationRequired()), groupId, sprintValue, catalogAttempt, teamId }, 'roster').nameKeyed;
    const roster = useMyTeamRoster({ backendUrl, enabled: reading && !guard && rosterGate, groupId, sprintValue, teamId, teams });

    const idBound = myTeamReadGates({ configSettled, authLocked: false, groupId, sprintValue, catalogAttempt, sprintCatalogReady }).idBound;
    const links = idBound && teamId ? HANDOFFS.map(([destination, label, disclosure]) => {
        const encoded = encodeShareView(buildMyTeamHandoffState({ destination, groupId, sprintId: selectedSprint, teamId }));
        return encoded?.ok ? { label: `${label} →`, ariaLabel: `Open in ${label}`, disclosure: disclosure || '', href: `${window.location.pathname}?${encoded.query}` } : null;
    }).filter(Boolean) : [];

    return {
        teams, teamId, settled, guard, readBlocked, onRefresh, openSettings,
        strip: { roster, jiraUrl, sprintValue, teamName: teamId ? names[teamId] || null : null },
        // The value-only note blames the Sprint only when the Sprint has no admitted id (not when no Team is chosen yet).
        handoff: { links, note: !idBound && !readBlocked && gates.nameKeyed ? VALUE_ONLY_NOTE : '' },
        // The picker that opens by itself for "Choose a Team" keeps the focus where the user has it.
        picker: { options, selectedId: teamId, selectionLabel, widthLabel, disabled: guard, autoFocus: !choosing, onPick },
    };
}
