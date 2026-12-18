import * as React from 'react';
import { isAuthenticationRequiredError, readPendingAuthenticationRequired } from '../api/authRequired.js';
import { fetchEditableIssueField, searchIssueFieldUsers, updateIssueField } from '../api/jiraIssueApi.js';
import { enqueueEngIssueMutations } from './engIssueMutationQueue.js';
import { assigneeIdentity, assigneePerson, assigneeSuggestions, unicodeLength, validAssigneeMetadata, hasIssueUserSearchThreshold, normalizeIssueUserSuggestions, staleAckAction } from './engIssueFieldEditUtils.js';
import { WORK_WRITE_ERROR_MESSAGES } from '../workStructure/writeErrors.js';
import { writeStampOf } from '../workStructure/configurationContext.js';
import { myTeamDraftKey, scopeFenceKey } from './issueFieldDraftKeys.js';

const KNOWN_REJECTION_CODES = new Set([
    'invalid_json', 'invalid_issue_key', 'invalid_field', 'invalid_query', 'invalid_value', 'unsupported_field',
    'csrf_required', 'jira_oauth_required', 'jira_edit_forbidden', 'issue_not_found', 'field_not_editable',
    'issue_type_not_supported', 'field_mapping_changed', 'target_unavailable', 'stale_issue',
    'jira_field_rejected', 'jira_configuration_invalid', 'jira_rate_limited', 'jira_read_failed',
    // Work-configuration rejections arrive before any Jira call: a known refusal, never an unknown write outcome.
    ...Object.keys(WORK_WRITE_ERROR_MESSAGES),
]);
const SUBMITTABLE_STATUSES = new Set(['ready', 'draft']);
const MAX_CACHED_PEOPLE = 25;
const MAX_CACHED_SEARCHES = 50;

const ERROR_MESSAGES = Object.freeze({
    ...WORK_WRITE_ERROR_MESSAGES,
    stale_issue: 'This field changed in Jira. Reload it before saving again.',
    field_mapping_changed: 'The Jira field configuration changed. Reload before editing.',
    field_not_editable: 'This field is no longer editable in Jira.',
    target_unavailable: 'That person is no longer available for this field.',
    sprint_options_unavailable: 'No eligible active or future sprints on the configured Jira board.',
    team_options_unavailable: 'Jira has not provided eligible Team choices for this issue. Edit it in Jira.',
    jira_field_rejected: 'Jira rejected this field value. Review the selection and try again.',
    jira_configuration_invalid: 'Jira rejected the configured field. Check the Jira field configuration.',
    jira_rate_limited: 'Jira is temporarily limiting requests. Try again later.',
    jira_read_failed: 'The latest Jira value could not be loaded. Reload and try again.',
    write_outcome_unknown: 'Jira may have received the change. Check Jira before submitting again.',
    auth_required: 'Authentication is required to continue.',
});

export function issueFieldErrorMessage(code) {
    return ERROR_MESSAGES[code] || 'The Jira field could not be updated.';
}

function abortError() {
    const error = new Error('Canceled before dispatch.');
    error.name = 'AbortError';
    return error;
}

function normalizedIssueKey(value) {
    return String(value || '').trim().toUpperCase();
}

function unknownSubmissionKey(editor) {
    return editor?.draftKey || `${normalizedIssueKey(editor?.issueKey)}::${String(editor?.field || '')}`;
}

// #311 (spec section 7). An editor opened with a My Team admitted `scope` is a scoped editor: it freezes that scope, sends
// the scope's configuration stamp explicitly on every read and write, and owns a draft under the My Team draft key. Ordinary
// inline Assignee freezes its opening stamp separately and never creates a My Team draft.
const scopeText = value => (value === null || value === undefined ? '' : String(value));

export { myTeamDraftKey, scopeFenceKey };

function freezeScope(scope) {
    if (!scope || typeof scope !== 'object') return null;
    return Object.freeze({
        principal: scopeText(scope.principal), site: scopeText(scope.site), workspace: scopeText(scope.workspace),
        group: scopeText(scope.group), sprintValue: scopeText(scope.sprintValue), sprintId: scopeText(scope.sprintId),
        teamId: scopeText(scope.teamId), configuration: scope.configuration || null,
        generation: Number.isFinite(scope.generation) ? scope.generation : 0,
    });
}

const baseOf = metadata => Object.freeze({
    currentValue: metadata?.currentValue ?? null, baseUpdated: metadata?.baseUpdated ?? null, mappingRevision: metadata?.mappingRevision ?? null,
});
// Draft states: dirty (typed, not sent), saving (queued or in flight), failed (definite rejection), conflict (stale or
// mapping changed: Reload, Retry with the confirmed base, or Discard) and unknown (Check Jira). Only dirty and failed submit.
const DRAFT_SUBMITTABLE = new Set(['dirty', 'failed']);

function mutationValue(field, value) {
    if (field === 'storyPoints' || field === 'summary' || field === 'sprint' || value === null) return value;
    if (field === 'team') return { id: String(value?.id || '').trim() };
    return { accountId: String(value?.accountId || '').trim() };
}

