import * as React from 'react';

export const EPM_ACCESS_HOLD_KIND = 'epm_access_hold';
export const EPM_ACCESS_HOLD_MESSAGE = 'EPM access was lost. Your unsaved Scenario changes are still here. Save or discard them to continue.';

export default function ConnectionRecoveryNotice({ notice, onRecover, onDiscard, onDismiss, onReloadDiscard, onSaveDraft, onDiscardDraft }) {
    if (!notice) return null;
    const actionable = notice.kind === 'blocked_scope' || notice.kind === 'failed';
    return (
        <div className="server-unavailable-banner connection-recovery-notice" role="status">
            <p>{notice.message}</p>
            <div className="connection-recovery-notice-actions">
                {actionable && <button type="button" onClick={onRecover}>Recover</button>}
                {actionable && <button type="button" onClick={onDiscard}>Discard recovery copy</button>}
                {(notice.kind === 'discard_required' || notice.kind === 'preservation_failed') && (
                    <button type="button" onClick={onReloadDiscard}>Reload and discard</button>
                )}
                {notice.kind === EPM_ACCESS_HOLD_KIND && onSaveDraft && <button type="button" onClick={onSaveDraft}>Save draft</button>}
                {notice.kind === EPM_ACCESS_HOLD_KIND && <button type="button" onClick={onDiscardDraft}>Discard changes</button>}
                {notice.kind === 'settings_discarded' && <button type="button" onClick={onDismiss}>Dismiss</button>}
            </div>
        </div>
    );
}
