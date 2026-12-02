import * as React from 'react';
import IconButton from '../ui/IconButton.jsx';
import PlanningPopover from './PlanningPopover.jsx';
import { WORK_MODEL_LEGACY, WORK_MODEL_RND_2027, isCombinedWorkModel, normalizeWorkModel, resolveEntityNames } from './engWorkModel.js';

// Catch Up related-item links (plan EXEC-stats-lineage-migration, D-L6): a Legacy item and the DELIVERY item its work
// continues in, related by a native Relates link. Read-only: the server reduces each row's own links to
// `fields.lineage` (Story rows) and `epicDetails[key].lineage` (Epic headers); this control lists them.

// Accessible names for the viewed configuration's rows (`child`) and headers (`parent`), or null when the workspace has
// no Legacy and DELIVERY configuration pair (lineage does not apply: no slot is reserved). Words come from the other
// configuration's captured Jira type names.
export function relatedItemNames(summaries, viewedModel) {
    const find = model => (summaries || []).find(summary => normalizeWorkModel(summary?.model) === model);
    const legacy = find(WORK_MODEL_LEGACY);
    const delivery = find(WORK_MODEL_RND_2027);
    if (!legacy || !delivery) return null;
    if (isCombinedWorkModel(viewedModel)) {
        const names = resolveEntityNames(WORK_MODEL_LEGACY, legacy.roleTypes ?? null, null, legacy.digest ?? null);
        return { child: { label: `Related Legacy ${names.child}`, ambiguousWord: null }, parent: { label: `Related Legacy ${names.parent}`, ambiguousWord: null } };
    }
    const names = resolveEntityNames(WORK_MODEL_RND_2027, delivery.roleTypes ?? null, null, delivery.digest ?? null);
    return { child: { label: `Related ${names.child}`, ambiguousWord: names.child }, parent: { label: `Related ${names.parent}`, ambiguousWord: names.parent } };
}

// A side-view delivery truck (box, cab, two wheels): the row's key already sits beside a copy-link icon, so a link glyph
// would read as a second copy control. App icon style: 24-unit viewBox, currentColor, stroke 2, round caps and joins.
export const TruckGlyph = (props) => (
    <svg {...props} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
        <path d="M2 6h12v10H2z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M14 9h4l3.5 3.5V16H14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="6.5" cy="17.5" r="1.75" fill="var(--bg-secondary)" stroke="currentColor" strokeWidth="2" />
        <circle cx="17.5" cy="17.5" r="1.75" fill="var(--bg-secondary)" stroke="currentColor" strokeWidth="2" />
    </svg>
);

// The fixed 24px slot; the control renders inside it only for a valid or ambiguous lineage of this item.
export default function RelatedItemsControl({ issueKey, lineage, names, jiraUrl }) {
    const [open, setOpen] = React.useState(false);
    const related = lineage && ['valid', 'ambiguous'].includes(lineage.state)
        ? (lineage.memberKeys || []).filter(key => key !== issueKey) : [];
    const ambiguous = lineage?.state === 'ambiguous' && names.ambiguousWord;
    const base = String(jiraUrl || '').replace(/\/+$/, '');
    return (
        <span className="task-lineage-slot">
            {related.length > 0 && (
                <PlanningPopover open={open} onClose={() => setOpen(false)} label={names.label}
                    trigger={<IconButton size="sm" className="planning-review-column-action" aria-label={names.label} onClick={() => setOpen(value => !value)}><TruckGlyph /></IconButton>}>
                    {related.map(key => (
                        <p key={key} className="planning-review-guidance">
                            <a className="task-key-link" href={base ? `${base}/browse/${encodeURIComponent(key)}` : '#'} target="_blank" rel="noopener noreferrer">{key}</a>
                            {lineage.summaries?.[key] ? ` ${lineage.summaries[key]}` : ''}
                        </p>
                    ))}
                    {ambiguous && <p className="planning-review-guidance">Linked to more than one {names.ambiguousWord}. Keep one Relates link in Jira.</p>}
                </PlanningPopover>
            )}
        </span>
    );
}