export function createEngIssueFieldEditController(options = {}) {
    let runtimeOptions = options;
    let enqueueMutation = options.enqueueMutation || enqueueEngIssueMutations;
    const fetchEditableField = options.fetchEditableField || fetchEditableIssueField;
    const searchUsers = options.searchUsers || searchIssueFieldUsers;
    const updateField = options.updateField || updateIssueField;
    const getContextKey = () => runtimeOptions.getContextKey?.() || '';
    const isAuthLocked = () => runtimeOptions.isAuthLocked
        ? runtimeOptions.isAuthLocked()
        : Boolean(readPendingAuthenticationRequired());
    const debounceMs = Number.isFinite(options.debounceMs) ? Math.max(0, options.debounceMs) : 300;
    const listeners = new Set();
    const pendingTokens = new Map();
    const pointErrors = new Map();
    const submissions = new Set();
    const peopleCache = new Map();
    const peopleSearchCache = new Map();
    const operations = new Map();
    const inlineReads = new WeakMap();
    let generation = 0;
    const authority = () => runtimeOptions.getAuthorityKey?.() ?? 'local';
    const view = () => JSON.stringify([getContextKey(), runtimeOptions.getAssigneeScope?.()]);
    const sameView = item => item.generation === generation && item.view === view();
    const owns = item => operations.get(item.editor.issueKey) === item && item.authority === authority();
    const locked = item => item && !['failed', 'conflict'].includes(item.phase);
    const operationSnapshot = () => {
        const snapshot = new Map();
        operations.forEach((item, key) => {
            if (!owns(item) || (!locked(item) && item.view !== view())) return;
            const { phase, editor, retryAfterSeconds, configurationChanged } = item;
            const inline = editor.ordinaryInline;
            const recovery = phase === 'unknown' ? 'check_jira' : phase === 'conflict' ? 'reload' : phase === 'failed' ? 'reselect' : 'none';
            snapshot.set(key, Object.freeze({
                phase, recovery, locked: locked(item), owner: inline ? 'inline' : 'my_team', host: editor.host,
                person: inline && sameView(item) && recovery === 'none' ? item.desiredValue : null,
                errorCode: item.errorCode || '', retryAfterSeconds: retryAfterSeconds ?? null, configurationChanged,
                quarter: phase === 'unknown' ? editor.stamp?.quarter : undefined,
            }));
        });
        return snapshot;
    };
    const getAssigneeOperation = key => state.getAssigneeOperation(key);
    const transition = (item, phase, patch = {}) => {
        if (!owns(item)) return;
        if (phase) Object.assign(item, patch, { phase });
        else operations.delete(item.editor.issueKey);
        publish({});
    };
    let sequence = 0;
    let metadataRequest = null;
    let searchRequest = null;
    let searchTimer = null;
    const unknownSubmissions = new Map();
    let state = {
        getAssigneeOperation: () => null,
        activeEditor: null, status: 'closed', metadata: null, suggestions: [], searchQuery: '', searching: false,
        pendingIssueKeys: new Set(), outcome: null, errorCode: '', errorMessage: '', draft: null, retryAfterSeconds: null,
    };
    const drafts = new Map();

    const publish = patch => {
        const previousEditor = state.activeEditor;
        const snapshot = operationSnapshot();
        state = { ...state, ...patch, getAssigneeOperation: key => snapshot.get(normalizedIssueKey(key)) || null };
        listeners.forEach(listener => listener());
        // Every open, close, context clear and auth clear passes through here; consumers that must hold a row while it is edited listen to this.
        if (state.activeEditor !== previousEditor) runtimeOptions.onActiveEditorChange?.(state.activeEditor);
    };
    const isCurrentEditor = id => state.activeEditor?.id === id;
    const draftOf = editor => (editor?.draftKey ? drafts.get(editor.draftKey) || null : null);
    // Drafts live above every mounted row: closing an editor, leaving My Team, a scope switch or a refresh never drops one.
    const writeDraft = (key, entry) => {
        if (entry) drafts.set(key, Object.freeze(entry));
        else drafts.delete(key);
        publish({ draft: state.activeEditor?.draftKey === key ? drafts.get(key) || null : state.draft });
        return drafts.get(key) || null;
    };
    const patchDraft = (key, patch) => {
        const current = key ? drafts.get(key) : null;
        return current ? writeDraft(key, { ...current, ...patch }) : null;
    };
    const fenceHolds = frozen => !frozen.fence || scopeFenceKey(runtimeOptions.getAdmittedScope?.() || null) === frozen.fence;
    const peopleScopeKey = editor => `${getContextKey()}::${editor?.ordinaryInline ? 'inline-' : ''}${String(editor?.field || '')}`;
    const cachedPeople = editor => Array.from(peopleCache.get(peopleScopeKey(editor))?.values() || []);
    const rememberPeople = (editor, people) => {
        const scopeKey = peopleScopeKey(editor);
        const cached = peopleCache.get(scopeKey) || new Map();
        for (const person of Array.isArray(people) ? people : []) {
            const accountId = String(person?.accountId || '').trim();
            const displayName = String(person?.displayName || '').trim();
            if (editor?.ordinaryInline && person?.active === false) continue;
            if (accountId && displayName) cached.set(accountId, {
                accountId,
                displayName,
                ...(typeof person.emailAddress === 'string' && person.emailAddress ? { emailAddress: person.emailAddress } : {}),
                eligibility: 'unverified',
            });
            if (cached.size > MAX_CACHED_PEOPLE) cached.delete(cached.keys().next().value);
        }
        peopleCache.set(scopeKey, cached);
    };
    const peopleSearchKey = (editor, query) => `${peopleScopeKey(editor)}::${normalizedIssueKey(editor?.issueKey)}::${String(query || '').trim().toLocaleLowerCase()}`;
    const suggestionsFor = (editor, me, query) => {
        const cached = peopleSearchCache.get(peopleSearchKey(editor, query)) || [];
        return assigneeSuggestions(me, [...cached, ...inlineReads.get(editor).people, ...cachedPeople(editor)], query);
    };
    const enterAuthRequired = () => {
        contextChanged({ principalChanged: true });
        publish({ status: 'auth-required', activeEditor: null, errorCode: 'auth_required', errorMessage: issueFieldErrorMessage('auth_required') });
        runtimeOptions.onAuthRecoveryRequired?.();
    };
    const cancelSearch = () => {
        if (searchTimer) {
            clearTimeout(searchTimer.timer);
            searchTimer.resolve(null);
            searchTimer = null;
        }
        searchRequest?.controller.abort();
        searchRequest = null;
    };
    const addPending = (key, token) => {
        const tokens = pendingTokens.get(key) || new Set();
        tokens.add(token);
        pendingTokens.set(key, tokens);
        publish({ pendingIssueKeys: new Set(pendingTokens.keys()) });
    };
    const removePending = (key, token) => {
        const tokens = pendingTokens.get(key);
        tokens?.delete(token);
        if (!tokens?.size) pendingTokens.delete(key);
        publish({ pendingIssueKeys: new Set(pendingTokens.keys()) });
    };
    const canDispatch = frozen => !frozen.controller.signal.aborted
        && !isAuthLocked()
        && getContextKey() === frozen.contextKey
        && fenceHolds(frozen)
        && (!frozen.assignment || (owns(frozen) && sameView(frozen)));
    // Scoped and ordinary inline assignments cross the dispatch boundary after CSRF, inside updateIssueField.
    const markDispatched = frozen => {
        frozen.dispatched = true;
        frozen.mutation = frozen.editState?.beginMutation?.(frozen.editor.issueKey, frozen.editor.field, frozen.base.mappingRevision);
        if (frozen.assignment) transition(frozen, 'saving');
        if (isCurrentEditor(frozen.editor.id)) publish({ status: 'saving' });
        return true;
    };
    const registerUnknown = frozen => {
        if (frozen.assignment) transition(frozen, 'unknown', { errorCode: 'write_outcome_unknown' });
        frozen.keepHold = true; // Check Jira (or an auth change) settles the value and ends the hold
        frozen.editState?.markUnknown?.(frozen.mutation);
        unknownSubmissions.set(unknownSubmissionKey(frozen.editor), frozen);
        runtimeOptions.onUnknown?.({ issueKey: frozen.editor.issueKey, field: frozen.editor.field, frozenContext: frozen.contextKey });
    };
    // A scoped draft records its own outcome under its own key, whichever scope is on screen when it arrives.
    const recordDraftOutcome = (frozen, code, error, unknown) => {
        if (!frozen.draftKey) return;
        if (unknown) { patchDraft(frozen.draftKey, { status: 'unknown', errorCode: 'write_outcome_unknown' }); return; }
        const conflict = code === 'stale_issue' || code === 'field_mapping_changed';
        const details = code === 'stale_issue' && Object.prototype.hasOwnProperty.call(error, 'currentValue')
            // Each detail is optional: a missing one keeps the draft's own base value, never a null the server refuses.
            ? Object.freeze({ currentValue: error.currentValue, baseUpdated: error.baseUpdated ?? frozen.base.baseUpdated, mappingRevision: error.mappingRevision ?? frozen.base.mappingRevision })
            : null;
        patchDraft(frozen.draftKey, {
            status: conflict ? 'conflict' : 'failed', errorCode: code, conflict: details,
            retryAfterSeconds: code === 'jira_rate_limited' && Number.isFinite(error?.retryAfterSeconds) ? error.retryAfterSeconds : null,
        });
    };
    // A definite rejection hands back its own optimistic patch, on its own issue key, whichever row is on screen.
    const revertOwn = (frozen, code, error) => runtimeOptions.onRevert?.({
        ...frozen.editor,
        value: code === 'stale_issue' && Object.prototype.hasOwnProperty.call(error, 'currentValue') ? error.currentValue : frozen.base.currentValue,
        expected: frozen.desiredValue,
    });
    // An unknown scoped submission belongs to its own frozen scope: Check Jira reads with its stamp after any work-context
    // change; an unscoped one stays bound to the global context, as before.
    const unknownStillLive = frozen => (frozen.fence ? !isAuthLocked() : getContextKey() === frozen.contextKey);
    const backedUnknown = draft => draft?.status === 'unknown' && unknownSubmissions.has(draft.draftKey);

    const loadMetadata = async (editor, { reconciliation = false, recoveryStatus = '', adoptBase = false } = {}) => {
        metadataRequest?.controller.abort();
        const controller = new AbortController();
        const token = ++sequence;
        const request = { controller, token };
        metadataRequest = request;
        if (!reconciliation && isCurrentEditor(editor.id)) publish({ status: 'loading', errorCode: '', errorMessage: '' });
        try {
            const result = await fetchEditableField(runtimeOptions.backendUrl || '', editor.issueKey, editor.field, editor.scope || editor.planningPoints
                ? { signal: controller.signal, stamp: editor.stamp } : { signal: controller.signal });
            if (request.accepted) return result;
            if (metadataRequest?.token !== token || (!reconciliation && !isCurrentEditor(editor.id))) return null;
            if (!reconciliation) {
                rememberPeople(editor, [result?.me]);
                // A refresh shows Jira's value but never moves a draft's compare base; only a deliberate Reload adopts it.
                let draft = draftOf(editor);
                if (draft && adoptBase && result?.editable && !backedUnknown(draft) && draft.status !== 'saving') {
                    draft = writeDraft(editor.draftKey, { ...draft, base: baseOf(result), status: 'dirty', errorCode: '', conflict: null, retryAfterSeconds: null });
                }
                const held = result?.editable && draft && ['conflict', 'unknown', 'failed'].includes(draft.status) ? draft : null;
                const heldStatus = held ? { conflict: 'conflict', unknown: 'unknown', failed: 'draft' }[held.status] : '';
                publish({
                    metadata: result,
                    suggestions: editor.field === 'team' ? (result?.options || []) : normalizeIssueUserSuggestions(result?.me, cachedPeople(editor)),
                    status: heldStatus || (result?.editable ? 'ready' : 'rejected'),
                    ...(held ? { outcome: { status: held.status === 'failed' ? 'rejected' : held.status } } : {}),
                    errorCode: held ? held.errorCode : result?.editable ? '' : result?.reason || 'field_not_editable',
                    errorMessage: held ? issueFieldErrorMessage(held.errorCode) : result?.editable ? '' : issueFieldErrorMessage(result?.reason || 'field_not_editable'),
                    draft, retryAfterSeconds: held?.retryAfterSeconds ?? null,
                });
            }
            return result;
        } catch (error) {
            if (error?.name === 'AbortError') return null;
            if (isAuthenticationRequiredError(error)) {
                enterAuthRequired();
                return null;
            }
            if (request.accepted) request.error = error?.code || 'jira_read_failed';
            if (!reconciliation && isCurrentEditor(editor.id)) {
                const code = error?.code || 'jira_read_failed';
                publish({
                    status: recoveryStatus || 'rejected',
                    ...(recoveryStatus ? { outcome: { status: recoveryStatus } } : {}),
                    errorCode: code,
                    errorMessage: issueFieldErrorMessage(code),
                });
            }
            return null;
        } finally {
            if (metadataRequest?.token === token) metadataRequest = null;
        }
    };

    const snapshotPeople = () => {
        const source = runtimeOptions.getAssigneePeople?.() || {};
        const rows = source.board
            ? [...Object.values(source.board.epicsByKey || {}), ...Object.values(source.board.childrenByKey || {})]
            : [...(source.productTasks || []), ...(source.techTasks || []), ...Object.values(source.epicDetails || {})];
        return rows.filter(row => row && !row.synthetic && !row.isSynthetic && row.key !== 'NO_EPIC')
            .map(row => assigneePerson((row.fields || row).assignee)).filter(Boolean);
    };

    const loadInline = async (editor, read) => {
        try {
            const result = await fetchEditableField(runtimeOptions.backendUrl || '', editor.issueKey, editor.field,
                { signal: read.controller.signal, stamp: editor.stamp });
            if (!sameView(read) || read.controller.signal.aborted) return null;
            if (result?.issueKey !== editor.issueKey || result.field !== editor.field) throw new Error();
            if (result.editable !== true) read.error = result.reason || 'field_not_editable';
            else if (!validAssigneeMetadata(editor, result)) read.error = 'jira_read_failed';
            if (!read.error && isCurrentEditor(editor.id)) {
                rememberPeople(editor, [result.me]);
                if (read.reload) {
                    read.original = assigneeIdentity(result.currentValue);
                    runtimeOptions.onAssigneeObserved?.({ ...editor, value: result.currentValue, observed: true });
                }
                publish({ metadata: result, status: 'ready', suggestions: suggestionsFor(editor, result.me, state.searchQuery) });
            }
            if (!read.error) return result;
        } catch (error) {
            if (!sameView(read) || read.controller.signal.aborted) return null;
            if (isAuthenticationRequiredError(error)) {
                enterAuthRequired();
                return null;
            }
            read.error = error?.code || 'jira_read_failed';
            read.retryAfterSeconds = error?.retryAfterSeconds;
        }
        if (isCurrentEditor(editor.id)) {
            cancelSearch();
            publish({ status: 'rejected', searching: false, errorCode: read.error, errorMessage: issueFieldErrorMessage(read.error) });
        }
        return null;
    };

    const openEditor = descriptor => {
        const planningPoints = descriptor.planningPoints && descriptor.field === 'storyPoints' && descriptor.sourceSurface === 'planning';
        const ordinaryInline = descriptor.field === 'assignee' && descriptor.ordinaryInline === true && !descriptor.scope;
        const prior = operations.get(normalizedIssueKey(descriptor.issueKey));
        const recovery = ordinaryInline && !descriptor.reload && (prior?.phase === 'unknown'
            || (prior?.phase === 'conflict' && prior.view === view()));
        if (ordinaryInline && (!authority() || isAuthLocked() || (locked(prior) && !recovery) || prior?.retryAfterSeconds)) return Promise.resolve(null);
        if (ordinaryInline && prior && !recovery) operations.delete(prior.editor.issueKey);
        cancelSearch();
        metadataRequest?.controller.abort();
        submissions.forEach(submission => {
            if (!submission.dispatched && !submission.editor.ordinaryInline && !submission.editor.planningPoints) submission.controller.abort();
        });
        const scope = freezeScope(descriptor?.scope);
        const issueKey = normalizedIssueKey(descriptor?.issueKey);
        const editor = Object.freeze({
            id: ++sequence,
            issueKey: normalizedIssueKey(descriptor?.issueKey),
            field: descriptor?.field,
            issueKind: descriptor?.issueKind || '',
            sourceSurface: descriptor?.sourceSurface || '',
            // The host that opened it (one issue key has one open editor; an alert row and a task card never both edit).
            host: String(descriptor?.host || ''),
            scope,
            ...(planningPoints ? { planningPoints, stamp: writeStampOf(runtimeOptions.workContext) } : {}),
            ...(ordinaryInline ? { ordinaryInline, role: descriptor.role, stamp: writeStampOf(runtimeOptions.workContext) } : {}),
            ...(scope ? { stamp: writeStampOf(scope.configuration), draftKey: myTeamDraftKey(scope, issueKey, descriptor?.field) } : {}),
        });
        if (planningPoints) pointErrors.delete(issueKey);
        const unknownPoints = planningPoints && unknownSubmissions.has(unknownSubmissionKey(editor));
        if (recovery || unknownPoints) {
            publish({ activeEditor: editor, status: unknownPoints ? 'unknown' : prior.phase, metadata: null, suggestions: [], searchQuery: '', searching: false,
                outcome: null, errorCode: '', errorMessage: '', draft: null, retryAfterSeconds: null });
            return Promise.resolve(null);
        }
        if (ordinaryInline) {
            const read = {
                controller: new AbortController(), generation, view: view(), original: assigneeIdentity(descriptor.currentValue),
                people: snapshotPeople(),
                reload: descriptor.reload === true,
            };
            inlineReads.set(editor, read);
            metadataRequest = read;
            read.promise = loadInline(editor, read);
        }
        runtimeOptions.onAction?.('open', editor);
        publish({
            activeEditor: editor, status: 'loading', metadata: null, suggestions: ordinaryInline ? suggestionsFor(editor, null, '') : cachedPeople(editor), searchQuery: '', searching: false,
            outcome: null, errorCode: '', errorMessage: '', draft: draftOf(editor), retryAfterSeconds: null,
        });
        if (ordinaryInline) return inlineReads.get(editor).promise;
        const promise = loadMetadata(editor);
        if (planningPoints && metadataRequest) metadataRequest.promise = promise;
        return promise;
    };

    const closeEditor = (reason, editorId) => {
        if (editorId !== undefined && !isCurrentEditor(editorId)) return;
        if (reason === 'unchanged' && state.activeEditor) {
            runtimeOptions.onAction?.('submit', state.activeEditor);
            runtimeOptions.onAction?.('result', state.activeEditor, 'unchanged');
        }
        cancelSearch();
        metadataRequest?.controller.abort();
        metadataRequest = null;
        submissions.forEach(submission => {
            if (!submission.dispatched && !submission.editor.ordinaryInline && !submission.editor.planningPoints) submission.controller.abort();
        });
        publish({ activeEditor: null, status: 'closed', metadata: null, suggestions: [], searchQuery: '', searching: false, draft: null, retryAfterSeconds: null });
    };

    // The host records the typed text of a scoped editor; the draft keeps the compare base observed when it was started.
    const setDraft = text => {
        const editor = state.activeEditor;
        if (!editor?.draftKey || !state.metadata?.editable) return null;
        const current = drafts.get(editor.draftKey);
        if (current?.status === 'saving') return current;
        return writeDraft(editor.draftKey, {
            draftKey: editor.draftKey, issueKey: editor.issueKey, field: editor.field, host: editor.host, scope: editor.scope,
            text: String(text ?? ''), submittedValue: current?.submittedValue ?? null, base: current?.base || baseOf(state.metadata),
            status: current?.status || 'dirty', errorCode: current?.errorCode || '', conflict: current?.conflict || null,
            retryAfterSeconds: current?.retryAfterSeconds ?? null,
        });
    };
    const getDraft = (scope, issueKey, field) => drafts.get(myTeamDraftKey(scope, issueKey, field)) || null;
    // With a principal, only that principal's drafts (a host renders from this filtered list).
    const listDrafts = principal => Array.from(drafts.values()).filter(draft => principal === undefined || draft.scope?.principal === principal);

    const search = queryValue => {
        const input = String(queryValue || '');
        const query = input.trim();
        const editor = state.activeEditor;
        const metadata = state.metadata;
        const inline = editor?.ordinaryInline;
        const eligible = hasIssueUserSearchThreshold(query) && (!inline || unicodeLength(query) <= 200);
        cancelSearch();
        publish({
            // Preserve a space after the first name while the controlled input is being typed.
            searchQuery: inline ? input : query,
            searching: eligible,
            suggestions: inline ? suggestionsFor(editor, metadata?.me, query) : normalizeIssueUserSuggestions(metadata?.me, cachedPeople(editor), 5, query),
        });
        if (!editor || (!inline && !metadata) || !eligible) return Promise.resolve(null);
        const cacheKey = peopleSearchKey(editor, query);
        if (peopleSearchCache.has(cacheKey)) {
            publish(inline ? { searching: false } : { suggestions: normalizeIssueUserSuggestions(metadata.me, cachedPeople(editor), 5, query), searching: false });
            return Promise.resolve({ options: inline ? peopleSearchCache.get(cacheKey) : cachedPeople(editor), cached: true });
        }
        const editorId = editor.id;
        const searchToken = ++sequence;
        return new Promise(resolve => {
            const timer = setTimeout(async () => {
                searchTimer = null;
                const controller = new AbortController();
                searchRequest = { controller, token: searchToken };
                try {
                    const current = inline ? await inlineReads.get(editor).promise : metadata;
                    if (!current || controller.signal.aborted || !isCurrentEditor(editorId)) return resolve(null);
                    const result = await searchUsers(runtimeOptions.backendUrl || '', editor.issueKey, {
                        field: editor.field, query,
                    }, { signal: controller.signal, stamp: editor.stamp });
                    if (searchRequest?.token !== searchToken || !isCurrentEditor(editorId) || state.searchQuery.trim() !== query) return resolve(null);
                    if (inline && (result?.issueKey !== editor.issueKey || result.field !== editor.field || !Array.isArray(result.options))) throw new Error();
                    rememberPeople(editor, result?.options);
                    peopleSearchCache.set(cacheKey, inline ? result.options : []);
                    if (peopleSearchCache.size > MAX_CACHED_SEARCHES) peopleSearchCache.delete(peopleSearchCache.keys().next().value);
                    publish({ suggestions: inline ? suggestionsFor(editor, current.me, query) : normalizeIssueUserSuggestions(metadata.me, cachedPeople(editor), 5, query), searching: false });
                    resolve(result);
                } catch (error) {
                    if (controller.signal.aborted || !isCurrentEditor(editorId)) return resolve(null);
                    if (isAuthenticationRequiredError(error)) {
                        enterAuthRequired();
                        return resolve(null);
                    }
                    if (error?.name !== 'AbortError' && searchRequest?.token === searchToken && isCurrentEditor(editorId)) {
                        const code = error?.code || 'jira_read_failed';
                        publish(inline ? { searching: false } : { searching: false, errorCode: code, errorMessage: issueFieldErrorMessage(code) });
                    }
                    resolve(null);
                } finally {
                    if (searchRequest?.token === searchToken) searchRequest = null;
                }
            }, debounceMs);
            searchTimer = { timer, resolve };
        });
    };

    const finishInline = (item, result, error = {}) => {
        if (!owns(item)) return;
        const code = error.code || '';
        const conflict = ['stale_issue', 'field_mapping_changed', 'configuration_scope_changed'].includes(code);
        const retryAfterSeconds = code === 'jira_rate_limited' ? error.retryAfterSeconds : null;
        runtimeOptions.onAction?.('result', item.editor, result);
        if (result === 'unknown') return;
        transition(item, code ? (conflict ? 'conflict' : 'failed') : null, { errorCode: code, retryAfterSeconds });
        if (retryAfterSeconds) setTimeout(() => transition(item, 'failed', { retryAfterSeconds: null }), retryAfterSeconds * 1000);
    };
    const observeInline = (item, value) => {
        const { editor, editState, base } = item;
        const mutation = item.mutation || editState?.beginMutation?.(editor.issueKey, editor.field, base.mappingRevision);
        editState?.confirmMutation?.(mutation, value, { mappingRevision: base.mappingRevision });
        runtimeOptions.onAssigneeObserved?.({ ...editor, value, observed: true });
    };
    const validateInline = async item => {
        const { editor, desiredValue } = item;
        const read = inlineReads.get(editor);
        inlineReads.delete(editor);
        metadataRequest = null; // transfer the opening GET to the selection
        closeEditor('selected', editor.id);
        const metadata = await read.promise;
        if (!canDispatch(item)) return null;
        if (!metadata) {
            finishInline(item, 'failure', { code: read.error || 'jira_read_failed', retryAfterSeconds: read.retryAfterSeconds });
            return null;
        }
        item.base = baseOf(metadata);
        if (metadata.me?.accountId === desiredValue.accountId && metadata.me.eligibility === 'ineligible') {
            finishInline(item, 'failure', { code: 'target_unavailable' });
            return null;
        }
        const current = assigneeIdentity(metadata.currentValue);
        if (current === desiredValue.accountId || read.original !== current) {
            observeInline(item, metadata.currentValue);
            if (current === desiredValue.accountId) finishInline(item, 'unchanged');
            else finishInline(item, 'conflict', { code: 'stale_issue' });
            return null;
        }
        return metadata;
    };

    // Enter transfers the read to the submitted row. A new focus may replace the editor, never the accepted read.
    const validatePlanningPoints = async (item, typedBase, metadata) => {
        const { editor, desiredValue } = item;
        const read = metadata ? null : metadataRequest;
        if (read) {
            read.accepted = true;
            metadataRequest = null;
            item.controller = read.controller;
            publish({ status: 'queued' });
            metadata = await read.promise;
        }
        if (!canDispatch(item)) return null;
        const errorCode = !metadata?.editable ? metadata?.reason || read?.error || 'field_not_editable'
            : !metadata.mappingRevision || !metadata.baseUpdated || (metadata.issueKey && metadata.issueKey !== editor.issueKey)
                || (metadata.field && metadata.field !== editor.field) ? 'jira_read_failed'
            : typedBase !== undefined && typedBase !== metadata.currentValue && desiredValue !== metadata.currentValue ? 'stale_issue' : '';
        if (errorCode) {
            const conflict = errorCode === 'stale_issue';
            runtimeOptions.onAction?.('result', editor, conflict ? 'conflict' : 'failure');
            if (isCurrentEditor(editor.id)) publish({ status: conflict ? 'conflict' : 'rejected', errorCode, errorMessage: issueFieldErrorMessage(errorCode) });
            else pointErrors.set(editor.issueKey, errorCode);
            return null;
        }
        item.base = baseOf(metadata);
        if (isCurrentEditor(editor.id)) publish({ metadata });
        return metadata;
    };

    // `options.editorId`: a caller that opened its own editor submits only through it; another editor opened since leaves the write unsent.
    const submit = async (value, { editorId, typedBase } = {}) => {
        const editor = state.activeEditor;
        let metadata = state.metadata;
        if (editorId !== undefined && editor?.id !== editorId) return null;
        if (!editor) return null;
        const inline = editor.ordinaryInline;
        const assignment = editor.field === 'assignee' && Boolean(inline || editor.scope);
        if (assignment && (!authority() || operations.get(editor.issueKey)?.retryAfterSeconds)) return null;
        if (assignment && locked(operations.get(editor.issueKey))) {
            const owner = operations.get(editor.issueKey).editor;
            const location = owner.ordinaryInline ? 'the Assignee control in Planning, Board or Catch Up' : 'My Team';
            publish({ errorMessage: `This assignment is pending. Review it in ${location}.` });
            return null;
        }
        if (inline) {
            const person = assigneePerson(value);
            if (!['loading', 'ready'].includes(state.status) || !sameView(inlineReads.get(editor)) || !person || value.eligibility === 'ineligible') return null;
            value = person;
        } else if (editor.planningPoints) {
            if (pendingTokens.has(editor.issueKey) || !(state.status === 'loading' || SUBMITTABLE_STATUSES.has(state.status))) return null;
        } else if (!SUBMITTABLE_STATUSES.has(state.status) || !metadata?.editable || !metadata.mappingRevision) return null;
        if (unknownSubmissions.has(unknownSubmissionKey(editor))) return null;
        const draft = draftOf(editor);
        if (draft && !DRAFT_SUBMITTABLE.has(draft.status)) return null;
        if (isAuthLocked()) {
            enterAuthRequired();
            return null;
        }
        runtimeOptions.onAction?.('submit', editor);
        const token = ++sequence;
        const editState = runtimeOptions.issueEditState;
        // A scoped draft is sent against the compare base it observed, never one a later refresh read.
        let base = draft?.base || baseOf(metadata);
        const frozen = {
            token, editor, assignment, onStale: runtimeOptions.onAssigneeStale, generation, authority: authority(), view: view(), base, desiredValue: value, mutation: null,
            contextKey: getContextKey(), backendUrl: runtimeOptions.backendUrl || '', editState,
            controller: inline ? inlineReads.get(editor).controller : new AbortController(), dispatched: false,
            fence: scopeFenceKey(editor.scope), draftKey: editor.draftKey || '',
        };
        if (assignment) {
            operations.set(editor.issueKey, frozen);
            frozen.phase = inline ? 'validating' : 'queued';
        }
        if (inline) {
            metadata = await validateInline(frozen);
            if (!metadata || !canDispatch(frozen)) {
                if (frozen.phase === 'validating') transition(frozen, null);
                return null;
            }
            base = frozen.base;
            transition(frozen, 'queued');
        }
        if (frozen.draftKey) {
            writeDraft(frozen.draftKey, {
                draftKey: frozen.draftKey, issueKey: editor.issueKey, field: editor.field, host: editor.host, scope: editor.scope,
                text: draft?.text ?? (value && typeof value === 'object' ? String(value.displayName ?? '') : String(value ?? '')), submittedValue: value, base, status: 'saving', errorCode: '', conflict: null, retryAfterSeconds: null,
            });
        }
        submissions.add(frozen);
        addPending(editor.issueKey, token);
        if (editor.planningPoints) {
            metadata = await validatePlanningPoints(frozen, typedBase, metadata);
            if (!metadata || !canDispatch(frozen) || value === metadata.currentValue) {
                submissions.delete(frozen);
                removePending(editor.issueKey, token);
                if (metadata && canDispatch(frozen)) {
                    runtimeOptions.onAction?.('result', editor, 'unchanged');
                    return { result: 'unchanged' };
                }
                return null;
            }
            base = frozen.base;
        }
        // The shown value moves at once; a definite refusal or a cancel before dispatch hands the base back (`onRevert`).
        // An unknown outcome keeps it until Check Jira settles it, and a scope change drops it with the scope's own reload.
        // While the write is open every read lays the value back on top (`holdPendingValue`); the hold ends when the write settles.
        if (runtimeOptions.onOptimistic?.({ ...editor, value }) === true) frozen.hold = editState?.holdPendingValue?.(editor.issueKey, editor.field, value);
        // `expected`: the optimistic value, so a host's rollback applies only where that value still shows.
        const revert = currentValue => runtimeOptions.onRevert?.({ ...editor, value: currentValue, expected: value });
        const release = () => { if (!frozen.hold) return; editState?.releasePendingValue?.(frozen.hold); frozen.hold = null; };
        if (isCurrentEditor(editor.id)) publish({ status: 'queued', outcome: null, errorCode: '', errorMessage: '', retryAfterSeconds: null });
        try {
            const response = await enqueueMutation([editor.issueKey], async () => {
                if (!canDispatch(frozen)) throw abortError();
                if (!frozen.fence && !inline && !editor.planningPoints) markDispatched(frozen);
                const sent = await updateField(frozen.backendUrl, editor.issueKey, {
                    field: editor.field,
                    value: mutationValue(editor.field, value),
                    baseValue: mutationValue(editor.field, base.currentValue),
                    baseUpdated: base.baseUpdated,
                    mappingRevision: base.mappingRevision,
                }, (frozen.fence || inline || editor.planningPoints) ? { stamp: editor.stamp, shouldSend: () => canDispatch(frozen) && markDispatched(frozen) } : undefined);
                // The pre-network fence said no: nothing was sent, so this is a cancel before dispatch.
                if (!frozen.dispatched) throw abortError();
                return sent;
            }, { signal: frozen.controller.signal, shouldStart: () => canDispatch(frozen) });
            if (assignment && !owns(frozen)) return null;
            if (assignment && (response?.issueKey !== editor.issueKey || response.field !== editor.field
                || !['success', 'unchanged'].includes(response.result) || assigneeIdentity(response.value) === undefined)) {
                throw new Error('Unconfirmed assignment');
            }
            if (inline && (!sameView(frozen) || isAuthLocked())) {
                frozen.onStale?.(editor);
                finishInline(frozen, response.result);
                return null;
            }
            if (getContextKey() !== frozen.contextKey || isAuthLocked() || !fenceHolds(frozen)) {
                // A late acknowledgement for another fence is discarded; the landed write settles its own draft. Within the same
                // global context the confirmed value is Jira's: the host may patch that issue by key outside the stale scope.
                if (frozen.draftKey) writeDraft(frozen.draftKey, null);
                const sameContext = getContextKey() === frozen.contextKey && !isAuthLocked();
                if (frozen.fence) runtimeOptions.onScopeStale?.(frozen.editor.scope, sameContext ? staleAckAction({ ...editor, value: response?.value }) : null);
                return null;
            }
            frozen.editState?.confirmMutation?.(frozen.mutation, response?.value, { mappingRevision: response?.mappingRevision ?? base.mappingRevision });
            release();
            unknownSubmissions.delete(unknownSubmissionKey(editor));
            if (frozen.draftKey) writeDraft(frozen.draftKey, null);
            if (inline) {
                const changed = assigneeIdentity(response.value) !== assigneeIdentity(base.currentValue) && response.result !== 'unchanged';
                const apply = changed ? runtimeOptions.onConfirm : runtimeOptions.onAssigneeObserved;
                apply?.({ ...editor, value: response.value, response, frozenContext: frozen.contextKey });
                finishInline(frozen, response.result, assigneeIdentity(response.value) !== value.accountId ? { code: 'stale_issue' } : {});
                return response;
            }
            runtimeOptions.onConfirm?.({ ...editor, value: response?.value, response, frozenContext: frozen.contextKey });
            runtimeOptions.onAction?.('result', editor, response?.result === 'unchanged' ? 'unchanged' : 'success');
            if (isCurrentEditor(editor.id)) publish({ status: 'confirmed', outcome: { status: 'confirmed', response }, errorCode: '', errorMessage: '' });
            return response;
        } catch (error) {
            if (assignment && isAuthLocked() && isAuthenticationRequiredError(error) && operations.get(editor.issueKey) === frozen) {
                enterAuthRequired();
                return null;
            }
            if (assignment && !owns(frozen)) return null;
            if (inline) {
                if (isAuthenticationRequiredError(error)) enterAuthRequired();
                else if (error?.name === 'AbortError' && !frozen.dispatched) finishInline(frozen, 'failure');
                else if (frozen.dispatched && !KNOWN_REJECTION_CODES.has(error?.code)) {
                    registerUnknown(frozen);
                    finishInline(frozen, 'unknown');
                } else {
                    if (sameView(frozen) && error?.code === 'stale_issue' && error.issueKey === editor.issueKey
                        && error.field === editor.field && assigneeIdentity(error.currentValue) !== undefined) observeInline(frozen, error.currentValue);
                    finishInline(frozen, ['stale_issue', 'field_mapping_changed'].includes(error?.code) ? 'conflict' : 'failure',
                        error?.code ? error : { code: 'jira_read_failed' });
                }
                if (!sameView(frozen) && owns(frozen)) frozen.onStale?.(editor);
                return null;
            }
            if (getContextKey() !== frozen.contextKey) {
                if (frozen.draftKey) settleLateError(frozen, error);
                return null;
            }
            if (isAuthenticationRequiredError(error)) {
                // No reconciliation after sign-in: a dispatched write is answered by the reloaded value, so it keeps no draft.
                if (frozen.draftKey && frozen.dispatched) writeDraft(frozen.draftKey, null);
                enterAuthRequired();
                return null;
            }
            if (error?.name === 'AbortError' && !frozen.dispatched) {
                revert(base.currentValue);
                if (isAuthLocked()) enterAuthRequired();
                return null;
            }
            const code = error?.code || (frozen.dispatched ? 'write_outcome_unknown' : 'jira_issue_field_failed');
            const unknown = frozen.dispatched && (code === 'write_outcome_unknown' || !KNOWN_REJECTION_CODES.has(code));
            recordDraftOutcome(frozen, code, error, unknown);
            if (!fenceHolds(frozen)) {
                // A late error for another fence is not shown here and marks that scope stale for its next read.
                if (unknown) registerUnknown(frozen);
                else revertOwn(frozen, code, error);
                runtimeOptions.onScopeStale?.(frozen.editor.scope);
                return null;
            }
            if (!unknown) revert(code === 'stale_issue' && Object.prototype.hasOwnProperty.call(error, 'currentValue') ? error.currentValue : base.currentValue);
            if (editor.planningPoints && !isCurrentEditor(editor.id)) {
                if (unknown) registerUnknown(frozen);
                pointErrors.set(editor.issueKey, unknown ? 'write_outcome_unknown' : code);
                runtimeOptions.onAction?.('result', editor, unknown ? 'unknown' : code === 'stale_issue' ? 'conflict' : 'failure');
            } else if (unknown) {
                registerUnknown(frozen);
                runtimeOptions.onAction?.('result', editor, 'unknown');
                if (!state.activeEditor || isCurrentEditor(editor.id)) {
                    publish({ outcome: { status: 'unknown' }, status: 'unknown', errorCode: 'write_outcome_unknown', errorMessage: issueFieldErrorMessage('write_outcome_unknown') });
                }
            } else if (isCurrentEditor(editor.id)) {
                const conflict = code === 'stale_issue' || code === 'field_mapping_changed';
                runtimeOptions.onAction?.('result', editor, conflict ? 'conflict' : 'failure');
                publish({
                    status: conflict ? 'conflict' : 'draft',
                    outcome: { status: conflict ? 'conflict' : 'rejected' },
                    errorCode: code, errorMessage: code === 'target_unavailable' && editor.field === 'sprint'
                        ? 'That Sprint is no longer eligible for this issue.'
                        : editor.field === 'team' && code === 'target_unavailable'
                            ? 'That Team is no longer eligible for this issue.' : issueFieldErrorMessage(code),
                    retryAfterSeconds: code === 'jira_rate_limited' && Number.isFinite(error?.retryAfterSeconds) ? error.retryAfterSeconds : null,
                    ...(code === 'stale_issue' && Object.prototype.hasOwnProperty.call(error, 'currentValue')
                        ? { metadata: { ...metadata, currentValue: error.currentValue, baseUpdated: error.baseUpdated, mappingRevision: error.mappingRevision } }
                        : {}),
                });
            }
            return null;
        } finally {
            if (!frozen.keepHold) release();
            // A write that never crossed the dispatch boundary leaves its draft as it was typed.
            if (frozen.draftKey && !frozen.dispatched && drafts.get(frozen.draftKey)?.status === 'saving') patchDraft(frozen.draftKey, { status: 'dirty' });
            if (assignment && ['queued', 'saving'].includes(frozen.phase)) transition(frozen, null);
            submissions.delete(frozen);
            removePending(editor.issueKey, token);
        }
    };

    // A scoped write whose global context (auth or configuration) moved on while it was in flight.
    const settleLateError = (frozen, error) => {
        if (!frozen.dispatched) return;
        if (isAuthenticationRequiredError(error)) {
            // A late 401 still locks the document; a dispatched write keeps no draft (no reconciliation after sign-in).
            writeDraft(frozen.draftKey, null);
            enterAuthRequired();
            return;
        }
        const code = error?.code || 'write_outcome_unknown';
        const unknown = code === 'write_outcome_unknown' || !KNOWN_REJECTION_CODES.has(code);
        recordDraftOutcome(frozen, code, error, unknown);
        if (unknown) registerUnknown(frozen);
        else revertOwn(frozen, code, error);
        runtimeOptions.onScopeStale?.(frozen.editor.scope);
    };

    // A deliberate Reload adopts the newly read value as the draft's compare base; the typed value stays.
    const reload = () => state.activeEditor
        ? loadMetadata(state.activeEditor, { recoveryStatus: state.status === 'conflict' ? 'conflict' : '', adoptBase: true })
        : Promise.resolve(null);

    // Retry a failed or stale draft deliberately: a stale draft is retried against the newly confirmed base the conflict
    // carried; a bare stale conflict (no current value) needs a Reload first. Nothing here ever retries on its own.
    // `value` is the host's parse of the current draft text; without it the last submitted value is sent.
    const retryDraft = value => {
        const editor = state.activeEditor;
        const draft = draftOf(editor);
        const sendValue = value ?? draft?.submittedValue;
        if (!draft || sendValue === null || sendValue === undefined) return Promise.resolve(null);
        if (draft.status === 'conflict') {
            if (!draft.conflict) return Promise.resolve(null);
            writeDraft(editor.draftKey, { ...draft, base: draft.conflict, conflict: null, status: 'dirty', errorCode: '' });
            publish({ status: 'ready', outcome: null, errorCode: '', errorMessage: '' });
        } else if (!DRAFT_SUBMITTABLE.has(draft.status)) return Promise.resolve(null);
        if (state.status === 'conflict' && !draft.conflict) publish({ status: 'ready', outcome: null, errorCode: '', errorMessage: '' });
        return submit(sendValue);
    };

    const discardDraft = () => {
        const editor = state.activeEditor;
        const draft = draftOf(editor);
        // An unknown outcome is settled by Check Jira while its submission is held; one with nothing behind it is discardable.
        if (!draft || draft.status === 'saving' || backedUnknown(draft)) return false;
        writeDraft(editor.draftKey, null);
        publish({ status: state.metadata?.editable ? 'ready' : state.status, outcome: null, errorCode: '', errorMessage: '', retryAfterSeconds: null });
        return true;
    };

    const checkJira = async () => {
        const activeEditor = state.activeEditor;
        const frozen = activeEditor ? unknownSubmissions.get(unknownSubmissionKey(activeEditor)) : null;
        if (!frozen || !frozen.base.mappingRevision || !unknownStillLive(frozen)) return null;
        const editorId = activeEditor.id;
        const submissionKey = unknownSubmissionKey(activeEditor);
        let observed;
        try {
            observed = await fetchEditableField(frozen.backendUrl, frozen.editor.issueKey, frozen.editor.field, frozen.fence || frozen.editor.planningPoints ? { stamp: frozen.editor.stamp } : undefined);
        } catch (error) {
            if (!unknownStillLive(frozen) || unknownSubmissions.get(submissionKey) !== frozen || !isCurrentEditor(editorId)) return null;
            if (isAuthenticationRequiredError(error)) enterAuthRequired();
            else publish({ outcome: { status: 'unknown' }, status: 'unknown', errorCode: 'jira_read_failed', errorMessage: issueFieldErrorMessage('jira_read_failed') });
            return null;
        }
        if (!unknownStillLive(frozen) || unknownSubmissions.get(submissionKey) !== frozen || !isCurrentEditor(editorId)) return null;
        if (frozen.assignment && (!owns(frozen) || !validAssigneeMetadata(frozen.editor, observed))) return null;
        if (!observed?.mappingRevision || observed.mappingRevision !== frozen.base.mappingRevision) {
            publish({ outcome: { status: 'unknown', configurationChanged: true }, status: 'unknown' });
            return observed;
        }
        frozen.editState?.confirmMutation?.(frozen.mutation, observed.currentValue, { mappingRevision: observed.mappingRevision });
        frozen.editState?.releasePendingValue?.(frozen.hold);
        runtimeOptions.onConfirm?.({ ...frozen.editor, value: observed.currentValue, response: { updated: observed.baseUpdated }, observed: true, frozenContext: frozen.contextKey });
        unknownSubmissions.delete(unknownSubmissionKey(frozen.editor));
        if (frozen.assignment) transition(frozen, null);
        // Jira holding the typed value settles the draft; otherwise the draft stays, now against the observed base.
        if (frozen.draftKey) {
            writeDraft(frozen.draftKey, (observed.currentValue === frozen.desiredValue || (observed.currentValue?.accountId && observed.currentValue.accountId === frozen.desiredValue?.accountId)) ? null
                : { ...drafts.get(frozen.draftKey), base: baseOf(observed), status: 'dirty', errorCode: '' });
        }
        publish({ outcome: { status: 'observed', value: observed.currentValue }, status: 'ready', metadata: observed, errorCode: '', errorMessage: '' });
        return observed;
    };

    const checkAssignee = async (item, editorId) => {
        if (!item || !owns(item) || !item.editor.ordinaryInline || item.phase !== 'unknown' || isAuthLocked() || item.checking) return null;
        const { editor, base } = item;
        const started = generation;
        item.checking = true;
        try {
            const observed = await fetchEditableField(item.backendUrl, editor.issueKey, editor.field, { stamp: editor.stamp });
            if (!owns(item) || isAuthLocked()) return null;
            if (!validAssigneeMetadata(editor, observed) || base.mappingRevision !== observed.mappingRevision) {
                transition(item, 'unknown', { configurationChanged: true });
                return null;
            }
            if (started === generation && item.view === view()) {
                const value = observed.currentValue;
                if (assigneeIdentity(value) === assigneeIdentity(base.currentValue)) observeInline(item, value);
                else {
                    item.editState?.confirmMutation?.(item.mutation, value, { mappingRevision: observed.mappingRevision });
                    runtimeOptions.onConfirm?.({ ...editor, value, response: { updated: observed.baseUpdated }, observed: true, frozenContext: item.contextKey });
                }
            } else item.onStale?.(editor);
            unknownSubmissions.delete(unknownSubmissionKey(editor));
            transition(item, null);
            if (isCurrentEditor(editorId)) closeEditor('observed', editorId);
            return observed;
        } catch (error) {
            if (!owns(item)) return null;
            if (isAuthenticationRequiredError(error)) enterAuthRequired();
            else transition(item, 'unknown', { errorCode: 'jira_read_failed', configurationChanged: Boolean(WORK_WRITE_ERROR_MESSAGES[error?.code]) });
            return null;
        } finally {
            item.checking = false;
        }
    };

    // Host closures carry their own editor id. A delayed click cannot close or select in a newer popup.
    const assigneeProps = ({ issueKey, host, currentValue, issueKind, role, sourceSurface }) => {
        const key = normalizedIssueKey(issueKey);
        const editor = state.activeEditor;
        const isOpen = Boolean(editor?.ordinaryInline && editor.issueKey === key && editor.host === host);
        const editorId = isOpen ? editor.id : null;
        const operation = getAssigneeOperation(key);
        const pending = Boolean(operation?.locked && operation.phase !== 'unknown');
        const otherOwner = operation?.owner === 'my_team';
        const error = otherOwner ? 'This assignment is pending in My Team. Review it there.'
            : operation?.errorCode ? issueFieldErrorMessage(operation.errorCode) : isOpen ? state.errorMessage : '';
        const scopeNote = operation?.configurationChanged && operation.quarter ? ` Original quarter ${operation.quarter}.` : '';
        const open = reload => openEditor({ issueKey: key, field: 'assignee', ordinaryInline: true, currentValue, host, role, issueKind, sourceSurface, reload });
        return {
            issueKey: key, field: 'assignee', ordinaryInline: true, currentValue: operation?.person || currentValue, host,
            operation, isOpen, pending, submitting: false, error: error + scopeNote, loading: isOpen && state.status === 'loading',
            recoveryMode: !otherOwner && ['reload', 'check_jira'].includes(operation?.recovery) ? operation.recovery : '',
            configurationChanged: operation?.configurationChanged,
            metadata: isOpen ? state.metadata : null, suggestions: isOpen ? state.suggestions : [],
            query: isOpen ? state.searchQuery : '', searching: isOpen && state.searching,
            onOpen: () => open(false), onClose: reason => closeEditor(reason, editorId),
            onSearch: query => isCurrentEditor(editorId) && search(query), onSelect: person => submit(person, { editorId }),
            onReload: () => isCurrentEditor(editorId) && open(true),
            onCheckJira: () => isCurrentEditor(editorId) && checkAssignee(operations.get(key), editorId),
            onDismissError: () => {
                const item = operations.get(key);
                if (item && !locked(item) && !item.retryAfterSeconds) transition(item, null);
            },
        };
    };

    const planningEditorProps = ({ issueKey, field, currentValue }) => {
        const editor = state.activeEditor;
        const isOpen = editor?.issueKey === issueKey && editor.field === field;
        return {
            issueKey, currentValue, isOpen, metadata: isOpen ? state.metadata : null,
            loading: isOpen && state.status === 'loading', submitting: isOpen && ['queued', 'saving'].includes(state.status),
            pending: state.pendingIssueKeys.has(issueKey), error: isOpen ? state.errorMessage : '',
            recoveryMode: isOpen && state.status === 'conflict' ? 'reload' : isOpen && state.status === 'unknown' ? 'check_jira' : '',
            onClose: closeEditor, onReload: reload, onCheckJira: checkJira,
            ...(field === 'deliveryOwner' ? {
                onSearch: search, suggestions: isOpen ? state.suggestions : [], query: isOpen ? state.searchQuery : '',
                searching: isOpen && state.searching, configurationChanged: isOpen && state.outcome?.configurationChanged === true,
            } : {}),
            ...(field === 'storyPoints' ? {
                planningPoints: true,
                onClose: reason => isOpen && closeEditor(reason, editor.id),
                onSubmit: (value, typedBase) => isOpen && submit(value, { editorId: editor.id, typedBase }),
                error: isOpen ? state.errorMessage : pointErrors.has(issueKey) ? issueFieldErrorMessage(pointErrors.get(issueKey)) : '',
            } : {}),
            onSelect: async next => {
                if (isOpen && await submit(next, { editorId: editor.id })) closeEditor('saved', editor.id);
            },
        };
    };

    const contextChanged = ({ authChanged = false, principalChanged = false } = {}) => {
        generation += 1;
        pointErrors.clear();
        if (authChanged || principalChanged) {
            peopleCache.clear();
            peopleSearchCache.clear();
        } else {
            for (const key of peopleCache.keys()) if (key.endsWith('::inline-assignee')) peopleCache.delete(key);
            for (const key of peopleSearchCache.keys()) if (key.includes('::inline-assignee::')) peopleSearchCache.delete(key);
        }
        operations.forEach((item, key) => {
            const lost = principalChanged || item.authority !== authority();
            if (lost || (!item.dispatched && locked(item))) {
                if (!item.dispatched && locked(item)) {
                    item.controller.abort();
                    if (!lost && item.editor.ordinaryInline) runtimeOptions.onAction?.('result', item.editor, 'failure');
                }
                operations.delete(key);
                if (lost) unknownSubmissions.delete(unknownSubmissionKey(item.editor));
                if (!lost && item.draftKey) patchDraft(item.draftKey, { status: 'dirty' });
            }
        });
        if (principalChanged) drafts.forEach((draft, key) => {
            if (draft.field === 'assignee') drafts.delete(key);
        });
        cancelSearch();
        metadataRequest?.controller.abort();
        submissions.forEach(submission => {
            if (!submission.dispatched) submission.controller.abort();
        });
        if (authChanged || principalChanged) {
            const principal = runtimeOptions.getAdmittedScope?.()?.principal;
            unknownSubmissions.forEach((frozen, key) => {
                if (frozen.assignment && owns(frozen)) return;
                const scoped = Boolean(frozen.fence);
                if (scoped && !principalChanged && !(principal && principal !== frozen.editor.scope?.principal)) return;
                frozen.editState?.releasePendingValue?.(frozen.hold);
                unknownSubmissions.delete(key);
                if (scoped) patchDraft(frozen.draftKey, { status: 'conflict', errorCode: 'write_outcome_unknown', conflict: null });
            });
        }
        publish({ activeEditor: null, status: 'closed', metadata: null, suggestions: [], searching: false, searchQuery: '',
            draft: null, outcome: null, errorCode: '', errorMessage: '', retryAfterSeconds: null });
    };

    return {
        getState: () => state,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        planningEditorProps, assigneeProps, getAssigneeOperation, openEditor, closeEditor, search, submit, reload, checkJira, contextChanged,
        setDraft, getDraft, listDrafts, retryDraft, discardDraft,
        getUnknownSubmissionKeys: () => Array.from(unknownSubmissions.keys()),
        configureQueue(next) { enqueueMutation = next; },
        configure(next) { runtimeOptions = { ...runtimeOptions, ...next }; },
    };
}

export function useEngIssueFieldEdits(options) {
    const controller = React.useMemo(() => createEngIssueFieldEditController(options), [options.backendUrl, options.issueEditState]);
    controller.configure(options);
    const state = React.useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
    const contextKey = options.getContextKey?.() || '';
    const authority = options.getAuthorityKey?.();
    const scope = options.getAssigneeScope?.();
    const previous = React.useRef({ contextKey, authority, scope });
    React.useLayoutEffect(() => {
        const prior = previous.current;
        const authChanged = prior.contextKey !== contextKey;
        const principalChanged = prior.authority !== authority;
        previous.current = { contextKey, authority, scope };
        if (authChanged || principalChanged || scope !== prior.scope) controller.contextChanged({ authChanged, principalChanged });
    }, [contextKey, controller, authority, scope]);
    React.useEffect(() => () => controller.contextChanged({ principalChanged: true }), [controller]);
    return { ...controller, ...state };
}
