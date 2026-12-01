"""Database-backed request auth context resolution."""

from __future__ import annotations

import dataclasses
import time
from datetime import datetime
from contextlib import ExitStack, nullcontext

from sqlalchemy import select

from backend.auth.db_browser_sessions import resolve_browser_session
from backend.auth.context import ProjectAccessSnapshot, RequestAuthContext
from backend.auth.jira_auth import AUTH_MODE_ATLASSIAN_OAUTH, AuthError
from backend.auth.scope_policy import missing_context_oauth_scopes
from backend.auth.jira_auth import oauth_scope_set
from backend.db import engine as db_engine
from backend.db import models


STATUS_CACHE_TTL_SECONDS = 30
_STATUS_CACHE: dict[tuple[str, str, str], tuple[float, str, str]] = {}


def invalidate_auth_status_cache(user_id: str | None = None, auth_connection_id: str | None = None) -> None:
    if not user_id and not auth_connection_id:
        _STATUS_CACHE.clear()
        return
    for key in list(_STATUS_CACHE):
        key_user_id, key_connection_id, _ = key
        if user_id and key_user_id != user_id:
            continue
        if auth_connection_id and key_connection_id != auth_connection_id:
            continue
        _STATUS_CACHE.pop(key, None)


def is_db_auth_context(context) -> bool:
    connection_id = str(getattr(context, 'auth_connection_id', '') or '')
    return bool(connection_id) and not connection_id.startswith('local-')


def _status_for(user, connection, now: float) -> tuple[str, str]:
    cache_key = (user.id, connection.id, str(connection.token_version))
    cached = _STATUS_CACHE.get(cache_key)
    if cached and cached[0] > now:
        return cached[1], cached[2]
    user_status = str(user.status or '')
    connection_status = str(connection.status or '')
    _STATUS_CACHE[cache_key] = (now + STATUS_CACHE_TTL_SECONDS, user_status, connection_status)
    return user_status, connection_status


def _find_connection(session, session_data):
    connection_id = str((session_data or {}).get('db_auth_connection_id') or '').strip()
    if connection_id:
        return session.get(models.AuthConnection, connection_id)

    account_id = str((session_data or {}).get('account_id') or '').strip()
    cloud_id = str((session_data or {}).get('cloudid') or '').strip()
    site_url = str((session_data or {}).get('site_url') or '').strip().rstrip('/')
    if not account_id:
        return None
    statement = (
        select(models.AuthConnection)
        .join(models.User, models.User.id == models.AuthConnection.user_id)
        .where(
            models.User.external_provider == 'atlassian',
            models.User.external_subject == account_id,
            models.AuthConnection.provider == 'atlassian_oauth',
        )
    )
    if cloud_id:
        statement = statement.where(models.AuthConnection.cloud_id == cloud_id)
    elif site_url:
        statement = statement.where(models.AuthConnection.site_url == site_url)
    else:
        return None
    return session.execute(statement).scalars().first()


def _project_access(session, connection) -> tuple[ProjectAccessSnapshot, ...]:
    rows = session.execute(
        select(models.JiraProjectAccess)
        .where(models.JiraProjectAccess.connection_id == connection.id)
        .order_by(models.JiraProjectAccess.project_type, models.JiraProjectAccess.project_key)
    ).scalars().all()
    snapshots = []
    for row in rows:
        checked_at = row.checked_at.isoformat() if isinstance(row.checked_at, datetime) else ''
        snapshots.append(ProjectAccessSnapshot(
            project_key=row.project_key,
            project_type=row.project_type,
            status=row.status,
            checked_at=checked_at,
        ))
    return tuple(snapshots)


def _site_key(value) -> str:
    return str(value or '').strip().rstrip('/').lower()


def _site_differs_from_configured(configured_jira_url, connection, workspace) -> bool:
    """True when the configured JIRA_URL names another site than the one this connection was authorised for."""
    configured = _site_key(configured_jira_url)
    connected = _site_key(connection.site_url or workspace.jira_site_url)
    return bool(configured and connected and configured != connected)


def resolve_db_request_auth_context(
    session_data,
    *,
    database_url: str | None = None,
    required_scopes: str = '',
    now: float | None = None,
    budget=None,
    configured_jira_url: str | None = None,
) -> RequestAuthContext:
    current_time = time.time() if now is None else now
    with ExitStack() as budget_stack, db_engine.session_factory(database_url)() as session:
        if budget is not None:
            budget.bind(session, budget_stack)
        browser_session_id = str((session_data or {}).get('db_browser_session_id') or '').strip()
        browser_session = (
            resolve_browser_session(session, browser_session_id) if browser_session_id else None
        )
        if browser_session_id and browser_session is None:
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        connection = (
            session.get(models.AuthConnection, browser_session.auth_connection_id)
            if browser_session else _find_connection(session, session_data)
        )
        if connection is None or connection.provider != 'atlassian_oauth':
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        user = session.get(models.User, connection.user_id)
        workspace = session.get(models.Workspace, connection.workspace_id)
        if user is None or workspace is None:
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        if browser_session and (
            browser_session.user_id != user.id
            or browser_session.workspace_id != workspace.id
            or browser_session.auth_connection_id != connection.id
        ):
            raise AuthError('auth_required', 'Atlassian authentication is required.')

        user_status, connection_status = _status_for(user, connection, current_time)
        if user_status != 'active':
            raise AuthError('account_disabled', 'Your account is disabled.')
        if connection_status != 'active':
            raise AuthError('auth_connection_revoked', 'Your Jira connection needs to be reconnected.')
        if _site_differs_from_configured(configured_jira_url, connection, workspace):
            raise AuthError('auth_connection_stale', 'The configured Jira site changed. Sign in again to continue.')

        session_token_version = str((session_data or {}).get('db_token_version') or '')
        if not browser_session_id and session_token_version != str(connection.token_version):
            raise AuthError('auth_connection_stale', 'Your Jira connection changed. Reconnect to continue.')
        scopes_verified = connection.scope_provenance == 'provider'
        granted_scopes = tuple(connection.scopes or []) if scopes_verified else ()
        scope_context = RequestAuthContext(
            auth_mode=AUTH_MODE_ATLASSIAN_OAUTH,
            user_id=user.id,
            stable_subject=user.external_subject,
            atlassian_account_id=user.external_subject,
            workspace_id=workspace.id,
            auth_connection_id=connection.id,
            cloud_id=connection.cloud_id or '',
            site_url=connection.site_url or workspace.jira_site_url or '',
            token_version=str(connection.token_version),
            account_status=user_status,
            is_admin=user.account_type == 'admin',
            display_name=user.display_name or '',
            project_access=_project_access(session, connection),
            browser_session_id=browser_session_id,
            granted_scopes=granted_scopes,
            granted_scopes_verified=scopes_verified,
        )
        if missing_context_oauth_scopes(scope_context, required_scopes):
            raise AuthError('missing_oauth_scope', 'Your Jira sign-in needs updated permissions.')
        return scope_context


