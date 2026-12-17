import * as React from 'react';
import { planningRefreshChanges, planningRowId } from './planningReviewTableModel.js';
import { blinkElement, prefersReducedMotion, restoreViewportAnchor, revealIfHidden, viewportAnchor } from './planningConfirmedEdit.js';

// Motion and feedback for a CONFIRMED Planning status/priority edit (issue #250). The trigger is the explicit confirmed-edit event from
// `usePlanningIssueEdits`, never an order change on its own (filters, search, mode and column changes also reorder rows).
const MOTION_MS = 200;
const WINDOW_MARGIN_PX = 600;
const MENU_SELECTOR = '.priority-transition-menu:not(.is-portalled), .status-transition-menu:not(.is-portalled)';

function motionWindow(row) {
    const rect = row.getBoundingClientRect();
    return rect.bottom > -WINDOW_MARGIN_PX && rect.top < window.innerHeight + WINDOW_MARGIN_PX;
}

// Slides every moved row's cells (not the <tr>: the pinned cells are sticky with their own z-index) from its old position to its new one.
// The edited row's cells are raised above the rows it passes (`planning-review-moving`), which also keeps its open menu on top.
function animateMoves({ rows, before, after, edited }) {
    const animations = [];
    rows.forEach((row) => {
        const id = row.dataset.reviewRow;
        const delta = (before.get(id) ?? after.get(id)) - after.get(id);
        if (Math.abs(delta) < 1 || !motionWindow(row)) return;
        if (!edited.has(row) && row.querySelector(MENU_SELECTOR)) return; // a menu inside a transformed cell would be trapped in it
        if (edited.has(row)) row.classList.add('planning-review-moving');
        Array.from(row.cells).forEach((cell) => {
            animations.push(cell.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], { duration: MOTION_MS, easing: 'ease-out' }));
        });
    });
    Promise.allSettled(animations.map(animation => animation.finished)).then(() => edited.forEach(row => row.classList.remove('planning-review-moving')));
}

// Table: animates the displaced rows, blinks the edited rows and reveals the latest one when it would otherwise be off-screen.
export function usePlanningRowMotion({ tbodyRef, orderSignature, pendingCount, refreshMotion, confirmedEdit, ackConfirmed, isHeld }) {
    const positions = React.useRef(new Map());
    const anchorRef = React.useRef(null);
    // Read while the old DOM is still in place (this runs in the render that carries the event), before the commit reorders the rows.
    if (confirmedEdit?.keys.length && tbodyRef.current && !anchorRef.current) anchorRef.current = viewportAnchor(Array.from(tbodyRef.current.rows));
    React.useLayoutEffect(() => {
        const tbody = tbodyRef.current;
        if (!tbody) return undefined;
        const keys = confirmedEdit?.keys || [];
        if (keys.length) tbody.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
        const rows = Array.from(tbody.rows);
        if (keys.length) {
            // Whatever the browser's own scroll anchoring did, the reader's row goes back where it was; only a reveal below may move the page.
            restoreViewportAnchor(rows, anchorRef.current);
            anchorRef.current = null;
        }
        const origin = tbody.getBoundingClientRect().top;
        const after = new Map(rows.map(row => [row.dataset.reviewRow, row.getBoundingClientRect().top - origin]));
        if (refreshMotion && !keys.length && !prefersReducedMotion()) {
            animateMoves({ rows, before: positions.current, after, edited: new Set() });
        }
        if (keys.length) {
            const targets = keys.map(key => rows.find(row => row.dataset.issueKey === key)).filter(Boolean);
            if (!isHeld()) {
                const reducedMotion = prefersReducedMotion();
                if (!reducedMotion) animateMoves({ rows, before: positions.current, after, edited: new Set(targets) });
                targets.forEach(row => blinkElement(row, 'planning-review-confirmed'));
                const latest = targets.find(row => row.dataset.issueKey === confirmedEdit.latest);
                if (latest && !confirmedEdit.scrolled.has(confirmedEdit.latest)) revealIfHidden(latest, { reducedMotion });
            }
            ackConfirmed(keys);
        }
        positions.current = after;
        return undefined;
    }, [orderSignature, pendingCount, confirmedEdit]);
    React.useEffect(() => () => tbodyRef.current?.getAnimations({ subtree: true }).forEach(animation => animation.cancel()), []);
}

const FOCUSABLE = 'input:enabled, textarea:enabled, button:enabled, a[href], [tabindex="0"]';

