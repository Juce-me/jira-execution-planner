"""SQLAlchemy models for database-backed auth state."""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Optional
from urllib.parse import urlsplit, urlunsplit

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Float,
    JSON,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from backend.auth.token_crypto import redact_token_material


def _uuid() -> str:
    return str(uuid.uuid4())


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def scenario_source_hash(source: dict) -> str:
    canonical = _canonical_scenario_source(source or {})
    payload = json.dumps(canonical, sort_keys=True, separators=(',', ':'))
    return f"sha256:{hashlib.sha256(payload.encode('utf-8')).hexdigest()}"


def _canonical_scenario_source(source: dict) -> dict:
    canonical = {}
    for key in ['config', 'filters', 'issues', 'dependencies', 'sprintBoundaries', 'sprint_boundaries']:
        if key in source:
            canonical[key] = _canonical_scenario_value(key, source[key])
    return canonical


def _canonical_scenario_value(key: str, value: Any) -> Any:
    if key == 'issues' and isinstance(value, list):
        return sorted(
            (_canonical_scenario_value('', item) for item in value),
            key=lambda item: str(item.get('key') or '') if isinstance(item, dict) else '',
        )
    if key == 'dependencies' and isinstance(value, list):
        return sorted(
            (_canonical_scenario_value('', item) for item in value),
            key=lambda item: (
                str(item.get('from') or '') if isinstance(item, dict) else '',
                str(item.get('to') or '') if isinstance(item, dict) else '',
                str(item.get('type') or '') if isinstance(item, dict) else '',
            ),
        )
    if isinstance(value, dict):
        omitted_keys = {'auth', 'session', 'user'}
        return {
            item_key: _canonical_scenario_value(item_key, value[item_key])
            for item_key in sorted(value)
            if item_key not in omitted_keys
        }
    if isinstance(value, list):
        return [_canonical_scenario_value('', item) for item in value]
    return value


class Base(DeclarativeBase):
    pass