def revalidate_db_request_auth_context(
    captured,
    *,
    database_url: str | None = None,
    required_scopes: str = '',
    db_session=None,
    legacy_session_data=None,
) -> RequestAuthContext:
    """Re-prove a captured DB request context with ONE direct SELECT.

    Reads actor, browser session, connection and workspace status straight from the
    database, never through `_STATUS_CACHE`, so a disable or revoke made by another
    process is observed. It needs a real browser session id, so there is no
    legacy-context fallback by default, and it does not catch `OperationalError`.
    Token consumers may supply their existing DB session. The explicit legacy
    branch additionally requires matching signed-cookie connection/version data
    supplied by the request wrapper; unbound captured contexts remain forbidden. Rotation of
    the token version is allowed and reflected in the returned context; any change
    of user, connection, workspace, site, cloud or a narrowing of scopes fails closed.
    """
    browser_session_id = str(getattr(captured, 'browser_session_id', '') or '').strip()
    if not is_db_auth_context(captured) or getattr(captured, 'auth_mode', '') != AUTH_MODE_ATLASSIAN_OAUTH:
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    if browser_session_id:
        statement = (
            select(models.BrowserSession, models.AuthConnection, models.User, models.Workspace)
            .join(models.AuthConnection, models.AuthConnection.id == models.BrowserSession.auth_connection_id)
            .join(models.User, models.User.id == models.AuthConnection.user_id)
            .join(models.Workspace, models.Workspace.id == models.AuthConnection.workspace_id)
            .where(models.BrowserSession.id == browser_session_id)
        )
    else:
        legacy = legacy_session_data or {}
        legacy_version = str(legacy.get('db_token_version') or '')
        if (str(legacy.get('db_auth_connection_id') or '') != captured.auth_connection_id
                or not legacy_version or legacy_version != str(captured.token_version)
                or legacy.get('db_browser_session_id')):
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        statement = (
            select(models.AuthConnection, models.User, models.Workspace)
            .join(models.User, models.User.id == models.AuthConnection.user_id)
            .join(models.Workspace, models.Workspace.id == models.AuthConnection.workspace_id)
            .where(models.AuthConnection.id == captured.auth_connection_id)
        )
    with (nullcontext(db_session) if db_session is not None else db_engine.session_factory(database_url)()) as session:
        row = session.execute(statement.execution_options(populate_existing=True)).first()
        if row is None:
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        browser_session, connection, user, workspace = row if browser_session_id else (None, *row)
        if (
            connection.provider != 'atlassian_oauth'
            or (browser_session is not None and browser_session.user_id != user.id)
            or (browser_session is not None and browser_session.workspace_id != workspace.id)
            or connection.id != captured.auth_connection_id
            or user.id != captured.user_id
            or workspace.id != captured.workspace_id
            or (connection.cloud_id or '') != (captured.cloud_id or '')
            or (connection.site_url or workspace.jira_site_url or '') != (captured.site_url or '')
        ):
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        if str(user.status or '') != 'active':
            raise AuthError('account_disabled', 'Your account is disabled.')
        if str(connection.status or '') != 'active':
            raise AuthError('auth_connection_revoked', 'Your Jira connection needs to be reconnected.')
        if not browser_session_id and str(connection.token_version) != legacy_version:
            raise AuthError('auth_connection_stale', 'Your Jira connection changed. Reconnect to continue.')
        scopes_verified = connection.scope_provenance == 'provider'
        granted_scopes = tuple(connection.scopes or []) if scopes_verified else ()
        token_version = str(connection.token_version)
        account_status = str(user.status or '')
    current = dataclasses.replace(
        captured,
        token_version=token_version,
        account_status=account_status,
        granted_scopes=granted_scopes,
        granted_scopes_verified=scopes_verified,
    )
    if captured.granted_scopes_verified and (
        not scopes_verified
        or not oauth_scope_set(captured.granted_scopes) <= oauth_scope_set(granted_scopes)
    ):
        raise AuthError('missing_oauth_scope', 'Your Jira sign-in needs updated permissions.')
    if missing_context_oauth_scopes(current, required_scopes):
        raise AuthError('missing_oauth_scope', 'Your Jira sign-in needs updated permissions.')
    return current