function refreshPosition(tbody, surviving) {
    const rows = Array.from(tbody.rows);
    const scroller = tbody.closest('.planning-review-scroll');
    const focused = document.activeElement;
    const cell = focused?.closest('td');
    const index = rows.indexOf(cell?.parentElement);
    const fallback = index < 0 ? [] : [...rows.slice(index + 1), ...rows.slice(0, index).reverse()]
        .filter(row => surviving.has(row.dataset.reviewRow)).map(row => row.dataset.reviewRow);
    return {
        anchor: viewportAnchor(rows.filter(row => surviving.has(row.dataset.reviewRow))),
        scroller, left: scroller.scrollLeft, focused, fallback, rowId: rows[index]?.dataset.reviewRow, column: index < 0 ? null : cell.cellIndex,
    };
}

function restoreRefreshPosition(tbody, position) {
    const rows = Array.from(tbody.rows);
    const { anchor, scroller, left, focused, fallback, column } = position;
    scroller.scrollLeft = left;
    restoreViewportAnchor(rows, anchor);
    if (column === null || focused.isConnected || document.activeElement !== document.body) return;
    // The reading anchor may acquire a read-only departure in the parent's layout effect.
    // Wait for that commit before focusing a different row, which would release the anchor.
    requestAnimationFrame(() => {
        if (!tbody.isConnected || document.activeElement !== document.body) return;
        const byId = new Map(Array.from(tbody.rows, row => [row.dataset.reviewRow, row]));
        const link = byId.get(position.rowId)?.querySelector('[data-reading-departure] a[href]');
        if (link) { link.focus({ preventScroll: true }); return; }
        for (const id of fallback) {
            const control = byId.get(id)?.cells[column]?.querySelector(FOCUSABLE);
            if (control) { control.focus({ preventScroll: true }); return; }
        }
        const header = scroller.querySelector('thead tr');
        (header?.cells[column]?.querySelector(FOCUSABLE) || scroller).focus({ preventScroll: true });
    });
}

// A refresh can finish after the user began editing. Keep the editor and its parent mounted in place,
// while accepting unrelated values. The last accepted order takes effect when the hold ends.
function holdRefreshRows(previous, rows, isHeld) {
    const next = new Map(rows.map(row => [planningRowId(row), row]));
    const pinned = new Set(previous.filter(row => isHeld(row)).map(row => row.epicKey).filter(Boolean));
    const result = [];
    for (const row of previous) {
        const id = planningRowId(row);
        if (next.has(id)) {
            const accepted = next.get(id);
            result.push(row.childRow && isHeld(row) && row.epicKey !== accepted.epicKey ? row : accepted);
        } else if (isHeld(row) || pinned.has(row.key)) result.push(row);
        next.delete(id);
    }
    const ordered = result.concat([...next.values()]);
    const children = new Map();
    for (const row of ordered) {
        if (!row.childRow) continue;
        if (!children.has(row.epicKey)) children.set(row.epicKey, []);
        children.get(row.epicKey).push(row);
    }
    return children.size ? ordered.flatMap(row => row.childRow ? [] : [row, ...(children.get(row.key) || [])]) : ordered;
}

export function usePlanningRefreshRows({ tbodyRef, rows, columns, cells, derivedContext, revision, scope, isHeld }) {
    const previous = React.useRef(null);
    const [feedback, setFeedback] = React.useState(null);
    const before = previous.current?.scope === scope ? previous.current : null;
    const fresh = before && before.revision !== revision;
    const deferred = (fresh || before?.deferred) && isHeld();
    const released = before?.deferred && !deferred;
    const projected = deferred ? holdRefreshRows(before.rows, rows, isHeld) : rows;
    const snapshot = { scope, revision, rows: projected, columns, cells, derivedContext, deferred };
    const changes = fresh || released ? planningRefreshChanges(before, snapshot) : null;
    const active = changes ? { scope, changes, previous: before.rows } : feedback?.scope === scope ? feedback : null;
    const renderRows = [...projected];
    if (active?.previous && active.changes.removed.size) {
        const live = new Set(projected.map(planningRowId));
        active.previous.forEach((row, index) => {
            const id = planningRowId(row);
            if (active.changes.removed.has(id) && !live.has(id)) renderRows.splice(index, 0, { ...row, departing: true });
        });
    }
    const moving = changes || (before?.departing && !active?.previous);
    const position = moving && tbodyRef.current && refreshPosition(tbodyRef.current, new Set(projected.map(planningRowId)));
    React.useLayoutEffect(() => {
        previous.current = { ...snapshot, departing: Boolean(active?.previous && active.changes.removed.size) };
        if (position) restoreRefreshPosition(tbodyRef.current, position);
        if (changes || !before && feedback) setFeedback(changes?.count ? active : null);
    });
    React.useEffect(() => {
        if (!feedback) return;
        const timer = window.setTimeout(() => setFeedback(feedback.previous && feedback.changes.removed.size
            ? { ...feedback, previous: null } : null), feedback.previous && feedback.changes.removed.size ? 400 : 1000);
        return () => window.clearTimeout(timer);
    }, [feedback]);
    return { tableRows: renderRows, highlights: active?.changes, refreshMotion: Boolean(moving) };
}
