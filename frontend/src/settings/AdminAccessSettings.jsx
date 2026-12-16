import * as React from 'react';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { fetchAdminUsers, saveAdminMembership } from '../api/adminApi.js';

export function useAdminAccessSettings({ backendUrl, available, active }) {
    const [users, setUsers] = React.useState([]);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState('');
    const [selectedUserIds, setSelectedUserIds] = React.useState([]);
    const session = React.useRef(0);
    const baselineRef = React.useRef('[]');
    const selectedSignature = React.useMemo(
        () => JSON.stringify([...selectedUserIds].sort()),
        [selectedUserIds]
    );
    const isDirty = available && selectedSignature !== baselineRef.current;

    const applyUsers = React.useCallback((nextUsers, submitted) => {
        const normalizedUsers = Array.isArray(nextUsers) ? nextUsers : [];
        const selectedIds = normalizedUsers
            .filter(user => user.accountType === 'admin')
            .map(user => user.id)
            .sort();
        setUsers(normalizedUsers);
        // A later edit must survive the response to an earlier Save.
        setSelectedUserIds(current => submitted && current !== submitted ? current : selectedIds);
        baselineRef.current = JSON.stringify(selectedIds);
        return normalizedUsers;
    }, []);

    // Closing or losing access ends the directory session. Switching tabs keeps its pending edits.
    React.useLayoutEffect(() => {
        if (!available) {
            applyUsers([]);
            setLoading(false);
            setError('');
        }
        return () => { session.current += 1; };
    }, [available, applyUsers, backendUrl]);

    const hasPendingEdits = React.useEffectEvent(() => isDirty);
    React.useEffect(() => {
        if (!available || !active || hasPendingEdits()) return;
        let cancelled = false;
        const requestSession = session.current;
        const current = () => !cancelled && requestSession === session.current;
        setLoading(true);
        setError('');
        fetchAdminUsers(backendUrl)
            .then(payload => {
                if (current()) applyUsers(payload.users);
            })
            .catch(loadError => {
                if (!current()) return;
                applyUsers([]);
                if (!isAuthenticationRequiredError(loadError)) {
                    setError(loadError?.message || 'Failed to load administrators.');
                }
            })
            .finally(() => { if (current()) setLoading(false); });
        return () => { cancelled = true; };
    }, [active, applyUsers, available, backendUrl]);

    const toggleUser = React.useCallback((userId) => {
        setSelectedUserIds(current => current.includes(userId)
            ? current.filter(id => id !== userId)
            : [...current, userId].sort());
    }, []);

    const saveSession = session.current;
    const save = React.useCallback(async () => {
        if (!isDirty || saveSession !== session.current) return;
        const baselineIds = new Set(JSON.parse(baselineRef.current || '[]'));
        const selectedIds = new Set(selectedUserIds);
        const changes = users
            .filter(user => baselineIds.has(user.id) !== selectedIds.has(user.id))
            .map(user => ({ userId: user.id, isAdmin: selectedIds.has(user.id) }));
        const results = await saveAdminMembership(backendUrl, changes);
        if (saveSession !== session.current) return;
        const updatedById = new Map(results.map(result => [result?.user?.id, result?.user]));
        applyUsers(users.map(user => updatedById.get(user.id) || user), selectedUserIds);
    }, [applyUsers, backendUrl, isDirty, saveSession, selectedUserIds, users]);

    return { users, loading, error, selectedUserIds, isDirty, toggleUser, save };
}

function displayNameForUser(user) {
    return String(user?.displayName || user?.email || 'Atlassian user');
}

export default function AdminAccessSettings(props) {
    const {
        authMode,
        adminUserManagementAvailable,
        adminUsers,
        adminUsersLoading,
        adminUsersError,
        selectedAdminUserIds,
        onToggleAdminUser,
    } = props;

    if (authMode !== 'atlassian_oauth' || !adminUserManagementAvailable) return null;

    const selectedIds = new Set(selectedAdminUserIds || []);
    return (
        <div className="admin-access-settings">
            <div className="admin-access-card" data-settings-help="adminAccess">
                <h2 className="group-pane-title">App administrators</h2>
                <div className="group-field-helper">
                    Saving grants administrator access to checked accounts and removes it from unchecked accounts.
                </div>
                {adminUsersError && <div className="admin-access-error" role="alert">{adminUsersError}</div>}
                {adminUsersLoading ? (
                    <div className="group-pane-empty">Loading Atlassian users...</div>
                ) : adminUsersError ? null : adminUsers.length === 0 ? (
                    <div className="group-pane-empty">No OAuth users have signed in yet.</div>
                ) : (
                    <div className="admin-access-list">
                        {adminUsers.map((user) => {
                            const name = displayNameForUser(user);
                            const isSelected = selectedIds.has(user.id);
                            const isDisabled = user.status !== 'active';
                            return (
                                <label
                                    className={`admin-access-row ${isDisabled ? 'is-disabled' : ''}`}
                                    data-admin-account-id={user.externalSubject || ''}
                                    key={user.id}
                                >
                                    <input
                                        type="checkbox"
                                        checked={isSelected}
                                        disabled={isDisabled}
                                        onChange={() => onToggleAdminUser(user.id)}
                                        aria-label={`Administrator access for ${name}`}
                                    />
                                    <span className="admin-access-identity">
                                        <strong>{name}</strong>
                                        {user.email && <span>{user.email}</span>}
                                        <code>{user.externalSubject}</code>
                                    </span>
                                    <span className={`user-connection-status ${isSelected ? 'success' : ''}`}>
                                        {isDisabled ? 'Inactive' : isSelected ? 'Administrator' : 'User'}
                                    </span>
                                </label>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
