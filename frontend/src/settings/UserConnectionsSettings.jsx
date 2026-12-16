import * as React from 'react';

const EPM_ACCESS_STATUS = {
    available: { label: 'Available', className: 'success' },
    scope_missing: { label: 'Sign in again', className: 'warning' },
    empty: { label: 'No goals found', className: 'warning' },
    denied: { label: 'No access', className: 'warning' },
    unavailable: { label: 'Unavailable', className: 'warning' },
};

const EPM_ACCESS_COPY = {
    scope_missing: 'Sign in again to use the Atlassian Home permissions included with login.',
    empty: 'No accessible Atlassian Home goal matches the configured EPM scope. Check the scope in Settings > EPM.',
    denied: 'Atlassian Home did not grant access to the configured EPM scope.',
    unavailable: 'Atlassian Home could not be checked right now. Try again later.',
};

// The saved preference and its access state. Checking the box is never evidence of consent or access:
// the status comes only from the saved value, the config and the access read.
function epmViewStatus(savedEnabled, access) {
    if (!savedEnabled) return { label: 'Off', className: 'muted' };
    return EPM_ACCESS_STATUS[access?.state] || { label: 'Checking', className: 'muted' };
}

export default function UserConnectionsSettings({ epmViewPreference = null, onOpenScope, onRetry }) {
    const epmSavedEnabled = epmViewPreference?.savedEnabled === true;
    const epmAccess = epmViewPreference?.access
        || ((epmViewPreference?.missingScope ?? Boolean(epmViewPreference?.loginUrl)) ? { state: 'scope_missing' } : null);
    const epmStatus = epmViewStatus(epmSavedEnabled, epmAccess);
    const epmCopy = epmSavedEnabled ? EPM_ACCESS_COPY[epmAccess?.state] || '' : '';

    return (
        <div className="group-modal-body user-connections-settings">
            <div className="group-pane-list">
                {epmViewPreference && (
                    <section className="group-projects-subsection user-connection-card" aria-labelledby="epm-view-title">
                        <div className="user-connection-header" data-settings-help="connections">
                            <div id="epm-view-title" className="group-pane-title">EPM view · Only you</div>
                            <span>Saved access <span className={`user-connection-status ${epmStatus.className}`}>{epmStatus.label}</span></span>
                        </div>
                        <div className="group-preference-row" data-settings-help="visibility">
                            <label className="group-visible-control">
                                <input
                                    id="epm-view-enabled"
                                    type="checkbox"
                                    checked={epmViewPreference.checked === true}
                                    disabled={epmViewPreference.saving === true}
                                    aria-describedby={epmSavedEnabled !== epmViewPreference.checked ? "epm-view-enabled-helper" : undefined}
                                    onChange={(event) => epmViewPreference.onChange(event.target.checked)}
                                />
                                <span>Enable EPM view</span>
                            </label>
                            {epmSavedEnabled !== epmViewPreference.checked && <span id="epm-view-enabled-helper" className="group-visible-helper">
                                {epmViewPreference.checked ? 'Save to check your access.' : 'Turning it off keeps your saved EPM scope and connections.'}
                            </span>}
                        </div>
                        {epmCopy && <div className="group-modal-meta" role="status">{epmCopy}</div>}
                        <div className="group-pane-tools">
                            {epmSavedEnabled && ['empty', 'denied', 'unavailable'].includes(epmAccess?.state) && onRetry && (
                                <button type="button" className="secondary compact" data-settings-help="connections" onClick={() => onRetry()}>Retry access check</button>
                            )}
                            {onOpenScope && <button type="button" className="secondary compact" data-settings-help="scope" onClick={onOpenScope}>Configure EPM scope</button>}
                        </div>
                        {epmViewPreference.error && <div className="group-modal-warning" role="alert">{epmViewPreference.error}</div>}
                    </section>
                )}
            </div>
        </div>
    );
}