class LoadPerformance(Base):
    __tablename__ = 'load_performance'
    __table_args__ = (Index('ix_load_performance_workspace_recorded', 'workspace_id', 'recorded_at'),)

    workspace_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    load_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    group_id: Mapped[str] = mapped_column(String(128))
    sprint_id: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    surface: Mapped[str] = mapped_column(String(32))
    schema_version: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    scope_type: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    outcome: Mapped[str] = mapped_column(String(16))
    duration_ms: Mapped[float] = mapped_column(Float)
    dependency_duration_ms: Mapped[Optional[float]] = mapped_column(Float)
    first_content_ms: Mapped[Optional[float]] = mapped_column(Float)
    focused_complete_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    index_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    epic_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    issue_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    payload_bytes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    jira_requests: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    jira_pages: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    jira_retries: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    completeness: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    cache_state: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    peak_child_searches: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    scope_cohort_digest: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    lanes: Mapped[list] = mapped_column(JSON)
    environment: Mapped[str] = mapped_column(String(128))
    revision: Mapped[str] = mapped_column(String(128))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class User(Base):
    __tablename__ = 'users'
    __table_args__ = (
        UniqueConstraint('external_provider', 'external_subject', name='uq_users_external_identity'),
        CheckConstraint("account_type in ('user', 'admin')", name='ck_users_account_type'),
        CheckConstraint("status in ('active', 'disabled', 'deleted')", name='ck_users_status'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    external_provider: Mapped[str] = mapped_column(String(64), nullable=False)
    external_subject: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[Optional[str]] = mapped_column(String(255))
    display_name: Mapped[Optional[str]] = mapped_column(String(255))
    account_type: Mapped[str] = mapped_column(String(32), nullable=False, default='user')
    status: Mapped[str] = mapped_column(String(32), nullable=False, default='active')
    created_by: Mapped[str] = mapped_column(String(255), nullable=False, default='system')
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class Workspace(Base):
    __tablename__ = 'workspaces'
    __table_args__ = (
        Index(
            'uq_workspaces_environment_cloud',
            'environment_key',
            'jira_cloud_id',
            unique=True,
            postgresql_where=text('jira_cloud_id IS NOT NULL'),
        ),
        Index(
            'uq_workspaces_environment_site',
            'environment_key',
            'jira_site_url',
            unique=True,
            postgresql_where=text('jira_site_url IS NOT NULL'),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    environment_key: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    jira_site_url: Mapped[Optional[str]] = mapped_column(String(512))
    jira_cloud_id: Mapped[Optional[str]] = mapped_column(String(255))
    created_by: Mapped[str] = mapped_column(String(255), nullable=False, default='system')
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class ViewConfig(Base):
    __tablename__ = 'view_configs'
    __table_args__ = (
        CheckConstraint("view_type in ('eng', 'epm', 'mixed')", name='ck_view_configs_type'),
        CheckConstraint("mode_policy in ('configuration')", name='ck_view_configs_mode_policy'),
        CheckConstraint("visibility in ('private')", name='ck_view_configs_visibility'),
        Index('ix_view_configs_owner_workspace', 'workspace_id', 'owner_user_id'),
        Index(
            'uq_view_configs_active_default',
            'workspace_id',
            'owner_user_id',
            unique=True,
            postgresql_where=text('is_default IS TRUE AND archived_at IS NULL'),
        ),
        Index(
            'uq_view_configs_import_source',
            'workspace_id',
            'owner_user_id',
            'source_path',
            'source_hash',
            unique=True,
            postgresql_where=text('source_path IS NOT NULL AND source_hash IS NOT NULL'),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    owner_user_id: Mapped[str] = mapped_column(ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    view_type: Mapped[str] = mapped_column(String(32), nullable=False)
    mode_policy: Mapped[str] = mapped_column(String(32), nullable=False, default='configuration')
    payload_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    visibility: Mapped[str] = mapped_column(String(32), nullable=False, default='private')
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    source_path: Mapped[Optional[str]] = mapped_column(String(1024))
    source_hash: Mapped[Optional[str]] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)
    archived_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class ViewConfigVersion(Base):
    __tablename__ = 'view_config_versions'
    __table_args__ = (
        UniqueConstraint('view_config_id', 'version_number', name='uq_view_config_versions_number'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    view_config_id: Mapped[str] = mapped_column(ForeignKey('view_configs.id', ondelete='CASCADE'), nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    change_note: Mapped[Optional[str]] = mapped_column(String(255))


class WorkspaceGroupConfig(Base):
    __tablename__ = 'workspace_group_configs'
    __table_args__ = (
        UniqueConstraint('workspace_id', name='uq_workspace_group_configs_workspace'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    payload_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    config_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    updated_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class WorkspaceDashboardConfig(Base):
    __tablename__ = 'workspace_dashboard_configs'
    __table_args__ = (UniqueConstraint('workspace_id', name='uq_workspace_dashboard_configs_workspace'),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    payload_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    config_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    capacity_jira_site_url: Mapped[Optional[str]] = mapped_column(String(512))
    capacity_jira_cloud_id: Mapped[Optional[str]] = mapped_column(String(255))
    capacity_field_schema_type: Mapped[Optional[str]] = mapped_column(String(64))
    capacity_field_verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    updated_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class WorkspaceTeamCatalog(Base):
    __tablename__ = 'workspace_team_catalogs'
    __table_args__ = (UniqueConstraint('workspace_id', name='uq_workspace_team_catalogs_workspace'),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    payload_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    config_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


_CATALOG_FAILURE_CODES = (
    'refresh_budget_exhausted',
    'catalog_refresh_lock_timeout',
    'oauth_refresh_timeout',
    'jira_unavailable',
    'catalog_incomplete',
    'catalog_identity_changed',
    'auth_required',
    'catalog_runtime_unavailable',
)


def _positive_decimal_check(column_name: str) -> str:
    digits_removed = column_name
    for digit in '0123456789':
        digits_removed = f"replace({digits_removed}, '{digit}', '')"
    return (
        f"{column_name} <> '' AND substr({column_name}, 1, 1) BETWEEN '1' AND '9' "
        f"AND {digits_removed} = ''"
    )


def _catalog_constraints(*, table_prefix: str, identity_column: str, team: bool) -> tuple:
    attempt_columns = [
        'refresh_attempt_id', 'attempt_identity', 'attempt_config_digest',
        'attempt_deadline_at',
    ]
    if team:
        attempt_columns.append('attempt_scope_digest')
    attempt_empty = ' AND '.join(f'{column} IS NULL' for column in attempt_columns)
    attempt_present = ' AND '.join(f'{column} IS NOT NULL' for column in attempt_columns)
    no_lease = 'refresh_lease_owner IS NULL AND refresh_lease_until IS NULL'
    has_lease = 'refresh_lease_owner IS NOT NULL AND refresh_lease_until IS NOT NULL'
    no_failure = 'failure_code IS NULL AND last_failure_at IS NULL AND retry_at IS NULL'
    has_failure = 'failure_code IS NOT NULL AND last_failure_at IS NOT NULL AND retry_at IS NOT NULL'
    failure_codes = ', '.join(f"'{code}'" for code in _CATALOG_FAILURE_CODES)
    constraints = [
        CheckConstraint(
            _positive_decimal_check(identity_column),
            name=f'ck_{table_prefix}_positive_identity',
        ),
        CheckConstraint(
            "refresh_status IN ('idle', 'pending', 'completed', 'failed')",
            name=f'ck_{table_prefix}_refresh_status',
        ),
        CheckConstraint(
            f'failure_code IS NULL OR failure_code IN ({failure_codes})',
            name=f'ck_{table_prefix}_failure_code',
        ),
        CheckConstraint(
            '(validated_at IS NULL AND catalog_version IS NULL) OR '
            '(validated_at IS NOT NULL AND catalog_version IS NOT NULL)',
            name=f'ck_{table_prefix}_validation_version',
        ),
        CheckConstraint(
            '(refresh_lease_owner IS NULL AND refresh_lease_until IS NULL) OR '
            '(refresh_lease_owner IS NOT NULL AND refresh_lease_until IS NOT NULL)',
            name=f'ck_{table_prefix}_lease_pair',
        ),
        CheckConstraint(
            f'({attempt_empty}) OR ({attempt_present})',
            name=f'ck_{table_prefix}_attempt_group',
        ),
        CheckConstraint(
            f"(refresh_status = 'idle' AND {attempt_empty} AND {no_lease} AND {no_failure}) OR "
            f"(refresh_status = 'pending' AND {attempt_present} AND {has_lease} AND {no_failure}) OR "
            f"(refresh_status = 'completed' AND {attempt_present} AND {no_lease} AND {no_failure}) OR "
            f"(refresh_status = 'failed' AND {attempt_present} AND {no_lease} AND {has_failure})",
            name=f'ck_{table_prefix}_state_metadata',
        ),
    ]
    if team:
        constraints.append(CheckConstraint(
            'validated_at IS NULL OR scope_digest IS NOT NULL',
            name=f'ck_{table_prefix}_validated_scope',
        ))
    return tuple(constraints)


class WorkspaceSprintCatalog(Base):
    __tablename__ = 'workspace_sprint_catalogs'
    __table_args__ = (
        UniqueConstraint(
            'workspace_id', 'board_id',
            name='uq_workspace_sprint_catalogs_workspace_board',
        ),
        Index(
            'ix_workspace_sprint_catalogs_attempt_deadline',
            'workspace_id', 'attempt_deadline_at',
        ),
        Index(
            'ix_workspace_sprint_catalogs_lease_until',
            'workspace_id', 'refresh_lease_until',
        ),
        *_catalog_constraints(
            table_prefix='workspace_sprint_catalogs', identity_column='board_id', team=False,
        ),
    )

    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    board_id: Mapped[str] = mapped_column(String(128), nullable=False)
    payload_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default='1')
    sprints: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default=text("'[]'"))
    next_refresh_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    updated_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, server_default=text('CURRENT_TIMESTAMP'))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow, server_default=text('CURRENT_TIMESTAMP'))
    validated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    catalog_version: Mapped[Optional[str]] = mapped_column(Uuid(as_uuid=False))
    refresh_attempt_id: Mapped[Optional[str]] = mapped_column(Uuid(as_uuid=False))
    attempt_identity: Mapped[Optional[str]] = mapped_column(String(128))
    attempt_config_digest: Mapped[Optional[str]] = mapped_column(String(128))
    attempt_deadline_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    refresh_status: Mapped[str] = mapped_column(String(16), nullable=False, default='idle', server_default='idle')
    failure_code: Mapped[Optional[str]] = mapped_column(String(64))
    last_failure_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    retry_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    refresh_lease_owner: Mapped[Optional[str]] = mapped_column(Uuid(as_uuid=False))
    refresh_lease_until: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class WorkspaceSprintTeamCatalog(Base):
    __tablename__ = 'workspace_sprint_team_catalogs'
    __table_args__ = (
        UniqueConstraint(
            'workspace_id', 'sprint_id',
            name='uq_workspace_sprint_team_catalogs_workspace_sprint',
        ),
        Index(
            'ix_workspace_sprint_team_catalogs_attempt_deadline',
            'workspace_id', 'attempt_deadline_at',
        ),
        Index(
            'ix_workspace_sprint_team_catalogs_lease_until',
            'workspace_id', 'refresh_lease_until',
        ),
        *_catalog_constraints(
            table_prefix='workspace_sprint_team_catalogs', identity_column='sprint_id', team=True,
        ),
    )

    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    sprint_id: Mapped[str] = mapped_column(String(128), nullable=False)
    sprint_name: Mapped[str] = mapped_column(String(255), nullable=False)
    scope_digest: Mapped[Optional[str]] = mapped_column(String(128))
    payload_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default='1')
    teams: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default=text("'[]'"))
    updated_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, server_default=text('CURRENT_TIMESTAMP'))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow, server_default=text('CURRENT_TIMESTAMP'))
    validated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    catalog_version: Mapped[Optional[str]] = mapped_column(Uuid(as_uuid=False))
    refresh_attempt_id: Mapped[Optional[str]] = mapped_column(Uuid(as_uuid=False))
    attempt_identity: Mapped[Optional[str]] = mapped_column(String(128))
    attempt_config_digest: Mapped[Optional[str]] = mapped_column(String(128))
    attempt_scope_digest: Mapped[Optional[str]] = mapped_column(String(128))
    attempt_deadline_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    refresh_status: Mapped[str] = mapped_column(String(16), nullable=False, default='idle', server_default='idle')
    failure_code: Mapped[Optional[str]] = mapped_column(String(64))
    last_failure_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    retry_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    refresh_lease_owner: Mapped[Optional[str]] = mapped_column(Uuid(as_uuid=False))
    refresh_lease_until: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class UserGroupPreference(Base):
    __tablename__ = 'user_group_preferences'
    __table_args__ = (
        UniqueConstraint('workspace_id', 'user_id', name='uq_user_group_preferences_workspace_user'),
        Index('ix_user_group_preferences_user_workspace', 'user_id', 'workspace_id'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    user_id: Mapped[str] = mapped_column(ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    payload_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    visible_group_ids: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    active_group_id: Mapped[Optional[str]] = mapped_column(String(255))
    customized: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    onboarding_done: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text('false'))
    onboarding_completed_modules: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
        server_default=text("'[]'"),
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class ScenarioDraft(Base):
    __tablename__ = 'scenario_drafts'
    __table_args__ = (
        Index(
            'uq_scenario_drafts_active_scope',
            'workspace_id',
            'scope_key',
            unique=True,
            postgresql_where=text('archived_at IS NULL'),
        ),
        Index('ix_scenario_drafts_workspace_updated', 'workspace_id', 'updated_at'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    scope_key: Mapped[str] = mapped_column(String(255), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    scope_payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    scenario_source_hash: Mapped[Optional[str]] = mapped_column(String(128))
    overrides: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    draft_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    updated_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)
    archived_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class ScenarioDraftVersion(Base):
    __tablename__ = 'scenario_draft_versions'
    __table_args__ = (
        UniqueConstraint('scenario_draft_id', 'version_number', name='uq_scenario_draft_versions_number'),
        CheckConstraint(
            "source in ('user', 'legacy_json', 'rollback', 'reload_from_jira')",
            name='ck_scenario_draft_versions_source',
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scenario_draft_id: Mapped[str] = mapped_column(ForeignKey('scenario_drafts.id', ondelete='CASCADE'), nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    draft_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    scope_payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    scenario_source_hash: Mapped[Optional[str]] = mapped_column(String(128))
    overrides: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    change_note: Mapped[Optional[str]] = mapped_column(String(255))
    source: Mapped[str] = mapped_column(String(32), nullable=False)


class ScenarioDraftEvent(Base):
    __tablename__ = 'scenario_draft_events'
    __table_args__ = (
        UniqueConstraint('scenario_draft_id', 'event_number', name='uq_scenario_draft_events_number'),
        Index('ix_scenario_draft_events_draft_created', 'scenario_draft_id', 'created_at'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scenario_draft_id: Mapped[str] = mapped_column(ForeignKey('scenario_drafts.id', ondelete='CASCADE'), nullable=False)
    event_number: Mapped[int] = mapped_column(Integer, nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    draft_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class ScenarioDraftPresence(Base):
    __tablename__ = 'scenario_draft_presence'
    __table_args__ = (
        UniqueConstraint('scenario_draft_id', 'user_id', name='uq_scenario_draft_presence_user'),
        Index('ix_scenario_draft_presence_seen', 'scenario_draft_id', 'last_seen_at'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scenario_draft_id: Mapped[str] = mapped_column(ForeignKey('scenario_drafts.id', ondelete='CASCADE'), nullable=False)
    user_id: Mapped[str] = mapped_column(ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    display_name: Mapped[Optional[str]] = mapped_column(String(255))
    cursor_payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    mode: Mapped[str] = mapped_column(String(32), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class ScenarioDraftLock(Base):
    __tablename__ = 'scenario_draft_locks'
    __table_args__ = (
        UniqueConstraint(
            'scenario_draft_id',
            'resource_type',
            'resource_id',
            name='uq_scenario_draft_locks_resource',
        ),
        Index('ix_scenario_draft_locks_expires', 'scenario_draft_id', 'expires_at'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scenario_draft_id: Mapped[str] = mapped_column(ForeignKey('scenario_drafts.id', ondelete='CASCADE'), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[str] = mapped_column(String(255), nullable=False)
    holder_user_id: Mapped[str] = mapped_column(ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    holder_display_name: Mapped[Optional[str]] = mapped_column(String(255))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class AuthConnection(Base):
    __tablename__ = 'auth_connections'
    __table_args__ = (
        CheckConstraint(
            "provider in ('atlassian_oauth', 'jira_basic', 'confluence_oauth')",
            name='ck_auth_connections_provider',
        ),
        CheckConstraint("status in ('active', 'expired', 'revoked', 'error')", name='ck_auth_connections_status'),
        CheckConstraint(
            "scope_provenance in ('provider', 'unknown')",
            name='ck_auth_connections_scope_provenance',
        ),
        Index(
            'uq_auth_connections_current_cloud',
            'user_id',
            'workspace_id',
            'provider',
            'cloud_id',
            unique=True,
            postgresql_where=text('cloud_id IS NOT NULL'),
        ),
        Index(
            'uq_auth_connections_current_site',
            'user_id',
            'workspace_id',
            'provider',
            'site_url',
            unique=True,
            postgresql_where=text('site_url IS NOT NULL'),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    provider: Mapped[str] = mapped_column(String(64), nullable=False)
    site_url: Mapped[Optional[str]] = mapped_column(String(512))
    cloud_id: Mapped[Optional[str]] = mapped_column(String(255))
    credential_subject: Mapped[Optional[str]] = mapped_column(String(255))
    capabilities: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default=text("'[]'"))
    scopes: Mapped[Optional[list]] = mapped_column(JSON)
    scope_provenance: Mapped[str] = mapped_column(
        String(32), nullable=False, default='unknown', server_default=text("'unknown'"),
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default='active')
    identity_epoch: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default=text("1"))
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    last_validated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class MyTeamWorklogSnapshot(Base):
    __tablename__ = 'my_team_worklog_snapshots'

    connection_id: Mapped[str] = mapped_column(ForeignKey('auth_connections.id', ondelete='CASCADE'), index=True)
    known: Mapped[list] = mapped_column(JSON, default=list)

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    partition: Mapped[str] = mapped_column(String(64), index=True)
    generation: Mapped[int] = mapped_column(Integer, default=0)
    step: Mapped[int] = mapped_column(Integer, default=0)
    lease: Mapped[Optional[str]] = mapped_column(String(64))
    lease_until: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    checked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), index=True)
    retry_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    snapshot: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True))
    progress: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, index=True)


class MyTeamWorklogTarget(Base):
    __tablename__ = 'my_team_worklog_targets'

    partition: Mapped[str] = mapped_column(String(64), primary_key=True)
    issue_id: Mapped[str] = mapped_column(String(19), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    reserved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    pending: Mapped[list] = mapped_column(JSON, default=list)
    confirmed: Mapped[list] = mapped_column(JSON, default=list)
    uncertain_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class BrowserSession(Base):
    __tablename__ = 'browser_sessions'
    __table_args__ = (
        Index('ix_browser_sessions_connection', 'auth_connection_id'),
        Index('ix_browser_sessions_user_workspace', 'user_id', 'workspace_id'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    auth_connection_id: Mapped[str] = mapped_column(
        ForeignKey('auth_connections.id', ondelete='CASCADE'),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class BrowserCsrfToken(Base):
    """One outstanding single-use CSRF token (hash only); deleted with its browser session."""
    __tablename__ = 'browser_csrf_tokens'
    __table_args__ = (
        Index('ix_browser_csrf_tokens_session_created', 'browser_session_id', 'created_at'),
    )

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    browser_session_id: Mapped[str] = mapped_column(
        ForeignKey('browser_sessions.id', ondelete='CASCADE'),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class AuthToken(Base):
    __tablename__ = 'auth_tokens'
    __table_args__ = (
        CheckConstraint("token_kind in ('access_token', 'refresh_token', 'api_token')", name='ck_auth_tokens_kind'),
        Index(
            'uq_auth_tokens_active_kind',
            'connection_id',
            'token_kind',
            unique=True,
            postgresql_where=text('revoked_at IS NULL'),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    connection_id: Mapped[str] = mapped_column(ForeignKey('auth_connections.id', ondelete='CASCADE'), nullable=False)
    token_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    algorithm: Mapped[str] = mapped_column(String(64), nullable=False)
    ciphertext: Mapped[str] = mapped_column(Text, nullable=False)
    nonce: Mapped[str] = mapped_column(String(255), nullable=False)
    wrapped_dek: Mapped[str] = mapped_column(Text, nullable=False)
    key_id: Mapped[str] = mapped_column(String(255), nullable=False)
    aad_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    rotated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class ServiceIntegration(Base):
    __tablename__ = 'service_integrations'
    __table_args__ = (
        CheckConstraint("provider in ('jira_basic', 'home_townsquare_basic')", name='ck_service_integrations_provider'),
        CheckConstraint(
            "status in ('active', 'disabled', 'expired', 'revoked', 'error')",
            name='ck_service_integrations_status',
        ),
        Index(
            'uq_service_integrations_active_provider',
            'workspace_id',
            'provider',
            unique=True,
            postgresql_where=text("status = 'active'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    provider: Mapped[str] = mapped_column(String(64), nullable=False)
    credential_subject: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default='active')
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    last_validated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    updated_by: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class ServiceIntegrationToken(Base):
    __tablename__ = 'service_integration_tokens'
    __table_args__ = (
        CheckConstraint("token_kind in ('api_token')", name='ck_service_integration_tokens_kind'),
        Index(
            'uq_service_integration_tokens_active_kind',
            'service_integration_id',
            'token_kind',
            unique=True,
            postgresql_where=text('revoked_at IS NULL'),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    service_integration_id: Mapped[str] = mapped_column(ForeignKey('service_integrations.id', ondelete='CASCADE'), nullable=False)
    token_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    algorithm: Mapped[str] = mapped_column(String(64), nullable=False)
    ciphertext: Mapped[str] = mapped_column(Text, nullable=False)
    nonce: Mapped[str] = mapped_column(String(255), nullable=False)
    wrapped_dek: Mapped[str] = mapped_column(Text, nullable=False)
    key_id: Mapped[str] = mapped_column(String(255), nullable=False)
    aad_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    rotated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class JiraProjectAccess(Base):
    __tablename__ = 'jira_project_access'
    __table_args__ = (
        UniqueConstraint(
            'connection_id',
            'workspace_id',
            'project_key',
            'project_type',
            name='uq_jira_project_access_project',
        ),
        CheckConstraint("project_type in ('product', 'tech', 'other')", name='ck_jira_project_access_type'),
        CheckConstraint("status in ('accessible', 'inaccessible', 'unknown')", name='ck_jira_project_access_status'),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    connection_id: Mapped[str] = mapped_column(ForeignKey('auth_connections.id', ondelete='CASCADE'), nullable=False)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    project_key: Mapped[str] = mapped_column(String(64), nullable=False)
    project_type: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default='unknown')
    error_code: Mapped[Optional[str]] = mapped_column(String(128))
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class AuditEvent(Base):
    __tablename__ = 'audit_events'

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    actor_user_id: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    target_user_id: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.id', ondelete='SET NULL'))
    auth_connection_id: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('auth_connections.id', ondelete='SET NULL'))
    event_type: Mapped[str] = mapped_column(String(128), nullable=False)
    event_metadata: Mapped[Optional[dict]] = mapped_column('metadata', JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


def _strip_callback_query(value: str) -> str:
    parsed = urlsplit(value)
    if not parsed.scheme or not parsed.netloc or not parsed.query:
        return value
    if 'callback' not in parsed.path.lower():
        return value
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path, '', ''))


def redact_audit_metadata(metadata):
    redacted = redact_token_material(metadata or {})
    return _redact_audit_urls(redacted)


def _redact_audit_urls(value):
    if isinstance(value, dict):
        return {
            key: _strip_callback_query(item) if isinstance(item, str) else _redact_audit_urls(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_redact_audit_urls(item) for item in value]
    return value


def audit_event(
    *,
    workspace_id: str,
    event_type: str,
    metadata: dict | None = None,
    actor_user_id: str | None = None,
    target_user_id: str | None = None,
    auth_connection_id: str | None = None,
) -> AuditEvent:
    return AuditEvent(
        workspace_id=workspace_id,
        actor_user_id=actor_user_id,
        target_user_id=target_user_id,
        auth_connection_id=auth_connection_id,
        event_type=event_type,
        event_metadata=redact_audit_metadata(metadata),
    )


class WorkspaceSprintReview(Base):
    """Shared custom-column schema, isolated from configuration and private views."""
    __tablename__ = 'workspace_sprint_reviews'
    __table_args__ = (
        UniqueConstraint('workspace_id', 'sprint_id', name='uq_sprint_review_workspace_sprint'),
        CheckConstraint('schema_revision >= 0', name='ck_sprint_review_schema_revision'),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(String(36), ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    sprint_id: Mapped[str] = mapped_column(String(128), nullable=False)
    schema_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default='0')
    columns: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default=text("'[]'"))
    layouts: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict, server_default=text("'{}'"))


class SprintReviewCell(Base):
    """Immutable Jira ID and row kind identify independent Epic/Story values."""
    __tablename__ = 'sprint_review_cells'
    __table_args__ = (
        UniqueConstraint('review_id', 'issue_id', 'row_kind', 'column_id', name='uq_sprint_review_cell_identity'),
        CheckConstraint("row_kind IN ('epic', 'story')", name='ck_sprint_review_cell_row_kind'),
        CheckConstraint('revision >= 1', name='ck_sprint_review_cell_revision'),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    review_id: Mapped[str] = mapped_column(Uuid(as_uuid=False), ForeignKey('workspace_sprint_reviews.id', ondelete='CASCADE'), nullable=False)
    issue_id: Mapped[str] = mapped_column(String(128), nullable=False)
    row_kind: Mapped[str] = mapped_column(String(8), nullable=False)
    column_id: Mapped[str] = mapped_column(String(36), nullable=False)
    value: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False)


class WorkspaceGroupReviewSchema(Base):
    """Department-group review column schema, one row per workspace and group."""
    __tablename__ = 'workspace_group_review_schemas'
    __table_args__ = (
        CheckConstraint('schema_revision >= 0', name='ck_group_review_schema_revision'),
        Index('uq_group_review_schema_legacy', 'workspace_id', 'group_id', unique=True,
              postgresql_where=text('configuration_id IS NULL')),
        Index('uq_group_review_schema_configuration', 'workspace_id', 'group_id', 'configuration_id', unique=True,
              postgresql_where=text('configuration_id IS NOT NULL')),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(String(36), ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    group_id: Mapped[str] = mapped_column(String(128), nullable=False)
    # NULL is the Legacy namespace; a non-null id is an opaque quarterly configuration namespace.
    configuration_id: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    schema_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default='0')
    columns: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default=text("'[]'"))


class GroupReviewCell(Base):
    """One value per issue, row kind and column within a group schema."""
    __tablename__ = 'group_review_cells'
    __table_args__ = (
        UniqueConstraint('schema_id', 'issue_id', 'row_kind', 'column_id', name='uq_group_review_cell_identity'),
        CheckConstraint("row_kind IN ('epic', 'story', 'initiative')", name='ck_group_review_cell_row_kind'),
        CheckConstraint('revision >= 1', name='ck_group_review_cell_revision'),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    schema_id: Mapped[str] = mapped_column(Uuid(as_uuid=False), ForeignKey('workspace_group_review_schemas.id', ondelete='CASCADE'), nullable=False)
    issue_id: Mapped[str] = mapped_column(String(128), nullable=False)
    row_kind: Mapped[str] = mapped_column(String(16), nullable=False)
    column_id: Mapped[str] = mapped_column(String(36), nullable=False)
    value: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False)


class GroupSprintReviewView(Base):
    """Per-Sprint shared layouts; sprint_order is the id left-padded to 128 digits."""
    __tablename__ = 'group_sprint_review_views'
    __table_args__ = (
        CheckConstraint('length(sprint_order) = 128', name='ck_group_sprint_review_view_order'),
        CheckConstraint('view_revision >= 1', name='ck_group_sprint_review_view_revision'),
        Index('ix_group_sprint_review_views_order', 'workspace_id', 'group_id', 'sprint_order'),
        Index('uq_group_sprint_review_view_legacy', 'workspace_id', 'group_id', 'sprint_id', unique=True,
              postgresql_where=text('configuration_id IS NULL')),
        Index('uq_group_sprint_review_view_configuration', 'workspace_id', 'group_id', 'sprint_id', 'configuration_id',
              unique=True, postgresql_where=text('configuration_id IS NOT NULL')),
        Index('ix_group_sprint_review_views_quarter', 'workspace_id', 'group_id', 'configuration_id', 'quarter_ordinal',
              postgresql_where=text('configuration_id IS NOT NULL')),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(String(36), ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    group_id: Mapped[str] = mapped_column(String(128), nullable=False)
    sprint_id: Mapped[str] = mapped_column(String(128), nullable=False)
    sprint_order: Mapped[str] = mapped_column(String(128), nullable=False)
    # configuration_id NULL is Legacy; quarter_ordinal = (year-1)*4+(quarter-1), stamped only for configurations.
    configuration_id: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    quarter_ordinal: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    layouts: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict, server_default=text("'{}'"))
    view_revision: Mapped[int] = mapped_column(Integer, nullable=False)


class PlanningTeamSprintCapacity(Base):
    """Per-person capacity rows for one Team in one Sprint; sprint_order is the id left-padded to 128 digits."""
    __tablename__ = 'planning_team_sprint_capacity'
    __table_args__ = (
        UniqueConstraint('workspace_id', 'sprint_id', 'team_id', name='uq_planning_team_sprint_capacity'),
        CheckConstraint('length(sprint_order) = 128', name='ck_planning_team_sprint_capacity_order'),
        CheckConstraint('revision >= 1', name='ck_planning_team_sprint_capacity_revision'),
        CheckConstraint("planned_source IN ('user', 'jira', 'inherited')", name='ck_planning_team_sprint_capacity_planned_source'),
        CheckConstraint('(planned_capacity IS NULL) = (planned_source IS NULL)', name='ck_planning_team_sprint_capacity_planned_pair'),
        Index('ix_planning_team_sprint_capacity_order', 'workspace_id', 'team_id', 'sprint_order'),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(String(36), ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    sprint_id: Mapped[str] = mapped_column(String(128), nullable=False)
    sprint_order: Mapped[str] = mapped_column(String(128), nullable=False)
    team_id: Mapped[str] = mapped_column(String(128), nullable=False)
    rows: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default=text("'[]'"))
    # Stored team capacity ("Team capacity (not in Jira)"): a trimmed decimal string, null with its source.
    planned_capacity: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    planned_source: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class GroupSprintPlan(Base):
    """Exact Department/namespace/Sprint inclusion document; an empty row is initialized."""
    __tablename__ = 'group_sprint_plans'
    __table_args__ = (
        UniqueConstraint('schema_id', 'sprint_id', name='uq_group_sprint_plan'),
        CheckConstraint('revision >= 1', name='ck_group_sprint_plan_revision'),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    schema_id: Mapped[str] = mapped_column(Uuid(as_uuid=False), ForeignKey('workspace_group_review_schemas.id', ondelete='CASCADE'), nullable=False)
    sprint_id: Mapped[str] = mapped_column(String(128), nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)


class GroupSprintPlanEntry(Base):
    """Immutable issue identity with revisioned desired inclusion, including false tombstones."""
    __tablename__ = 'group_sprint_plan_entries'
    __table_args__ = (
        UniqueConstraint('plan_id', 'issue_id', name='uq_group_sprint_plan_entry'),
        CheckConstraint('revision >= 1', name='ck_group_sprint_plan_entry_revision'),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    plan_id: Mapped[str] = mapped_column(Uuid(as_uuid=False), ForeignKey('group_sprint_plans.id', ondelete='CASCADE'), nullable=False)
    issue_id: Mapped[str] = mapped_column(String(128), nullable=False)
    included: Mapped[bool] = mapped_column(Boolean, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False)


class PlanningSaveOperation(Base):
    """Actor-bound bounded acknowledgement, expiring at its operation's immutable timestamp +24h."""
    __tablename__ = 'planning_save_operations'
    __table_args__ = (
        UniqueConstraint('workspace_id', 'actor_user_id', 'operation_id', name='uq_planning_save_operation'),
        CheckConstraint('length(request_hash) = 64', name='ck_planning_save_operation_hash'),
        Index('ix_planning_save_operation_expiry', 'actor_user_id', 'plan_id', 'expires_at'),
    )
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=_uuid)
    workspace_id: Mapped[str] = mapped_column(String(36), ForeignKey('workspaces.id', ondelete='CASCADE'), nullable=False)
    actor_user_id: Mapped[str] = mapped_column(String(36), ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    operation_id: Mapped[str] = mapped_column(String(36), nullable=False)
    plan_id: Mapped[str] = mapped_column(Uuid(as_uuid=False), ForeignKey('group_sprint_plans.id', ondelete='CASCADE'), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    acknowledgement: Mapped[dict] = mapped_column(JSON, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
