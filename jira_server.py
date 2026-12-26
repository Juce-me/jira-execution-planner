#!/usr/bin/env python3

from flask import abort, g, has_request_context, jsonify, redirect, request, send_file, send_from_directory, session
import requests
import argparse
import sys
import copy
import csv
import dataclasses
import logging
import os
from pathlib import Path
import re
import json
import hashlib
import threading
import time
import uuid
from contextlib import ExitStack, nullcontext
from functools import partial
from datetime import datetime, timedelta, date, timezone
try:
    from zoneinfo import ZoneInfo
except Exception:  # pragma: no cover - Python < 3.9 fallback
    ZoneInfo = None
from urllib.parse import parse_qs, urlparse
from dotenv import load_dotenv
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
import io
from requests import Session
from requests.adapters import HTTPAdapter
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from concurrent.futures import ThreadPoolExecutor, as_completed, wait, TimeoutError as FuturesTimeoutError
from backend.services.request_performance import carry_performance, measure_task_load, mark_task_cache_hit, submit_with_performance
from backend.services.jira_batches import JIRA_BATCH_CONCURRENCY, JiraBatchIncomplete, run_batches, start_beside
from backend.services import epic_cohort_closed
from backend.services import stats_lineage as _stats_lineage
from backend.epm import config as epm_config
from backend.security.avatar_urls import sanitize_avatar_url
from backend.frontend_build import frontend_build_missing, frontend_build_stale
from backend.epm import home as epm_home
from backend.epm import aggregate as epm_aggregate
from backend.epm import jira_strict as epm_jira_strict
from backend.epm import payload as epm_payload
from backend.epm.home import fetch_epm_home_projects, merge_epm_linkage
from backend.epm.rollup import EpmRollupDependencies, build_per_project_rollup
from backend.epm.scope import build_epm_scope_clause, normalize_epm_sprint_field, should_apply_epm_sprint
from planning import Issue, ScheduledIssue, ScenarioConfig, compute_slack, schedule_issues
from backend.auth.cache_policy import (
    build_jira_home_process_cache_key,
    cache_key_in_jira_home_partition,
    jira_home_partitioned_process_cache_enabled,
    jira_home_process_cache_enabled,
)
from backend.auth.context import RequestAuthContext, build_auth_cache_key
from backend.auth.admin_bootstrap import bootstrap_first_tool_admin
from backend.auth.db_browser_sessions import create_browser_session, delete_browser_session, delete_browser_sessions_for_connection
from backend.auth.db_context import is_db_auth_context, resolve_db_request_auth_context, revalidate_db_request_auth_context
from backend.auth.db_tokens import db_oauth_session_data, store_oauth_callback_tokens
from backend.auth.key_provider import KeyProviderConfigurationError, key_provider_from_env
from backend.auth.runtime_profile import normalize_runtime_profile, validate_supported_runtime_profile, RuntimeProfileError
from backend.auth.project_access import project_access_denied_response
from backend.auth.service_integrations import register_service_integration_cache_invalidator
from backend.auth.share_view_stash import clear_share_view_stash, stash_share_view_query
from backend.analytics.config import AnalyticsConfigError, validate_analytics_startup_config
from backend.config.repository import (
    ConfigStorageError,
    config_storage_db_enabled,
    db_repository as build_db_config_repository,
    json_repository as build_json_config_repository,
    validate_config_storage_startup,
)
from backend.config.shared_config import normalize_shared_admin_section
from backend.services.workspace_dashboard_config import (
    WorkspaceConfigConflict,
    WorkspaceConfigFenceUnavailable,
    load_workspace_team_catalog as _load_workspace_team_catalog_db,
)
from backend.services.workspace_catalog_config import (
    resolve_catalog_sources,
    resolve_configuration_catalog_config,
    resolve_effective_catalog_config,
)
from backend.public_errors import PublicValueError
from backend.services.work_structure import WorkConfigError
from backend.services.catalog_refresh_runtime import (
    get_catalog_refresh_runtime as _get_catalog_refresh_runtime,
    read_catalog_completion,
    read_scoped_sprint_completion,
    refresh_scoped_sprint_catalog as _refresh_scoped_sprint_catalog,
)
from backend.services.sprint_teams import fetch_sprint_teams
from backend.services.workspace_catalog_cache import SCOPED_SPRINT_CATALOGS
from backend.services.catalog_app_adapter import CatalogAppAdapter
from backend.db.engine import DatabaseConfigurationError, database_storage_enabled, session_scope
from backend.auth.jira_auth import (
    AUTH_MODE_ATLASSIAN_OAUTH,
    AUTH_MODE_BASIC,
    AuthConfig,
    AuthError,
    build_authorize_url,
    build_pkce_challenge,
    choose_accessible_resource,
    exchange_authorization_code,
    fetch_accessible_resources,
    fetch_current_user,
    jira_get,
    jira_post,
    jira_request,
    missing_oauth_scopes,
    new_oauth_state,
    new_pkce_verifier,
    token_session_payload,
    validate_auth_config,
)

# Load only this checkout's .env; a bare call searches parent directories and lets nested worktrees inherit another checkout's .env.
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), '.env'))
from backend.app import create_app
from backend import config_store as _config_store
from backend import jira_client as _jira_client
from backend import runtime_state as _runtime_state
from backend.services import capacity as _capacity_service
from backend.services import sprints as _sprints_service
from backend.services import stats_cache as _stats_cache_service
from backend.services.alert_epics import (
    AlertEpicScopeTooLarge,
    build_alert_epic_payloads as build_alert_epic_payloads_service,
    fetch_epics_for_alert_scope as fetch_epics_for_alert_scope_service,
    classify_search_page,
    fetch_epics_by_keys_for_alert as fetch_epics_by_keys_for_alert_service,
    quote_jql_value,
)
from backend.services import planning_work as _planning_work
from backend.services import jql_clauses as _jql_clauses
from backend.services import planning_scope as _planning_scope
from backend.services import allocation_classification as _allocation
from backend.services import priority_weights as _priority_weights_service
from backend.services import team_catalog as _team_catalog_service
from backend.services import group_config as _group_config_service
from backend.services import shared_group_config as _shared_group_config_service
from backend.services import group_board as _group_board_service
from backend.services import shared_capacity_config as _shared_capacity_config_service
from backend.services.eng_subtasks import build_embedded_subtask_summary
from backend.services.my_team_transport import my_team_transport
from backend.services.epic_refresh import EPIC_ALERTS_PURPOSE, EPIC_REFRESH_PURPOSE, apply_epic_enrichment, fetch_epic_alert_bundle, epic_refresh_call, epic_refresh_transport, evict_scope_entries, response_meta as epic_refresh_meta
from backend.epm import projects as epm_projects
from backend.security.policy import (
    is_oauth_ready_api_path as policy_is_oauth_ready_api_path,
    oauth_ready_api_paths,
    shared_config_write_paths,
)

# Reuse a single HTTP session to avoid reconnect overhead on repeated calls
HTTP_SESSION = Session()
HTTP_SESSION.mount('https://', HTTPAdapter(pool_maxsize=32))  # two My Team scans read 24 at once
logger = logging.getLogger(__name__)

# CONFIGURATION - Load from environment variables
JIRA_URL = os.getenv('JIRA_URL')
JIRA_EMAIL = None  # Retired compatibility attribute; credentials are never consumed.
JIRA_TOKEN = None  # Retired compatibility attribute; credentials are never consumed.
JIRA_AUTH_MODE, _ = normalize_runtime_profile(os.getenv('JIRA_AUTH_MODE'), os.getenv('CONFIG_STORAGE_BACKEND'))
ATLASSIAN_CLIENT_ID = os.getenv('ATLASSIAN_CLIENT_ID', '').strip()
ATLASSIAN_CLIENT_SECRET = os.getenv('ATLASSIAN_CLIENT_SECRET', '').strip()
ATLASSIAN_REDIRECT_URI = os.getenv('ATLASSIAN_REDIRECT_URI', '').strip()
ATLASSIAN_SCOPES = os.getenv(
    'ATLASSIAN_SCOPES',
    'read:me read:jira-work write:jira-work read:jira-user read:board-scope:jira-software read:sprint:jira-software read:project:jira offline_access',
).strip()
FLASK_SECRET_KEY = os.getenv('FLASK_SECRET_KEY', '').strip()
app = create_app()
app.secret_key = FLASK_SECRET_KEY or os.urandom(32)
APP_ENVIRONMENT_KEY = os.getenv('APP_ENVIRONMENT_KEY', 'local').strip() or 'local'
OAUTH_LOCAL_TOKEN_STORE_ALLOWED = os.getenv('OAUTH_LOCAL_TOKEN_STORE_ALLOWED', '').strip().lower() in {'1', 'true', 'yes'}
JQL_QUERY = os.getenv('JQL_QUERY', '').strip()
JIRA_BOARD_ID = os.getenv('JIRA_BOARD_ID')  # Optional: board ID for faster sprint fetching
JIRA_PRODUCT_PROJECT = os.getenv('JIRA_PRODUCT_PROJECT', 'PRODUCT ROADMAPS')
JIRA_TECH_PROJECT = os.getenv('JIRA_TECH_PROJECT', 'TECHNICAL ROADMAP')
SERVER_PORT = int(os.getenv('SERVER_PORT', '5050'))
EPIC_EMPTY_EXCLUDED_STATUSES = [s.strip() for s in os.getenv('EPIC_EMPTY_EXCLUDED_STATUSES', 'Killed,Done,Incomplete').split(',') if s.strip()]
EPIC_EMPTY_TEAM_IDS = [s.strip() for s in os.getenv('EPIC_EMPTY_TEAM_IDS', '').split(',') if s.strip()]
MISSING_INFO_COMPONENT = os.getenv('MISSING_INFO_COMPONENT', '').strip()
MISSING_INFO_TEAM_IDS = [s.strip() for s in os.getenv('MISSING_INFO_TEAM_IDS', '').split(',') if s.strip()]
STATS_JQL_BASE = os.getenv('STATS_JQL_BASE', '').strip()
STATS_JQL_ORDER_BY = os.getenv('STATS_JQL_ORDER_BY', 'ORDER BY cf[30101] ASC, status ASC').strip()
STATS_PRODUCT_PROJECTS = [s.strip() for s in os.getenv('STATS_PRODUCT_PROJECTS', JIRA_PRODUCT_PROJECT).split(',') if s.strip()]
STATS_TECH_PROJECTS = [s.strip() for s in os.getenv('STATS_TECH_PROJECTS', JIRA_TECH_PROJECT).split(',') if s.strip()]
STATS_TEAM_IDS = [s.strip() for s in os.getenv('STATS_TEAM_IDS', '').split(',') if s.strip()]
STATS_PRIORITY_WEIGHTS = os.getenv('STATS_PRIORITY_WEIGHTS', '').strip()
CAPACITY_PROJECT = os.getenv('CAPACITY_PROJECT', '').strip()
CAPACITY_FIELD_ID = os.getenv('CAPACITY_FIELD_ID', '').strip()
CAPACITY_FIELD_NAME = os.getenv('CAPACITY_FIELD_NAME', '').strip()
GROUPS_CONFIG_PATH = os.getenv('GROUPS_CONFIG_PATH', '').strip()
DASHBOARD_CONFIG_PATH = os.getenv('DASHBOARD_CONFIG_PATH', '').strip()
TEAM_CATALOG_PATH = os.getenv('TEAM_CATALOG_PATH', '').strip()
SCENARIO_OVERRIDES_PATH = os.getenv('SCENARIO_OVERRIDES_PATH', '').strip()
TEAM_GROUPS_JSON = os.getenv('TEAM_GROUPS_JSON', '').strip()
JQL_QUERY_TEMPLATE = os.getenv('JQL_QUERY_TEMPLATE', '').strip()
DEBUG_MODE = os.getenv('DEBUG_MODE', 'false').lower() == 'true'
SETTINGS_ADMIN_ONLY = os.getenv('SETTINGS_ADMIN_ONLY', 'true').lower() not in ('0', 'false', 'no')

def local_file_state_enabled(environ=None): return _runtime_state.local_file_state_enabled(environ, default_environment=APP_ENVIRONMENT_KEY)
LOG_LEVEL = os.getenv('LOG_LEVEL', 'INFO').strip().upper() or 'INFO'
JIRA_RETRY_MAX_ATTEMPTS = int(os.getenv('JIRA_RETRY_MAX_ATTEMPTS', '4'))
JIRA_RETRY_MAX_ELAPSED_SECONDS = float(os.getenv('JIRA_RETRY_MAX_ELAPSED_SECONDS', '10'))
JIRA_RETRY_BASE_DELAY_SECONDS = float(os.getenv('JIRA_RETRY_BASE_DELAY_SECONDS', '0.5'))
JIRA_RETRY_MAX_DELAY_SECONDS = float(os.getenv('JIRA_RETRY_MAX_DELAY_SECONDS', '3'))
JIRA_HTTP_CONNECT_TIMEOUT_SECONDS = float(os.getenv('JIRA_HTTP_CONNECT_TIMEOUT_SECONDS', '5'))
JIRA_CIRCUIT_FAILURE_THRESHOLD = int(os.getenv('JIRA_CIRCUIT_FAILURE_THRESHOLD', '5'))
JIRA_CIRCUIT_OPEN_SECONDS = float(os.getenv('JIRA_CIRCUIT_OPEN_SECONDS', '30'))
STATS_BURNOUT_TIMEZONE = 'Europe/Berlin'
EPIC_COHORT_CACHE_TTL_SECONDS = int(os.getenv('EPIC_COHORT_CACHE_TTL_SECONDS', '300'))
EPIC_COHORT_ENRICH_MAX_ISSUES = int(os.getenv('EPIC_COHORT_ENRICH_MAX_ISSUES', '200'))
EPIC_COHORT_ENRICH_WORKERS = int(os.getenv('EPIC_COHORT_ENRICH_WORKERS', '4'))
EPIC_COHORT_ENRICH_TIMEOUT_SECONDS = float(os.getenv('EPIC_COHORT_ENRICH_TIMEOUT_SECONDS', '10'))
EPIC_COHORT_ADHOC_MAX_EPICS = int(os.getenv('EPIC_COHORT_ADHOC_MAX_EPICS', '200'))
# Lead Times lineage counterpart reads (plan EXEC-stats-lineage-migration, performance gates).
LINEAGE_MAX_COUNTERPARTS = 200
LINEAGE_MAX_PAGES = 6
LINEAGE_COHORT_FIELDS = ('issuetype', 'issuelinks')
PROJECT_TRACK_PHASE_MAX_EPICS = int(os.getenv('PROJECT_TRACK_PHASE_MAX_EPICS', '200'))
PROJECT_TRACK_PHASE_WORKERS = int(os.getenv('PROJECT_TRACK_PHASE_WORKERS', '4'))
PROJECT_TRACK_PHASE_TIMEOUT_SECONDS = float(os.getenv('PROJECT_TRACK_PHASE_TIMEOUT_SECONDS', '10'))
EXCLUDED_CAPACITY_STATS_MAX_SPRINTS = int(os.getenv('EXCLUDED_CAPACITY_STATS_MAX_SPRINTS', '24'))
EXCLUDED_CAPACITY_STATS_MAX_ISSUES = int(os.getenv('EXCLUDED_CAPACITY_STATS_MAX_ISSUES', '2000'))
EXCLUDED_CAPACITY_STATS_MAX_EPICS = int(os.getenv('EXCLUDED_CAPACITY_STATS_MAX_EPICS', '200'))
EXCLUDED_CAPACITY_STATS_SOURCE_CACHE_TTL_SECONDS = int(os.getenv('EXCLUDED_CAPACITY_STATS_SOURCE_CACHE_TTL_SECONDS', '300'))
EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE_TTL_SECONDS = int(os.getenv('EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE_TTL_SECONDS', '3600'))
EXCLUDED_CAPACITY_EPIC_SUMMARY_BATCH_SIZE = int(os.getenv('EXCLUDED_CAPACITY_EPIC_SUMMARY_BATCH_SIZE', '100'))

SCENARIO_CACHE = {'generatedAt': None, 'data': None}
TASKS_CACHE, SPRINTS_PROCESS_CACHE = {}, {}
TASKS_CACHE_TTL_SECONDS = 60 * 5
TASKS_CACHE_SCHEMA_VERSION = 'v5-delivery-owner-avatars'
MISSING_INFO_CACHE = {}
MISSING_INFO_CACHE_TTL_SECONDS = 60 * 5
DEPENDENCIES_CACHE = {}
DEPENDENCIES_CACHE_TTL_SECONDS = 60 * 5
EPIC_COHORT_CACHE = {}
EXCLUDED_CAPACITY_STATS_SOURCE_CACHE = {}
EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE = {}
JIRA_ISSUE_CACHE_GENERATION = 0
EPM_PROJECTS_CACHE = {}
EPM_ISSUES_CACHE = {}
EPM_ROLLUP_CACHE = {}
EPM_PROJECTS_CACHE_TTL_SECONDS = 300
EPM_ISSUES_CACHE_TTL_SECONDS = 300
EPM_ROLLUP_CACHE_TTL_SECONDS = 300
EPM_ROLLUP_QUERY_MAX_RESULTS = 2000
_epm_cache_lock = threading.Lock()
# Single lock for all global caches — kept simple since these are not hot paths.
_cache_lock = threading.RLock()
# Cache settings
SPRINTS_CACHE_FILE = 'sprints_cache.json'
STATS_CACHE_FILE = 'stats_cache.json'
CACHE_EXPIRY_HOURS = 24
GROUPS_CONFIG_VERSION = 2
GROUPS_MAX_TEAMS = 12
PRIORITY_WEIGHT_DEFAULTS = [
    {'priority': 'Blocker', 'weight': 0.4},
    {'priority': 'Critical', 'weight': 0.3},
    {'priority': 'Major', 'weight': 0.2},
    {'priority': 'Minor', 'weight': 0.06},
    {'priority': 'Low', 'weight': 0.03},
    {'priority': 'Trivial', 'weight': 0.01},
]
PRIORITY_WEIGHT_NAME_ALIASES = {
    'highest': 'blocker',
    'high': 'major',
    'medium': 'minor',
    'lowest': 'trivial',
}


SENSITIVE_CALLBACK_QUERY_RE = re.compile(
    r'(/api/auth/atlassian/callback)\?[^ \t\r\n"]+|((?<= )/(?:jira-dashboard\.html)?)\?(?=v=\d)[^ \t\r\n]+'
)


def redact_sensitive_log_text(value):
    if not isinstance(value, str):
        return value
    return SENSITIVE_CALLBACK_QUERY_RE.sub(r'\1\2?[redacted]', value)


class SensitiveLogRedactionFilter(logging.Filter):
    def filter(self, record):
        record.msg = redact_sensitive_log_text(record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(redact_sensitive_log_text(arg) for arg in record.args)
        elif isinstance(record.args, dict):
            record.args = {
                key: redact_sensitive_log_text(value)
                for key, value in record.args.items()
            }
        return True


def _install_sensitive_log_filter(target_logger):
    if any(isinstance(existing, SensitiveLogRedactionFilter) for existing in target_logger.filters):
        return
    target_logger.addFilter(SensitiveLogRedactionFilter())


def configure_logging():
    """Initialize process logging once with a readable default format."""
    class CsvLineFormatter(logging.Formatter):
        """Emit one CSV record per log line: timestamp,level,logger,message."""
        def format(self, record):
            message = record.getMessage()
            if record.exc_info:
                message = f'{message}\n{self.formatException(record.exc_info)}'
            # Keep one CSV record per visible log line.
            lines = str(message).replace('\r', '\\r').split('\n')
            ts = self.formatTime(record, self.datefmt)
            rows = []
            for line in lines:
                buf = io.StringIO()
                writer = csv.writer(buf)
                writer.writerow([ts, record.levelname, record.name, line])
                rows.append(buf.getvalue().rstrip('\r\n'))
            return '\n'.join(rows)

    formatter = CsvLineFormatter(datefmt='%Y-%m-%dT%H:%M:%S')
    root_logger = logging.getLogger()
    _install_sensitive_log_filter(root_logger)
    _install_sensitive_log_filter(logging.getLogger('werkzeug'))
    _install_sensitive_log_filter(logger)
    if not root_logger.handlers:
        logging.basicConfig(
            level=getattr(logging, LOG_LEVEL, logging.INFO),
            handlers=[logging.StreamHandler()]
        )
    else:
        root_logger.setLevel(getattr(logging, LOG_LEVEL, logging.INFO))
    for handler in root_logger.handlers:
        handler.setFormatter(formatter)
    logger.setLevel(getattr(logging, LOG_LEVEL, logging.INFO))
    logging.getLogger('alembic').setLevel(logging.WARNING)


def _format_log_parts(parts):
    if not parts:
        return ''
    return ' '.join(str(part) for part in parts)


def log_debug(*parts):
    message = _format_log_parts(parts)
    if not message:
        return
    logger.debug(message)


def log_info(*parts):
    message = _format_log_parts(parts)
    if not message:
        return
    logger.info(message)


def log_warning(*parts):
    message = _format_log_parts(parts)
    if not message:
        return
    logger.warning(message)


def log_error(*parts):
    message = _format_log_parts(parts)
    if not message:
        return
    logger.error(message)


configure_logging()


UNSAFE_METHODS = {'POST', 'PUT', 'PATCH', 'DELETE'}
OAUTH_DASHBOARD_ENTRY_PATHS = {'/', '/jira-dashboard.html'}
OAUTH_READY_API_PATHS = oauth_ready_api_paths()
OAUTH_SHARED_CONFIG_WRITE_PATHS = shared_config_write_paths()


def is_oauth_ready_api_path(path):
    return policy_is_oauth_ready_api_path(path)


def store_db_oauth_callback_session_metadata(token_data, resource, user_profile):
    require_db_oauth_profile()
    previous_browser_session_id = str(db_oauth_browser_session_data().get('db_browser_session_id') or '').strip()
    with session_scope() as db_session:
        stored = store_oauth_callback_tokens(
            db_session,
            token_data=token_data,
            resource=resource,
            user_profile=user_profile,
            environment_key=APP_ENVIRONMENT_KEY.strip().lower() or 'local',
            configured_jira_url=JIRA_URL or '',
            key_provider=key_provider_from_env(),
            requested_scopes=ATLASSIAN_SCOPES,
        )
        bootstrap_first_tool_admin(
            db_session,
            workspace_id=stored.workspace_id,
            user_id=stored.user_id,
            atlassian_account_id=(user_profile or {}).get('account_id'),
        )
        if stored.invalidate_browser_sessions:
            delete_browser_sessions_for_connection(db_session, stored.connection_id)
        delete_browser_session(db_session, previous_browser_session_id)
        handle = create_browser_session(
            db_session,
            user_id=stored.user_id,
            workspace_id=stored.workspace_id,
            auth_connection_id=stored.connection_id,
        )
        clear_auth_sensitive_caches('oauth_reconnect')
        return {'db_browser_session_id': handle.id}


def current_auth_config():
    return AuthConfig(
        auth_mode=JIRA_AUTH_MODE,
        jira_url=JIRA_URL or '',
        client_id=ATLASSIAN_CLIENT_ID,
        client_secret=ATLASSIAN_CLIENT_SECRET,
        redirect_uri=ATLASSIAN_REDIRECT_URI,
        scopes=ATLASSIAN_SCOPES,
        flask_secret_key=FLASK_SECRET_KEY,
    )


def _db_oauth_browser_session_payload(data):
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH or not database_storage_enabled():
        return {}
    browser_session_id = str((data or {}).get('db_browser_session_id') or '').strip()
    if browser_session_id:
        return {'db_browser_session_id': browser_session_id}
    connection_id = str((data or {}).get('db_auth_connection_id') or '').strip()
    if not connection_id:
        return {}
    payload = {'db_auth_connection_id': connection_id}
    token_version = str((data or {}).get('db_token_version') or '').strip()
    if token_version:
        payload['db_token_version'] = token_version
    return payload


def db_oauth_browser_session_data():
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH or not database_storage_enabled():
        return {}
    stored = session.get('db_oauth_session')
    if isinstance(stored, dict):
        return _db_oauth_browser_session_payload(stored)
    return {}


def strict_db_oauth_browser_session_data():
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH or not database_storage_enabled():
        return {}
    stored = session.get('db_oauth_session')
    if isinstance(stored, dict):
        return _db_oauth_browser_session_payload(stored)
    return {}


def require_db_oauth_profile():
    try:
        validate_supported_runtime_profile(JIRA_AUTH_MODE, os.getenv('CONFIG_STORAGE_BACKEND'))
    except RuntimeProfileError as error:
        raise AuthError(error.code, error.message) from error


def save_oauth_session(data):
    # Retired browser cookies are discarded without reading or mutating their token store.
    session.pop('atlassian_oauth_session_id', None)
    if not data:
        session.pop('db_oauth_session', None)
        return
    require_db_oauth_profile()
    payload = _db_oauth_browser_session_payload(data)
    if not payload:
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    session['db_oauth_session'] = payload


def oauth_session_data():
    return current_jira_session_data(current_request_auth_context())


def jira_session_data():
    return oauth_session_data()


def oauth_session_data_for_auth_context(context):
    return current_jira_session_data(context)


def db_oauth_session_data_for_auth_context(context, *, diagnostic_transport=None, http_post=None):
    require_db_oauth_profile()
    if not is_db_auth_context(context):
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    with session_scope() as db_session:
        try:
            if diagnostic_transport is not None: diagnostic_transport.budget.check('auth')
            legacy_session_data = None
            if not context.browser_session_id and has_request_context():
                legacy_session_data = strict_db_oauth_browser_session_data()
            context = revalidate_db_request_auth_context(
                context, db_session=db_session, legacy_session_data=legacy_session_data,
            )
            if diagnostic_transport is not None: diagnostic_transport.budget.check('auth')
            return db_oauth_session_data(
                db_session,
                context,
                config=current_auth_config(),
                key_provider=key_provider_from_env(),
                http_post=http_post or HTTP_SESSION.post, cooperative_budget=diagnostic_transport.budget if diagnostic_transport else None,
                diagnostic_observer=diagnostic_transport.observer if diagnostic_transport else None,
            )
        except AuthError as error:
            if error.code == 'auth_connection_revoked':
                db_session.commit()
            raise


def current_jira_session_data(context=None, *, diagnostic_transport=None, http_post=None):
    require_db_oauth_profile()
    context = context or current_jira_auth_context()
    if not is_db_auth_context(context):
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    return db_oauth_session_data_for_auth_context(context, diagnostic_transport=diagnostic_transport, http_post=http_post)


def current_request_auth_context():
    require_db_oauth_profile()
    budget = getattr(g, '_planning_request_deadline', None) if has_request_context() else None
    if JIRA_AUTH_MODE == AUTH_MODE_ATLASSIAN_OAUTH and database_storage_enabled():
        db_session_data = db_oauth_browser_session_data()
        if db_session_data:
            context = resolve_db_request_auth_context(
                db_session_data,
                required_scopes=ATLASSIAN_SCOPES,
                configured_jira_url=JIRA_URL,
                **({'budget': budget} if budget is not None else {}),
            )
            if context.browser_session_id:
                return context
            try:
                with ExitStack() as budget_stack, session_scope() as db_session:
                    if budget is not None:
                        budget.bind(db_session, budget_stack)
                    browser_session = create_browser_session(
                        db_session,
                        user_id=context.user_id,
                        workspace_id=context.workspace_id,
                        auth_connection_id=context.auth_connection_id,
                    )
            except OperationalError:
                log_warning('DB browser session upgrade unavailable; retaining validated legacy session.')
                return context
            session['db_oauth_session'] = {'db_browser_session_id': browser_session.id}
            return dataclasses.replace(context, browser_session_id=browser_session.id)
    raise AuthError('auth_required', 'Atlassian authentication is required.')


def oauth_auth_required_payload():
    return {
        'error': 'auth_required',
        'message': 'Your Jira sign-in expired. Sign in again to continue.',
        'loginUrl': '/login?reason=session_expired',
    }, 401


def csrf_request_auth_context():
    return scenario_draft_request_auth_context()


def scenario_draft_request_auth_context():
    budget = getattr(g, '_planning_request_deadline', None) if has_request_context() else None
    if JIRA_AUTH_MODE == AUTH_MODE_ATLASSIAN_OAUTH and database_storage_enabled():
        db_session_data = strict_db_oauth_browser_session_data()
        if not db_session_data:
            raise AuthError('auth_required', 'Atlassian authentication is required.')
        return resolve_db_request_auth_context(
            db_session_data,
            required_scopes=ATLASSIAN_SCOPES,
            configured_jira_url=JIRA_URL,
            **({'budget': budget} if budget is not None else {}),
        )
    return current_request_auth_context()


def current_jira_auth_context(context=None):
    if context is not None:
        return context
    if JIRA_AUTH_MODE == AUTH_MODE_ATLASSIAN_OAUTH and not has_request_context():
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    return current_request_auth_context()


def current_oauth_session_callbacks(context=None, *, diagnostic_transport=None, http_post=None):
    require_db_oauth_profile()
    context = context or current_jira_auth_context()
    if not is_db_auth_context(context):
        raise AuthError('auth_required', 'Atlassian authentication is required.')
    return {
        'save_session': lambda data: None,
        'reload_session': lambda: current_jira_session_data(context, diagnostic_transport=diagnostic_transport, http_post=http_post),
        'refresh_lock': nullcontext(),
    }


def current_jira_get(path, *, params=None, timeout=30, context=None, diagnostic_transport=None, accept=None):
    my_team = my_team_transport()  # the My Team binding owns its session, refresh POST and retry policy
    if diagnostic_transport is None and not my_team: diagnostic_transport = __import__('backend.services.eng_board_measurement_runtime', fromlist=['current_diagnostic_transport']).current_diagnostic_transport()
    refresh_post = my_team.get('refresh_http_post')
    explicit_context = context is not None
    auth_context = current_jira_auth_context(context)
    session_context = auth_context if explicit_context or is_db_auth_context(auth_context) else None
    session_data = current_jira_session_data(session_context, diagnostic_transport=diagnostic_transport, http_post=refresh_post)
    session_callbacks = current_oauth_session_callbacks(session_context, diagnostic_transport=diagnostic_transport, http_post=refresh_post)

    def request_get(url, **kwargs):
        if diagnostic_transport is not None:
            kind = 'search' if str(path).endswith('/search/jql') else 'catalog'
            return _jira_client.resilient_jira_get(url, session=HTTP_SESSION, diagnostic_kind=kind, **diagnostic_transport.resilient_kwargs(), **kwargs)
        binding = {key: value for key, value in my_team.items() if key != 'refresh_http_post'}
        return resilient_jira_get(url, **{'session': HTTP_SESSION, 'breaker': JIRA_SEARCH_CIRCUIT_BREAKER, **epic_refresh_transport(), **binding}, **kwargs)

    return jira_get(
        current_auth_config(),
        auth_context,
        session_data,
        path,
        http_get=request_get,
        params=params,
        timeout=timeout, accept=accept, **({'refresh_http_post': refresh_post} if refresh_post else {}),
        cooperative_budget=diagnostic_transport.budget if diagnostic_transport else None, diagnostic_observer=diagnostic_transport.observer if diagnostic_transport else None,
        **session_callbacks,
    )


def current_jira_search(payload, *, context=None, timeout=30, diagnostic_transport=None):
    return current_jira_get('/rest/api/3/search/jql', params=_jira_client.build_jira_search_params(payload),
                            timeout=timeout, context=context, diagnostic_transport=diagnostic_transport)


def current_jira_request(method, path, *, json_body=None, params=None, timeout=30, context=None, transport=None):
    explicit_context = context is not None
    auth_context = current_jira_auth_context(context)
    session_context = auth_context if explicit_context or is_db_auth_context(auth_context) else None
    refresh = {'http_post': transport.post} if transport is not None else {}
    session_data = current_jira_session_data(session_context, **refresh)
    session_callbacks = current_oauth_session_callbacks(session_context, **refresh)
    kwargs = {'timeout': timeout}
    if transport is not None:
        kwargs['refresh_http_post'] = transport.post
    if json_body is not None:
        kwargs['json'] = json_body
    if params is not None:
        kwargs['params'] = params
    return jira_request(
        current_auth_config(),
        auth_context,
        session_data,
        method,
        path,
        (transport if transport is not None else HTTP_SESSION).request,
        **kwargs,
        **session_callbacks,
    )


def _cache_policy_context(context=None):
    if context is not None:
        return context
    if has_request_context():
        memo = g.get('epm_guard_context')
        return memo if memo is not None else current_request_auth_context()
    return None


def memoize_epm_guard_context():
    """EPM blueprint before_request: keep the guard's context and build the one Home snapshot."""
    g.epm_guard_context = current_request_auth_context()
    resolve_epm_home_read_auth()


def epm_view_enabled_for_context(context):
    """The owner's private Enable EPM view flag; false without a DB OAuth context and DB config storage."""
    if context is None or not is_db_auth_context(context) or not config_storage_db_enabled():
        return False
    return build_db_config_repository().load_user_epm_view_enabled(context) is True


def resolve_epm_home_read_auth(context=None):
    """The request's single Home read snapshot (memoized on `g`; workers get the captured object)."""
    in_request = has_request_context()
    memo = g.get('epm_home_read_auth') if in_request else None
    if memo is not None and (
        context is None
        or (memo.context.auth_connection_id, memo.context.user_id) == (context.auth_connection_id, context.user_id)
    ):
        return memo
    auth_context = context if context is not None else _cache_policy_context()
    snapshot = epm_home.HomeReadAuth(
        epm_home.select_epm_home_read_profile(auth_context, view_enabled=epm_view_enabled_for_context(auth_context)),
        auth_context,
        revalidate=lambda captured: revalidate_db_request_auth_context(captured, required_scopes=ATLASSIAN_SCOPES),
        load_session=db_oauth_session_data_for_auth_context,
    )
    if in_request and context is None:
        g.epm_home_read_auth = snapshot
    return snapshot


def auth_error_response(error, status=401):
    payload = {'error': error.code, 'message': error.message}
    recovery_url = auth_recovery_url(error.code)
    if recovery_url:
        payload['recoveryUrl'] = recovery_url
    if error.code == 'auth_required':
        payload['loginUrl'] = '/login?reason=session_expired'
    return jsonify(payload), status


def admin_required_payload():
    return {
        'error': 'admin_required',
        'message': 'Admin access is required for this configuration change.',
        'recoveryUrl': '/auth/admin-required',
    }, 403


def auth_recovery_url(error_code):
    return {
        'account_disabled': '/auth/account-disabled',
        'auth_connection_revoked': '/auth/reconnect',
        'auth_connection_stale': '/auth/reconnect',
        'missing_oauth_scope': '/login?reason=missing_scope',
        'missing_project_access': '/auth/missing-project-access',
    }.get(error_code)


def validate_local_token_store_allowed():
    # Legacy settings stay inert only in the accepted local/dev loopback profile.
    require_db_oauth_profile()
    if _env_flag('OAUTH_LOCAL_TOKEN_STORE_ALLOWED'):
        environment = str(os.getenv('APP_ENVIRONMENT_KEY', APP_ENVIRONMENT_KEY) or 'local').strip().lower()
        host = default_bind_host() or '127.0.0.1'
        if environment not in {'local', 'dev'} or host not in {'127.0.0.1', 'localhost', '::1'}:
            raise AuthError('local_token_store_not_allowed', 'DB/OAuth hosted mode must not enable local token storage.')


def validate_startup_auth_config():
    require_db_oauth_profile()
    validate_auth_config(current_auth_config())
    validate_local_token_store_allowed()
    try:
        validate_analytics_startup_config()
    except AnalyticsConfigError as error:
        raise AuthError('analytics_config_invalid', error.public_message)
    try:
        validate_config_storage_startup()
    except ConfigStorageError as error:
        raise AuthError('config_storage_invalid', str(error))
    try:
        provider = key_provider_from_env()
        probe_key = bytes(range(32))
        wrapped = provider.wrap_key(probe_key, b'startup-validation')
        if provider.unwrap_key(wrapped, b'startup-validation') != probe_key:
            raise KeyProviderConfigurationError('Token encryption key probe failed.')
    except KeyProviderConfigurationError:
        raise AuthError('token_encryption_invalid', 'Token encryption configuration is invalid.') from None
    root = Path(__file__).resolve().parent
    for problem in (frontend_build_missing(root), frontend_build_stale(root)):
        if problem:
            log_warning(problem)


def _env_flag(name):
    return os.getenv(name, '').strip().lower() in {'1', 'true', 'yes'}


def default_bind_host():
    """Return the default Flask bind host for local execution."""
    return os.getenv('APP_BIND_HOST', '127.0.0.1').strip() or '127.0.0.1'


def validate_network_bind(host):
    """Validate and return the requested bind host, or raise AuthError with a stable code."""
    require_db_oauth_profile()
    bind_host = (host or '').strip() or '127.0.0.1'
    if bind_host in {'127.0.0.1', 'localhost', '::1'}:
        return bind_host

    if not _env_flag('ALLOW_NETWORK_BIND'):
        raise AuthError(
            'network_bind_not_allowed',
            'Network bind requires ALLOW_NETWORK_BIND=true.',
        )

    if JIRA_AUTH_MODE == AUTH_MODE_ATLASSIAN_OAUTH:
        if not _env_flag('SESSION_COOKIE_SECURE'):
            raise AuthError(
                'secure_cookie_required',
                'OAuth network bind requires SESSION_COOKIE_SECURE=true.',
            )
        allowed_origins = [origin.strip() for origin in os.getenv('APP_ALLOWED_ORIGINS', '').split(',') if origin.strip()]
        if not allowed_origins or '*' in allowed_origins:
            raise AuthError(
                'allowed_origins_required',
                'OAuth network bind requires explicit APP_ALLOWED_ORIGINS without *.',
            )
        if not os.getenv('FLASK_SECRET_KEY', '').strip():
            raise AuthError(
                'flask_secret_required',
                'OAuth network bind requires FLASK_SECRET_KEY.',
            )
        if _env_flag('OAUTH_LOCAL_TOKEN_STORE_ALLOWED'):
            raise AuthError(
                'local_token_store_network_bind_not_allowed',
                'Local OAuth token storage cannot be used with network bind.',
            )
    return bind_host


def dev_diagnostics_allowed():
    return (
        os.getenv('APP_ENVIRONMENT_KEY', APP_ENVIRONMENT_KEY).strip().lower() in {'local', 'dev'}
        and _env_flag('ALLOW_DEV_DIAGNOSTIC_ENDPOINTS')
        and (request.remote_addr or '').strip().lower() in {'127.0.0.1', '::1', 'localhost'}
    )


@app.before_request
def redirect_unauthenticated_oauth_dashboard_entry():
    if JIRA_AUTH_MODE != AUTH_MODE_ATLASSIAN_OAUTH:
        return None
    if request.path not in OAUTH_DASHBOARD_ENTRY_PATHS:
        return None
    if database_storage_enabled() and db_oauth_browser_session_data():
        try:
            current_request_auth_context()
            clear_share_view_stash(session)
            return None
        except AuthError:
            pass
    stash_share_view_query(request, session)
    return redirect('/login?reason=session_expired' if session.get('db_oauth_session') else '/login')


def utc_now_iso(timespec=None):
    now = datetime.now(timezone.utc)
    value = now.isoformat(timespec=timespec) if timespec else now.isoformat()
    return value.replace('+00:00', 'Z')


RETRYABLE_JIRA_STATUS_CODES = _jira_client.RETRYABLE_JIRA_STATUS_CODES
SyntheticJiraResponse = _jira_client.SyntheticJiraResponse
JiraCircuitBreaker = _jira_client.JiraCircuitBreaker


JIRA_SEARCH_CIRCUIT_BREAKER = JiraCircuitBreaker(
    failure_threshold=JIRA_CIRCUIT_FAILURE_THRESHOLD,
    open_seconds=JIRA_CIRCUIT_OPEN_SECONDS
)


def _build_jira_unavailable_response(message, attempts=0, elapsed_seconds=0.0, upstream_status=None, circuit=None):
    return _jira_client._build_jira_unavailable_response(
        message,
        attempts=attempts,
        elapsed_seconds=elapsed_seconds,
        upstream_status=upstream_status,
        circuit=circuit,
        response_cls=SyntheticJiraResponse
    )


def resilient_jira_get(url, *, params=None, headers=None, timeout=30, connect_timeout=None,
                       session=None, breaker=None,
                       now_fn=None, sleep_fn=None, rand_fn=None,
                       max_attempts=None, max_elapsed_seconds=None,
                       base_delay_seconds=None, max_delay_seconds=None, retryable_status_codes=None):
    """GET with bounded retries + circuit breaker for Jira upstream calls."""
    return _jira_client.resilient_jira_get(
        url,
        params=params,
        headers=headers,
        timeout=timeout,
        connect_timeout=JIRA_HTTP_CONNECT_TIMEOUT_SECONDS if connect_timeout is None else connect_timeout,
        session=session or HTTP_SESSION,
        breaker=breaker or JIRA_SEARCH_CIRCUIT_BREAKER,
        now_fn=now_fn,
        sleep_fn=sleep_fn,
        rand_fn=rand_fn,
        max_attempts=JIRA_RETRY_MAX_ATTEMPTS if max_attempts is None else max_attempts,
        max_elapsed_seconds=JIRA_RETRY_MAX_ELAPSED_SECONDS if max_elapsed_seconds is None else max_elapsed_seconds,
        base_delay_seconds=JIRA_RETRY_BASE_DELAY_SECONDS if base_delay_seconds is None else base_delay_seconds,
        max_delay_seconds=JIRA_RETRY_MAX_DELAY_SECONDS if max_delay_seconds is None else max_delay_seconds,
        log_debug_fn=log_debug,
        log_info_fn=log_info,
        log_warning_fn=log_warning,
        log_error_fn=log_error,
        unavailable_response_fn=_build_jira_unavailable_response,
        retryable_status_codes=RETRYABLE_JIRA_STATUS_CODES if retryable_status_codes is None else retryable_status_codes
    )

def parse_args(argv=None):
    """Parse CLI arguments to optionally override environment variables."""
    argv = list(sys.argv[1:] if argv is None else argv)
    retired = {'--jira_email', '--jira_token'}
    # Reject exact and abbreviated credential flags before argparse can echo values.
    explicit = [arg for arg in argv if arg.startswith('--') and any(flag.startswith(arg.split('=', 1)[0]) for flag in retired)]
    try:
        validate_supported_runtime_profile(explicit_legacy_cli_options=explicit)
    except RuntimeProfileError as error:
        raise AuthError(error.code, error.message) from error
    parser = argparse.ArgumentParser(description='Jira proxy server')
    parser.add_argument('--server_port', type=int, help='Port to run the server on (defaults to 5050 or SERVER_PORT env)')
    parser.add_argument('--jira_url', help='Base Jira URL, e.g. https://your-domain.atlassian.net (overrides JIRA_URL env)')
    parser.add_argument('--jira_query', help='JQL query to use for fetching issues (overrides JQL_QUERY env)')
    return parser.parse_args(argv)


def add_clause_to_jql(jql: str, clause: str) -> str:
    """Append a clause using the shared task-discovery insertion semantics."""
    return _planning_scope.append_discovery_clause(jql, clause)


def parse_iso_date(value):
    if not value:
        return None
    try:
        return datetime.strptime(value, '%Y-%m-%d').date()
    except Exception:
        return None


def resolve_sprint_label(sprint_value, cache_enabled=None):
    if sprint_value is None:
        return None
    sprint_str = str(sprint_value).strip()
    if not sprint_str:
        return None
    if sprint_str.isdigit():
        if cache_enabled is None:
            cache_enabled = jira_home_process_cache_enabled(_cache_policy_context())
        if cache_enabled:
            cache = load_sprints_cache() or {}
            for sprint in cache.get('sprints', []) or []:
                if str(sprint.get('id')) == sprint_str:
                    return sprint.get('name') or sprint_str
    return sprint_str


def quarter_dates_from_label(label):
    if not label:
        return None, None
    match = re.match(r'^(\d{4})Q([1-4])$', str(label).strip(), re.IGNORECASE)
    if not match:
        return None, None
    year = int(match.group(1))
    quarter = int(match.group(2))
    if quarter == 1:
        return date(year, 1, 1), date(year, 3, 31)
    if quarter == 2:
        return date(year, 4, 1), date(year, 6, 30)
    if quarter == 3:
        return date(year, 7, 1), date(year, 9, 30)
    return date(year, 10, 1), date(year, 12, 31)


def month_dates_from_iso(label):
    if not label:
        return None, None
    match = re.match(r'^(\d{4})-(\d{2})$', str(label).strip())
    if not match:
        return None, None
    year = int(match.group(1))
    month = int(match.group(2))
    if month < 1 or month > 12:
        return None, None
    if month == 12:
        next_month = date(year + 1, 1, 1)
    else:
        next_month = date(year, month + 1, 1)
    end = next_month - timedelta(days=1)
    return date(year, month, 1), end


def generate_period_labels(start_quarter, end_quarter, group_by):
    start_date, _ = quarter_dates_from_label(start_quarter)
    _, end_date = quarter_dates_from_label(end_quarter)
    if not start_date or not end_date:
        return []

    labels = []
    current = start_date
    if group_by == 'month':
        while current <= end_date:
            labels.append(f'{current.year}-{current.month:02d}')
            if current.month == 12:
                current = date(current.year + 1, 1, 1)
            else:
                current = date(current.year, current.month + 1, 1)
        return labels

    while current <= end_date:
        quarter = ((current.month - 1) // 3) + 1
        labels.append(f'{current.year}Q{quarter}')
        month = current.month + 3
        year = current.year
        if month > 12:
            month -= 12
            year += 1
        current = date(year, month, 1)
    return labels


def assign_to_period(day_value, group_by):
    if not isinstance(day_value, date):
        return None
    if group_by == 'month':
        return f'{day_value.year}-{day_value.month:02d}'
    quarter = ((day_value.month - 1) // 3) + 1
    return f'{day_value.year}Q{quarter}'


def compute_elapsed_period_index(created_day, terminal_day, group_by):
    if not isinstance(created_day, date) or not isinstance(terminal_day, date):
        return None
    if group_by == 'month':
        return max(0, (terminal_day.year - created_day.year) * 12 + (terminal_day.month - created_day.month))
    created_quarter = ((created_day.month - 1) // 3) + 1
    terminal_quarter = ((terminal_day.month - 1) // 3) + 1
    return max(0, (terminal_day.year - created_day.year) * 4 + (terminal_quarter - created_quarter))


def normalize_epic_status(status_name):
    normalized = str(status_name or '').strip().lower()
    if normalized == 'done':
        return 'Done'
    if normalized == 'killed':
        return 'Killed'
    if normalized == 'incomplete':
        return 'Incomplete'
    if normalized == 'postponed':
        return 'Postponed'
    return 'open'


def is_terminal_epic_status(status_name):
    return normalize_epic_status(status_name) in ('Done', 'Killed', 'Incomplete', 'Postponed')


def resolve_terminal_date_from_history(histories, terminal_status):
    target = normalize_epic_status(terminal_status).lower()
    if target == 'open':
        return None
    for history in sorted(histories or [], key=lambda item: item.get('created') or ''):
        event_dt = parse_jira_datetime(history.get('created'))
        if not event_dt:
            continue
        for item in history.get('items') or []:
            field_name = str(item.get('field') or '').strip().lower()
            if field_name != 'status':
                continue
            to_status = normalize_epic_status(item.get('toString')).lower()
            if to_status == target:
                return event_dt.date()
    return None


PROJECT_TRACK_NULL_LABEL = 'No track'


def _track_state_label(value):
    label = str(value or '').strip()
    return label if label else PROJECT_TRACK_NULL_LABEL


def parse_track_transitions(histories, track_field_id):
    """Extract Project Track value changes from a Jira changelog, ascending by time.

    Matches changelog items by ``fieldId == track_field_id`` OR by display name
    ``field == 'project track'`` (the ``is_team_history_item`` dual-check pattern), so a
    status change that happens to land on a track-like value is ignored. Blank
    from/to strings are normalized to ``None``. Returns a list of
    ``{'date', 'from', 'to'}`` dicts.
    """
    target_field_id = str(track_field_id or '').strip()
    transitions = []
    for history in sorted(histories or [], key=lambda item: item.get('created') or ''):
        event_dt = parse_jira_datetime(history.get('created'))
        if not event_dt:
            continue
        for item in history.get('items') or []:
            field_id = str((item or {}).get('fieldId') or '').strip()
            field_name = str((item or {}).get('field') or '').strip().lower()
            if not (target_field_id and field_id == target_field_id) and field_name != 'project track':
                continue
            transitions.append({
                'date': history.get('created'),
                'from': str(item.get('fromString') or '').strip() or None,
                'to': str(item.get('toString') or '').strip() or None,
            })
    return transitions


def compute_track_phase_durations(created_iso, current_value, transitions, now):
    """Return days spent in each Project Track state for one epic.

    The epic starts at ``created`` with the value the first transition moved away
    from (or ``current_value`` when there are no transitions). Each transition's
    ``to`` becomes the new state; the final state runs until ``now``. Negative or
    out-of-order spans are clamped to zero. Null/blank values bucket under
    ``No track``.
    """
    durations = {}
    start_dt = parse_jira_datetime(created_iso)
    if not start_dt or not now:
        return durations

    ordered = [t for t in (transitions or []) if parse_jira_datetime(t.get('date'))]
    ordered.sort(key=lambda t: parse_jira_datetime(t.get('date')))

    if ordered:
        current_state = ordered[0].get('from')
    else:
        current_state = current_value

    segment_start = start_dt
    for transition in ordered:
        transition_dt = parse_jira_datetime(transition.get('date'))
        days = max(0.0, (transition_dt - segment_start).total_seconds() / 86400.0)
        label = _track_state_label(current_state)
        durations[label] = durations.get(label, 0.0) + days
        current_state = transition.get('to')
        segment_start = transition_dt

    final_days = max(0.0, (now - segment_start).total_seconds() / 86400.0)
    final_label = _track_state_label(current_state)
    durations[final_label] = durations.get(final_label, 0.0) + final_days
    return durations


def resolve_epic_cohort_range(start_quarter, end_quarter, reference_date=None):
    try:
        start_date, _ = quarter_dates_from_label(start_quarter)
        _, requested_end = quarter_dates_from_label(end_quarter)
    except (TypeError, ValueError):
        start_date, requested_end = None, None
    if not start_date or not requested_end:
        raise PublicValueError('startQuarter and endQuarter must use YYYYQ[1-4]')
    if start_date > requested_end:
        raise PublicValueError('startQuarter cannot be after endQuarter')

    today = reference_date or date.today()
    current_quarter = ((today.month - 1) // 3) + 1
    _, current_quarter_end = quarter_dates_from_label(f'{today.year}Q{current_quarter}')
    if requested_end > current_quarter_end:
        raise PublicValueError('endQuarter cannot be after the current quarter')
    return start_date, min(requested_end, today)


EPIC_COHORT_MODES = ('created', 'closed', 'last_n')


def parse_epic_cohort_request(payload, reference_date=None):
    """Validate an epic-cohort request body; raises PublicValueError with the client-facing message.

    An absent ``mode`` is ``created``. ``closed`` keeps the requested quarter end (a terminal date is never
    in the future, and the cap would hide the newest closes for part of the day); ``last_n`` takes no quarters.
    """
    mode = payload['mode'] if 'mode' in payload else 'created'
    if not isinstance(mode, str) or mode not in EPIC_COHORT_MODES:
        raise PublicValueError('mode must be created, closed or last_n')
    if mode == 'last_n':
        if payload.get('startQuarter') is not None or payload.get('endQuarter') is not None:
            raise PublicValueError('last_n does not take startQuarter or endQuarter')
        return {'mode': mode, 'startQuarter': '', 'endQuarter': '', 'startDate': None, 'endDate': None}
    start_quarter = str(payload.get('startQuarter') or '').strip()
    end_quarter = str(payload.get('endQuarter') or '').strip()
    if not start_quarter or not end_quarter:
        raise PublicValueError('startQuarter and endQuarter are required')
    start_date, end_date = resolve_epic_cohort_range(start_quarter, end_quarter, reference_date)
    if mode == 'closed':
        end_date = quarter_dates_from_label(end_quarter)[1]
    return {'mode': mode, 'startQuarter': start_quarter, 'endQuarter': end_quarter,
            'startDate': start_date, 'endDate': end_date}


def work_configuration_cache_segment(configuration):
    """Cache-key segment for one request's work configuration (id, revision, digest).

    Accepts a ``WorkConfigurationContext`` or its ``to_dict`` shape.  ``None`` (the
    unpromoted/flat path) adds nothing, so existing keys stay byte-identical.
    """
    if configuration is None:
        return ''
    if isinstance(configuration, (list, tuple)):
        # Ordered per-era list (mixed-era ranges): one segment per configuration run, order preserved.
        return '|'.join(work_configuration_cache_segment(item) for item in configuration if item is not None)
    data = configuration.to_dict() if hasattr(configuration, 'to_dict') else configuration
    return 'cfg:{}:{}:{}'.format(
        data.get('configurationId') or data.get('id') or '',
        data.get('revision', ''),
        data.get('digest', ''),
    )


def build_work_cache_key(context, configuration, *parts):
    """Auth-partitioned process cache key carrying the configuration identity."""
    segment = work_configuration_cache_segment(configuration)
    return build_jira_home_process_cache_key(context, *parts, *((segment,) if segment else ()))


def _build_epic_cohort_cache_key(start_quarter, end_quarter, team_ids, projects, components=None, ad_hoc_epics=None, mode='created', configuration=None):
    normalized_teams = ','.join(normalize_team_ids(team_ids or []))
    normalized_projects = ','.join(sorted(str(project or '').strip() for project in (projects or []) if str(project or '').strip()))
    normalized_components = ','.join(
        sorted(
            str(component or '').strip()
            for component in (components or [])
            if str(component or '').strip()
        )
    )
    normalized_ad_hoc = ','.join(sorted(normalize_epic_keys(ad_hoc_epics or [])))
    key = (
        f'{str(start_quarter or "").strip().upper()}'
        f'::{str(end_quarter or "").strip().upper()}'
        f'::{normalized_teams or "all"}'
        f'::{normalized_projects or "none"}'
        f'::{normalized_components or "no-components"}'
        f'::{normalized_ad_hoc or "no-adhoc"}'
    )
    segment = work_configuration_cache_segment(configuration)
    if segment:
        key = f'{key}::{segment}'
    return key if mode == 'created' else f'{mode}::{key}'


TEAM_FIELD_CACHE = None
PARENT_NAME_FIELD_CACHE = None
EPIC_LINK_FIELD_CACHE = None
# Per OAuth partition: {'fieldId': id or None, 'timestamp': t}; the lane reads it on every request.
EPIC_LINK_FIELD_PARTITION_CACHE = {}
EPIC_LINK_FIELD_READS = {}  # partition key -> Event while that partition's Jira read is in flight
EPIC_LINK_FIELD_CACHE_TTL_SECONDS = 60 * 60
_EPIC_LINK_READ_FAILED = object()
CAPACITY_FIELD_CACHE = None


def resolve_team_field_id(headers, context=None):
    """Resolve the Jira custom field ID for Team[Team]."""
    global TEAM_FIELD_CACHE
    cache_enabled = jira_home_process_cache_enabled(_cache_policy_context(context))
    with _cache_lock:
        if cache_enabled and TEAM_FIELD_CACHE:
            return TEAM_FIELD_CACHE
        # Check dashboard config first
        configured = get_team_field_id()
        if configured:
            if cache_enabled:
                TEAM_FIELD_CACHE = configured
                return TEAM_FIELD_CACHE
            return configured

        try:
            response = current_jira_get('/rest/api/3/field', timeout=20, context=context)
            if response.status_code != 200:
                return None

            fields = response.json() or []
            for field in fields:
                name = str(field.get('name', '')).strip().lower()
                if name == 'team[team]':
                    field_id = field.get('id')
                    if cache_enabled:
                        TEAM_FIELD_CACHE = field_id
                        return TEAM_FIELD_CACHE
                    return field_id
        except Exception:
            return None

        return None


def _remember_epic_link_field_id(cache_enabled, partition_key, generation, field_id):
    global EPIC_LINK_FIELD_CACHE
    with _cache_lock:
        if cache_enabled and field_id:
            EPIC_LINK_FIELD_CACHE = field_id
        # A retirement during the Jira read bumps the generation; its answer is not kept.
        if partition_key is not None and generation == JIRA_ISSUE_CACHE_GENERATION:
            EPIC_LINK_FIELD_PARTITION_CACHE[partition_key] = {'fieldId': field_id, 'timestamp': time.time()}
    return field_id


def _cached_epic_link_field(partition_key):
    """``(hit, field id)`` from the partition cache; call with ``_cache_lock`` held."""
    cached = EPIC_LINK_FIELD_PARTITION_CACHE.get(partition_key) if partition_key is not None else None
    if cached is not None and time.time() - cached['timestamp'] < EPIC_LINK_FIELD_CACHE_TTL_SECONDS:
        return True, cached['fieldId']
    return False, None


def _read_epic_link_field_id(context, strict):
    try:
        response = current_jira_get('/rest/api/3/field', timeout=20, context=context)
        if strict:
            epm_jira_strict.raise_for_jira_status(response)
        elif response.status_code != 200:
            return _EPIC_LINK_READ_FAILED
        return next((field.get('id') for field in response.json() or []
                     if str(field.get('name', '')).strip().lower() == 'epic link'), None)
    except (AuthError, epm_jira_strict.JiraReadError):
        if strict:
            raise
        return _EPIC_LINK_READ_FAILED
    except Exception:
        if strict:
            raise epm_jira_strict.JiraReadError(epm_jira_strict.JIRA_READ_FAILED) from None
        return _EPIC_LINK_READ_FAILED


def resolve_epic_link_field_id(headers, names_map=None, context=None, strict=False):
    """Resolve the Jira custom field ID for Epic Link; `strict` (EPM OAuth) raises typed failures instead of None.

    An OAuth partition keeps the answer, including "no Epic Link field", for an hour; a failed read is not kept.
    A caller that finds the partition's read already in flight waits for it; one waiter retries a failed read.
    """
    policy_context = _cache_policy_context(context)
    cache_enabled = jira_home_process_cache_enabled(policy_context)
    partition_key = (build_jira_home_process_cache_key(policy_context, 'epic-link-field')
                     if jira_home_partitioned_process_cache_enabled(policy_context) else None)
    with _cache_lock:
        if cache_enabled and EPIC_LINK_FIELD_CACHE:
            return EPIC_LINK_FIELD_CACHE
        hit, field_id = _cached_epic_link_field(partition_key)
        if hit:
            return field_id
        generation = JIRA_ISSUE_CACHE_GENERATION

    for field_id, field_name in (names_map or {}).items():
        if str(field_name).strip().lower() == 'epic link':
            return _remember_epic_link_field_id(cache_enabled, partition_key, generation, field_id)

    # Check the cache again where the read is registered, so a read that finished meanwhile is reused; after a
    # failed read one waiter registers the retry and the others wait for it. A read stuck past 25 s is bypassed.
    own_read = None
    while partition_key is not None:
        with _cache_lock:
            hit, field_id = _cached_epic_link_field(partition_key)
            if hit:
                return field_id
            generation = JIRA_ISSUE_CACHE_GENERATION
            pending = EPIC_LINK_FIELD_READS.get(partition_key)
            if pending is None:
                own_read = EPIC_LINK_FIELD_READS[partition_key] = threading.Event()
                break
        if not pending.wait(25):
            break
    try:
        field_id = _read_epic_link_field_id(context, strict)
        if field_id is _EPIC_LINK_READ_FAILED:
            return None
        return _remember_epic_link_field_id(cache_enabled, partition_key, generation, field_id)
    finally:
        if own_read is not None:
            with _cache_lock:
                EPIC_LINK_FIELD_READS.pop(partition_key, None)
            own_read.set()


def resolve_capacity_field_id(headers, context=None, *, capacity_config):
    """Resolve the Jira custom field ID for Team capacity."""
    global CAPACITY_FIELD_CACHE
    cap = capacity_config or {}
    configured_field_id = str(cap.get('fieldId') or '').strip()
    if configured_field_id:
        return configured_field_id

    cache_enabled = jira_home_process_cache_enabled(_cache_policy_context(context))
    with _cache_lock:
        if cache_enabled and CAPACITY_FIELD_CACHE:
            return CAPACITY_FIELD_CACHE
        field_name = str(cap.get('fieldName') or '').strip()
        if not field_name:
            return None

        try:
            response = current_jira_get('/rest/api/3/field', timeout=20, context=context)
            if response.status_code != 200:
                return None

            fields = response.json() or []
            target = field_name.strip().lower()
            for field in fields:
                name = str(field.get('name', '')).strip().lower()
                if name == target:
                    field_id = field.get('id')
                    if cache_enabled:
                        CAPACITY_FIELD_CACHE = field_id
                        return CAPACITY_FIELD_CACHE
                    return field_id
        except Exception:
            return None

        return None


def extract_team_name(value):
    """Extract a readable team name from Jira Team field values."""
    if value is None:
        return None
    if isinstance(value, list):
        names = [extract_team_name(item) for item in value]
        names = [name for name in names if name]
        return ', '.join(names) if names else None
    if isinstance(value, dict):
        for key in ('name', 'title', 'value', 'displayName', 'teamName'):
            if value.get(key):
                return value.get(key)
        return value.get('id')
    return str(value)
def jira_person_avatar_url(value):
    """Allowlisted 32x32 avatar URL of a Jira user object, or None (generated initials and foreign hosts included)."""
    avatar_urls = value.get('avatarUrls') if isinstance(value, dict) else None
    return sanitize_avatar_url(avatar_urls.get('32x32')) if isinstance(avatar_urls, dict) else None
def shape_jira_person(value, avatar=False):
    if not isinstance(value, dict):
        return None
    person = {'accountId': value.get('accountId'), 'displayName': value.get('displayName')}
    avatar_url = jira_person_avatar_url(value) if avatar else None
    if avatar_url:
        person['avatarUrl'] = avatar_url
    return person
def extract_team_ids(value):
    """Extract Team[Team] ids from Jira Team field values."""
    if value is None:
        return []
    if isinstance(value, list):
        ids = []
        for item in value:
            ids.extend(extract_team_ids(item))
        return [team_id for team_id in ids if team_id]
    if isinstance(value, dict):
        team_id = value.get('id') or value.get('teamId')
        return [team_id] if team_id else []
    return []


def normalize_team_value(value):
    """Normalize Team field values to human-readable names."""
    if isinstance(value, list):
        return [normalize_team_value(item) for item in value if item]
    if isinstance(value, dict):
        return value.get('name') or value.get('value') or value.get('displayName') or value.get('teamName') or value.get('title') or value.get('id')
    return value


def normalize_capacity_team_name(team_name):
    """Strip prefixes to match capacity team labels."""
    return _capacity_service.normalize_capacity_team_name(team_name)


def build_team_value(raw_team):
    """Build a consistent team payload with id/name when possible."""
    if isinstance(raw_team, dict):
        return {
            'id': raw_team.get('id') or raw_team.get('teamId'),
            'name': raw_team.get('name') or raw_team.get('title') or raw_team.get('value') or raw_team.get('displayName')
        }
    return raw_team


def jira_search_request(payload, *, context=None, timeout=None):
    """Call Jira search endpoint through the active request auth boundary; context and timeout pass only when given."""
    options = {name: value for name, value in (('context', context), ('timeout', timeout)) if value is not None}
    return current_jira_search(payload, **options)


def fetch_teams_from_jira_api():
    """Fetch teams directly from Jira Teams REST API (team registry, not issues).

    This catches teams that may not have any issues in PRODUCT/TECH projects.
    Uses /rest/teams/1.0/teams/find which is the same API the Jira team picker uses.
    """
    teams = {}
    try:
        start_at = 0
        max_results = 200
        while True:
            response = current_jira_get(
                '/rest/teams/1.0/teams/find',
                params={'query': '', 'maxResults': max_results, 'startAt': start_at},
                timeout=30
            )
            if response.status_code != 200:
                log_warning(f'[teams-api] Teams API returned {response.status_code}, falling back to issue scan only')
                break
            data = response.json()
            team_list = data if isinstance(data, list) else data.get('teams', [])
            if not team_list:
                break
            for t in team_list:
                tid = t.get('id') or t.get('teamId')
                tname = t.get('title') or t.get('name') or t.get('displayName')
                if tid and tname:
                    teams[str(tid)] = {'id': str(tid), 'name': tname}
            # If we got fewer than max, we've fetched everything
            if len(team_list) < max_results:
                break
            start_at += max_results
        if teams:
            log_info(f'[teams-api] Fetched {len(teams)} teams from Jira Teams API')
    except Exception as e:
        log_warning(f'[teams-api] Teams API unavailable ({e}), using issue scan only')
    return teams


def build_capacity_jql(sprint_name, team_names=None, *, capacity_project):
    return _capacity_service.build_capacity_jql(
        sprint_name,
        team_names,
        capacity_project=capacity_project,
    )


def _load_capacity_config_for_operation(context, capacity_config):
    if capacity_config is not None:
        return capacity_config
    if context is None:
        context = _cache_policy_context()
    if context is None:
        raise ConfigStorageError('Capacity operations require a DB OAuth context or explicit configuration')
    return load_request_capacity_config(context)


def fetch_capacity_for_sprint(sprint_name, headers, debug=False, team_names=None, *, context=None, capacity_config=None):
    capacity_config = _load_capacity_config_for_operation(context, capacity_config)
    capacity_field_id = resolve_capacity_field_id(headers, context=context, capacity_config=capacity_config)
    return _capacity_service.fetch_capacity_for_sprint(
        sprint_name,
        headers,
        debug=debug,
        team_names=team_names,
        capacity_project=capacity_config.get('project'),
        capacity_field_id=capacity_field_id,
        mutation_enabled=capacity_config.get('mutationEnabled') is True,
        search_request=lambda payload: jira_search_request(payload, context=context),
        build_capacity_jql_fn=build_capacity_jql,
        normalize_capacity_team_name_fn=normalize_capacity_team_name,
    )


def fetch_watchers_count(issue_key, *, context=None):
    """Fetch watchers count for an issue (fallback if watches field is missing)."""
    return _capacity_service.fetch_watchers_count(
        issue_key,
        current_jira_get=lambda path, timeout=20: current_jira_get(path, timeout=timeout, context=context),
        log_warning_fn=log_warning,
        logger=logger,
    )


def fetch_capacity_team_sizes(sprint_name, headers, team_names=None, *, context=None, capacity_config=None):
    """Fetch team sizes from Jira capacity issues (watchers count)."""
    capacity_config = _load_capacity_config_for_operation(context, capacity_config)
    if capacity_config.get('requiresResolution'):
        return {}, {}
    return _capacity_service.fetch_capacity_team_sizes(
        sprint_name,
        headers,
        team_names=team_names,
        capacity_project=capacity_config.get('project'),
        search_request=lambda payload: jira_search_request(payload, context=context),
        fetch_watchers_count=lambda issue_key: fetch_watchers_count(issue_key, context=context),
        build_capacity_jql_fn=build_capacity_jql,
        normalize_capacity_team_name_fn=normalize_capacity_team_name,
        log_warning_fn=log_warning,
        log_debug_fn=log_debug,
    )


# Cache helper functions
def load_sprints_cache():
    """Load sprints from cache file"""
    return _sprints_service.load_sprints_cache(SPRINTS_CACHE_FILE, log_warning_fn=log_warning) if local_file_state_enabled() else None


def save_sprints_cache(sprints):
    """Save sprints to cache file"""
    return _sprints_service.save_sprints_cache(
        sprints,
        cache_file=SPRINTS_CACHE_FILE,
        board_id=get_effective_board_id(),
        now_fn=datetime.now,
        log_info_fn=log_info,
        log_warning_fn=log_warning,
    ) if local_file_state_enabled() else False


def is_cache_valid():
    """Check if cache exists, is not expired, and matches the current board config"""
    cache_data = load_sprints_cache()
    return _sprints_service.is_sprints_cache_valid(
        cache_data,
        current_board_id=get_effective_board_id(),
        cache_expiry_hours=CACHE_EXPIRY_HOURS,
        now_fn=datetime.now,
        log_info_fn=log_info,
        log_debug_fn=log_debug,
        log_warning_fn=log_warning,
    )


def load_stats_cache():
    """Load stats cache from disk."""
    return _stats_cache_service.load_stats_cache(STATS_CACHE_FILE, log_warning_fn=log_warning) if local_file_state_enabled() else {}


def save_stats_cache(cache_data):
    """Persist stats cache to disk."""
    return _stats_cache_service.save_stats_cache(
        cache_data,
        cache_file=STATS_CACHE_FILE,
        log_warning_fn=log_warning,
    ) if local_file_state_enabled() else False


def build_stats_cache_key(sprint_name, base_jql, team_ids, group_id=None, configuration=None):
    return _stats_cache_service.build_stats_cache_key(
        sprint_name,
        base_jql,
        team_ids,
        order_by=STATS_JQL_ORDER_BY,
        group_id=group_id,
        configuration_segment=work_configuration_cache_segment(configuration),
    )


def strip_sprint_clause(jql):
    """Remove Sprint clause if the base query already includes it."""
    if not jql:
        return jql
    jql = _jql_clauses.remove_and_joined(jql, _jql_clauses.SPRINT_IN)
    return _jql_clauses.remove_and_joined(jql, _jql_clauses.SPRINT_EQUALS)


def extract_team_ids_from_jql(jql):
    """Extract Team[Team] ids from a JQL clause if present."""
    if not jql:
        return []
    raw = _jql_clauses.first_value(jql, _jql_clauses.TEAM_IN)
    if raw is not None:
        parts = [p.strip() for p in raw.split(',')]
        ids = []
        for part in parts:
            part = part.strip().strip('"').strip("'")
            if part:
                ids.append(part)
        return ids
    match_eq = re.search(r'"Team\[Team\]"\s*=\s*("?)([^")\s]+)\1', jql, flags=re.IGNORECASE)
    if match_eq:
        return [match_eq.group(2)]
    return []


def remove_team_filter_from_jql(jql):
    """Remove Team[Team] using the shared task-discovery replacement semantics."""
    return _planning_scope.remove_discovery_team_filter(jql)


def add_sprint_label_alternative_to_jql(jql, sprint_label):
    label = str(sprint_label or '').strip()
    if not label:
        return jql
    label_clause = f'labels in ("{_escape_jql_literal(label)}", "{_escape_jql_literal(label + "_candidate")}")'
    span = _jql_clauses.first_sprint_comparison(jql)
    if span is None:
        return add_clause_to_jql(jql, label_clause)
    start, end = span
    return f'{jql[:start]}({jql[start:end]} OR {label_clause}){jql[end:]}'


def remove_project_filter_from_jql(jql):
    """Remove project IN (...) and project = "..." filters from JQL query."""
    if not jql:
        return jql
    return _jql_clauses.remove_filter(jql, _jql_clauses.PROJECT_IN, _jql_clauses.PROJECT_EQUALS)


def get_stats_team_ids(roles=None):
    """Resolve stats team IDs from env or JQL configuration (the admitted configuration's base with ``roles``)."""
    if STATS_TEAM_IDS:
        return STATS_TEAM_IDS
    base_jql = STATS_JQL_BASE or (roles.base_jql(JQL_QUERY) if roles is not None else build_base_jql())
    return extract_team_ids_from_jql(base_jql)


def normalize_team_ids(team_ids):
    seen = set()
    normalized = []
    for team_id in team_ids or []:
        value = str(team_id or '').strip()
        if not value or value in seen:
            continue
        seen.add(value)
        normalized.append(value)
    return normalized


def normalize_epic_keys(epic_keys):
    seen = set()
    normalized = []
    for epic_key in epic_keys or []:
        value = str(epic_key or '').strip().upper()
        if not value or value in seen:
            continue
        seen.add(value)
        normalized.append(value)
    return normalized


def resolve_groups_config_path():
    return _config_store.resolve_groups_config_path(GROUPS_CONFIG_PATH)


def load_groups_config_file(path):
    return _config_store.load_groups_config_file(path, log_warning_fn=log_warning)


def resolve_dashboard_config_path():
    return _config_store.resolve_dashboard_config_path(DASHBOARD_CONFIG_PATH)


def _json_config_repository():
    return build_json_config_repository(
        dashboard_path=resolve_dashboard_config_path(),
        groups_path=resolve_groups_config_path(),
        load_groups_config_file_fn=load_groups_config_file,
        log_warning_fn=log_warning,
    )


def _load_dashboard_config_json():
    return _json_config_repository().load_dashboard_config()


def _normalize_dashboard_config_source(source):
    value = str(source or 'auto').strip().lower()
    if value in {'auto', 'jsonfile', 'db'}:
        return value
    raise ConfigStorageError('dashboard config source must be auto, jsonfile, or db')


def _current_dashboard_config_context_or_error():
    if has_request_context():
        return current_request_auth_context()
    raise ConfigStorageError(
        'CONFIG_STORAGE_BACKEND=db requires request context for dashboard config; '
        'pass source="jsonfile" for explicit legacy JSON access'
    )


def load_dashboard_config(*, source='auto'):
    """Load the unified dashboard config."""
    source = _normalize_dashboard_config_source(source)
    if source == 'jsonfile':
        return _load_dashboard_config_json()
    if source == 'db' or config_storage_db_enabled():
        return load_dashboard_config_snapshot(source='db').payload
    return _load_dashboard_config_json()


def load_dashboard_config_snapshot(*, source='auto'):
    source = _normalize_dashboard_config_source(source)
    if source == 'jsonfile' or (source == 'auto' and not config_storage_db_enabled()):
        from backend.services.workspace_dashboard_config import WorkspaceConfigSnapshot
        payload = _load_dashboard_config_json() or {}
        return WorkspaceConfigSnapshot(payload, 0, 'legacy_json')
    cache_key = '_workspace_dashboard_config_snapshot'
    if has_request_context() and hasattr(g, cache_key):
        return getattr(g, cache_key)
    context = _current_dashboard_config_context_or_error()
    snapshot = build_db_config_repository().load_dashboard_config_snapshot(
        context,
        fallback_loader=None,
        legacy_site_url=JIRA_URL or '',
    )
    if has_request_context():
        setattr(g, cache_key, snapshot)
    return snapshot


def save_dashboard_config_section(section, value, *, base_revision):
    context = _current_dashboard_config_context_or_error()
    snapshot = build_db_config_repository().save_dashboard_section(
        context,
        section,
        value,
        base_revision,
        fallback_loader=None,
        legacy_site_url=JIRA_URL or '',
    )
    if has_request_context():
        g._workspace_dashboard_config_snapshot = snapshot
    return snapshot


def _save_dashboard_config_json(config):
    return _config_store.save_dashboard_config(config, resolve_dashboard_config_path())


def save_dashboard_config(config, *, source='auto'):
    """Write the unified dashboard config."""
    source = _normalize_dashboard_config_source(source)
    if source == 'jsonfile':
        return _save_dashboard_config_json(config)
    if source == 'db' or config_storage_db_enabled():
        raise ConfigStorageError('full workspace dashboard replacement is forbidden in DB mode')
    return _save_dashboard_config_json(config)


def resolve_scenario_overrides_path():
    return SCENARIO_OVERRIDES_PATH or './scenario-overrides.json'


def load_scenario_overrides():
    """Load scenario overrides from disk."""
    path = resolve_scenario_overrides_path()
    if os.path.exists(path):
        try:
            with open(path, 'r') as handle:
                data = json.load(handle)
                if isinstance(data, dict) and 'version' in data:
                    return data
        except Exception as e:
            log_warning(f'Failed to read scenario overrides: {e}')
    return {'version': 1, 'scenarios': {}}


def save_scenario_overrides(data):
    """Write scenario overrides to disk."""
    path = resolve_scenario_overrides_path()
    directory = os.path.dirname(path)
    if directory:
        os.makedirs(directory, exist_ok=True)
    with _cache_lock:
        with open(path, 'w') as handle:
            json.dump(data, handle, indent=2)


def get_selected_projects():
    """Return the list of selected project keys from dashboard config."""
    config = load_dashboard_config()
    if not config:
        return []
    selected = config.get('projects', {}).get('selected', [])
    # Normalise: support both old string format and new {key, type} format
    keys = []
    for item in selected:
        if isinstance(item, str):
            keys.append(item)
        elif isinstance(item, dict) and item.get('key'):
            keys.append(item['key'])
    return keys


def build_base_jql():
    """Return base JQL: env JQL_QUERY if set, else derive from dashboard-config projects."""
    if JQL_QUERY:
        return JQL_QUERY
    projects = get_selected_projects()
    if not projects:
        return ''
    quoted = ', '.join(f'"{p}"' for p in projects)
    return f'project in ({quoted}) ORDER BY created DESC'


def get_selected_projects_typed():
    """Return the list of selected projects with their product/tech type."""
    config = load_dashboard_config()
    if not config:
        return []
    selected = config.get('projects', {}).get('selected', [])
    result = []
    for item in selected:
        if isinstance(item, str):
            result.append({'key': item, 'type': 'product'})
        elif isinstance(item, dict) and item.get('key'):
            result.append({'key': item['key'], 'type': item.get('type', 'product')})
    return result


def _load_json_capacity_config(context=None):
    config = _load_dashboard_config_json() or {}
    capacity = config.get('capacity') if isinstance(config, dict) else None
    capacity = capacity if isinstance(capacity, dict) else {}
    project = str(capacity.get('project') or CAPACITY_PROJECT or '').strip().upper()
    field_id = str(capacity.get('fieldId') or CAPACITY_FIELD_ID or '').strip()
    field_name = str(capacity.get('fieldName') or CAPACITY_FIELD_NAME or '').strip()
    source = 'file' if capacity else ('env' if (CAPACITY_PROJECT or CAPACITY_FIELD_ID or CAPACITY_FIELD_NAME) else 'file')
    attested = False
    if context is not None and getattr(context, 'auth_mode', '') == AUTH_MODE_ATLASSIAN_OAUTH:
        attested = (
            str(capacity.get('fieldSchemaType') or '') == 'number'
            and bool(capacity.get('fieldVerifiedAt'))
            and _shared_capacity_config_service.normalize_site_url(capacity.get('verifiedSiteUrl'))
                == _shared_capacity_config_service.normalize_site_url(context.site_url)
            and str(capacity.get('verifiedCloudId') or '') == str(context.cloud_id or '')
        )
    return {
        'project': project,
        'fieldId': field_id,
        'fieldName': field_name,
        'configRevision': None,
        'source': source,
        'requiresResolution': False,
        'mutationEnabled': bool(project and field_id and attested),
    }


def load_request_capacity_config(context=None, *, source='auto'):
    """Resolve Capacity from workspace storage or the explicit JSON compatibility path."""
    source = _normalize_dashboard_config_source(source)
    if context is None:
        if source != 'jsonfile':
            raise ConfigStorageError('Capacity config without a request context requires source="jsonfile"')
        return _load_json_capacity_config()
    if source == 'jsonfile':
        return _load_json_capacity_config(context)
    if getattr(context, 'auth_mode', '') != AUTH_MODE_ATLASSIAN_OAUTH or not is_db_auth_context(context):
        raise ConfigStorageError('Capacity requires a database-backed OAuth context')
    return _shared_capacity_config_service.load_shared_capacity_config(context, fallback_loader=None)


def get_capacity_config(context=None, *, source='auto'):
    """Compatibility wrapper for the workspace-owned Capacity configuration."""
    if context is None and has_request_context():
        context = current_request_auth_context()
    if context is None and source != 'jsonfile':
        raise ConfigStorageError('Capacity requires a DB OAuth context or explicit JSON source')
    return load_request_capacity_config(context, source=source)


def get_board_config(*, source='auto'):
    """Return dashboard Jira board config, falling back to env var."""
    config = load_dashboard_config(source=source)
    if config and 'board' in config:
        board = config.get('board') or {}
        return {
            'boardId': str(board.get('boardId', '') or '').strip(),
            'boardName': str(board.get('boardName', '') or '').strip(),
            'source': 'config'
        }
    return {
        'boardId': str(JIRA_BOARD_ID or '').strip(),
        'boardName': '',
        'source': 'env' if JIRA_BOARD_ID else 'default'
    }


def get_effective_board_id(*, source='auto'):
    return get_board_config(source=source).get('boardId', '').strip()


def build_epm_home_projects_cache_key(epm_scope):
    return epm_projects.build_epm_home_projects_cache_key(epm_scope)


def clear_epm_project_cache():
    with _epm_cache_lock:
        EPM_PROJECTS_CACHE.clear()


def clear_epm_rollup_caches():
    with _epm_cache_lock:
        EPM_ISSUES_CACHE.clear()
        EPM_ROLLUP_CACHE.clear()


def clear_epm_caches(context=None):
    with _epm_cache_lock:
        if context is not None and not jira_home_process_cache_enabled(context):
            for cache in (EPM_PROJECTS_CACHE, EPM_ISSUES_CACHE, EPM_ROLLUP_CACHE):
                for key in list(cache):
                    if cache_key_in_jira_home_partition(key, context):
                        cache.pop(key, None)
            return
        EPM_PROJECTS_CACHE.clear()
        EPM_ISSUES_CACHE.clear()
        EPM_ROLLUP_CACHE.clear()


def invalidate_stats_cache():
    return _stats_cache_service.invalidate_stats_cache(STATS_CACHE_FILE, log_warning_fn=log_warning) if local_file_state_enabled() else False
def clear_auth_sensitive_caches(reason='auth_context_change'):
    global TEAM_FIELD_CACHE, PARENT_NAME_FIELD_CACHE, EPIC_LINK_FIELD_CACHE, CAPACITY_FIELD_CACHE, JIRA_ISSUE_CACHE_GENERATION
    with _cache_lock:
        JIRA_ISSUE_CACHE_GENERATION += 1
        for cache in (TASKS_CACHE, SPRINTS_PROCESS_CACHE): cache.clear()
        MISSING_INFO_CACHE.clear()
        DEPENDENCIES_CACHE.clear()
        EPIC_COHORT_CACHE.clear()
        EXCLUDED_CAPACITY_STATS_SOURCE_CACHE.clear()
        EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE.clear()
        SCENARIO_CACHE['generatedAt'] = None
        SCENARIO_CACHE['data'] = None
        if 'PROJECTS_CACHE' in globals():
            PROJECTS_CACHE['data'] = None
            PROJECTS_CACHE['timestamp'] = 0
        if 'COMPONENTS_CACHE' in globals():
            COMPONENTS_CACHE['data'] = None
            COMPONENTS_CACHE['timestamp'] = 0
        if 'EPICS_SEARCH_CACHE' in globals():
            EPICS_SEARCH_CACHE.clear()
        if 'LABELS_CACHE' in globals():
            LABELS_CACHE['data'] = None
            LABELS_CACHE['timestamp'] = 0
        if 'ISSUE_TYPES_CACHE' in globals():
            ISSUE_TYPES_CACHE['data'] = None
            ISSUE_TYPES_CACHE['timestamp'] = 0
        TEAM_FIELD_CACHE = None
        PARENT_NAME_FIELD_CACHE = None
        EPIC_LINK_FIELD_CACHE = None
        EPIC_LINK_FIELD_PARTITION_CACHE.clear()
        CAPACITY_FIELD_CACHE = None
    clear_epm_caches()
    if local_file_state_enabled():
        invalidate_sprints_cache()
        invalidate_stats_cache()
    log_info(f'Cleared auth-sensitive caches reason={reason}')
def retire_work_configuration_caches(reason='work_configuration_change', workspace_id=None):
    """Retire only the work caches a committed work-structure save can invalidate.

    Bumps the issue-cache generation (so an in-flight publication is dropped) and
    clears the work/stats/readiness caches, configuration-dependent field lookups,
    project-scoped metadata and the issue-scanned Sprint catalogs.  Raw Home
    metadata (``EPM_PROJECTS_CACHE``), the global Capacity field lookup, raw site
    metadata (projects, labels, issue types) and the OAuth stores are untouched.
    """
    global TEAM_FIELD_CACHE, PARENT_NAME_FIELD_CACHE, EPIC_LINK_FIELD_CACHE, JIRA_ISSUE_CACHE_GENERATION
    with _cache_lock:
        JIRA_ISSUE_CACHE_GENERATION += 1
        for cache in (TASKS_CACHE, SPRINTS_PROCESS_CACHE): cache.clear()
        MISSING_INFO_CACHE.clear()
        DEPENDENCIES_CACHE.clear()
        EPIC_COHORT_CACHE.clear()
        EXCLUDED_CAPACITY_STATS_SOURCE_CACHE.clear()
        EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE.clear()
        SCENARIO_CACHE['generatedAt'] = None
        SCENARIO_CACHE['data'] = None
        if 'COMPONENTS_CACHE' in globals():
            COMPONENTS_CACHE['data'] = None
            COMPONENTS_CACHE['timestamp'] = 0
        if 'EPICS_SEARCH_CACHE' in globals():
            EPICS_SEARCH_CACHE.clear()
        TEAM_FIELD_CACHE = None
        PARENT_NAME_FIELD_CACHE = None
        EPIC_LINK_FIELD_CACHE = None
        EPIC_LINK_FIELD_PARTITION_CACHE.clear()
    if workspace_id is None:
        SCOPED_SPRINT_CATALOGS.clear()
    else:
        SCOPED_SPRINT_CATALOGS.retire_workspace(workspace_id)
    clear_epm_rollup_caches()
    if local_file_state_enabled():
        invalidate_sprints_cache()
        invalidate_stats_cache()
    log_info(f'Retired work-configuration caches reason={reason}')


def get_jira_issue_cache_generation():
    with _cache_lock:
        return JIRA_ISSUE_CACHE_GENERATION
register_service_integration_cache_invalidator(clear_auth_sensitive_caches)


def build_epm_projects_dependencies(context=None, epm_config_override=None, home_auth=None):
    auth_context = context if context is not None else (_cache_policy_context() if has_request_context() else None)
    if home_auth is None and auth_context is not None:
        home_auth = resolve_epm_home_read_auth(auth_context)
    strict_home = home_auth if home_auth is not None and home_auth.strict else None
    fetch_context = auth_context if auth_context is not None and not jira_home_process_cache_enabled(auth_context) else None
    config_snapshot = normalize_epm_config(
        epm_config_override
        if epm_config_override is not None
        else get_epm_config(context=auth_context)
    )
    get_config = lambda: config_snapshot
    return epm_projects.EpmProjectsDependencies(
        fetch_epm_home_projects=(
            (lambda epm_scope: fetch_epm_home_projects(epm_scope, home_auth=strict_home))
            if strict_home is not None
            else (lambda epm_scope: fetch_epm_home_projects(epm_scope, context=fetch_context))
            if fetch_context is not None
            else (lambda epm_scope: fetch_epm_home_projects(epm_scope))
        ),
        merge_epm_linkage=merge_epm_linkage,
        normalize_epm_config=normalize_epm_config,
        utc_now_iso=utc_now_iso,
        cache=EPM_PROJECTS_CACHE,
        cache_lock=_epm_cache_lock,
        cache_ttl_seconds=EPM_PROJECTS_CACHE_TTL_SECONDS,
        home_project_limit=epm_home.HOME_MAX_PROJECTS_PER_GOAL,
        get_epm_config=get_config,
        abort_not_found=abort,
        context=auth_context,
        config_generation=build_epm_config_generation(config_snapshot),
        home_auth=strict_home,
    )


def build_epm_home_projects_state(epm_scope, force_refresh=False, home_auth=None):
    return epm_projects.build_epm_home_projects_state(
        epm_scope,
        build_epm_projects_dependencies(home_auth=home_auth),
        force_refresh=force_refresh,
    )


def get_cached_epm_home_projects(epm_scope, force_refresh=False, home_auth=None):
    return epm_projects.get_cached_epm_home_projects(
        epm_scope,
        build_epm_projects_dependencies(home_auth=home_auth),
        force_refresh=force_refresh,
    )


def build_jira_headers():
    raise AuthError('route_not_oauth_ready', 'This Jira route has not been migrated to Atlassian OAuth yet')


_FIELD_ID_NOT_PROVIDED = object()


def _resolve_epm_field_id(field_id, getter):
    return getter() if field_id is _FIELD_ID_NOT_PROVIDED else field_id


def build_epm_fields_list(story_points_field_id=_FIELD_ID_NOT_PROVIDED):
    fields_list = ['summary', 'status', 'assignee', 'priority', 'issuetype', 'parent', 'labels', 'created', 'updated']
    story_points_field = _resolve_epm_field_id(story_points_field_id, get_story_points_field_id)
    if story_points_field and story_points_field not in fields_list:
        fields_list.append(story_points_field)
    return fields_list


def build_epm_rollup_fields_list(epic_link_field_id=None, team_field_id=None, story_points_field_id=_FIELD_ID_NOT_PROVIDED, sprint_field_id=_FIELD_ID_NOT_PROVIDED):
    fields_list = build_epm_fields_list(story_points_field_id=story_points_field_id)
    sprint_field_id = _resolve_epm_field_id(sprint_field_id, get_sprint_field_id)
    if sprint_field_id and sprint_field_id not in fields_list:
        fields_list.append(sprint_field_id)
    if epic_link_field_id and epic_link_field_id not in fields_list:
        fields_list.append(epic_link_field_id)
    if team_field_id and team_field_id not in fields_list:
        fields_list.append(team_field_id)
    return fields_list


def shape_epm_issue_payload(issues, team_field_id=None, include_card_fields=False, story_points_field_id=_FIELD_ID_NOT_PROVIDED):
    story_points_field = _resolve_epm_field_id(story_points_field_id, get_story_points_field_id) if include_card_fields else None
    team_field_id = team_field_id or (get_team_field_id() if include_card_fields else None)
    slim_issues = []
    epic_details = {}
    for issue in issues or []:
        fields = issue.get('fields') or {}
        parent = fields.get('parent') or {}
        parent_key = parent.get('key') or ''
        priority = fields.get('priority') or {}
        raw_team = fields.get(team_field_id) if team_field_id else None
        team_name = extract_team_name(raw_team) or ''
        team_ids = extract_team_ids(raw_team)
        if parent_key and parent_key not in epic_details:
            parent_fields = parent.get('fields') or {}
            epic_details[parent_key] = {
                'key': parent_key,
                'summary': parent_fields.get('summary') or '',
                'issueType': (parent_fields.get('issuetype') or {}).get('name') or '',
            }
        slim_issue = {
            'key': issue.get('key'),
            'summary': fields.get('summary') or '',
            'status': (fields.get('status') or {}).get('name') or '',
            'assignee': (fields.get('assignee') or {}).get('displayName') or '',
            'issueType': (fields.get('issuetype') or {}).get('name') or '',
            'parentKey': parent_key,
            'labels': list(fields.get('labels') or []),
        }
        assignee_avatar_url = jira_person_avatar_url(fields.get('assignee'))
        if assignee_avatar_url:
            slim_issue['assigneeAvatarUrl'] = assignee_avatar_url
        if include_card_fields:
            slim_issue.update({
                'id': issue.get('id'),
                'priority': priority.get('name') if priority else '',
                'storyPoints': fields.get(story_points_field),
                'updated': fields.get('updated'),
                'teamName': team_name,
                'teamId': team_ids[0] if team_ids else '',
            })
        slim_issues.append(slim_issue)
    return slim_issues, epic_details


def shape_epm_rollup_issue_payload(issues, epic_link_field_id=None, team_field_id=None, story_points_field_id=_FIELD_ID_NOT_PROVIDED, sprint_field_id=_FIELD_ID_NOT_PROVIDED):
    slim_issues, epic_details = shape_epm_issue_payload(issues, team_field_id=team_field_id, include_card_fields=True, story_points_field_id=story_points_field_id)
    sprint_field_id = _resolve_epm_field_id(sprint_field_id, get_sprint_field_id)
    for raw_issue, slim_issue in zip(issues or [], slim_issues):
        fields = raw_issue.get('fields') or {}
        if not slim_issue.get('parentKey') and epic_link_field_id:
            legacy_parent_key = normalize_epm_text(fields.get(epic_link_field_id))
            if legacy_parent_key:
                slim_issue['parentKey'] = legacy_parent_key
                epic_details.setdefault(legacy_parent_key, {
                    'key': legacy_parent_key,
                    'summary': '',
                    'issueType': '',
                })
        slim_issue['sprint'] = normalize_epm_sprint_field(fields.get(sprint_field_id))
    return slim_issues, epic_details


dedupe_issues_by_key = epm_payload.dedupe_issues_by_key
validate_epm_tab_sprint = epm_payload.validate_epm_tab_sprint
normalize_epm_issue_type_sets = epm_payload.normalize_epm_issue_type_sets
build_empty_epm_rollup_payload = epm_payload.build_empty_epm_rollup_payload
build_epm_rollup_hierarchy = epm_payload.build_epm_rollup_hierarchy


def epm_jira_reads_strict(context):
    """Strict EPM Jira page checks apply to DB OAuth users only; Basic, JSON and local-store keep the shared helper."""
    return (
        context is not None
        and is_db_auth_context(context)
        and getattr(context, 'auth_mode', '') == AUTH_MODE_ATLASSIAN_OAUTH
    )


def fetch_epm_issues_by_jql(jql, fields_list, max_results=None, context=None, cancellation=None):
    kwargs = {'context': context}
    if max_results is not None:
        kwargs['max_results'] = max_results
    if epm_jira_reads_strict(context):
        kwargs['search_request'] = epm_jira_strict.strict_search_request(jira_search_request, cancellation)
    return fetch_issues_by_jql(jql, fields_list, **kwargs)


def fetch_epm_rollup_query(jql, query_name, headers, fields_list, truncated_queries, context=None, cancellation=None):
    raw_issues = fetch_epm_issues_by_jql(
        jql,
        fields_list,
        max_results=EPM_ROLLUP_QUERY_MAX_RESULTS + 1,
        context=context,
        cancellation=cancellation,
    )
    if len(raw_issues) > EPM_ROLLUP_QUERY_MAX_RESULTS:
        truncated_queries.append(query_name)
        return raw_issues[:EPM_ROLLUP_QUERY_MAX_RESULTS]
    return raw_issues


def build_epm_rollup_dependencies(sub_goal_keys=None, context=None, epm_config_override=None, home_auth=None, cancellation=None, work_request=None):
    auth_context = context if context is not None else (_cache_policy_context() if has_request_context() else None)
    if home_auth is None and auth_context is not None:
        home_auth = resolve_epm_home_read_auth(auth_context)
    strict_home = home_auth if home_auth is not None and home_auth.strict else None
    epm_config_snapshot = epm_config_override if epm_config_override is not None else get_epm_config(context=auth_context)
    roles = work_request.roles if work_request is not None else None
    if roles is not None:
        # The selected quarter's configuration supplies scope and mapped fields; no moved getter.
        base_jql_snapshot = roles.base_jql(JQL_QUERY)
        story_points_field_id_snapshot = roles.story_points_field_id
        sprint_field_id_snapshot = roles.sprint_field_id
        team_field_id_snapshot = roles.team_field_id
    else:
        base_jql_snapshot = build_base_jql()
        story_points_field_id_snapshot = get_story_points_field_id()
        sprint_field_id_snapshot = get_sprint_field_id()
        team_field_id_snapshot = get_team_field_id()
    config_generation = build_epm_config_generation(epm_config_snapshot)
    if work_request is not None:
        # Structural digest joins the private-config/auth generation: a mapping or range correction retires it.
        config_generation = f'{config_generation}:{work_configuration_cache_segment(work_request.context)}'
    return EpmRollupDependencies(
        find_epm_project_or_404=lambda project_id: find_epm_project_or_404(
            project_id,
            sub_goal_keys=sub_goal_keys,
            context=auth_context,
            epm_config_override=epm_config_snapshot,
            home_auth=home_auth,
        ),
        normalize_epm_text=normalize_epm_text,
        validate_epm_tab_sprint=validate_epm_tab_sprint,
        build_empty_epm_rollup_payload=build_empty_epm_rollup_payload,
        build_base_jql=lambda: base_jql_snapshot,
        add_clause_to_jql=add_clause_to_jql,
        build_jira_headers=(
            (lambda: {}) if auth_context is not None and auth_context.auth_mode != AUTH_MODE_BASIC
            else build_jira_headers
        ),
        resolve_epic_link_field_id=(
            (lambda headers: None)
            if roles is not None and not roles.uses_epic_link  # Epic Link is Legacy compatibility only
            else (lambda headers: resolve_epic_link_field_id(headers, context=auth_context, strict=True))
            if epm_jira_reads_strict(auth_context)
            else lambda headers: resolve_epic_link_field_id(headers, context=auth_context)
            if auth_context is not None
            else resolve_epic_link_field_id(headers)
        ),
        resolve_team_field_id=lambda headers: team_field_id_snapshot,
        build_epm_rollup_fields_list=lambda epic_link_field_id=None, team_field_id=None: build_epm_rollup_fields_list(
            epic_link_field_id,
            team_field_id if team_field_id is not None else team_field_id_snapshot,
            story_points_field_id=story_points_field_id_snapshot,
            sprint_field_id=sprint_field_id_snapshot,
        ),
        get_epm_config=lambda: epm_config_snapshot,
        normalize_epm_issue_type_sets=normalize_epm_issue_type_sets,
        fetch_epm_rollup_query=(
            lambda jql, query_name, headers, fields_list, truncated_queries:
            fetch_epm_rollup_query(
                jql, query_name, headers, fields_list, truncated_queries, context=auth_context,
                **({'cancellation': cancellation} if cancellation is not None else {}),
            )
        ),
        shape_epm_rollup_issue_payload=lambda issues, epic_link_field_id=None, team_field_id=None: shape_epm_rollup_issue_payload(
            issues,
            epic_link_field_id=epic_link_field_id,
            team_field_id=team_field_id,
            story_points_field_id=story_points_field_id_snapshot,
            sprint_field_id=sprint_field_id_snapshot,
        ),
        dedupe_issues_by_key=dedupe_issues_by_key,
        build_epm_rollup_hierarchy=build_epm_rollup_hierarchy,
        cache=EPM_ROLLUP_CACHE,
        cache_lock=_epm_cache_lock,
        cache_ttl_seconds=EPM_ROLLUP_CACHE_TTL_SECONDS,
        context=auth_context,
        config_generation=config_generation,
        authorize_cache=strict_home.cache_authorizer() if strict_home is not None else None,
        is_cancelled=cancellation.is_set if cancellation is not None else None,
        roles=roles,
        sprint_clause=roles.sprint_clause if roles is not None else None,
    )


def normalize_epm_label_prefix_mask(label_prefix):
    return epm_projects.normalize_epm_label_prefix_mask(label_prefix)


def filter_epm_home_tag_matches(home_project, label_prefix):
    return epm_projects.filter_epm_home_tag_matches(home_project, label_prefix)


def resolve_epm_project_label(home_project, config_row, label_prefix):
    return epm_projects.resolve_epm_project_label(home_project, config_row, label_prefix)


def build_epm_project_payload(home_project, config_row, label_prefix=None):
    return epm_projects.build_epm_project_payload(
        home_project,
        config_row,
        label_prefix,
        merge_epm_linkage=merge_epm_linkage,
    )


def build_custom_project_payload(row):
    return epm_projects.build_custom_project_payload(row)


def find_epm_config_row(projects, project_id):
    return epm_projects.find_epm_config_row(projects, project_id)


def build_epm_projects_payload(epm_config, force_refresh=False, tab=None, sub_goal_keys=None, context=None, home_auth=None):
    return epm_projects.build_epm_projects_payload(
        epm_config,
        build_epm_projects_dependencies(context=context, epm_config_override=epm_config, home_auth=home_auth),
        force_refresh=force_refresh,
        tab=tab,
        sub_goal_keys=sub_goal_keys,
    )


def filter_epm_projects_for_tab(projects, tab, now=None):
    return epm_projects.filter_epm_projects_for_tab(projects, tab, now=now)


def collect_epm_rollup_issue_keys(rollup):
    return epm_aggregate.collect_epm_rollup_issue_keys(rollup, normalize_epm_text)


def build_all_epm_projects_rollup(tab, sprint, sub_goal_keys=None, work_request=None):
    auth_context = _cache_policy_context() if has_request_context() else None
    home_auth = resolve_epm_home_read_auth(auth_context) if auth_context is not None else None
    epm_config_snapshot = get_epm_config(context=auth_context)
    return epm_aggregate.build_all_epm_projects_rollup(
        tab,
        sprint,
        epm_aggregate.EpmAggregateDependencies(
            normalize_epm_text=normalize_epm_text,
            validate_epm_tab_sprint=validate_epm_tab_sprint,
            get_epm_config=lambda: epm_config_snapshot,
            build_epm_projects_payload=lambda config, **kwargs: build_epm_projects_payload(
                config, context=auth_context, home_auth=home_auth, **kwargs,
            ),
            filter_epm_projects_for_tab=filter_epm_projects_for_tab,
            build_epm_rollup_dependencies=lambda **kwargs: build_epm_rollup_dependencies(
                context=auth_context,
                epm_config_override=epm_config_snapshot,
                home_auth=home_auth,
                work_request=work_request,
                **kwargs,
            ),
            get_epm_project_payload_identity=get_epm_project_payload_identity,
            build_empty_epm_rollup_payload=build_empty_epm_rollup_payload,
            build_per_project_rollup=build_per_project_rollup,
            logger=logger,
            home_auth=home_auth,
        ),
        sub_goal_keys=sub_goal_keys,
    )


def find_epm_project_or_404(project_id, sub_goal_keys=None, context=None, epm_config_override=None, home_auth=None):
    requested_sub_goal_keys = epm_projects.normalize_epm_sub_goal_keys(sub_goal_keys)
    if requested_sub_goal_keys:
        epm_config = (
            epm_config_override
            if epm_config_override is not None
            else get_epm_config(context=context)
        )
        projects_payload = build_epm_projects_payload(
            epm_config,
            sub_goal_keys=requested_sub_goal_keys,
            context=context,
            home_auth=home_auth,
        )
        for project in projects_payload.get('projects') or []:
            candidates = [
                normalize_epm_text(project.get('id')),
                normalize_epm_text(project.get('homeProjectId')),
            ]
            if normalize_epm_text(project_id) in candidates:
                return project
        abort(404)
    return epm_projects.find_epm_project_or_404(
        project_id,
        build_epm_projects_dependencies(context=context, epm_config_override=epm_config_override, home_auth=home_auth),
    )


def get_epm_project_payload_identity(project):
    return epm_projects.get_epm_project_payload_identity(project)


def normalize_epm_text(value):
    return str(value or '').strip()


def normalize_epm_upper_text(value):
    return normalize_epm_text(value).upper()


def normalize_epm_sub_goal_keys(values):
    return epm_projects.normalize_epm_sub_goal_keys(values)


def parse_epm_sub_goal_keys_param(value):
    if isinstance(value, list):
        raw_values = value
    else:
        raw_values = str(value or '').split(',')
    return normalize_epm_sub_goal_keys(raw_values)


DEFAULT_EPM_LABEL_PREFIX = epm_config.DEFAULT_EPM_LABEL_PREFIX
DEFAULT_EPM_ISSUE_TYPES = epm_config.DEFAULT_EPM_ISSUE_TYPES
normalize_epm_scope = epm_config.normalize_epm_scope
normalize_epm_issue_types = epm_config.normalize_epm_issue_types
is_epm_v2_config = epm_config.is_epm_v2_config
normalize_epm_project_row = epm_config.normalize_epm_project_row
normalize_epm_project_output_key = epm_config.normalize_epm_project_output_key
normalize_epm_config = epm_config.normalize_epm_config
build_epm_config_generation = epm_config.build_epm_config_generation


def get_epm_config(context=None, source='auto'):
    if source not in {'auto', 'db', 'jsonfile'}:
        raise ConfigStorageError('EPM configuration source must be auto, db, or jsonfile')
    use_db = source == 'db' or (source == 'auto' and config_storage_db_enabled())
    if use_db:
        auth_context = context
        if auth_context is None and has_request_context():
            auth_context = current_request_auth_context()
        if auth_context is None:
            raise ConfigStorageError('DB-backed EPM configuration requires a request auth context')
        return build_db_config_repository().load_user_epm_config(auth_context)
    json_config_repository = _json_config_repository()
    json_config_repository.log_warning_fn = lambda *_args: None
    dashboard_path = json_config_repository.dashboard_path
    try:
        config = json_config_repository.load_dashboard_config()
    except (OSError, ValueError) as error:
        raise ConfigStorageError('JSON EPM configuration read failed') from error
    if config is None and os.path.exists(dashboard_path):
        raise ConfigStorageError('JSON EPM configuration read failed')
    config = config or {}
    return normalize_epm_config(config.get('epm') or {})


def fetch_home_site_cloud_id(context=None, home_auth=None):
    auth_context = _cache_policy_context(context)
    if home_auth is None and auth_context is not None:
        home_auth = resolve_epm_home_read_auth(auth_context)
    if home_auth is not None and home_auth.strict:
        return epm_home.fetch_home_site_cloud_id(home_auth=home_auth)
    raise AuthError('epm_view_disabled', 'Enable the EPM view in your settings to load EPM Home data.')


def _build_epm_home_graphql_client(context=None, home_auth=None):
    auth_context = _cache_policy_context(context)
    if home_auth is None and auth_context is not None:
        home_auth = resolve_epm_home_read_auth(auth_context)
    if home_auth is not None and home_auth.strict:
        return home_auth.client()
    raise AuthError('epm_view_disabled', 'Enable the EPM view in your settings to load EPM Home data.')


def fetch_epm_goal_catalog(context=None, home_auth=None):
    auth_context = _cache_policy_context(context)
    client = _build_epm_home_graphql_client(context=auth_context, home_auth=home_auth)
    cloud_id = fetch_home_site_cloud_id(context=auth_context, home_auth=home_auth)
    container_id = epm_home._container_id_from_cloud(cloud_id)
    return client.execute_paginated(
        epm_home.QUERY_GOALS_SEARCH,
        {'containerId': container_id, 'first': epm_home.HOME_PAGE_SIZE},
        'goals_search',
    )


def fetch_epm_sub_goals(root_goal_key, context=None, home_auth=None):
    auth_context = _cache_policy_context(context)
    client = _build_epm_home_graphql_client(context=auth_context, home_auth=home_auth)
    cloud_id = fetch_home_site_cloud_id(context=auth_context, home_auth=home_auth)
    container_id = epm_home._container_id_from_cloud(cloud_id)
    return epm_home.fetch_sub_goals_for_root_key(client, root_goal_key, container_id, context=auth_context)


# --- Custom field config getters ---
SPRINT_FIELD_DEFAULT = 'customfield_10101'
STORY_POINTS_FIELD_DEFAULT = 'customfield_10004'
PARENT_NAME_FIELD_DEFAULT = 'customfield_10011'
TEAM_FIELD_DEFAULT = 'customfield_30101'
PROJECT_TRACK_FIELD_DEFAULT = 'customfield_35024'
# Delivery Owner has no default (O11): the id is per-instance, so it stays unset until an admin picks it.


def get_sprint_field_config():
    config = load_dashboard_config()
    if config and 'sprintField' in config:
        sf = config['sprintField']
        return {'fieldId': sf.get('fieldId', ''), 'fieldName': sf.get('fieldName', '')}
    return {'fieldId': SPRINT_FIELD_DEFAULT, 'fieldName': ''}


def get_sprint_field_id():
    return get_sprint_field_config()['fieldId'] or SPRINT_FIELD_DEFAULT


def get_story_points_field_config():
    config = load_dashboard_config()
    if config and 'storyPointsField' in config:
        sp = config['storyPointsField']
        return {'fieldId': sp.get('fieldId', ''), 'fieldName': sp.get('fieldName', '')}
    return {'fieldId': STORY_POINTS_FIELD_DEFAULT, 'fieldName': ''}


def get_story_points_field_id():
    return get_story_points_field_config()['fieldId'] or STORY_POINTS_FIELD_DEFAULT


def get_parent_name_field_config():
    config = load_dashboard_config()
    if config and 'parentNameField' in config:
        el = config['parentNameField']
        return {'fieldId': el.get('fieldId', ''), 'fieldName': el.get('fieldName', '')}
    return {'fieldId': '', 'fieldName': ''}


def get_parent_name_field_id():
    cfg = get_parent_name_field_config()
    return cfg['fieldId'] or ''


def get_team_field_config():
    try:
        config = load_dashboard_config()
    except ConfigStorageError:
        config = None
    if config and 'teamField' in config:
        tf = config['teamField']
        return {'fieldId': tf.get('fieldId', ''), 'fieldName': tf.get('fieldName', '')}
    return {'fieldId': TEAM_FIELD_DEFAULT, 'fieldName': ''}


def get_team_field_id():
    return get_team_field_config()['fieldId'] or TEAM_FIELD_DEFAULT


def get_project_track_field_config():
    try:
        config = load_dashboard_config()
    except ConfigStorageError:
        config = None
    if config and 'projectTrackField' in config:
        pt = config['projectTrackField']
        return {'fieldId': pt.get('fieldId', ''), 'fieldName': pt.get('fieldName', '')}
    return {'fieldId': PROJECT_TRACK_FIELD_DEFAULT, 'fieldName': ''}


def get_project_track_field_id():
    return get_project_track_field_config()['fieldId'] or PROJECT_TRACK_FIELD_DEFAULT


def get_delivery_owner_field_config():
    try:
        config = load_dashboard_config()
    except ConfigStorageError:
        config = None
    if config and 'deliveryOwnerField' in config:
        do = config['deliveryOwnerField']
        return {'fieldId': do.get('fieldId', ''), 'fieldName': do.get('fieldName', '')}
    return {'fieldId': '', 'fieldName': ''}


def get_delivery_owner_field_id():
    return get_delivery_owner_field_config()['fieldId'] or ''


def get_configured_issue_types():
    """Return configured issue types from dashboard config. Default: ['Story']."""
    config = load_dashboard_config()
    if not config:
        return ['Story']
    types = config.get('issueTypes', None)
    if types is None:
        return ['Story']
    return [str(t).strip() for t in types if str(t).strip()]


def normalize_priority_weight_name(name):
    return _priority_weights_service.normalize_priority_weight_name(
        name,
        PRIORITY_WEIGHT_NAME_ALIASES,
    )


def build_priority_weight_defaults():
    return _priority_weights_service.build_priority_weight_defaults(PRIORITY_WEIGHT_DEFAULTS)


def normalize_priority_weight_rows(rows):
    return _priority_weights_service.normalize_priority_weight_rows(
        rows,
        PRIORITY_WEIGHT_NAME_ALIASES,
    )


def parse_stats_priority_weights_env(raw):
    return _priority_weights_service.parse_stats_priority_weights_env(
        raw,
        PRIORITY_WEIGHT_NAME_ALIASES,
    )


def get_priority_weights_config():
    return _priority_weights_service.build_priority_weights_config(
        dashboard_config=load_dashboard_config(),
        env_value=STATS_PRIORITY_WEIGHTS,
        defaults=PRIORITY_WEIGHT_DEFAULTS,
        name_aliases=PRIORITY_WEIGHT_NAME_ALIASES,
        log_warning_fn=log_warning,
    )


def get_effective_capacity_project(context=None):
    """Return the effective capacity project name."""
    return get_capacity_config(context)['project']


def parse_groups_config_env():
    return _group_config_service.parse_groups_config_env(
        TEAM_GROUPS_JSON,
        log_warning_fn=log_warning,
    )


def invalidate_sprints_cache():
    return _sprints_service.invalidate_sprints_cache(SPRINTS_CACHE_FILE, log_warning_fn=log_warning) if local_file_state_enabled() else False


def normalize_team_catalog(raw):
    return _team_catalog_service.normalize_team_catalog(raw)


def normalize_team_catalog_meta(raw):
    return _team_catalog_service.normalize_team_catalog_meta(raw)


def normalize_group_team_labels(raw, team_ids):
    return _team_catalog_service.normalize_group_team_labels(
        raw,
        team_ids,
        normalize_team_ids_fn=normalize_team_ids,
    )


def normalize_group_board(raw):
    return _group_board_service.normalize_group_board(raw)


def find_comma_scalar_team_label_errors(payload):
    return _group_config_service.find_comma_scalar_team_label_errors(
        payload,
        find_comma_scalar_team_labels_fn=_team_catalog_service.find_comma_scalar_team_labels,
    )


def validate_groups_config(payload, allow_empty=False):
    return _group_config_service.validate_groups_config(
        payload,
        allow_empty=allow_empty,
        groups_config_version=GROUPS_CONFIG_VERSION,
        groups_max_teams=GROUPS_MAX_TEAMS,
        normalize_team_ids_fn=normalize_team_ids,
        normalize_epic_keys_fn=normalize_epic_keys,
        normalize_group_team_labels_fn=normalize_group_team_labels,
        normalize_group_board_fn=normalize_group_board,
    )


def build_default_groups_config():
    return _group_config_service.build_default_groups_config(
        base_jql=build_base_jql(),
        missing_info_component=MISSING_INFO_COMPONENT,
        groups_config_version=GROUPS_CONFIG_VERSION,
        groups_max_teams=GROUPS_MAX_TEAMS,
        normalize_team_ids_fn=normalize_team_ids,
        extract_team_ids_from_jql_fn=extract_team_ids_from_jql,
    )


def apply_team_ids_to_template(team_ids):
    if not JQL_QUERY_TEMPLATE:
        return None
    ids = normalize_team_ids(team_ids)
    quoted = ', '.join(f'"{team_id}"' for team_id in ids)
    return JQL_QUERY_TEMPLATE.replace('{TEAM_IDS}', quoted)


def load_request_effective_groups(context):
    """Effective shared groups for this auth boundary, with the same loaders as Story readiness."""
    return _shared_group_config_service.load_effective_groups(
        context if is_db_auth_context(context) else None,
        fallback_loader=None,
        validate_groups_config_fn=validate_groups_config,
        dashboard_loader=load_dashboard_config,
        groups_file_loader=lambda: load_groups_config_file(resolve_groups_config_path()),
        environment_loader=parse_groups_config_env,
        default_builder=build_default_groups_config,
    )


def classified_department(context, group_id):
    """Saved workspace Department authority for DELIVERY Sprint readers; no Jira or writes."""
    if not isinstance(group_id, str) or not group_id.strip():
        return None, (jsonify({'error': 'department_required', 'message': 'Choose a Department.'}), 400)
    try:
        groups = load_request_effective_groups(context)
    except (ConfigStorageError, DatabaseConfigurationError, WorkspaceConfigFenceUnavailable, SQLAlchemyError,
            _shared_group_config_service.InvalidSharedGroupConfig):
        return None, (jsonify({'error': 'config_storage_unavailable',
                              'message': 'Configuration storage is temporarily unavailable.'}), 503)
    group = next((row for row in groups.get('groups') or () if row.get('id') == group_id.strip()), None)
    if group is None:
        return None, (jsonify({'error': 'department_not_found', 'message': 'Department was not found.'}), 404)
    if not normalize_team_ids(group.get('teamIds') or []):
        return None, (jsonify({'error': 'department_teams_required', 'message': 'Configure Teams for Sprint views.'}), 400)
    return group, None


def build_tasks_cache_key(sprint, group_id, project_filter, team_ids, team_labels, include_team_name, use_template, purpose='dashboard', epic_keys=None, sprint_name='', configuration=None, department=None, lineage=None):
    epic_signature = ','.join(sorted({str(k).strip() for k in (epic_keys or []) if str(k).strip()}))
    label_signature = ','.join(sorted({str(v).strip() for v in (team_labels or []) if str(v).strip()}))
    raw = f"{TASKS_CACHE_SCHEMA_VERSION}::{purpose}::{sprint}::{str(sprint_name or '').strip().casefold()}::{group_id}::{project_filter}::{','.join(team_ids)}::{label_signature}::{include_team_name}::{use_template}::{epic_signature}"
    segment = work_configuration_cache_segment(configuration)
    if segment:
        raw = f"{raw}::{segment}"
    if department is not None:
        raw += '::' + _allocation.department_allocation_digest(department)
    if lineage:
        raw += '::' + lineage
    digest = hashlib.sha1(raw.encode('utf-8')).hexdigest()[:12]
    return f"tasks:{digest}"


def stats_lineage_links_enabled():
    """Temporary ``STATS_LINEAGE_LINKS`` switch (default on) for the lineage latency comparison; removed after it."""
    return os.getenv('STATS_LINEAGE_LINKS', 'true').strip().lower() not in ('0', 'false', 'no', 'off')


def tasks_lineage_scope(work_request, lightweight=False):
    """``(LineageRoles, side, cache segment)`` when Catch Up shows related items (D-L6), else None.

    Built from the stored entries the request was admitted with; unpromoted requests (no request) and
    workspaces without both a Legacy and a DELIVERY entry keep their fields, keys and bodies unchanged.
    """
    if work_request is None or lightweight or not stats_lineage_links_enabled():
        return None
    entries = list(work_request.entries)
    roles = _stats_lineage.LineageRoles.from_entries(entries)
    if roles is None:
        return None
    side = _stats_lineage.LEGACY if work_request.roles.is_legacy else _stats_lineage.DELIVERY
    return roles, side, _lineage_cache_segment(entries)


def _lineage_cache_segment(entries):
    """``lineage:<legacy digest>:<delivery digest>``: changes only with what lineage reads."""
    from backend.services import work_structure as _ws
    digest = lambda legacy: ','.join(_ws.effective_digest(entries, entry) for entry in entries
                                     if (entry['model'] == _ws.MODEL_LEGACY) == legacy)
    return f'lineage:{digest(True)}:{digest(False)}'


def catch_up_lineage(issue, lineage, level):
    """Compact ``lineage`` of one Catch Up issue from its own links, or None; never the raw ``issuelinks``."""
    roles, side = lineage[0], lineage[1]
    group = _stats_lineage.issue_lineage_group(issue, level=level, side=side, roles=roles)
    shape = _stats_lineage.compact_lineage(group, surface='tasks') if group is not None else None
    if shape and 'summaries' in shape:
        shape['summaries'].pop(str(issue.get('key')), None)  # the row already carries its own summary
        if not shape['summaries']:
            del shape['summaries']
    return shape


def classify_project(project_name, project_key=None, roles=None):
    """Classify projects into product/tech buckets based on dashboard config, falling back to env vars.

    With admitted ``roles`` the captured configuration's typed projects replace the global getter.
    """
    if not project_name and not project_key:
        return 'other'
    # First check dashboard config for typed classification
    typed = roles.projects if roles is not None else get_selected_projects_typed()
    if typed and project_key:
        for item in typed:
            if item['key'].upper() == project_key.upper():
                return item['type']
    # Fallback to env-var-based classification by project name
    if project_name:
        normalized = str(project_name).strip().lower()
        if any(normalized == p.lower() for p in STATS_PRODUCT_PROJECTS):
            return 'product'
        if any(normalized == p.lower() for p in STATS_TECH_PROJECTS):
            return 'tech'
    return 'other'


def fetch_board_sprint_ids(board_id, headers):
    """Fetch the set of sprint IDs that originated on a specific board.
    Uses originBoardId to exclude cross-board sprints that Jira includes
    in the board API response."""
    return _sprints_service.fetch_board_sprint_ids(
        board_id,
        jira_get=current_jira_get,
        auth_error_class=AuthError,
        log_warning_fn=log_warning,
    )


_catalog_app_adapter = CatalogAppAdapter(globals())
catalog_runtime_inputs = _catalog_app_adapter.runtime_inputs
resolve_request_effective_catalog_config = _catalog_app_adapter.resolve_request_config
catalog_browser_context_id = _catalog_app_adapter.browser_context_id
resolve_team_catalog_path = _catalog_app_adapter.resolve_team_catalog_path
load_team_catalog = _catalog_app_adapter.load_team_catalog
save_team_catalog_file = _catalog_app_adapter.save_team_catalog_file
migrate_team_catalog_from_config = _catalog_app_adapter.migrate_team_catalog_from_config
fetch_board_sprints = _catalog_app_adapter.fetch_board_sprints
resolve_request_catalog_sources = _catalog_app_adapter.resolve_request_sources
catalog_configuration_resolver = _catalog_app_adapter.configuration_resolver
fetch_scoped_issue_sprints = _catalog_app_adapter.fetch_scoped_issue_sprints
refresh_scoped_sprint_catalog = _catalog_app_adapter.refresh_scoped_sprint_catalog
fetch_catalog_sprint_teams = _catalog_app_adapter.fetch_catalog_sprint_teams
catalog_refresh_runtime = _catalog_app_adapter.refresh_runtime


def deduplicate_sprints_by_name(sprints, board_sprint_ids=None):
    """When multiple sprints share a name, keep the one on the configured board.
    If neither or both are on the board, prefer active > closed > future."""
    return _sprints_service.deduplicate_sprints_by_name(sprints, board_sprint_ids)


def fetch_sprints_from_jira():
    """Fetch sprints from Jira (not from cache)"""
    return _sprints_service.fetch_sprints_from_jira(
        board_id=get_effective_board_id(),
        stats_jql_base=STATS_JQL_BASE,
        product_project=JIRA_PRODUCT_PROJECT,
        tech_project=JIRA_TECH_PROJECT,
        jira_get=current_jira_get,
        jira_search_request=jira_search_request,
        get_sprint_field_id=get_sprint_field_id,
        strip_sprint_clause=strip_sprint_clause,
        add_clause_to_jql=add_clause_to_jql,
        auth_error_class=AuthError,
        fetch_board_sprint_ids_fn=fetch_board_sprint_ids,
        log_info_fn=log_info,
        log_warning_fn=log_warning,
    )


def reads_off_request(context):
    """Whether Jira reads with ``context`` may run on a worker thread.

    Only a browser-bound context revalidates off the request: a legacy context whose browser-session upgrade
    failed proves itself with the signed cookie, which exists on the request thread alone.
    """
    return context is not None and bool(str(getattr(context, 'browser_session_id', '') or '').strip())


def carry_jira_worker(function):
    """``function`` bound to the caller's performance observer and diagnostic Jira transport for a worker."""
    from backend.services.eng_board_measurement_runtime import bind_diagnostic_transport, current_diagnostic_transport
    transport = current_diagnostic_transport()
    function = carry_performance(function)
    if transport is None:
        return function

    def run(*args, **kwargs):
        with bind_diagnostic_transport(transport):
            return function(*args, **kwargs)
    return run


def start_lane_helper(helpers, read_context, function, /, *args, **kwargs):
    """Start ``function`` beside the lane; ``None`` (run it inline) without a free slot or off-request context.

    A started call is appended to ``helpers``, which the lane joins before it responds.
    """
    if not reads_off_request(read_context):
        return None
    future = start_beside(carry_jira_worker(function), *args, **kwargs)
    if future is not None:
        helpers.append(future)
    return future


def fetch_epic_details_bulk(epic_keys, headers, epic_name_field, roles=None, ancestor_misses=None, lineage=None, context=None, max_concurrency=1):
    """Fetch epic details in small batches to avoid per-epic network calls.

    ``ancestor_misses`` (promoted only) collects the keys whose typed parent is not of the ancestor type.
    ``lineage`` (``(LineageRoles, side)``, promoted only) adds each header's related items, read with ``context``.
    ``max_concurrency`` above 1 runs the batches side by side on workers, only with a captured ``context``."""
    epic_details = {}
    if not epic_keys:
        return epic_details

    if roles is not None:
        # Promoted: only the admitted configuration's mapped fields; blank is missing, never a default.
        epic_field = epic_name_field or roles.parent_name_field_id or PARENT_NAME_FIELD_DEFAULT
        project_track_field = roles.project_track_field_id
        delivery_owner_field = roles.delivery_owner_field_id
        team_field = roles.team_field_id
        ancestor_term = roles.ancestor_term()
        allocation_field = '' if roles.is_legacy else roles.allocation_field_id
    else:
        allocation_field = ''
        epic_field = epic_name_field or PARENT_NAME_FIELD_DEFAULT
        project_track_field = get_project_track_field_id()
        delivery_owner_field = get_delivery_owner_field_id()
        team_field = get_team_field_id()
    keys_list = list(epic_keys)
    batch_size = 40  # keep JQL length reasonable for GET

    def fetch_batch(start):
        details, misses = {}, []
        batch_keys = keys_list[start:start + batch_size]
        jql = f'issueKey in ({",".join(batch_keys)})'
        fields = [value for value in ('summary', 'status', 'priority', 'reporter', 'assignee', 'parent', epic_field, project_track_field, 'updated', 'project', 'components', team_field, allocation_field) if value]
        # Delivery Owner is only requested once an admin has configured a field id (O11).
        payload = {'jql': jql, 'maxResults': len(batch_keys), 'fields': fields + ([delivery_owner_field] if delivery_owner_field else []) + (['issuetype', 'issuelinks'] if lineage else [])}

        try:
            resp = jira_search_request(payload) if context is None else jira_search_request(payload, context=context)
            if resp.status_code != 200:
                log_warning(f'Epic batch {start}-{start + len(batch_keys)} failed: status={resp.status_code}')
                return details, misses

            data = resp.json()
            for issue in data.get('issues', []):
                fields = issue.get('fields', {}) or {}
                key = issue.get('key')
                details[key] = {
                    'id': str(issue.get('id') or ''),
                    'team': fields.get(team_field),
                    'components': [c.get('name') for c in (fields.get('components') or []) if c.get('name')],
                    'project': fields.get('project'),
                    'key': key,
                    'summary': fields.get('summary'),
                    'status': (fields.get('status') or {}).get('name') or '',
                    'priority': (fields.get('priority') or {}).get('name') or None,
                    'reporter': (fields.get('reporter') or {}).get('displayName'),
                    'assignee': shape_jira_person(fields.get('assignee'), avatar=True),
                    'projectTrack': (fields.get(project_track_field) or {}).get('value') if fields.get(project_track_field) else None,
                    'updated': fields.get('updated'),
                }
                # Omitted while unconfigured: "no field is set up" must not read as "no owner".
                if delivery_owner_field:
                    details[key]['deliveryOwner'] = shape_jira_person(fields.get(delivery_owner_field), avatar=True)
                if allocation_field:
                    details[key]['allocation'] = _allocation.allocation_value(fields.get(allocation_field))
                related = catch_up_lineage(issue, lineage, 'parent') if lineage else None
                if related:
                    details[key]['lineage'] = related
                # Extract initiative from parent if present
                parent = fields.get('parent')
                if parent and parent.get('key'):
                    parent_fields = parent.get('fields') or {}
                    parent_type = parent_fields.get('issuetype') or {}
                    type_name = (parent_type.get('name') or '').lower()
                    hierarchy_level = parent_type.get('hierarchyLevel')
                    if roles is not None:
                        is_ancestor = (ancestor_term is not None and (
                            str(parent_type.get('id') or '') == ancestor_term[1] if ancestor_term[0] == 'id'
                            else type_name == ancestor_term[1].lower()))
                        if ancestor_term is not None and parent_type and not is_ancestor:
                            misses.append(key)
                    else:
                        is_ancestor = type_name == 'initiative' or hierarchy_level == 0
                    if is_ancestor:
                        details[key]['initiative'] = {
                            'key': parent['key'],
                            'summary': parent_fields.get('summary'),
                        }
        except Exception as exc:
            log_warning(f'Epic batch fetch error: {exc}')
        return details, misses

    # Workers have no Flask request, so only a captured context may leave the caller's thread; the shared
    # runner bounds helpers process-wide.  A failed batch is logged and contributes nothing.
    outcome = run_batches(range(0, len(keys_list), batch_size), carry_jira_worker(fetch_batch),
                          max_concurrency=max_concurrency if reads_off_request(context) else 1)
    outcome.raise_if_failed()
    for details, misses in outcome.results:
        epic_details.update(details)
        if ancestor_misses is not None:
            ancestor_misses.extend(misses)
    return epic_details


def allocation_stamps(issues, epic_details, roles, allocation_types=()):
    """DELIVERY: stamp ``allocationClass`` on each Initiative record and return ``{issue key: its Initiative's
    class}``; an issue without a readable Initiative is ``'none'``.  No Jira request."""
    classes = _allocation.initiative_classes(epic_details, roles.allocation_field_id, allocation_types)
    for key, record in (epic_details or {}).items():
        record['allocationClass'] = classes[str(key).strip().upper()]
    return _allocation.stamp_issues(issues, classes)


def derive_epic_jql(base_jql: str, team_ids=None, roles=None) -> str:
    """Attempt to derive an epic query from a story query by swapping Story→Epic.

    With admitted ``roles`` other than the Legacy Epic-compatibility adapter, the
    grouping-parent query is built from the mapped parent type, never by text swap.
    """
    if roles is not None and not roles.uses_epic_link:
        jql = roles.parent_search_jql(env_jql_query=JQL_QUERY)
        excluded = EPIC_EMPTY_EXCLUDED_STATUSES if roles.is_legacy else _planning_work.discovery_excluded_statuses(readiness=False)
        if excluded:
            quoted = ', '.join(f'"{s}"' for s in excluded)
            jql = add_clause_to_jql(jql, f'status not in ({quoted})')
        return add_clause_to_jql(jql, roles.team_clause(team_ids)) if roles.is_legacy else jql
    if not base_jql:
        base_jql = ''

    jql = base_jql
    replacements = [
        ('type = Story', 'type = Epic'),
        ('type=Story', 'type=Epic'),
        ('type = "Story"', 'type = "Epic"'),
        ("type = 'Story'", "type = 'Epic'"),
        ('issuetype = Story', 'issuetype = Epic'),
        ('issuetype=Story', 'issuetype=Epic'),
        ('issuetype = "Story"', 'issuetype = "Epic"'),
        ("issuetype = 'Story'", "issuetype = 'Epic'"),
    ]
    replaced = False
    for old, new in replacements:
        if old in jql:
            jql = jql.replace(old, new)
            replaced = True

    if not replaced:
        jql = add_clause_to_jql(jql, 'type = Epic') if jql else 'type = Epic'

    if EPIC_EMPTY_EXCLUDED_STATUSES:
        quoted = ', '.join(f'"{s}"' for s in EPIC_EMPTY_EXCLUDED_STATUSES)
        jql = add_clause_to_jql(jql, f'status not in ({quoted})')

    team_ids = [t.strip() for t in (team_ids or []) if t and str(t).strip()]
    if team_ids:
        if len(team_ids) == 1:
            jql = add_clause_to_jql(jql, f'"Team[Team]" = "{team_ids[0]}"')
        else:
            quoted_teams = ', '.join(f'"{t}"' for t in team_ids)
            jql = add_clause_to_jql(jql, f'"Team[Team]" in ({quoted_teams})')
    return jql


def issue_has_sprint(value):
    if value is None:
        return False
    if isinstance(value, list):
        return any(issue_has_sprint(item) for item in value)
    if isinstance(value, dict):
        return any(value.get(key) for key in ('id', 'name', 'state'))
    if isinstance(value, str):
        return bool(value.strip())
    return True


def fetch_epics_for_empty_alert(jql, headers, team_field_id, epic_name_field, sprint_field_id=None, scope_team_ids=None, scope_team_labels=None, scope_sprint_label=None, complete_alert_scope=False, epic_keys=None, roles=None, context=None, with_completeness=False):
    """Fetch epics matching the current sprint/team filters so UI can flag epics with 0 stories.

    ``context`` (a captured auth context) lets the read run on a worker without the Flask request. ``with_completeness``
    (#311) returns ``{epics, complete}`` from the same single read instead of the list existing callers receive."""
    epic_jql = derive_epic_jql(remove_team_filter_from_jql(jql), EPIC_EMPTY_TEAM_IDS, roles=roles)
    if roles is None or roles.uses_epic_link:
        epic_jql = add_sprint_label_alternative_to_jql(epic_jql, scope_sprint_label)
    scope_clause = _group_config_service.build_epic_alert_scope_clause(scope_team_ids, scope_team_labels, normalize_team_ids)
    if scope_clause:
        epic_jql = add_clause_to_jql(epic_jql, scope_clause)
    elif roles is not None and not roles.is_legacy:
        # no Team aliases: an unscoped query would list every open Initiative in the projects (nothing in scope to read)
        return {'epics': [], 'complete': True} if with_completeness else []
    if epic_keys:
        epic_jql = add_clause_to_jql(epic_jql, f'issueKey in ({", ".join(quote_jql_value(key) for key in epic_keys)})')
    return fetch_epics_for_alert_scope_service(
        epic_jql, team_field_id, epic_name_field, sprint_field_id,
        search_request=jira_search_request if context is None else partial(jira_search_request, context=context),
        parent_name_field_default=PARENT_NAME_FIELD_DEFAULT,
        build_team_value=build_team_value,
        extract_team_name=extract_team_name,
        complete_alert_scope=complete_alert_scope,
        log_warning_fn=log_warning,
        allocation_field_id=(roles.allocation_field_id or None) if roles is not None and not roles.is_legacy else None,
        allocation_value=_allocation.allocation_value,
        with_completeness=with_completeness,
    )


def collect_task_search_pages(tasks_jqls, search, *, fields_list, max_results, page_size):
    """Read the task queries by the strict terminal-page rule (#311 spec section 7), recording completeness evidence.

    Returns ``{issues, names, total, complete, capped, failed_response, failed_jql}``. ``complete`` is true only when every
    query ended on a terminal page and nothing was capped; ``capped`` when the cap stopped a nonfinal search or left a query
    unread. A non-200 stops at once with ``failed_response`` (the route keeps its existing error answer); a 200 whose body is not
    a JSON object raises, as the loop did before #311."""
    issues, names, total = [], {}, None
    complete, capped = True, False
    for tasks_jql in tasks_jqls:
        if len(issues) >= max_results:
            complete, capped = False, True  # a further query left unread
            break
        next_page_token, seen_tokens, terminal = None, set(), False
        while len(issues) < max_results:
            payload = {'jql': tasks_jql, 'maxResults': min(page_size, max_results - len(issues)), 'fields': fields_list}
            if next_page_token:
                payload['nextPageToken'] = next_page_token
            response = search(payload)
            log_debug(f'Jira search page response status={response.status_code}')
            if response.status_code != 200:
                return {'issues': issues, 'names': names, 'total': total, 'complete': False, 'capped': False,
                        'failed_response': response, 'failed_jql': tasks_jql}
            # A 200 that is not a JSON object raises as before (the route's uncached error answer for every caller), never a
            # silent partial result that Catch Up would also receive and cache.
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError('Jira search page is not a JSON object')
            state, token = classify_search_page(data, seen_tokens)
            if not names:
                names = data.get('names', {}) or {}
            total = data.get('total', total)
            if isinstance(data.get('issues'), list):
                issues.extend(data['issues'])
            if state != 'nonfinal':
                terminal = state == 'terminal'
                break
            seen_tokens.add(token)
            next_page_token = token
        else:
            capped = True  # the cap stopped a search whose last page was nonfinal
        complete = complete and terminal
    return {'issues': issues, 'names': names, 'total': total, 'complete': complete and not capped, 'capped': capped,
            'failed_response': None, 'failed_jql': None}


def fetch_backlog_epics_for_alert(jql, headers, team_field_id, sprint_field_id, epic_link_field, roles=None):
    """Fetch backlog epics and count open child stories that are still sprinted."""
    epic_jql = derive_epic_jql(jql, EPIC_EMPTY_TEAM_IDS, roles=roles)
    epic_jql = add_clause_to_jql(epic_jql, 'assignee is not EMPTY')
    epic_jql = add_clause_to_jql(epic_jql, 'component is not EMPTY')
    if sprint_field_id:
        epic_jql = add_clause_to_jql(epic_jql, f'"{sprint_field_id}" is EMPTY')

    epic_fields = ['summary', 'status', 'assignee', 'components', 'labels']
    if team_field_id and team_field_id not in epic_fields:
        epic_fields.append(team_field_id)
    if sprint_field_id and sprint_field_id not in epic_fields:
        epic_fields.append(sprint_field_id)

    payload = {
        'jql': epic_jql,
        'maxResults': 250,
        'fields': epic_fields
    }
    resp = jira_search_request(payload)
    if resp.status_code != 200:
        log_warning(f'Backlog epic fetch failed: status={resp.status_code}')
        return []

    issues = (resp.json() or {}).get('issues', []) or []
    epics = []
    epic_keys = []
    for issue in issues:
        fields = issue.get('fields', {}) or {}
        raw_team = fields.get(team_field_id) if team_field_id else None
        team_value = build_team_value(raw_team) if raw_team is not None else None
        team_name = extract_team_name(raw_team) if raw_team is not None else None
        assignee = fields.get('assignee') or {}
        status = fields.get('status') or {}
        epics.append({
            'key': issue.get('key'),
            'summary': fields.get('summary'),
            'status': {'name': status.get('name')} if status else None,
            'assignee': shape_jira_person(assignee, avatar=True),
            'components': [c.get('name') for c in (fields.get('components') or []) if c.get('name')],
            'labels': fields.get('labels') or [],
            'team': team_value,
            'teamName': team_name,
            'teamId': team_value.get('id') if isinstance(team_value, dict) else None,
            'fields': {
                'customfield_10101': fields.get(sprint_field_id) if sprint_field_id else None
            },
            'cleanupStoryCount': 0,
        })
        if issue.get('key'):
            epic_keys.append(issue.get('key'))

    if not epics or not sprint_field_id:
        return epics

    quoted_keys = ', '.join(epic_keys)
    children_jql = f'("Epic Link" in ({quoted_keys}) OR parent in ({quoted_keys})) AND issuetype != Epic'
    if roles is not None:
        children_jql = f'{roles.children_clause(quoted_keys)} AND {roles.non_parent_clause()}'
    child_payload = {
        'jql': children_jql,
        'maxResults': 250,
        'fields': [epic_link_field, 'parent', 'status', sprint_field_id]
    }
    child_resp = jira_search_request(child_payload)
    if child_resp.status_code != 200:
        log_warning(f'Backlog child fetch failed: status={child_resp.status_code}')
        return epics

    cleanup_counts = {}
    for issue in (child_resp.json() or {}).get('issues', []) or []:
        fields = issue.get('fields', {}) or {}
        epic_key = fields.get(epic_link_field) if epic_link_field else None
        if not epic_key:
            epic_key = (fields.get('parent') or {}).get('key')
        if not epic_key:
            continue
        status_name = str((fields.get('status') or {}).get('name') or '').strip().lower()
        if status_name in {'done', 'killed', 'incomplete'}:
            continue
        if not issue_has_sprint(fields.get(sprint_field_id)):
            continue
        cleanup_counts[epic_key] = cleanup_counts.get(epic_key, 0) + 1

    for epic in epics:
        epic['cleanupStoryCount'] = cleanup_counts.get(epic.get('key'), 0)
    return epics


def _paged_child_rows(search, jql, fields):
    """Every row of one child query as ``(rows, failed_status)``; a non-200 page keeps the rows read before it."""
    rows, next_page_token = [], None
    while True:
        payload = {'jql': jql, 'maxResults': 250, 'fields': fields}
        if next_page_token:
            payload['nextPageToken'] = next_page_token
        resp = search(payload)
        if resp.status_code != 200:
            return rows, resp.status_code
        data = resp.json() or {}
        issues = data.get('issues', []) or []
        if not issues:
            return rows, None
        rows.extend(issues)
        next_page_token = data.get('nextPageToken')
        if data.get('isLast', not next_page_token) or not next_page_token:
            return rows, None


def _read_child_queries(queries, context=None, max_concurrency=1):
    """``(jql, fields)`` queries read in query order; side by side only with a browser-bound auth ``context``."""
    search = jira_search_request if context is None else partial(jira_search_request, context=context)
    outcome = run_batches(queries, carry_jira_worker(lambda query: _paged_child_rows(search, *query)),
                          max_concurrency=max_concurrency if reads_off_request(context) else 1)
    outcome.raise_if_failed()
    return outcome.results


def _child_epic_key(issue, epic_link_field):
    fields_obj = issue.get('fields', {}) or {}
    epic_key = fields_obj.get(epic_link_field) if epic_link_field else None
    return epic_key or (fields_obj.get('parent') or {}).get('key')


def fetch_story_counts_for_epics(epic_keys, headers, epic_link_field, failures=None, roles=None, context=None,
                                 max_concurrency=1):
    """Return total Story counts for each epic key.

    Prefer counting via the Epic Link field (company-managed Jira). If that yields zero for an epic,
    fall back to counting via `parent` (team-managed projects / some Jira configs).
    A non-200 page appends its status to `failures` (when given) so callers can refuse the partial counts.
    With a captured auth `context` the 40-key batches run side by side, up to `max_concurrency`.
    """
    failures = [] if failures is None else failures
    epic_keys = [k for k in (epic_keys or []) if k]
    if not epic_keys:
        return {}

    counts = {k: 0 for k in epic_keys}
    batch_size = 40
    batches, queries = [], []
    non_parent = roles.non_parent_clause() if roles is not None else 'issuetype != Epic'
    for start in range(0, len(epic_keys), batch_size):
        batch = epic_keys[start:start + batch_size]
        quoted_keys = ', '.join(f'"{k}"' for k in batch)
        if epic_link_field:
            combined_jql = f'(("Epic Link" in ({quoted_keys})) OR (parent in ({quoted_keys}))) AND {non_parent}'
            fields = [epic_link_field, 'parent']
        else:
            combined_jql = f'parent in ({quoted_keys}) AND {non_parent}'
            fields = ['parent']
        batches.append(set(batch))
        queries.append((combined_jql, fields))

    for batch, (rows, failed_status) in zip(batches, _read_child_queries(queries, context, max_concurrency)):
        if failed_status is not None:
            failures.append(failed_status)
        for issue in rows:
            epic_key = _child_epic_key(issue, epic_link_field)
            if epic_key in batch:
                counts[epic_key] += 1

    return counts


def mark_child_data_completeness(epic, roles, failures):
    """Combined model only: stamp `childDataComplete` on a parent whose child counts came from a read that had a failed page.

    The fetchers return partial counts on a non-200 page; a partial count must never read as empty or ready to close.
    Legacy payloads are unchanged (no field).
    """
    if roles is not None and not roles.is_legacy:
        epic['childDataComplete'] = not failures


def fetch_story_distribution_for_epics(epic_keys, headers, epic_link_field, selected_sprint, team_field_id=None, failures=None, roles=None,
                                      context=None, max_concurrency=1):
    """Return selected/future not-completed story counts for each epic key.

    selectedActionableByTeam breaks the selected-sprint open count down by the
    story's Team[Team] id so the Needs Stories alert can tell which labeled teams
    are still missing a sprint story even when other teams already created one.
    A non-200 page appends its status to `failures` (when given) so callers can refuse the partial counts.
    With a captured auth `context` the per-batch queries run side by side, up to `max_concurrency`.
    """
    failures = [] if failures is None else failures
    epic_keys = [k for k in (epic_keys or []) if k]
    if not epic_keys:
        return {}
    non_parent = roles.non_parent_clause() if roles is not None else 'issuetype != Epic'

    distribution = {
        key: {
            'selectedStories': 0,
            'selectedActionableStories': 0,
            'futureOpenStories': 0,
            'openStoriesOutsideSelected': 0,
            'selectedActionableByTeam': {}
        } for key in epic_keys
    }
    batch_size = 40

    def is_actionable_selected_status(raw_status):
        name = str(raw_status or '').strip().lower()
        return name not in ('blocked', 'done', 'killed', 'incomplete')

    def child_query(where_clause, batch_keys, fields):
        quoted_keys = ', '.join(f'"{k}"' for k in batch_keys)
        if epic_link_field:
            return f'{where_clause} AND (("Epic Link" in ({quoted_keys})) OR (parent in ({quoted_keys})))', fields
        return f'{where_clause} AND parent in ({quoted_keys})', fields

    def count_selected(rows):
        for issue in rows:
            fields_obj = issue.get('fields', {}) or {}
            epic_key = _child_epic_key(issue, epic_link_field)
            if epic_key not in distribution:
                continue
            distribution[epic_key]['selectedStories'] += 1
            status_name = ((fields_obj.get('status') or {}).get('name') if isinstance(fields_obj.get('status'), dict) else None)
            if is_actionable_selected_status(status_name):
                distribution[epic_key]['selectedActionableStories'] += 1
                if team_field_id:
                    by_team = distribution[epic_key]['selectedActionableByTeam']
                    for team_id in extract_team_ids(fields_obj.get(team_field_id)):
                        by_team[team_id] = by_team.get(team_id, 0) + 1

    def count_bucket(bucket_name):
        def count(rows):
            for issue in rows:
                epic_key = _child_epic_key(issue, epic_link_field)
                if epic_key in distribution:
                    distribution[epic_key][bucket_name] += 1
        return count

    sprint_ref = 'Sprint'
    if roles is not None and not roles.is_legacy:
        sprint_ref = _planning_work.custom_field_ref(roles.sprint_field_id)
        if sprint_ref is None:
            raise WorkConfigError('configuration_incomplete', paths=['fields.sprint.fieldId'])
    selected_clause = ''
    if selected_sprint:
        selected_clause = f'{sprint_ref} = {selected_sprint} AND {non_parent}'
    future_clause = f'{sprint_ref} in futureSprints() AND {non_parent} AND status not in ("Done","Killed","Incomplete")'
    outside_selected_clause = (
        f'{non_parent} AND status not in ("Done","Killed","Incomplete") AND ({sprint_ref} != {selected_sprint} OR {sprint_ref} is EMPTY)'
        if selected_sprint else
        f'{non_parent} AND status not in ("Done","Killed","Incomplete")'
    )

    child_fields = [epic_link_field, 'parent'] if epic_link_field else ['parent']
    selected_fields = child_fields + ['status'] + ([team_field_id] if team_field_id else [])
    selected_where = (f'{roles.sprint_clause(selected_sprint) if roles is not None else "Sprint = " + str(selected_sprint)} AND {non_parent}'
                      if selected_sprint else '')
    counters, queries = [], []
    for start in range(0, len(epic_keys), batch_size):
        batch = epic_keys[start:start + batch_size]
        if selected_clause:
            counters.append(count_selected)
            queries.append(child_query(selected_where, batch, selected_fields))
        counters.append(count_bucket('futureOpenStories'))
        queries.append(child_query(future_clause, batch, child_fields))
        counters.append(count_bucket('openStoriesOutsideSelected'))
        queries.append(child_query(outside_selected_clause, batch, child_fields))

    for count, (rows, failed_status) in zip(counters, _read_child_queries(queries, context, max_concurrency)):
        if failed_status is not None:
            failures.append(failed_status)
        count(rows)

    return distribution


def _json_selector_args(payload, names=('quarter', 'configurationId', 'configurationRevision')):
    """MultiDict of the work selectors in a JSON body; a malformed (non-string) value stays malformed."""
    from werkzeug.datastructures import MultiDict
    args = MultiDict()
    for name in names:
        if name not in payload or payload[name] is None:
            continue
        value = payload[name]
        if name == 'configurationRevision' and isinstance(value, int) and not isinstance(value, bool):
            value = str(value)
        args.add(name, value if isinstance(value, str) else '\x00')
    return args


def admit_quarter_work_request(auth_context, args, quarter_hint=None):
    """``(WorkRequest | None, error_response | None)`` for a quarter-addressed stats request."""
    from backend.routes import work_request as _work_request
    return _work_request.admit(args, auth_context, quarter_hint=quarter_hint)


def admit_last_n_request(auth_context, payload):
    """Admit Last N through the selected configuration only, before any scope getter or Jira call.

    Unpromoted workspaces keep the quarterless request (``(None, None)``).  After promotion the body
    must carry ``quarter``, ``configurationId`` and ``configurationRevision``.
    """
    from backend.routes import work_request as _work_request
    from backend.routes import work_structure_routes as work_routes
    args = _json_selector_args(payload)
    work_request, error = _work_request.admit(args, auth_context)
    if error is not None or work_request is None:
        return work_request, error
    if not args.getlist('configurationId') or not args.getlist('configurationRevision'):
        return None, work_routes.work_error_response(WorkConfigError('configuration_required'))
    return work_request, None


def _sprint_name_quarter(sprint_name):
    """The canonical quarter a Sprint name denotes, else None (stats address periods by quarter name)."""
    try:
        from backend.services import work_structure as _ws
        _ws.parse_quarter(sprint_name)
        return sprint_name
    except WorkConfigError:
        return None


def work_error_json(error):
    body, status = error.response()
    return jsonify(body), status


def admit_epm_work_request(auth_context, tab, sprint):
    """``(WorkRequest | None, error_response | None)`` for an EPM read; None keeps the Legacy flat path.

    The Active tab admits its selected Sprint id through its source (id -> quarter -> configuration);
    other tabs have no Sprint and need an explicit viewed quarter after promotion.
    """
    validation = validate_epm_tab_sprint(tab, sprint)
    if validation:
        return None, (jsonify(validation[0]), validation[1])
    if not should_apply_epm_sprint(tab):
        return admit_quarter_work_request(auth_context, request.args)
    selectors = {}
    for name in ('quarter', 'configurationId', 'configurationRevision'):
        values = request.args.getlist(name)
        if values:
            selectors[name] = values[0] if len(values) == 1 else ['duplicate']
    groups, error = admit_sprint_id_groups(auth_context, [sprint], selectors)
    if error is not None or groups is None:
        return None, error
    return groups[0][0], None


def admit_work_request(auth_context, sprint_id=None):
    """``(WorkRequest | None, error_response | None)`` for the viewed quarter (None = Legacy flat path)."""
    from backend.routes import work_request as _work_request
    return _work_request.admit(request.args, auth_context, sprint_id=sprint_id or None)


@measure_task_load
def fetch_tasks(include_team_name=False):
    """Fetch tasks from Jira API."""
    lane_helpers = []  # Jira reads started beside the lane; joined below, so none outlives the response
    try:
        request_started = time.perf_counter()
        timings_ms = {}
        include_debug_timings = request.args.get('debugTimings', '').strip().lower() in ('1', 'true', 'yes')
        def record_timing(name, started_at):
            timings_ms[name] = round((time.perf_counter() - started_at) * 1000, 1)

        # Get sprint parameter from query string
        parse_started = time.perf_counter()
        sprint = request.args.get('sprint', '')
        sprint_name = request.args.get('sprintName', '').strip()
        team = request.args.get('team', '').strip()
        group_id = request.args.get('groupId', '').strip() or 'default'
        team_ids_param = request.args.get('teamIds', '').strip()
        team_labels_param = request.args.get('teamLabels', '').strip()
        epic_keys_param = request.args.get('epicKeys', '').strip()
        project_filter = request.args.get('project', '').strip().lower()
        request_purpose = request.args.get('purpose', 'dashboard').strip().lower() or 'dashboard'
        force_refresh = request.args.get('refresh', '').lower() in ('1', 'true')
        team_ids = normalize_team_ids([t.strip() for t in team_ids_param.split(',') if t.strip()])
        team_label_values = list(dict.fromkeys(t.strip() for t in team_labels_param.split(',') if t.strip()))
        epic_keys_filter = sorted({t.strip() for t in epic_keys_param.split(',') if t.strip()})
        use_template = bool(team_ids and JQL_QUERY_TEMPLATE)
        lightweight_ready_to_close = request_purpose == 'ready-to-close'
        is_epic_refresh = request_purpose == EPIC_REFRESH_PURPOSE
        record_timing('parse_params', parse_started)
        auth_context_started = time.perf_counter()
        auth_context = current_request_auth_context()
        record_timing('auth_context', auth_context_started)
        admission_started = time.perf_counter()
        work_request, work_error = admit_work_request(auth_context, sprint)
        if work_error is not None:
            return work_error
        roles = work_request.roles if work_request is not None else None
        work_context = work_request.context if work_request is not None else None
        lineage = tasks_lineage_scope(work_request, lightweight_ready_to_close)
        department = None
        if roles is not None and not roles.is_legacy:
            department, department_error = classified_department(auth_context, request.args.get('groupId'))
            if department_error is not None:
                return department_error
            team_ids = team_ids or normalize_team_ids(department.get('teamIds') or [])
            use_template = bool(team_ids and JQL_QUERY_TEMPLATE)
        if project_filter in ('product', 'tech') and (roles is None or roles.is_legacy):
            denied_response, denied_status = project_access_denied_response(auth_context, project_filter)
            if denied_response is not None:
                return denied_response, denied_status
        record_timing('admission', admission_started)
        groups_started = time.perf_counter()
        saved_team_labels = (_group_config_service.resolve_group_team_label_values({'groups': [department]} if department is not None else load_request_effective_groups(auth_context), group_id, team_ids, normalize_team_ids)
                             if request.args.get('groupId', '').strip() and team_ids else [])
        team_label_values = _group_config_service.merge_team_label_values(saved_team_labels, team_label_values)
        record_timing('groups', groups_started)
        raw_cache_key = build_tasks_cache_key(
            sprint, group_id, project_filter, team_ids, team_label_values,
            include_team_name, use_template, request_purpose, epic_keys_filter, sprint_name=sprint_name,
            configuration=work_context, department=department, lineage=lineage[2] if lineage else None,
        )
        cache_generation = get_jira_issue_cache_generation()
        measurement_campaign = getattr(g, 'measurement_campaign', None)
        cache_enabled = jira_home_partitioned_process_cache_enabled(auth_context)
        cache_key = build_jira_home_process_cache_key(auth_context, raw_cache_key)
        cached_entry = None
        if cache_enabled:
            with _cache_lock:
                cached_entry = TASKS_CACHE.get(cache_key)
        if cache_enabled and not force_refresh and not is_epic_refresh and cached_entry and (time.time() - cached_entry.get('timestamp', 0)) < TASKS_CACHE_TTL_SECONDS:
            mark_task_cache_hit(cached_entry.get('completeness', 'unknown'))
            cached_response = jsonify(cached_entry.get('data') or {})
            cached_response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
            cached_response.headers['Pragma'] = 'no-cache'
            cached_response.headers['Expires'] = '0'
            cached_response.headers['Server-Timing'] = f"cache;dur=1, groups;dur={timings_ms['groups']}"
            if measurement_campaign is not None:
                from backend.routes.dev_routes import publish_tagged_legacy
                return publish_tagged_legacy(measurement_campaign, g.measurement_step, g.measurement_lane, auth_context, lambda: cached_response)
            return cached_response

        auth_started = time.perf_counter()
        headers = None
        record_timing('auth_headers', auth_started)

        # Build JQL query with sprint filter if provided
        jql_started = time.perf_counter()
        base_jql = roles.base_jql(JQL_QUERY) if roles is not None else ('' if use_template else build_base_jql())
        jql = _planning_scope.build_task_discovery_jql(
            base_jql, team_ids, sprint, roles=roles, team_jql_template=JQL_QUERY_TEMPLATE)

        if team and team.lower() != 'all' and not use_template and not team_ids:
            jql = add_clause_to_jql(jql, roles.team_clause([team]) if roles is not None else f'"Team[Team]" = {team}')

        # Apply project filter — use config-typed projects when available, else env vars
        if project_filter in ('product', 'tech') and (roles is None or roles.is_legacy):
            typed = roles.projects if roles is not None else get_selected_projects_typed()
            if typed:
                matching_keys = [item['key'] for item in typed if item['type'] == project_filter]
                if matching_keys:
                    jql = remove_project_filter_from_jql(jql)
                    if len(matching_keys) == 1:
                        jql = add_clause_to_jql(jql, f'project = "{matching_keys[0]}"')
                    else:
                        quoted = ', '.join(f'"{k}"' for k in matching_keys)
                        jql = add_clause_to_jql(jql, f'project in ({quoted})')
            else:
                project_name = JIRA_PRODUCT_PROJECT if project_filter == 'product' else JIRA_TECH_PROJECT
                jql = add_clause_to_jql(jql, f'project = "{project_name}"')

        if not lightweight_ready_to_close:
            jql = _planning_scope.append_task_planning_clause(
                jql, roles=roles, issue_types=None if roles is not None else get_configured_issue_types())

        tasks_jql = '' if (lightweight_ready_to_close and epic_keys_filter) else jql
        if lightweight_ready_to_close:
            tasks_jql = add_clause_to_jql(tasks_jql, roles.non_parent_clause() if roles is not None else 'issuetype != Epic')
        tasks_jqls = [tasks_jql]
        if epic_keys_filter:
            epic_key_batch_size = 40 if lightweight_ready_to_close else len(epic_keys_filter)
            tasks_jqls = []
            for start in range(0, len(epic_keys_filter), epic_key_batch_size):
                quoted_epics = ', '.join(f'"{key}"' for key in epic_keys_filter[start:start + epic_key_batch_size])
                tasks_jqls.append(add_clause_to_jql(tasks_jql, roles.children_clause(quoted_epics) if roles is not None else f'("Epic Link" in ({quoted_epics}) OR parent in ({quoted_epics}))'))
        record_timing('build_jql', jql_started)

        field_ids_started = time.perf_counter()
        if roles is not None:
            # Promoted: the admitted configuration's mapped fields only (no process-wide field caches).
            team_field_id = roles.team_field_id
            sprint_field_id = roles.sprint_field_id
            story_points_field_id = roles.story_points_field_id
            epic_link_field_id = (resolve_epic_link_field_id(headers, context=auth_context)
                                  if roles.uses_epic_link else None)
        else:
            team_field_id = resolve_team_field_id(headers, context=auth_context)
            epic_link_field_id = resolve_epic_link_field_id(headers, context=auth_context)
            sprint_field_id = get_sprint_field_id()
            story_points_field_id = get_story_points_field_id()
        record_timing('field_ids', field_ids_started)
        scoped_alert_fetchers = ((partial(fetch_epics_for_empty_alert, roles=roles), partial(fetch_story_counts_for_epics, roles=roles),
                                  partial(fetch_story_distribution_for_epics, roles=roles))
                                 if roles is not None else
                                 (fetch_epics_for_empty_alert, fetch_story_counts_for_epics, fetch_story_distribution_for_epics))
        scoped_epics_fetcher, scoped_counts_fetcher, scoped_distribution_fetcher = scoped_alert_fetchers
        # Only a full new-model Catch Up read reports workTypes (observed names, mismatched links).
        report_work_types = roles is not None and not roles.is_legacy and request_purpose == 'dashboard' and not epic_keys_filter
        ancestor_misses = [] if report_work_types else None
        scoped_details_fetcher = (partial(fetch_epic_details_bulk, roles=roles, ancestor_misses=ancestor_misses,
                                          **({'lineage': lineage, 'context': auth_context} if lineage else {}))
                                  if roles is not None else fetch_epic_details_bulk)
        scoped_derive_epic_jql = partial(derive_epic_jql, roles=roles) if roles is not None else derive_epic_jql
        scoped_counts_available = bool(epic_link_field_id) or (roles is not None and not roles.uses_epic_link)

        if request_purpose == EPIC_ALERTS_PURPOSE:  # one epic's alert object; never cached, no story fetch
            bundle = epic_refresh_call(True, fetch_epic_alert_bundle, *scoped_alert_fetchers, epic_key=epic_keys_filter[0], jql=jql, headers=headers,
                                       team_field_id=team_field_id, epic_link_field_id=epic_link_field_id, sprint_field_id=sprint_field_id,
                                       sprint=sprint, team_ids=team_ids, team_label_values=team_label_values, sprint_name=sprint_name,
                                       counts_available=(True if (roles is not None and scoped_counts_available) else None))
            bundle_response = jsonify(bundle)
            bundle_response.headers.update({'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache'})
            return bundle_response

        # Prepare request parameters for search endpoint
        if lightweight_ready_to_close:
            fields_list = [
                'status',
                'parent'
            ]
        else:
            fields_list = [
                'summary',
                'status',
                'priority',
                'issuetype',
                'assignee',
                'updated',
                story_points_field_id,  # Story Points
                'parent',
                'project',
                'subtasks'
            ]
        if sprint_field_id and sprint_field_id not in fields_list:
            fields_list.append(sprint_field_id)
        if epic_link_field_id and epic_link_field_id not in fields_list:
            fields_list.append(epic_link_field_id)
        if team_field_id:
            fields_list.append(team_field_id)
        if lineage:
            fields_list.append('issuelinks')  # reduced to `fields.lineage` below; never returned raw
        stamps_allocation = (roles is not None and not roles.is_legacy and not lightweight_ready_to_close
                             and request_purpose != 'alerts')  # alerts keep only outcomes

        max_results = 250
        page_size = 100

        log_info(
            f'Jira task fetch start purpose={request_purpose} sprint={sprint or "all"} '
            f'project={project_filter or "all"} mode={"lightweight" if lightweight_ready_to_close else "full"}'
        )

        # The epicsInScope query reads only the lane JQL, so it runs beside the story search on a helper that
        # carries the captured auth context; without a free process-wide slot it runs after the search as before.
        # The search never asks for `expand=names`, so the names-map fallbacks cannot change its fields.
        scope_future = None
        if not is_epic_refresh and not lightweight_ready_to_close:
            scope_future = start_lane_helper(lane_helpers, auth_context, scoped_epics_fetcher, jql, headers, team_field_id, None, sprint_field_id, team_ids, team_label_values, sprint_name, complete_alert_scope=(request_purpose == 'alerts'), context=auth_context, with_completeness=(request_purpose != 'alerts'))

        jira_fetch_started = time.perf_counter()
        collected = collect_task_search_pages(tasks_jqls, partial(epic_refresh_call, is_epic_refresh, jira_search_request),
                                              fields_list=fields_list, max_results=max_results, page_size=page_size)
        if collected['failed_response'] is not None:
            response = collected['failed_response']
            log_error(f'Jira search failed: status={response.status_code}')
            try:
                error_json = response.json()
                log_debug(f'Jira error payload keys={sorted((error_json or {}).keys()) if isinstance(error_json, dict) else "non-dict"}')
            except Exception:
                pass
            error_response = jsonify({
                'error': f'Jira API error: {response.status_code}',
                'details': f'Jira returned status {response.status_code}',
                'jql_used': collected['failed_jql']
            })
            error_response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
            error_response.headers['Pragma'] = 'no-cache'
            error_response.headers['Expires'] = '0'
            return error_response, response.status_code
        collected_issues, names_map, total_issues = collected['issues'], collected['names'], collected['total']
        record_timing('jira_search', jira_fetch_started)

        data = {
            'issues': collected_issues,
            'names': names_map,
            'total': total_issues,
            'startAt': 0,
            'maxResults': max_results
        }

        if total_issues is None:
            total_issues = len(collected_issues)

        if not team_field_id and roles is None:
            team_field_id = next((k for k, v in names_map.items() if str(v).lower() == 'team[team]'), None)
        epic_link_field = epic_link_field_id or (resolve_epic_link_field_id(headers, names_map, context=auth_context)
                                                 if roles is None or roles.uses_epic_link else None)
        epic_name_field = next((k for k, v in names_map.items() if str(v).lower() == 'epic name'), None)
        epic_keys = set()
        normalize_started = time.perf_counter()
        for issue in collected_issues:
            fields = issue.get('fields', {})

            raw_team = None
            if team_field_id and fields.get(team_field_id) is not None:
                raw_team = fields.get(team_field_id)

            if raw_team is not None:
                team_name = extract_team_name(raw_team)
                fields['team'] = build_team_value(raw_team)
                fields['teamName'] = team_name
                fields['teamId'] = fields['team'].get('id') if isinstance(fields['team'], dict) else None

            parent_fields = fields.get('parent', {}).get('fields', {})
            if parent_fields.get('summary'):
                fields['parentSummary'] = parent_fields.get('summary')

            epic_key = None
            if roles is not None:
                epic_key = roles.epic_key_of(issue, epic_link_field)
            elif epic_link_field and fields.get(epic_link_field):
                epic_key = fields.get(epic_link_field)
            elif fields.get('parent') and fields['parent'].get('key') and \
                    fields['parent'].get('fields', {}).get('issuetype', {}).get('name', '').lower() == 'epic':
                epic_key = fields['parent'].get('key')

            if epic_key:
                fields['epicKey'] = epic_key
                epic_keys.add(epic_key)
        record_timing('normalize_tasks', normalize_started)

        enrich_epics_started = time.perf_counter()
        epics_scope_complete = False
        if is_epic_refresh:
            epic_details = epic_refresh_call(True, scoped_details_fetcher, epic_keys_filter, headers, epic_name_field)
            epics_in_scope = []
        elif lightweight_ready_to_close:
            epic_details = {}
            if epic_keys_filter:
                # The Epic lookup and the open-child queries are independent: read them side by side.
                fetch_epics_by_keys = partial(
                    fetch_epics_by_keys_for_alert_service,
                    epic_keys_filter,
                    jql,
                    team_field_id,
                    epic_name_field,
                    sprint_field_id,
                    search_request=partial(jira_search_request, context=auth_context),
                    derive_epic_jql=scoped_derive_epic_jql,
                    remove_team_filter_from_jql=remove_team_filter_from_jql,
                    add_clause_to_jql=add_clause_to_jql,
                    parent_name_field_default=PARENT_NAME_FIELD_DEFAULT,
                    build_team_value=build_team_value,
                    extract_team_name=extract_team_name,
                    log_warning_fn=log_warning,
                )
                epics_future = start_lane_helper(lane_helpers, auth_context, fetch_epics_by_keys)
                # Authoritative open-child signal for the ready-to-close rule.
                # fetch_story_distribution_for_epics paginates to completion, so it
                # cannot silently drop children the way the 250-capped task list can.
                # With selected_sprint left empty, openStoriesOutsideSelected counts
                # every non-terminal child across all sprints — a still-open
                # future-sprint story therefore keeps the epic out of "Ready to Close".
                child_read_failures = []
                open_child_distribution = scoped_distribution_fetcher(
                    epic_keys_filter, headers, epic_link_field, '', failures=child_read_failures,
                    context=auth_context, max_concurrency=JIRA_BATCH_CONCURRENCY,
                )
                epics_in_scope = epics_future.result() if epics_future is not None else fetch_epics_by_keys()
                for epic in epics_in_scope:
                    counts = open_child_distribution.get(epic.get('key')) or {}
                    epic['openChildCount'] = int(counts.get('openStoriesOutsideSelected', 0) or 0)
                    mark_child_data_completeness(epic, roles, child_read_failures)
            else:
                epics_in_scope = scoped_epics_fetcher(jql, headers, team_field_id, epic_name_field, sprint_field_id, team_ids, team_label_values, sprint_name, complete_alert_scope=(request_purpose == 'alerts'))
        else:
            epic_details = scoped_details_fetcher(epic_keys, headers, epic_name_field, context=auth_context,
                                                  max_concurrency=JIRA_BATCH_CONCURRENCY)
            scope_result = (scope_future.result() if scope_future is not None else
                            scoped_epics_fetcher(jql, headers, team_field_id, epic_name_field, sprint_field_id, team_ids, team_label_values, sprint_name, complete_alert_scope=(request_purpose == 'alerts'), with_completeness=(request_purpose != 'alerts')))
            # #311: the paged sibling answers `{epics, complete}`; the complete alert scope raises rather than return a partial list.
            epics_in_scope, epics_scope_complete = ((scope_result['epics'], bool(scope_result['complete'])) if isinstance(scope_result, dict)
                                                    else (scope_result, request_purpose == 'alerts'))
        record_timing('epic_enrichment', enrich_epics_started)
        if report_work_types:  # from the raw rows, before trimming; cached with the response
            work_types_started = time.perf_counter()
            data['workTypes'] = {'digest': work_context.digest, **roles.summarize_links(collected_issues, epic_details, ancestor_misses)}
            record_timing('work_types', work_types_started)

        if epic_keys_filter:
            epic_filter_set = set(epic_keys_filter)
            epics_in_scope = [epic for epic in epics_in_scope if epic.get('key') in epic_filter_set]
        if request_purpose == 'alerts':
            enrich_counts_started = time.perf_counter()
            epic_scope_keys = [e.get('key') for e in epics_in_scope]
            child_read_failures = []
            if JIRA_AUTH_MODE == AUTH_MODE_ATLASSIAN_OAUTH:
                # Counts beside the distribution; each runs its own batches side by side with the captured context.
                read_counts = (partial(scoped_counts_fetcher, epic_scope_keys, headers, epic_link_field,
                                       failures=child_read_failures, context=auth_context,
                                       max_concurrency=JIRA_BATCH_CONCURRENCY)
                               if (epic_link_field or scoped_counts_available) else None)
                counts_future = start_lane_helper(lane_helpers, auth_context, read_counts) if read_counts is not None else None
                epic_story_distribution = scoped_distribution_fetcher(
                    epic_scope_keys, headers, epic_link_field, sprint, team_field_id=team_field_id,
                    failures=child_read_failures, context=auth_context, max_concurrency=JIRA_BATCH_CONCURRENCY)
                epic_story_counts = (counts_future.result() if counts_future is not None else
                                     read_counts() if read_counts is not None else None)
            else:
                with ThreadPoolExecutor(max_workers=2) as pool:
                    future_epic_story_counts = (
                        submit_with_performance(pool, scoped_counts_fetcher, epic_scope_keys, headers, epic_link_field, failures=child_read_failures)
                        if (epic_link_field or scoped_counts_available) else None
                    )
                    future_epic_story_distribution = submit_with_performance(pool,
                        scoped_distribution_fetcher, epic_scope_keys, headers, epic_link_field, sprint, team_field_id=team_field_id, failures=child_read_failures
                    )
                    epic_story_counts = future_epic_story_counts.result() if future_epic_story_counts else None
                    epic_story_distribution = future_epic_story_distribution.result()
            record_timing('epic_counts_distribution', enrich_counts_started)
            apply_epic_enrichment(epics_in_scope, epic_story_counts, epic_story_distribution)
            for epic in epics_in_scope:
                mark_child_data_completeness(epic, roles, child_read_failures)
        slim_build_started = time.perf_counter()
        classifications = allocation_stamps(collected_issues, epic_details, roles, _allocation.department_allocation_types(department)) if stamps_allocation else None
        slim_issues = []
        for issue in collected_issues:
            fields = issue.get('fields', {})
            status = fields.get('status') or {}
            priority = fields.get('priority') or {}
            issuetype = fields.get('issuetype') or {}
            assignee = fields.get('assignee') or {}
            project_field = fields.get('project') or {}
            if lightweight_ready_to_close:
                slim_issues.append({
                    'key': issue.get('key'),
                    'fields': {
                        'status': {'name': status.get('name')} if status else None,
                        'team': fields.get('team'),
                        'teamName': fields.get('teamName'),
                        'teamId': fields.get('teamId'),
                        'epicKey': fields.get('epicKey'),
                        'customfield_10101': fields.get(sprint_field_id) if sprint_field_id else None
                    }
                })
            else:
                slim_issue = {
                    'id': issue.get('id'),
                    'key': issue.get('key'),
                    'fields': {
                        'summary': fields.get('summary'),
                        'status': {'name': status.get('name')} if status else None,
                        'priority': {'name': priority.get('name')} if priority else None,
                        'issuetype': {'name': issuetype.get('name')} if issuetype else None,
                        'assignee': shape_jira_person(assignee, avatar=True),
                        'updated': fields.get('updated'),
                        'customfield_10004': fields.get(story_points_field_id),
                        'team': fields.get('team'),
                        'teamName': fields.get('teamName'),
                        'teamId': fields.get('teamId'),
                        'epicKey': fields.get('epicKey'),
                        'customfield_10101': fields.get(sprint_field_id) if sprint_field_id else None,
                        'parentSummary': fields.get('parentSummary'),
                        'projectKey': project_field.get('key', ''),
                        'projectName': project_field.get('name', '')
                    }
                }
                if classifications is not None:
                    slim_issue['fields']['projectClassification'] = classifications.get(issue.get('key'), 'none')
                related = catch_up_lineage(issue, lineage, 'planning') if lineage else None
                if related:
                    slim_issue['fields']['lineage'] = related
                subtask_summary = build_embedded_subtask_summary(fields.get('subtasks'))
                if subtask_summary.get('total', 0) > 0:
                    slim_issue['fields']['subtaskSummary'] = subtask_summary
                slim_issues.append(slim_issue)
        record_timing('build_response', slim_build_started)

        data['issues'] = slim_issues
        data['epics'] = epic_details
        if is_epic_refresh:
            data.update(epic_refresh_meta(len(slim_issues), max_results, epic_keys_filter, epic_details))
        data['epicsInScope'] = epics_in_scope
        # #311 additive cohort evidence (spec section 7): terminal pages, never a row count; `total` stays as Jira reported it.
        data['meta'] = {'capped': collected['capped'], 'complete': collected['complete'], 'epicsInScopeComplete': epics_scope_complete}
        data['teamFieldId'] = team_field_id
        if include_debug_timings:
            timings_ms['issueCount'] = len(slim_issues)
            timings_ms['epicKeyCount'] = len(epic_keys)
            timings_ms['epicsInScopeCount'] = len(epics_in_scope)
            data['debugTimingsMs'] = timings_ms

        log_info(f'Tasks fetch success issues={len(data.get("issues", []))}')
        timings_ms['total'] = round((time.perf_counter() - request_started) * 1000, 1)
        log_info(
            f'⏱️ tasks-with-team-name timing purpose={request_purpose} sprint={sprint or "all"} '
            f'project={project_filter or "all"} issues={len(slim_issues)} epics={len(epics_in_scope)} '
            f'timings_ms={timings_ms}'
        )
        def publish_result():
            if cache_enabled and not is_epic_refresh:
                cache_store_started = time.perf_counter()
                with _cache_lock:
                    if get_jira_issue_cache_generation() == cache_generation:
                        TASKS_CACHE[cache_key] = {'timestamp': time.time(), 'data': {key: value for key, value in data.items() if key != 'debugTimingsMs'}, 'completeness': 'capped' if collected['capped'] else ('complete' if collected['complete'] else 'partial')}
                record_timing('cache_store', cache_store_started)
            if cache_enabled and is_epic_refresh:
                evict_scope_entries(TASKS_CACHE, _cache_lock, lambda purpose: build_jira_home_process_cache_key(
                    auth_context, build_tasks_cache_key(sprint, group_id, project_filter, team_ids, team_label_values,
                                                        include_team_name, use_template, purpose, None, sprint_name=sprint_name, configuration=work_context, department=department,
                                                        lineage=lineage[2] if lineage else None)))
            serialize_started = time.perf_counter()
            response = jsonify(data)
            record_timing('serialize', serialize_started)
            response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
            response.headers['Pragma'] = 'no-cache'
            response.headers['Expires'] = '0'
            tokens = [f'{key.replace("_", "-")};dur={timings_ms[key]}' for key in
                      ('auth_context', 'admission', 'groups', 'build_jql', 'field_ids', 'jira_search', 'normalize_tasks',
                       'epic_enrichment', 'work_types', 'epic_counts_distribution', 'build_response', 'serialize')
                      if key in timings_ms]
            if tokens: response.headers['Server-Timing'] = ', '.join(tokens)
            return response
        if measurement_campaign is not None:
            from backend.routes.dev_routes import publish_tagged_legacy
            return publish_tagged_legacy(measurement_campaign, g.measurement_step, g.measurement_lane, auth_context, publish_result)
        return publish_result()

    except AuthError as error:
        if error.code == "auth_required":
            payload, status = oauth_auth_required_payload()
            return jsonify(payload), status
        return auth_error_response(error, 401)
    except AlertEpicScopeTooLarge:
        log_warning('Alert Epic scope exceeded its ceiling')
        error_response = jsonify({'error': 'alert_scope_too_large', 'message': 'This Department is too large for Epic alerts.'})
        error_response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
        return error_response, 422
    except Exception:
        logger.exception('Failed to fetch tasks from Jira')
        error_response = jsonify({
            'error': 'Failed to fetch tasks from Jira',
            'message': 'Jira tasks could not be loaded. Try again later.'
        })
        error_response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
        return error_response, 500
    finally:
        # An early or failed return must not leave Jira work, its helper slot or its DB connection running.
        wait(lane_helpers)


def fetch_issues_by_keys(keys, fields_list, context=None, max_concurrency=1, strict=False, deadline=None):
    """Fetch issues by keys in batches."""
    return _jira_client.fetch_issues_by_keys(
        keys,
        fields_list,
        search_request=jira_search_request,
        context=context,
        log_warning_fn=log_warning,
        max_concurrency=max_concurrency, strict=strict, deadline=deadline,
    )


def fetch_issues_by_jql(jql, fields_list, max_results=500, context=None, search_request=None):
    """Fetch issues by JQL with pagination (`search_request` lets EPM pass its strict page adapter)."""
    return _jira_client.fetch_issues_by_jql(
        jql,
        fields_list,
        max_results=max_results,
        search_request=search_request or jira_search_request,
        context=context,
        log_warning_fn=log_warning,
    )


def build_scenario_jql(filters, roles=None):
    sprint = filters.get('sprint')
    teams = [t for t in (filters.get('teams') or []) if t]
    if teams and JQL_QUERY_TEMPLATE:
        jql = apply_team_ids_to_template(teams)
    else:
        jql = roles.base_jql(JQL_QUERY) if roles is not None else build_base_jql()
        if teams:
            # Strip any Team[Team] filters from the base JQL before applying group teams.
            jql = remove_team_filter_from_jql(jql)
            quoted = ', '.join(f'"{t}"' for t in teams)
            jql = add_clause_to_jql(jql, roles.team_clause(teams) if roles is not None else f'"Team[Team]" in ({quoted})')

    if sprint:
        sprint_ref = roles.sprint_ref if roles is not None else 'Sprint'
        if str(sprint).isdigit():
            jql = add_clause_to_jql(jql, f"{sprint_ref} = {sprint}")
        else:
            jql = add_clause_to_jql(jql, f'{sprint_ref} = "{sprint}"')

    projects = [p for p in (filters.get('projects') or []) if p]
    if projects:
        quoted = ', '.join(f'"{p}"' for p in projects)
        jql = add_clause_to_jql(jql, f'project in ({quoted})')

    epics = [e for e in (filters.get('epics') or []) if e]
    if epics:
        quoted = ', '.join(f'"{e}"' for e in epics)
        jql = add_clause_to_jql(jql, roles.children_clause(quoted) if roles is not None else f'("Epic Link" in ({quoted}) OR parent in ({quoted}))')

    # Apply issue type filter from config (exclude epics etc.)
    issue_types = [] if roles is not None else get_configured_issue_types()
    if roles is not None:
        jql = add_clause_to_jql(jql, roles.planning_clause())
    if issue_types:
        if len(issue_types) == 1:
            jql = add_clause_to_jql(jql, f'type = "{issue_types[0]}"')
        else:
            quoted_types = ', '.join(f'"{t}"' for t in issue_types)
            jql = add_clause_to_jql(jql, f'type in ({quoted_types})')

    return jql


def build_issue_snapshot(issue, team_field_id=None, epic_link_field_id=None, roles=None):
    """Build a compact issue snapshot for dependency rendering."""
    fields = issue.get('fields', {}) or {}
    raw_team = None
    if team_field_id and fields.get(team_field_id) is not None:
        raw_team = fields.get(team_field_id)

    team_name = None
    team_id = None
    if raw_team is not None:
        team_name = extract_team_name(raw_team)
        team_value = build_team_value(raw_team)
        if isinstance(team_value, dict):
            team_id = team_value.get('id')

    epic_key = None
    if roles is not None:
        epic_key = roles.epic_key_of(issue, epic_link_field_id)
    elif epic_link_field_id and fields.get(epic_link_field_id):
        epic_key = fields.get(epic_link_field_id)
    elif fields.get('parent') and fields['parent'].get('key') and \
            fields['parent'].get('fields', {}).get('issuetype', {}).get('name', '').lower() == 'epic':
        epic_key = fields['parent'].get('key')

    assignee_name = None
    if fields.get('assignee'):
        assignee_name = fields['assignee'].get('displayName') or fields['assignee'].get('name')

    return {
        'key': issue.get('key'),
        'summary': fields.get('summary'),
        'issuetype': fields.get('issuetype', {}).get('name') if fields.get('issuetype') else None,
        'status': fields.get('status', {}).get('name') if fields.get('status') else None,
        'priority': fields.get('priority', {}).get('name') if fields.get('priority') else None,
        'storyPoints': fields.get(roles.story_points_field_id if roles is not None else get_story_points_field_id()),
        'teamName': team_name,
        'teamId': team_id,
        'epicKey': epic_key,
        'assignee': assignee_name
    }


def collect_dependencies(keys, context=None, max_concurrency=1, strict=False, deadline=None, roles=None):
    """Fetch dependency links for a set of issues; strict raises JiraBatchIncomplete with the partial map."""
    keys = sorted({str(k).strip() for k in keys if str(k).strip()})
    if not keys:
        return {}

    def normalize_link_text(value):
        return str(value or '').strip().lower()

    def has_block_marker(*values):
        return any('block' in normalize_link_text(value) for value in values if value)

    def has_depend_marker(*values):
        return any('depend' in normalize_link_text(value) for value in values if value)

    def resolve_link_direction(category, relation, direction, base_key, linked_key):
        relation_text = normalize_link_text(relation)
        if category == 'block':
            base_blocks = 'block' in relation_text and 'blocked by' not in relation_text
            base_blocked = 'blocked by' in relation_text
            if base_blocks:
                return base_key, linked_key
            if base_blocked:
                return linked_key, base_key
            return (base_key, linked_key) if direction == 'outward' else (linked_key, base_key)
        if category == 'dependency':
            base_depends = 'depend' in relation_text and 'depended on' not in relation_text
            base_depended = 'depended on' in relation_text
            if base_depends:
                return linked_key, base_key
            if base_depended:
                return base_key, linked_key
            return (linked_key, base_key) if direction == 'outward' else (base_key, linked_key)
        return None, None

    auth_context = context if context is not None else (current_request_auth_context() if has_request_context() else None)
    if roles is not None:
        team_field_id = roles.team_field_id
        epic_link_field_id = resolve_epic_link_field_id(None, context=auth_context) if roles.uses_epic_link else None
    else:
        team_field_id = resolve_team_field_id(None, context=auth_context)
        epic_link_field_id = resolve_epic_link_field_id(None, context=auth_context)

    fields_list = [
        'summary',
        'status',
        'priority',
        'issuetype',
        roles.story_points_field_id if roles is not None else get_story_points_field_id(),
        'parent',
        'issuelinks'
    ]
    if epic_link_field_id and epic_link_field_id not in fields_list:
        fields_list.append(epic_link_field_id)
    if team_field_id and team_field_id not in fields_list:
        fields_list.append(team_field_id)

    # Cap 1 keeps today's implicit per-call context; above it, workers (no request context) carry the resolved one.
    worker_context = current_jira_auth_context(auth_context) if max_concurrency > 1 else None
    failures = []

    def fetch_round(round_keys):
        try:
            return fetch_issues_by_keys(round_keys, fields_list, context=worker_context,
                                        max_concurrency=max_concurrency, strict=strict, deadline=deadline)
        except JiraBatchIncomplete as error:
            failures.append(error)
            return error.partial or []

    issues = fetch_round(keys)
    issue_map = {}
    linked_keys = set()
    for issue in issues:
        snapshot = build_issue_snapshot(issue, team_field_id, epic_link_field_id, roles=roles)
        if snapshot.get('key'):
            issue_map[snapshot['key']] = snapshot
        for link in issue.get('fields', {}).get('issuelinks', []) or []:
            linked = link.get('outwardIssue') or link.get('inwardIssue')
            if linked and linked.get('key'):
                linked_keys.add(linked['key'])

    missing_linked = sorted(linked_keys - set(issue_map.keys()))
    if missing_linked and not failures:
        linked_issues = fetch_round(missing_linked)
        for issue in linked_issues:
            snapshot = build_issue_snapshot(issue, team_field_id, epic_link_field_id, roles=roles)
            if snapshot.get('key'):
                issue_map[snapshot['key']] = snapshot

    dependencies = {}
    for issue in issues:
        base_key = issue.get('key')
        if not base_key:
            continue
        links = issue.get('fields', {}).get('issuelinks', []) or []
        entries = []
        for link in links:
            type_info = link.get('type', {}) or {}
            type_name = type_info.get('name')
            type_inward = type_info.get('inward')
            type_outward = type_info.get('outward')
            linked_issue = link.get('outwardIssue')
            direction = 'outward'
            relation = type_outward
            if linked_issue is None:
                linked_issue = link.get('inwardIssue')
                direction = 'inward'
                relation = type_inward
            if not linked_issue or not linked_issue.get('key'):
                continue
            category = None
            if has_block_marker(type_name, type_inward, type_outward):
                category = 'block'
            elif has_depend_marker(type_name, type_inward, type_outward):
                category = 'dependency'
            if category is None:
                continue
            linked_key = linked_issue.get('key')
            prereq_key, dependent_key = resolve_link_direction(
                category,
                relation,
                direction,
                base_key,
                linked_key
            )
            linked_snapshot = issue_map.get(linked_key)
            if not linked_snapshot:
                linked_snapshot = {
                    'key': linked_key,
                    'summary': linked_issue.get('fields', {}).get('summary'),
                    'issuetype': linked_issue.get('fields', {}).get('issuetype', {}).get('name'),
                    'status': linked_issue.get('fields', {}).get('status', {}).get('name'),
                    'storyPoints': linked_issue.get('fields', {}).get(
                        roles.story_points_field_id if roles is not None else get_story_points_field_id()),
                    'teamName': None,
                    'teamId': None,
                    'epicKey': None
                }
            entries.append({
                **linked_snapshot,
                'direction': direction,
                'relation': relation or type_name,
                'category': category,
                'typeName': type_name,
                'typeInward': type_inward,
                'typeOutward': type_outward,
                'prereqKey': prereq_key,
                'dependentKey': dependent_key
            })
        if entries:
            dependencies[base_key] = entries

    if failures:
        raise JiraBatchIncomplete(failures[0].reason, failures[0].rate_limited, partial=dependencies)
    return dependencies


def scenario_not_supported_response():
    return jsonify({
        'error': 'scenario_not_supported', 'status': 'error',
        'message': 'Scenario Planner is not available for this period.',
    }), 409


_SCENARIO_UNRESOLVED_CODES = frozenset({
    'sprint_catalog_mismatch', 'configuration_required', 'work_configuration_setup_required',
})


def _scenario_resolve(auth_context, sprint_text, selectors):
    """WorkRequest of the Scenario's saved source; raises ``WorkConfigError``."""
    from werkzeug.datastructures import MultiDict
    from backend.routes import work_request as _work_request
    from backend.routes import work_structure_routes as work_routes
    from backend.services import work_structure as _ws
    if selectors:
        return _work_request.resolve(
            _json_selector_args(selectors), auth_context, sprint_id=sprint_text if sprint_text.isdigit() else None)
    if sprint_text.isdigit():
        with session_scope() as db_session:
            sources = resolve_request_catalog_sources(db_session, auth_context)
        if sources is None:
            raise WorkConfigError('sprint_catalog_mismatch')
        config, row = work_routes.admit_sprint_source(auth_context, sources, sprint_text)
        _ws.parse_quarter(row.get('name'))
        return _work_request.resolve(
            MultiDict([('quarter', row['name']), ('configurationId', config.configuration_id)]), auth_context)
    quarter = _sprint_name_quarter(sprint_text)
    if quarter is None:
        raise WorkConfigError('configuration_required')
    return _work_request.resolve(MultiDict([('quarter', quarter)]), auth_context)


def scenario_work_gate(auth_context, *, sprint=None, selectors=None, require_source=False):
    """``(WorkRequest | None, error_response | None)`` for a Scenario entry point.

    Unpromoted workspaces keep every path unchanged.  After promotion only a resolved, complete context
    may run (Legacy, or the new model with Epics as the scheduled items); unknown or unresolved source
    work answers 409 ``scenario_not_supported`` and an incomplete one its own 409 before the planner, a
    query or a reload.  Entry points that only carry stored-draft state pass when they name no source
    (``require_source=False``); stored Legacy history keeps its current rights.
    """
    from backend.routes import work_request as _work_request
    from backend.routes import work_structure_routes as work_routes
    entries, storage_error = _work_request.storage_guard(lambda: _work_request.active_entries(auth_context))
    if storage_error is not None:
        return None, storage_error
    if entries is None:
        return None, None
    selectors = {key: value for key, value in (selectors or {}).items() if value is not None}
    sprint_text = str(sprint).strip() if sprint not in (None, '') else ''
    if not selectors and not sprint_text:
        return (None, scenario_not_supported_response()) if require_source else (None, None)
    try:
        work_request = _scenario_resolve(auth_context, sprint_text, selectors)
    except WorkConfigError as error:
        if error.code in _SCENARIO_UNRESOLVED_CODES and not selectors:
            return None, scenario_not_supported_response()
        if error.code == 'invalid_quarter' and not selectors:
            return None, scenario_not_supported_response()
        return None, work_routes.work_error_response(error)
    except work_routes.SprintCatalogPending:
        return None, (jsonify({'error': 'sprint_catalog_pending'}), 503)
    except (ConfigStorageError, DatabaseConfigurationError, WorkspaceConfigFenceUnavailable):
        return None, work_routes.storage_unavailable_response()
    return work_request, None


def scenario_selectors(args, body=None):
    """Work selectors named by a Scenario request (query and JSON body); duplicates stay malformed."""
    selectors = {}
    for name in ('quarter', 'configurationId', 'configurationRevision'):
        values = list(args.getlist(name))
        if isinstance(body, dict) and body.get(name) is not None:
            values.append(body[name])
        if len(values) == 1:
            selectors[name] = values[0]
        elif values:
            selectors[name] = ['duplicate']
    return selectors


def scenario_planner():
    """Scenario planner endpoint."""
    auth_context = current_request_auth_context()
    cache_enabled = jira_home_process_cache_enabled(auth_context)
    if request.method == 'GET':
        if cache_enabled:
            with _cache_lock:
                if not SCENARIO_CACHE.get('data'):
                    return jsonify({'error': 'No scenario cached'}), 404
                return jsonify(SCENARIO_CACHE)
        return jsonify({'error': 'No scenario cached'}), 404

    try:
        payload = request.get_json(silent=True) or {}
        config_payload = payload.get('config') or {}
        filters = payload.get('filters') or {}

        # Admit the saved source and resolve a Legacy context before any moved getter, query or reload.
        if g.get('scenario_work_gate_done'):
            work_request, scenario_error = g.get('scenario_work_request'), None  # captured by a draft reload
        else:
            work_request, scenario_error = scenario_work_gate(auth_context, sprint=filters.get('sprint'), require_source=True)
        if scenario_error is not None:
            return scenario_error
        roles = work_request.roles if work_request is not None else None

        sprint_label = (work_request.context.quarter if work_request is not None
                        else resolve_sprint_label(filters.get('sprint'), cache_enabled=cache_enabled))
        quarter_start, quarter_end = quarter_dates_from_label(sprint_label)

        # Build sprint boundaries (selected + previous/next neighbors)
        sprint_boundaries = None
        if cache_enabled and sprint_label and roles is None:
            cache_data = load_sprints_cache() or {}
            cached_sprints = cache_data.get('sprints') or []
            # Sort chronologically by name (e.g. 2025Q4, 2026Q1, 2026Q2)
            sorted_sprints = sorted(cached_sprints, key=lambda s: s.get('name', ''))
            selected_idx = None
            for i, s in enumerate(sorted_sprints):
                if s.get('name') == sprint_label:
                    selected_idx = i
                    break
            if selected_idx is not None:
                def _sprint_boundary(s):
                    return {'id': s.get('id'), 'name': s.get('name'),
                            'startDate': s.get('startDate'), 'endDate': s.get('endDate')}
                sprint_boundaries = {
                    'selected': _sprint_boundary(sorted_sprints[selected_idx]),
                    'previous': _sprint_boundary(sorted_sprints[selected_idx - 1]) if selected_idx > 0 else None,
                    'next': _sprint_boundary(sorted_sprints[selected_idx + 1]) if selected_idx < len(sorted_sprints) - 1 else None,
                }
        start_date = parse_iso_date(config_payload.get('start_date')) or quarter_start or date.today()
        quarter_end_date = parse_iso_date(config_payload.get('quarter_end_date')) or quarter_end or (start_date + timedelta(days=90))
        anchor_date = parse_iso_date(config_payload.get('anchor_date')) if config_payload.get('anchor_date') else None

        scenario_config = ScenarioConfig(
            start_date=start_date,
            quarter_end_date=quarter_end_date,
            anchor_date=anchor_date,
            sp_to_weeks=2.0,
            team_sizes={},
            vacation_weeks={},
            sickleave_buffer=0.0,
            wip_limit=1,
            lane_mode=config_payload.get('lane_mode', 'team'),
        )

        headers = None
        team_field_id = roles.team_field_id if roles is not None else resolve_team_field_id(None, context=auth_context)
        # Epic Link is only the Legacy Story->Epic relationship; a new-model Epic groups by its parent.
        epic_link_field_id = (resolve_epic_link_field_id(None, context=auth_context)
                              if roles is None or roles.uses_epic_link else None)
        story_points_field_id = roles.story_points_field_id if roles is not None else get_story_points_field_id()

        fields_list = [
            'summary',
            'status',
            'priority',
            'issuetype',
            'assignee',
            'updated',
            story_points_field_id,
            'parent',
            'startDate',
            'duedate',
            'timetracking',
        ]
        if epic_link_field_id and epic_link_field_id not in fields_list:
            fields_list.append(epic_link_field_id)
        if team_field_id and team_field_id not in fields_list:
            fields_list.append(team_field_id)

        search_query = (filters.get('search') or '').strip().lower()
        team_filter_ids = {t for t in (filters.get('teams') or []) if t}
        scenario_jql = build_scenario_jql(filters, roles=roles)
        issues_raw = fetch_issues_by_jql(scenario_jql, fields_list)

        issues = []
        issue_keys = []
        issue_by_key = {}
        team_names = set()
        epic_keys = set()
        for issue in issues_raw:
            fields = issue.get('fields', {}) or {}
            raw_team = None
            if team_field_id and fields.get(team_field_id) is not None:
                raw_team = fields.get(team_field_id)
            team_name = extract_team_name(raw_team) if raw_team is not None else None
            team_id = None
            if raw_team is not None:
                team_value = build_team_value(raw_team)
                if isinstance(team_value, dict):
                    team_id = team_value.get('id')

            epic_key = None
            if roles is not None:
                epic_key = roles.epic_key_of(issue, epic_link_field_id)
            elif epic_link_field_id and fields.get(epic_link_field_id):
                epic_key = fields.get(epic_link_field_id)
            elif fields.get('parent') and fields['parent'].get('key') and \
                    fields['parent'].get('fields', {}).get('issuetype', {}).get('name', '').lower() == 'epic':
                epic_key = fields['parent'].get('key')

            assignee = fields.get('assignee') or {}
            issue_type = (fields.get('issuetype') or {}).get('name') or ''
            story_points = fields.get(story_points_field_id)
            priority = (fields.get('priority') or {}).get('name')
            status = (fields.get('status') or {}).get('name')
            jira_start_date = fields.get('startDate')   # ISO string or None
            jira_due_date = fields.get('duedate')       # ISO string or None
            time_tracking = fields.get('timetracking') or {}
            time_spent_seconds = time_tracking.get('timeSpentSeconds')
            issue_obj = Issue(
                key=issue.get('key'),
                summary=fields.get('summary') or '',
                issue_type=issue_type,
                team=team_name,
                assignee=assignee.get('displayName'),
                story_points=story_points,
                priority=priority,
                status=status,
                epic_key=epic_key,
                team_id=team_id,
            )
            if issue_obj.key:
                issues.append(issue_obj)
                issue_keys.append(issue_obj.key)
                if team_name:
                    team_names.add(team_name)
                if epic_key:
                    epic_keys.add(epic_key)
                issue_by_key[issue_obj.key] = {
                    'key': issue_obj.key,
                    'summary': issue_obj.summary,
                    'type': issue_type,
                    'team': team_name,
                    'team_id': team_id,
                    'assignee': issue_obj.assignee,
                    'sp': story_points,
                    'priority': priority,
                    'status': status,
                    'epicKey': epic_key,
                    'jiraStartDate': jira_start_date,
                    'jiraDueDate': jira_due_date,
                    'timeSpentSeconds': time_spent_seconds,
                }

        dependencies = collect_dependencies(issue_keys, **({'roles': roles} if roles is not None else {}))
        dependency_edges = {}
        edge_list = []
        edge_set = set()
        dependency_snapshots = {}
        for deps in dependencies.values():
            for dep in deps:
                if dep.get('key'):
                    dependency_snapshots[dep['key']] = dep

        for issue_key, deps in dependencies.items():
            for dep in deps:
                prereq_key = dep.get('prereqKey')
                dependent_key = dep.get('dependentKey')
                if not prereq_key or not dependent_key:
                    continue
                category = dep.get('category')
                edge_type = 'dependency' if category == 'dependency' else 'block' if category == 'block' else None
                if edge_type is None:
                    continue
                if prereq_key == dependent_key:
                    continue
                edge_id = (prereq_key, dependent_key, edge_type)
                if edge_id in edge_set:
                    continue
                edge_set.add(edge_id)
                edge_list.append({'from': prereq_key, 'to': dependent_key, 'type': edge_type})
                if edge_type in ('dependency', 'block'):
                    dependency_edges.setdefault(dependent_key, []).append(prereq_key)

        def matches_search(entry):
            if not search_query:
                return True
            key = (entry.get('key') or '').lower()
            summary = (entry.get('summary') or '').lower()
            return search_query in key or search_query in summary

        focus_keys = [
            key for key, entry in issue_by_key.items()
            if matches_search(entry) and (not team_filter_ids or entry.get('team_id') in team_filter_ids)
        ]

        adjacency = {}
        for edge in edge_list:
            adjacency.setdefault(edge['from'], set()).add(edge['to'])
            adjacency.setdefault(edge['to'], set()).add(edge['from'])

        focus_set = set(focus_keys)
        context_keys = set()
        for key in focus_set:
            context_keys.update(adjacency.get(key, set()))
        context_keys -= focus_set

        included_keys = focus_set | context_keys
        if not focus_set and not search_query:
            included_keys = set(issue_by_key.keys())
            focus_set = set(included_keys)

        for key in context_keys:
            if key in issue_by_key:
                continue
            snapshot = dependency_snapshots.get(key)
            if not snapshot:
                continue
            issue_by_key[key] = {
                'key': snapshot.get('key'),
                'summary': snapshot.get('summary') or '',
                'type': snapshot.get('issuetype'),
                'team': snapshot.get('teamName'),
                'team_id': snapshot.get('teamId'),
                'assignee': None,
                'sp': snapshot.get('storyPoints'),
                'priority': snapshot.get('priority'),
                'status': snapshot.get('status'),
                'epicKey': snapshot.get('epicKey'),
            }
            if snapshot.get('teamName'):
                team_names.add(snapshot.get('teamName'))
            if snapshot.get('epicKey'):
                epic_keys.add(snapshot.get('epicKey'))

        capacity_details = {}
        if sprint_label:
            capacity_keys = {}
            for name in team_names:
                normalized = normalize_capacity_team_name(name)
                if normalized:
                    capacity_keys[name] = normalized
            capacity_config = load_request_capacity_config(auth_context)
            if capacity_config.get('requiresResolution'):
                capacity_sizes = {}
            else:
                capacity_sizes, capacity_details = fetch_capacity_team_sizes(
                    sprint_label,
                    None,
                    team_names=sorted(set(capacity_keys.values())),
                    context=auth_context,
                    capacity_config=capacity_config,
                )
            scenario_config.team_sizes = {
                name: capacity_sizes.get(norm)
                for name, norm in capacity_keys.items()
                if capacity_sizes.get(norm) is not None
            }

        epic_summary_by_key = {}
        if epic_keys:
            epic_issues = fetch_issues_by_keys(sorted(epic_keys), ['summary'])
            for epic in epic_issues:
                fields = epic.get('fields') or {}
                epic_summary_by_key[epic.get('key')] = fields.get('summary')

        jira_base_url = auth_context.site_url or (JIRA_URL or '').rstrip('/')

        capacity_by_team = {}
        if sprint_label:
            for team_name in sorted(team_names):
                normalized = normalize_capacity_team_name(team_name)
                detail = capacity_details.get(normalized) if normalized else None
                size = detail.get('watchers') if detail else None
                capacity_by_team[team_name] = {
                    'size': size,
                    'capacityIssueKey': detail.get('issue_key') if detail else None,
                    'watchersCount': detail.get('watchers') if detail else None,
                    'devLead': detail.get('reporter') if detail else None
                }

        # Separate excluded-capacity issues (Ad Hoc, Interrupt, DevLead, etc.)
        # from the scheduling pipeline.  They get fixed sprint-window dates
        # instead of consuming assignee time slots.
        excluded_capacity_epics_raw = config_payload.get('excluded_capacity_epics') or []
        excluded_epic_set = {str(k).strip().upper() for k in excluded_capacity_epics_raw if k}
        log_info(f'[Scenario] excluded_capacity_epics from config: {excluded_capacity_epics_raw}')
        log_info(f'[Scenario] excluded_epic_set (normalized): {excluded_epic_set}')

        issue_objs = []
        excluded_issue_entries = []
        for key in included_keys:
            entry = issue_by_key.get(key)
            if not entry:
                continue
            epic = (entry.get('epicKey') or '').strip().upper()
            if excluded_epic_set and epic in excluded_epic_set:
                excluded_issue_entries.append(entry)
                continue
            issue_objs.append(Issue(
                key=entry.get('key'),
                summary=entry.get('summary') or '',
                issue_type=entry.get('type') or '',
                team=entry.get('team'),
                assignee=entry.get('assignee'),
                story_points=entry.get('sp'),
                priority=entry.get('priority'),
                status=entry.get('status'),
                epic_key=entry.get('epicKey'),
                team_id=entry.get('team_id'),
            ))

        log_info(f'[Scenario] excluded {len(excluded_issue_entries)} issues, scheduling {len(issue_objs)} regular issues')
        if excluded_issue_entries:
            log_info(f'[Scenario] excluded issue keys: {[e.get("key") for e in excluded_issue_entries]}')

        scheduled_list, scheduled_map = schedule_issues(issue_objs, dependency_edges, scenario_config)

        # Give excluded-capacity issues SP-proportional durations within the sprint.
        # Each starts at sprint start with width reflecting its SP — they run in
        # parallel (background capacity), not sequentially.
        total_weeks = max(1.0, (quarter_end_date - start_date).days / 7.0)
        for entry in excluded_issue_entries:
            sp = entry.get('sp')
            sp_val = float(sp) if sp is not None else 0.0
            duration_weeks = max(0.5, sp_val * scenario_config.sp_to_weeks) if sp_val > 0 else total_weeks
            exc_start = start_date
            exc_end = start_date + timedelta(weeks=duration_weeks)
            if exc_end > quarter_end_date:
                exc_end = quarter_end_date
            item = ScheduledIssue(
                key=entry.get('key'),
                summary=entry.get('summary') or '',
                lane=entry.get('team') or 'Unassigned',
                start_date=exc_start,
                end_date=exc_end,
                blocked_by=[],
                scheduled_reason='excluded_capacity',
                duration_weeks=duration_weeks,
                assignee=entry.get('assignee'),
            )
            scheduled_list.append(item)
            scheduled_map[entry.get('key')] = item
        scheduled_by_key = {item.key: item for item in scheduled_list}
        slack, critical = compute_slack(scheduled_map, dependency_edges, scenario_config.quarter_end_date)
        if app.debug:
            blocked_edges = [edge for edge in edge_list if edge.get('type') == 'block']
            for edge in blocked_edges[:20]:
                prereq_key = edge.get('from')
                dependent_key = edge.get('to')
                assert prereq_key != dependent_key
                prereq_item = scheduled_by_key.get(prereq_key)
                dependent_item = scheduled_by_key.get(dependent_key)
                prereq_start = prereq_item.start_date.isoformat() if prereq_item and prereq_item.start_date else None
                prereq_end = prereq_item.end_date.isoformat() if prereq_item and prereq_item.end_date else None
                dependent_start = dependent_item.start_date.isoformat() if dependent_item and dependent_item.start_date else None
                dependent_end = dependent_item.end_date.isoformat() if dependent_item and dependent_item.end_date else None
                log_debug(
                    "scenario blocked_by edge timing",
                    {
                        "prereqScheduled": bool(prereq_item),
                        "dependentScheduled": bool(dependent_item),
                        "prereqStart": prereq_start,
                        "prereqEnd": prereq_end,
                        "dependentStart": dependent_start,
                        "dependentEnd": dependent_end,
                    },
                )

        total_weeks = max(1.0, (scenario_config.quarter_end_date - scenario_config.start_date).days / 7.0)
        lane_usage = {}
        for item in scheduled_list:
            if item.duration_weeks is None:
                continue
            lane_usage[item.lane] = lane_usage.get(item.lane, 0.0) + item.duration_weeks

        bottleneck_lanes = sorted(lane_usage.keys(), key=lambda lane: lane_usage[lane], reverse=True)[:3]
        late_items = []
        unschedulable = []

        for item in scheduled_list:
            if item.key in slack:
                item.slack_weeks = slack[item.key]
                item.is_critical = item.key in critical
            if item.end_date and item.end_date > scenario_config.quarter_end_date:
                item.is_late = True
                late_items.append(item.key)
            if item.scheduled_reason != 'scheduled' and item.scheduled_reason != 'already_done':
                unschedulable.append(item.key)

        response_issues = []
        for key in sorted(included_keys):
            entry = issue_by_key.get(key)
            item = scheduled_by_key.get(key)
            if not entry:
                continue
            epic_key = entry.get('epicKey')
            response_issues.append({
                'key': key,
                'summary': entry.get('summary'),
                'type': entry.get('type'),
                'team': entry.get('team'),
                'team_id': entry.get('team_id'),
                'assignee': entry.get('assignee'),
                'sp': entry.get('sp'),
                'priority': entry.get('priority'),
                'status': entry.get('status'),
                'epicKey': epic_key,
                'epicSummary': epic_summary_by_key.get(epic_key),
                'start': item.start_date.isoformat() if item and item.start_date else None,
                'end': item.end_date.isoformat() if item and item.end_date else None,
                'blockedBy': item.blocked_by if item else [],
                'scheduledReason': item.scheduled_reason if item else 'context_only',
                'durationWeeks': item.duration_weeks if item else None,
                'slackWeeks': item.slack_weeks if item else None,
                'progressPct': item.progress_pct if item and item.progress_pct is not None else None,
                'isCritical': item.is_critical if item else False,
                'isLate': item.is_late if item else False,
                'isContext': key in context_keys,
                'url': f'{jira_base_url}/browse/{key}' if jira_base_url else None,
                'jiraStartDate': entry.get('jiraStartDate'),
                'jiraDueDate': entry.get('jiraDueDate'),
                'timeSpentSeconds': entry.get('timeSpentSeconds'),
            })

        result = {
            'generatedAt': datetime.now().isoformat(),
            'jira_base_url': jira_base_url,
            'config': {
                'start_date': scenario_config.start_date.isoformat(),
                'quarter_end_date': scenario_config.quarter_end_date.isoformat(),
                'sp_to_weeks': scenario_config.sp_to_weeks,
                'wip_limit': scenario_config.wip_limit,
                'sickleave_buffer': scenario_config.sickleave_buffer,
                'lane_mode': scenario_config.lane_mode,
                'sprint': sprint_label
            },
            'summary': {
                'critical_path': critical,
                'bottleneck_lanes': bottleneck_lanes,
                'late_items': late_items,
                'unschedulable': unschedulable,
                'deadline_met': len(late_items) == 0 and len(unschedulable) == 0,
            },
            'issues': response_issues,
            'dependencies': [edge for edge in edge_list if edge['from'] in included_keys and edge['to'] in included_keys],
            'capacity_by_team': capacity_by_team,
            'focus_set': {
                'focused_issue_keys': sorted(focus_set),
                'context_issue_keys': sorted(context_keys),
            },
            'sprintBoundaries': sprint_boundaries,
        }

        if cache_enabled:
            with _cache_lock:
                SCENARIO_CACHE['generatedAt'] = result['generatedAt']
                SCENARIO_CACHE['data'] = result

        return jsonify(result)
    except AuthError:
        payload, status = oauth_auth_required_payload()
        return jsonify(payload), status
    except Exception:
        logger.exception('Scenario error')
        return jsonify({'error': 'Failed to compute scenario', 'message': 'The scenario could not be computed. Try again later.'}), 500


def get_scenario_overrides():
    """Return overrides for a given scope_key, or empty overrides."""
    scope_key = request.args.get('scope_key', '').strip()
    if not scope_key:
        return jsonify({'overrides': {}})
    if database_storage_enabled():
        try:
            from backend.scenario_drafts import get_active_draft

            response = get_active_draft(
                scenario_draft_request_auth_context(),
                scope_key,
                legacy_loader=load_scenario_overrides,
            )
            active = response.get('activeDraft') or {}
            return jsonify({
                'overrides': active.get('overrides', {}),
                'activeDraft': response.get('activeDraft'),
                'versions': response.get('versions', []),
                'storage': 'db',
            })
        except AuthError as error:
            return auth_error_response(error, 401)
        except DatabaseConfigurationError:
            return jsonify({
                'error': 'config_storage_unavailable',
                'message': 'Scenario drafts require database-backed configuration storage.',
            }), 503
    data = load_scenario_overrides()
    entry = data.get('scenarios', {}).get(scope_key, {})
    return jsonify({'overrides': entry.get('overrides', {})})


def post_scenario_overrides():
    """Upsert overrides for a scope_key."""
    body = request.get_json(force=True, silent=True) or {}
    scope_key = (body.get('scope_key') or '').strip()
    if database_storage_enabled():
        if JIRA_AUTH_MODE == AUTH_MODE_ATLASSIAN_OAUTH:
            from backend.security.guards import require_token_bound_csrf_once
            csrf_response = require_token_bound_csrf_once(sys.modules[__name__])
            if csrf_response is not None:
                return csrf_response
        if not scope_key:
            return jsonify({'error': 'scope_key is required'}), 400
        try:
            from backend.scenario_drafts import get_active_draft

            response = get_active_draft(
                scenario_draft_request_auth_context(),
                scope_key,
            )
        except AuthError as error:
            return auth_error_response(error, 401)
        except DatabaseConfigurationError:
            return jsonify({
                'error': 'config_storage_unavailable',
                'message': 'Scenario drafts require database-backed configuration storage.',
            }), 503
        if body.get('baseDraftRevision') is None:
            return jsonify({
                'error': 'scenario_draft_revision_required',
                'message': 'Scenario draft writes require baseDraftRevision. Use POST /api/scenario/drafts.',
                'activeDraft': response.get('activeDraft'),
                'versions': response.get('versions', []),
                'storage': 'db',
            }), 409
        return jsonify({
            'error': 'scenario_draft_api_required',
            'message': 'Use POST /api/scenario/drafts to save database-backed scenario drafts.',
            'storage': 'db',
        }), 409
    if not scope_key:
        return jsonify({'error': 'scope_key is required'}), 400
    overrides = body.get('overrides', {})
    name = body.get('name', '')
    data = load_scenario_overrides()
    data.setdefault('scenarios', {})[scope_key] = {
        'scope_key': scope_key,
        'name': name,
        'updated_at': utc_now_iso(timespec='seconds'),
        'overrides': overrides,
    }
    save_scenario_overrides(data)
    return jsonify({'ok': True})


def fetch_stats_for_sprint(sprint_name, headers, team_field_id, team_ids=None, roles=None):
    """Fetch stories for a sprint and aggregate delivery stats by team/project."""
    base_jql = STATS_JQL_BASE or (roles.project_clause() if roles is not None else f'project in ("{JIRA_PRODUCT_PROJECT}","{JIRA_TECH_PROJECT}")')
    base_jql = strip_sprint_clause(base_jql)
    stats_team_ids = team_ids or get_stats_team_ids(roles)
    if stats_team_ids and not re.search(r'"Team\[Team\]"\s+in\s*\(', base_jql, flags=re.IGNORECASE) and \
            not re.search(r'"Team\[Team\]"\s*=\s*', base_jql, flags=re.IGNORECASE):
        if roles is not None:
            base_jql = add_clause_to_jql(base_jql, roles.team_clause(stats_team_ids))
        elif len(stats_team_ids) == 1:
            base_jql = add_clause_to_jql(base_jql, f'"Team[Team]" = "{stats_team_ids[0]}"')
        else:
            quoted = ', '.join(f'"{team_id}"' for team_id in stats_team_ids)
            base_jql = add_clause_to_jql(base_jql, f'"Team[Team]" in ({quoted})')
    if roles is not None and not roles.is_legacy:
        base_jql = add_clause_to_jql(base_jql, roles.planning_clause())  # Epics are the leaves; no Story double count
    jql = add_clause_to_jql(base_jql, f'{roles.sprint_ref if roles is not None else "Sprint"} in ("{sprint_name}")')
    if STATS_JQL_ORDER_BY and not re.search(r'order\s+by', jql, flags=re.IGNORECASE):
        jql = f"{jql} {STATS_JQL_ORDER_BY}"

    fields_list = [
        'status',
        'project',
        'priority',
        roles.story_points_field_id if roles is not None else get_story_points_field_id()  # Story Points
    ]
    if team_field_id and team_field_id not in fields_list:
        fields_list.append(team_field_id)

    page_size = 250
    next_page_token = None
    collected_issues = []
    total_issues = None

    while True:
        payload = {
            'jql': jql,
            'maxResults': page_size,
            'fields': fields_list
        }
        if next_page_token:
            payload['nextPageToken'] = next_page_token

        response = jira_search_request(payload)
        if response.status_code != 200:
            return None, response

        data = response.json()
        total_issues = data.get('total', total_issues)
        issues = data.get('issues', [])
        if not issues:
            break

        collected_issues.extend(issues)
        next_page_token = data.get('nextPageToken')
        if data.get('isLast', not next_page_token) or not next_page_token:
            break

    def normalize_status(value):
        return (value or '').strip().lower()

    def parse_points(value):
        try:
            if value is None:
                return 0.0
            return float(value)
        except Exception:
            return 0.0

    teams = {}
    projects_summary = {}
    totals = {
        'done': 0,
        'incomplete': 0,
        'killed': 0,
        'donePoints': 0.0,
        'incompletePoints': 0.0
    }

    for issue in collected_issues:
        fields = issue.get('fields', {}) or {}
        status_name = (fields.get('status') or {}).get('name', '')
        status_value = normalize_status(status_name)
        is_done = status_value == 'done'
        is_killed = status_value == 'killed'
        priority_name = (fields.get('priority') or {}).get('name', '') or 'Unspecified'

        points = parse_points(fields.get(roles.story_points_field_id if roles is not None else get_story_points_field_id()))
        project_name = (fields.get('project') or {}).get('name')
        project_key = (fields.get('project') or {}).get('key')
        project_label = project_name or project_key or 'Unknown Project'
        project_bucket = classify_project(project_label, project_key, roles=roles)

        raw_team = None
        if team_field_id and fields.get(team_field_id) is not None:
            raw_team = fields.get(team_field_id)
        team_ids = extract_team_ids(raw_team)
        if stats_team_ids:
            if not team_ids:
                continue
            if not any(team_id in stats_team_ids for team_id in team_ids):
                continue

        team_payload = build_team_value(raw_team) if raw_team is not None else {}
        team_id = None
        team_name = None
        if isinstance(team_payload, dict):
            team_id = team_payload.get('id') or (team_ids[0] if team_ids else None)
            team_name = team_payload.get('name')
        if not team_name:
            team_name = extract_team_name(raw_team)

        team_key = team_id or team_name or 'unknown'
        if team_key not in teams:
            teams[team_key] = {
                'id': team_id,
                'name': team_name or 'Unknown Team',
                'done': 0,
                'incomplete': 0,
                'killed': 0,
                'donePoints': 0.0,
                'incompletePoints': 0.0,
                'projects': {},
                'priorities': {}
            }

        team_entry = teams[team_key]
        if priority_name not in team_entry['priorities']:
            team_entry['priorities'][priority_name] = {'done': 0, 'incomplete': 0, 'killed': 0}
        if project_bucket not in team_entry['projects']:
            team_entry['projects'][project_bucket] = {
                'done': 0,
                'incomplete': 0,
                'killed': 0,
                'donePoints': 0.0,
                'incompletePoints': 0.0,
                'priorities': {}
            }

        if project_bucket not in projects_summary:
            projects_summary[project_bucket] = {
                'done': 0,
                'incomplete': 0,
                'killed': 0,
                'donePoints': 0.0,
                'incompletePoints': 0.0
            }

        if is_killed:
            team_entry['killed'] += 1
            team_entry['priorities'][priority_name]['killed'] += 1
            if priority_name not in team_entry['projects'][project_bucket]['priorities']:
                team_entry['projects'][project_bucket]['priorities'][priority_name] = {'done': 0, 'incomplete': 0, 'killed': 0}
            team_entry['projects'][project_bucket]['priorities'][priority_name]['killed'] += 1
            team_entry['projects'][project_bucket]['killed'] += 1
            projects_summary[project_bucket]['killed'] += 1
            totals['killed'] += 1
            continue

        if is_done:
            team_entry['done'] += 1
            team_entry['donePoints'] += points
            team_entry['priorities'][priority_name]['done'] += 1
            if priority_name not in team_entry['projects'][project_bucket]['priorities']:
                team_entry['projects'][project_bucket]['priorities'][priority_name] = {'done': 0, 'incomplete': 0, 'killed': 0}
            team_entry['projects'][project_bucket]['priorities'][priority_name]['done'] += 1
            team_entry['projects'][project_bucket]['done'] += 1
            team_entry['projects'][project_bucket]['donePoints'] += points
            projects_summary[project_bucket]['done'] += 1
            projects_summary[project_bucket]['donePoints'] += points
            totals['done'] += 1
            totals['donePoints'] += points
        else:
            team_entry['incomplete'] += 1
            team_entry['incompletePoints'] += points
            team_entry['priorities'][priority_name]['incomplete'] += 1
            if priority_name not in team_entry['projects'][project_bucket]['priorities']:
                team_entry['projects'][project_bucket]['priorities'][priority_name] = {'done': 0, 'incomplete': 0, 'killed': 0}
            team_entry['projects'][project_bucket]['priorities'][priority_name]['incomplete'] += 1
            team_entry['projects'][project_bucket]['incomplete'] += 1
            team_entry['projects'][project_bucket]['incompletePoints'] += points
            projects_summary[project_bucket]['incomplete'] += 1
            projects_summary[project_bucket]['incompletePoints'] += points
            totals['incomplete'] += 1
            totals['incompletePoints'] += points

    sorted_teams = sorted(
        teams.values(),
        key=lambda t: (t['name'] or '').lower()
    )

    stats_payload = {
        'sprint': sprint_name,
        'totals': totals,
        'projects': projects_summary,
        'teams': sorted_teams
    }
    return stats_payload, None


def get_stats_burnout_timezone():
    if ZoneInfo is None:
        return None
    try:
        return ZoneInfo(STATS_BURNOUT_TIMEZONE)
    except Exception:
        return None


def parse_jira_datetime(value):
    if not value:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    if raw.endswith('Z'):
        raw = raw[:-1] + '+00:00'
    try:
        return datetime.fromisoformat(raw)
    except Exception:
        pass
    for fmt in ('%Y-%m-%dT%H:%M:%S.%f%z', '%Y-%m-%dT%H:%M:%S%z'):
        try:
            return datetime.strptime(raw, fmt)
        except Exception:
            continue
    return None


def normalize_assignee_value(raw_assignee):
    if not raw_assignee:
        return {'id': None, 'name': 'Unassigned'}
    if isinstance(raw_assignee, dict):
        return {
            'id': raw_assignee.get('accountId') or raw_assignee.get('id'),
            'name': raw_assignee.get('displayName') or raw_assignee.get('name') or raw_assignee.get('emailAddress') or 'Unassigned'
        }
    return {'id': None, 'name': str(raw_assignee)}


def normalize_team_value_for_burnout(raw_team):
    if not raw_team:
        return {'id': None, 'name': 'Unknown Team'}
    if isinstance(raw_team, list):
        first = raw_team[0] if raw_team else None
        return normalize_team_value_for_burnout(first)
    payload = build_team_value(raw_team)
    if isinstance(payload, dict):
        return {
            'id': payload.get('id'),
            'name': payload.get('name') or extract_team_name(raw_team) or 'Unknown Team'
        }
    return {'id': None, 'name': extract_team_name(raw_team) or str(raw_team)}


def normalize_team_change_value(raw_id, raw_name):
    team_id = str(raw_id or '').strip() or None
    team_name = str(raw_name or '').strip() or None
    if not team_id and not team_name:
        return {'id': None, 'name': 'Unknown Team'}
    return {'id': team_id, 'name': team_name or team_id}


def resolve_sprint_date_bounds(sprint_label, cache_enabled=None):
    if cache_enabled is None:
        cache_enabled = jira_home_process_cache_enabled(_cache_policy_context())
    if cache_enabled:
        cache = load_sprints_cache() or {}
        for sprint in cache.get('sprints', []) or []:
            if str(sprint.get('name') or '').strip() != str(sprint_label or '').strip():
                continue
            start_value = str(sprint.get('startDate') or '')[:10]
            end_value = str(sprint.get('endDate') or '')[:10]
            start_date = parse_iso_date(start_value)
            end_date = parse_iso_date(end_value)
            if start_date and end_date:
                return start_date, end_date
    return quarter_dates_from_label(sprint_label)


def normalize_burnout_status_bucket(status_name):
    normalized = str(status_name or '').strip().lower()
    if normalized == 'done':
        return 'done'
    if normalized == 'killed':
        return 'killed'
    if normalized == 'incomplete':
        return 'incomplete'
    return None


def is_assignee_history_item(item):
    return str((item or {}).get('field') or '').strip().lower() == 'assignee'


def is_status_history_item(item):
    return str((item or {}).get('field') or '').strip().lower() == 'status'


def is_team_history_item(item, team_field_id):
    if not item:
        return False
    field_id = str(item.get('fieldId') or '').strip()
    field_name = str(item.get('field') or '').strip().lower()
    if team_field_id and field_id == str(team_field_id).strip():
        return True
    return field_name in ('team', 'team[team]')


def rewind_burnout_state_from_item(item, team_field_id, current_team, current_assignee):
    if is_assignee_history_item(item):
        from_id = str(item.get('from') or '').strip() or None
        from_name = str(item.get('fromString') or '').strip() or 'Unassigned'
        current_assignee = {'id': from_id, 'name': from_name}
    elif is_team_history_item(item, team_field_id):
        current_team = normalize_team_change_value(item.get('from'), item.get('fromString'))
    return current_team, current_assignee


def resolve_team_state_at_date(current_team, current_assignee, histories_desc, team_field_id, tz_info, target_date):
    if not target_date:
        return {
            'team': {'id': current_team.get('id'), 'name': current_team.get('name') or 'Unknown Team'},
            'assignee': {'id': current_assignee.get('id'), 'name': current_assignee.get('name') or 'Unassigned'}
        }
    team_state = {'id': current_team.get('id'), 'name': current_team.get('name') or 'Unknown Team'}
    assignee_state = {'id': current_assignee.get('id'), 'name': current_assignee.get('name') or 'Unassigned'}
    for created_dt, history in histories_desc:
        local_dt = created_dt.astimezone(tz_info) if tz_info else created_dt
        local_date = local_dt.date()
        if local_date <= target_date:
            break
        for item in (history.get('items') or []):
            team_state, assignee_state = rewind_burnout_state_from_item(item, team_field_id, team_state, assignee_state)
    return {'team': team_state, 'assignee': assignee_state}


def extract_burnout_events_from_issue(
        issue,
        team_field_id,
        sprint_start,
        sprint_end,
        tz_info,
        include_post_sprint_closures=False
):
    fields = issue.get('fields') or {}
    issue_key = issue.get('key')
    issue_created_dt_raw = parse_jira_datetime(fields.get('created'))
    issue_created_dt = issue_created_dt_raw.astimezone(tz_info) if (issue_created_dt_raw and tz_info) else issue_created_dt_raw
    issue_created_date = issue_created_dt.date() if issue_created_dt else None

    current_assignee = normalize_assignee_value(fields.get('assignee'))
    current_team = normalize_team_value_for_burnout(fields.get(team_field_id)) if team_field_id else {'id': None, 'name': 'Unknown Team'}

    raw_histories = (issue.get('changelog') or {}).get('histories') or []
    histories = []
    for history in raw_histories:
        created_dt = parse_jira_datetime(history.get('created'))
        if not created_dt:
            continue
        histories.append((created_dt, history))
    histories.sort(key=lambda item: item[0], reverse=True)

    snapshot_at_start = resolve_team_state_at_date(
        current_team,
        current_assignee,
        histories,
        team_field_id,
        tz_info,
        sprint_start
    ) if sprint_start else {'team': current_team, 'assignee': current_assignee}
    snapshot_at_created = resolve_team_state_at_date(
        current_team,
        current_assignee,
        histories,
        team_field_id,
        tz_info,
        issue_created_date
    ) if issue_created_date else {'team': current_team, 'assignee': current_assignee}

    events = []
    for created_dt, history in histories:
        # Current state at this step represents issue values immediately after this history entry.
        event_dt = created_dt.astimezone(tz_info) if tz_info else created_dt
        event_date = event_dt.date()

        items = history.get('items') or []
        for item in items:
            if not is_status_history_item(item):
                continue
            bucket = normalize_burnout_status_bucket(item.get('toString'))
            if not bucket:
                continue
            if sprint_start and event_date < sprint_start:
                continue
            if sprint_end and event_date > sprint_end and not include_post_sprint_closures:
                continue
            events.append({
                'issueKey': issue_key,
                'date': event_date.isoformat(),
                'status': str(item.get('toString') or '').strip(),
                'bucket': bucket,
                'teamId': current_team.get('id'),
                'teamName': current_team.get('name') or 'Unknown Team',
                'assigneeId': current_assignee.get('id'),
                'assigneeName': current_assignee.get('name') or 'Unassigned'
            })

        # Roll state back to "before history" so older events are attributed with the correct values.
        for item in items:
            current_team, current_assignee = rewind_burnout_state_from_item(
                item,
                team_field_id,
                current_team,
                current_assignee
            )

    issue_meta = {
        'issueKey': issue_key,
        'createdDate': issue_created_date.isoformat() if issue_created_date else None,
        'teamAtStart': snapshot_at_start.get('team') or {'id': None, 'name': 'Unknown Team'},
        'teamAtCreated': snapshot_at_created.get('team') or {'id': None, 'name': 'Unknown Team'},
        'assignee': normalize_assignee_value(fields.get('assignee'))
    }

    return {
        'events': events,
        'issue': issue_meta
    }


def fetch_burnout_events_for_sprint(
        sprint_name,
        headers,
        team_field_id,
        team_ids=None,
        issue_keys=None,
        include_post_sprint_closures=False,
        cache_enabled=None,
        roles=None
):
    base_jql = STATS_JQL_BASE or (roles.project_clause() if roles is not None else f'project in ("{JIRA_PRODUCT_PROJECT}","{JIRA_TECH_PROJECT}")')
    base_jql = strip_sprint_clause(base_jql)

    scoped_team_ids = normalize_team_ids(team_ids or [])
    if scoped_team_ids and not re.search(r'"Team\[Team\]"\s+in\s*\(', base_jql, flags=re.IGNORECASE) and \
            not re.search(r'"Team\[Team\]"\s*=\s*', base_jql, flags=re.IGNORECASE):
        if roles is not None:
            base_jql = add_clause_to_jql(base_jql, roles.team_clause(scoped_team_ids))
        elif len(scoped_team_ids) == 1:
            base_jql = add_clause_to_jql(base_jql, f'"Team[Team]" = "{scoped_team_ids[0]}"')
        else:
            quoted = ', '.join(f'"{team_id}"' for team_id in scoped_team_ids)
            base_jql = add_clause_to_jql(base_jql, f'"Team[Team]" in ({quoted})')

    if roles is not None and (not roles.is_legacy or roles.legacy_planning_names is None):
        base_jql = add_clause_to_jql(base_jql, roles.planning_clause())
        configured_issue_types = []
    else:
        configured_issue_types = [item for item in (roles.legacy_planning_names if roles is not None else get_configured_issue_types()) if item]
    if configured_issue_types:
        escaped = ', '.join('"{}"'.format(str(name).replace('"', '\\"')) for name in configured_issue_types)
        base_jql = add_clause_to_jql(base_jql, f'issuetype in ({escaped})')

    jql = add_clause_to_jql(base_jql, f'{roles.sprint_ref if roles is not None else "Sprint"} in ("{sprint_name}")')
    jql = add_clause_to_jql(jql, 'status CHANGED TO ("Done","Killed","Incomplete")')
    if not re.search(r'order\s+by', jql, flags=re.IGNORECASE):
        jql = f'{jql} ORDER BY updated DESC'

    fields_list = ['status', 'assignee', 'created']
    if team_field_id and team_field_id not in fields_list:
        fields_list.append(team_field_id)

    # An admitted configuration never reads the JSON Sprint cache: the quarter label fixes the bounds.
    sprint_start, sprint_end = resolve_sprint_date_bounds(
        sprint_name, cache_enabled=False if roles is not None else cache_enabled)
    timezone_info = get_stats_burnout_timezone()
    collected_issues = []
    normalized_issue_keys = []
    seen_issue_keys = set()
    for key in issue_keys or []:
        value = str(key or '').strip().upper()
        if not value or value in seen_issue_keys:
            continue
        seen_issue_keys.add(value)
        normalized_issue_keys.append(value)

    debug_payload = {
        'jql': jql,
        'fields': fields_list,
        'scopedTeamIds': scoped_team_ids
    }

    if normalized_issue_keys:
        # UI already scopes keys to the selected sprint/team filter.
        # Phase 1: fetch base fields only for all keys (fast, no changelog expansion).
        # Phase 2: fetch changelog only for keys that changed to closed buckets in sprint window.
        chunk_size = 100
        debug_payload['issueKeys'] = len(normalized_issue_keys)
        debug_payload['mode'] = 'keys-two-phase'
        issue_map = {}

        for start in range(0, len(normalized_issue_keys), chunk_size):
            chunk = normalized_issue_keys[start:start + chunk_size]
            quoted_keys = ','.join(chunk)
            chunk_jql = f'issueKey in ({quoted_keys})'
            payload = {
                'jql': chunk_jql,
                'maxResults': len(chunk),
                'fields': fields_list
            }
            response = jira_search_request(payload)
            if response.status_code != 200:
                return None, response, payload
            data = response.json() or {}
            issues = data.get('issues') or []
            if issues:
                for issue in issues:
                    key = str(issue.get('key') or '').strip().upper()
                    if key:
                        issue_map[key] = issue

        closure_clause = 'status CHANGED TO ("Done","Killed","Incomplete")'
        if sprint_start:
            closure_clause += f' AFTER "{sprint_start.isoformat()}"'
        if sprint_end and not include_post_sprint_closures:
            closure_clause += f' BEFORE "{(sprint_end + timedelta(days=1)).isoformat()}"'

        changelog_hits = 0
        for start in range(0, len(normalized_issue_keys), chunk_size):
            chunk = normalized_issue_keys[start:start + chunk_size]
            quoted_keys = ','.join(chunk)
            chunk_scope_jql = f'issueKey in ({quoted_keys})'
            chunk_jql = add_clause_to_jql(chunk_scope_jql, closure_clause)
            payload = {
                'jql': chunk_jql,
                'maxResults': len(chunk),
                'fields': fields_list,
                'expand': ['changelog']
            }
            response = jira_search_request(payload)
            if response.status_code != 200:
                return None, response, payload
            data = response.json() or {}
            issues = data.get('issues') or []
            if issues:
                changelog_hits += len(issues)
                for issue in issues:
                    key = str(issue.get('key') or '').strip().upper()
                    if key:
                        issue_map[key] = issue

        debug_payload['changelogCandidates'] = changelog_hits
        collected_issues = list(issue_map.values())
    else:
        page_size = 100
        next_page_token = None
        total_issues = None
        debug_payload['mode'] = 'jql'
        while True:
            payload = {
                'jql': jql,
                'maxResults': page_size,
                'fields': fields_list,
                'expand': ['changelog']
            }
            if next_page_token:
                payload['nextPageToken'] = next_page_token
            response = jira_search_request(payload)
            if response.status_code != 200:
                return None, response, payload
            data = response.json() or {}
            total_issues = data.get('total', total_issues)
            issues = data.get('issues') or []
            if not issues:
                break
            collected_issues.extend(issues)
            next_page_token = data.get('nextPageToken')
            if data.get('isLast', not next_page_token) or not next_page_token:
                break

    events = []
    issues_meta = []
    for issue in collected_issues:
        parsed = extract_burnout_events_from_issue(
            issue,
            team_field_id,
            sprint_start,
            sprint_end,
            timezone_info,
            include_post_sprint_closures=include_post_sprint_closures
        )
        issue_meta = parsed.get('issue') if isinstance(parsed, dict) else None
        issue_events = parsed.get('events') if isinstance(parsed, dict) else []
        if issue_meta:
            issues_meta.append(issue_meta)
        if scoped_team_ids:
            issue_events = [event for event in issue_events if event.get('teamId') in scoped_team_ids]
            if issue_meta and issue_meta.get('teamAtStart', {}).get('id') not in scoped_team_ids:
                issue_meta['outOfScopeStartTeam'] = True
        events.extend(issue_events)

    if (sprint_start is None or sprint_end is None) and events:
        parsed_dates = [parse_iso_date(event.get('date')) for event in events]
        parsed_dates = [d for d in parsed_dates if d]
        if parsed_dates:
            if sprint_start is None:
                sprint_start = min(parsed_dates)
            if sprint_end is None:
                sprint_end = max(parsed_dates)

    assignee_counts = {}
    for issue in issues_meta:
        assignee = issue.get('assignee') or {}
        key = assignee.get('id') or assignee.get('name') or 'unassigned'
        if key not in assignee_counts:
            assignee_counts[key] = {
                'id': assignee.get('id'),
                'name': assignee.get('name') or 'Unassigned',
                'events': 0
            }
        assignee_counts[key]['events'] += 1

    assignees = sorted(
        assignee_counts.values(),
        key=lambda item: (str(item.get('name') or '').lower(), str(item.get('id') or ''))
    )

    payload = {
        'sprint': sprint_name,
        'timezone': STATS_BURNOUT_TIMEZONE,
        'range': {
            'startDate': sprint_start.isoformat() if sprint_start else None,
            'endDate': sprint_end.isoformat() if sprint_end else None
        },
        'issues': len(collected_issues),
        'events': events,
        'issuesMeta': issues_meta,
        'assignees': assignees
    }
    return payload, None, debug_payload


def _cohort_project_scope(roles=None):
    if roles is not None:
        return list(roles.project_keys)
    projects = [str(item or '').strip() for item in get_selected_projects() if str(item or '').strip()]
    if not projects:
        projects = [str(item or '').strip() for item in (STATS_PRODUCT_PROJECTS + STATS_TECH_PROJECTS) if str(item or '').strip()]
    deduped = []
    seen = set()
    for project in projects:
        if project in seen:
            continue
        seen.add(project)
        deduped.append(project)
    return deduped


def _cohort_parse_bool(value):
    if isinstance(value, bool):
        return value
    return str(value or '').strip().lower() in ('1', 'true', 'yes', 'on')


def _escape_jql_literal(value):
    return str(value or '').replace('\\', '\\\\').replace('"', '\\"')


def _cohort_fetch_terminal_date_from_changelog(issue_key, target_status, headers, context=None, *, full_changelog=False):
    response = current_jira_get(
        f'/rest/api/3/issue/{issue_key}',
        params={'fields': 'status', 'expand': 'changelog'},
        timeout=20,
        context=context,
    )
    if response.status_code != 200:
        return issue_key, None, f'changelog fetch failed ({response.status_code})'
    data = response.json() or {}
    changelog_block = data.get('changelog') or {}
    changelog = changelog_block.get('histories') or []
    total = changelog_block.get('total')
    if full_changelog and isinstance(total, int) and total > len(changelog):
        # The embedded changelog is partial; long-lived Epics (the point of the closed modes) need all of it.
        changelog = _fetch_full_issue_changelog(issue_key, changelog, context=context)
    resolved = resolve_terminal_date_from_history(changelog, target_status)
    if not resolved:
        return issue_key, None, 'terminal transition not found in changelog'
    return issue_key, resolved, None


def _normalize_cohort_issues(all_issues, headers, team_field_id, ad_hoc_key_set, context, warnings, *, today, truncated=False, full_changelog=False, enrich_limit=None, enrich_reads=None):
    """Enrich terminal dates from the changelog and normalize Jira Epics for the cohort views.

    ``truncated`` is the flag accumulated by the caller (page cap); the returned flag is that value OR anything
    the enrichment sets, so a page-cap truncation is never overwritten.  ``enrich_limit`` replaces the
    per-call ``EPIC_COHORT_ENRICH_MAX_ISSUES`` cap (lineage counterparts get what the request has left) and
    ``enrich_reads`` (a one-item list) accumulates the changelog reads this call submits.
    """
    terminal_candidates = []
    for issue in all_issues:
        fields_data = issue.get('fields') or {}
        status_name = normalize_epic_status(raw_status_name := str((fields_data.get('status') or {}).get('name') or '').strip())
        if not is_terminal_epic_status(status_name):
            continue
        if fields_data.get('resolutiondate'):
            continue
        terminal_candidates.append((str(issue.get('key') or '').strip(), status_name))

    resolved_terminal_dates = {}
    if terminal_candidates:
        max_targets = max(1, int(EPIC_COHORT_ENRICH_MAX_ISSUES)) if enrich_limit is None else max(0, int(enrich_limit))
        workers = max(1, int(EPIC_COHORT_ENRICH_WORKERS))
        timeout_budget = max(1.0, float(EPIC_COHORT_ENRICH_TIMEOUT_SECONDS))
        if len(terminal_candidates) > max_targets:
            warnings.append(f'changelog enrichment capped at {max_targets} issues')
            terminal_candidates = terminal_candidates[:max_targets]
            truncated = True

        future_map = {}
        timed_out = []
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for issue_key, status_name in terminal_candidates:
                if not issue_key:
                    continue
                future = pool.submit(_cohort_fetch_terminal_date_from_changelog, issue_key, status_name, headers, context, full_changelog=full_changelog)
                future_map[future] = issue_key
            if enrich_reads is not None:
                enrich_reads[0] += len(future_map)
            try:
                for future in as_completed(future_map, timeout=timeout_budget):
                    issue_key, resolved_date, warning = future.result()
                    if resolved_date:
                        resolved_terminal_dates[issue_key] = resolved_date
                    if warning:
                        warnings.append(f'{issue_key}: {warning}')
            except FuturesTimeoutError:
                warnings.append('changelog enrichment timeout budget exceeded')
                truncated = True
            for future, issue_key in future_map.items():
                if future.done():
                    continue
                future.cancel()
                timed_out.append(issue_key)
        if timed_out:
            warnings.append(f'changelog enrichment timed out for {len(timed_out)} issues')

    normalized_issues = []
    for issue in all_issues:
        fields_data = issue.get('fields') or {}
        issue_key = str(issue.get('key') or '').strip()
        if not issue_key:
            continue

        created_dt = parse_jira_datetime(fields_data.get('created'))
        created_date = created_dt.date() if created_dt else None
        if not created_date:
            continue

        raw_status_name = str((fields_data.get('status') or {}).get('name') or '').strip()
        status_name = normalize_epic_status(raw_status_name)
        resolution_dt = parse_jira_datetime(fields_data.get('resolutiondate'))
        terminal_date = resolution_dt.date() if resolution_dt else None
        if not terminal_date and is_terminal_epic_status(status_name):
            terminal_date = resolved_terminal_dates.get(issue_key)

        lead_time_days = None
        if terminal_date:
            lead_time_days = max(0, (terminal_date - created_date).days)
        elif status_name == 'open':
            lead_time_days = max(0, (today - created_date).days)

        project = fields_data.get('project') or {}
        raw_team = fields_data.get(team_field_id) if team_field_id else None
        team_payload = normalize_team_value_for_burnout(raw_team)
        assignee_payload = normalize_assignee_value(fields_data.get('assignee'))

        normalized_issue = {
            'key': issue_key,
            'summary': fields_data.get('summary') or '',
            'projectKey': project.get('key') or '',
            'team': team_payload,
            'assignee': assignee_payload,
            'createdDate': created_date.isoformat(),
            'terminalDate': terminal_date.isoformat() if terminal_date else None,
            'status': status_name,
            'jiraStatus': raw_status_name or status_name,
            'leadTimeDays': lead_time_days,
            'createdQuarter': assign_to_period(created_date, 'quarter'),
            'createdMonth': assign_to_period(created_date, 'month'),
            'terminalDateSource': 'resolutiondate' if resolution_dt else ('changelog' if terminal_date else None)
        }
        if issue_key in ad_hoc_key_set:
            normalized_issue['capacityType'] = 'ad_hoc'
        normalized_issues.append(normalized_issue)

    return normalized_issues, truncated


def _cohort_qualifies_through_leaves(roles, team_ids, component_names):
    """New-model Team/Component scope lives on the Epic leaves, never on the grouping parent."""
    return roles is not None and not roles.is_legacy and bool(team_ids or component_names)


def _make_cohort_pager(fields, context, warnings):
    """Bounded pager shared by every pass of one cohort request (80-page ceiling, ``nextPageToken/isLast``)."""
    used = [0]

    def search_pages(jql, *, stop_when=None, search_fields=None):
        rows, token = [], None
        while True:
            if used[0] >= epic_cohort_closed.MAX_TOTAL_PAGES:
                return rows, 'page_cap'
            request = {'jql': jql, 'fields': list(search_fields or fields), 'maxResults': 100}
            if token:
                request['nextPageToken'] = token
            response = jira_search_request(request, context=context)
            if response.status_code != 200:
                raise epic_cohort_closed.EpicCohortSearchError(response)
            used[0] += 1
            data = response.json() or {}
            rows.extend(data.get('issues') or [])
            token = data.get('nextPageToken')
            if bool(data.get('isLast', True)) or not token:
                return rows, 'done'
            if stop_when is not None and stop_when(rows):
                return rows, 'max_rows'

    return search_pages


def _cohort_leaf_scope_builder(roles, scoped_team_ids, scoped_components, *, union):
    """``(scope name, build_leaf_jql(batch))`` for Epic-leaf discovery under the selected configuration.

    Closed modes keep Components-over-Teams precedence; ``created`` keeps its Components-OR-Teams union.
    """
    project_clause = ', '.join(f'"{_escape_jql_literal(project)}"' for project in roles.project_keys)
    planning = roles.planning_clause()
    if scoped_components and not union:
        name, clause_for = 'components', lambda batch: build_missing_info_scope_clause([], list(batch))
    elif union:
        def clause_for(batch):
            parts = [item for item in (build_missing_info_scope_clause([], list(batch)),
                                       roles.team_clause(scoped_team_ids)) if item]
            return parts[0] if len(parts) == 1 else f"({' OR '.join(parts)})"
        name = 'components' if scoped_components else 'teams'
    else:
        name, clause_for = 'teams', lambda batch: roles.team_clause(scoped_team_ids)
    return name, lambda batch: epic_cohort_closed.build_leaf_scope_jql(project_clause, planning, clause_for(batch))


def fetch_epic_cohort_data(start_date, end_date, headers, team_field_id, team_ids=None, component_names=None, context=None, ad_hoc_capacity_epics=None, roles=None, lineage=None):
    scoped_projects = _cohort_project_scope(roles)
    if not scoped_projects:
        return {
            'range': {'startDate': start_date.isoformat(), 'endDate': end_date.isoformat()},
            'issues': [],
            'meta': {
                'warnings': ['no projects configured for cohort query'],
                'truncated': False,
                'paginationMode': 'nextPageToken/isLast'
            }
        }, None

    escaped_projects = ', '.join(f'"{_escape_jql_literal(project)}"' for project in scoped_projects)
    ad_hoc_keys = normalize_epic_keys(ad_hoc_capacity_epics or [])[:EPIC_COHORT_ADHOC_MAX_EPICS]
    ad_hoc_key_set = set(ad_hoc_keys)
    if ad_hoc_keys:
        escaped_ad_hoc = ', '.join(f'"{_escape_jql_literal(key)}"' for key in ad_hoc_keys)
        match_clause = f'(project in ({escaped_projects}) OR key in ({escaped_ad_hoc}))'
    else:
        match_clause = f'project in ({escaped_projects})'
    end_exclusive = end_date + timedelta(days=1)
    jql = (
        f'{roles.parent_clause() if roles is not None else "issuetype = Epic"} AND {match_clause} '
        f'AND created >= "{start_date.isoformat()}" '
        f'AND created < "{end_exclusive.isoformat()}"'
    )

    scoped_team_ids = normalize_team_ids(team_ids or [])
    scoped_components = [str(name or '').strip() for name in (component_names or []) if str(name or '').strip()]
    through_leaves = _cohort_qualifies_through_leaves(roles, scoped_team_ids, scoped_components)
    if not through_leaves:
        scope_clause = build_missing_info_scope_clause(scoped_team_ids, scoped_components, team_field_name='Team[Team]')
        if scope_clause:
            jql = add_clause_to_jql(jql, scope_clause)

    fields = ['summary', 'created', 'status', 'resolutiondate', 'assignee', 'project']
    if team_field_id and team_field_id not in fields:
        fields.append(team_field_id)
    if lineage is not None:
        fields.extend(LINEAGE_COHORT_FIELDS)

    warnings = []
    all_issues = []
    page_count = 0
    max_pages = 80
    truncated = False

    def run_search(search_jql):
        nonlocal page_count, truncated
        next_page_token = None
        while True:
            payload = {
                'jql': search_jql,
                'fields': fields,
                'maxResults': 100
            }
            if next_page_token:
                payload['nextPageToken'] = next_page_token

            response = jira_search_request(payload, **({'context': context} if lineage is not None else {}))
            if response.status_code != 200:
                return response
            data = response.json() or {}
            issues = data.get('issues') or []
            if issues:
                all_issues.extend(issues)

            page_count += 1
            is_last = bool(data.get('isLast', True))
            next_page_token = data.get('nextPageToken')
            if is_last or not next_page_token:
                return None
            if page_count >= max_pages:
                truncated = True
                warnings.append(f'result truncated at {max_pages} pages')
                return None

    if through_leaves:
        _name, build_leaf = _cohort_leaf_scope_builder(roles, scoped_team_ids, scoped_components, union=True)
        leaf_pages = _make_cohort_pager(fields, context, warnings)
        try:
            parent_keys, leaf_capped = epic_cohort_closed.collect_parent_keys(
                leaf_pages, [tuple(scoped_components)], build_leaf, roles.parent_key_of)
        except epic_cohort_closed.EpicCohortSearchError as exc:
            return None, exc.response
        if leaf_capped:
            truncated = True
            warnings.append(f'result truncated at {epic_cohort_closed.MAX_TOTAL_PAGES} pages')

        def pair(batch, _since):
            return {'created': add_clause_to_jql(jql, 'key in (' + ','.join(f'"{_escape_jql_literal(key)}"' for key in batch) + ')')}

        for batch in epic_cohort_closed.key_batches(parent_keys, pair, fields):
            failed = run_search(pair(batch, None)['created'])
            if failed is not None:
                return None, failed
    else:
        failed = run_search(jql)
        if failed is not None:
            return None, failed

    normalized_issues, truncated = _normalize_cohort_issues(
        all_issues, headers, team_field_id, ad_hoc_key_set, context, warnings,
        today=date.today(), truncated=truncated, enrich_reads=lineage.enrich_reads if lineage is not None else None,
    )
    if lineage is not None:
        lineage.collect(all_issues, normalized_issues)

    payload = {
        'range': {
            'startDate': start_date.isoformat(),
            'endDate': end_date.isoformat()
        },
        'issues': normalized_issues,
        'meta': {
            'warnings': warnings,
            'truncated': bool(truncated),
            'paginationMode': 'nextPageToken/isLast'
        }
    }
    return payload, None


def fetch_closed_epic_cohort_data(mode, start_date, end_date, headers, team_field_id, team_ids=None, component_names=None, context=None, ad_hoc_capacity_epics=None, roles=None, lineage=None):
    """Closed-mode counterpart of fetch_epic_cohort_data; see backend/services/epic_cohort_closed.py."""
    ceiling = epic_cohort_closed.LAST_N_WINDOW

    def empty_payload(scope, warnings):
        return {
            'range': {'startDate': start_date.isoformat(), 'endDate': end_date.isoformat()} if mode == 'closed' else None,
            'issues': [],
            'meta': {
                'warnings': warnings, 'truncated': False, 'paginationMode': 'nextPageToken/isLast',
                'mode': mode, 'scope': scope,
                'windowCeiling': ceiling if mode == 'last_n' else None,
                'windowFull': False if mode == 'last_n' else None,
            },
        }, None

    scoped_projects = _cohort_project_scope(roles)
    if not scoped_projects:
        return empty_payload('none', ['no projects configured for cohort query'])
    scoped_team_ids = normalize_team_ids(team_ids or [])
    scoped_components = [str(name or '').strip() for name in (component_names or []) if str(name or '').strip()]
    if scoped_components:
        scope = 'components'
    elif scoped_team_ids:
        scope = 'teams'
    else:
        return empty_payload('none', [])
    through_leaves = _cohort_qualifies_through_leaves(roles, scoped_team_ids, scoped_components)

    project_clause = ', '.join(f'"{_escape_jql_literal(project)}"' for project in scoped_projects)
    ad_hoc_key_set = set(normalize_epic_keys(ad_hoc_capacity_epics or [])[:EPIC_COHORT_ADHOC_MAX_EPICS])
    fields = ['summary', 'created', 'status', 'resolutiondate', 'assignee', 'project']
    if team_field_id and team_field_id not in fields:
        fields.append(team_field_id)
    if lineage is not None:
        fields.extend(LINEAGE_COHORT_FIELDS)

    def make_pair(batch, since):
        if through_leaves:
            scope_clause = 'key in (' + ','.join(f'"{_escape_jql_literal(key)}"' for key in batch) + ')'
        elif scope == 'components':
            scope_clause = build_missing_info_scope_clause([], list(batch))
        else:
            scope_clause = build_missing_info_scope_clause(scoped_team_ids, [], team_field_name='Team[Team]')
        return epic_cohort_closed.build_closed_epic_jqls(
            project_clause, scope_clause, mode=mode, start_date=start_date, end_date=end_date,
            unresolved_since=since, **({'parent_clause': roles.parent_clause()} if roles is not None else {}))

    warnings = []
    search_pages = _make_cohort_pager(fields, context, warnings)

    def normalize(rows):
        issues, truncated = _normalize_cohort_issues(
            rows, headers, team_field_id, ad_hoc_key_set, context, warnings,
            today=date.today(), full_changelog=True, enrich_reads=lineage.enrich_reads if lineage is not None else None)
        if lineage is not None:
            lineage.collect(rows, issues)
        return issues, truncated

    try:
        leaf_capped = False
        if through_leaves:
            _name, build_leaf = _cohort_leaf_scope_builder(roles, scoped_team_ids, scoped_components, union=False)
            leaf_batches = epic_cohort_closed.scope_batches(
                scoped_components, lambda batch, _since: {'leaf': build_leaf(batch)}, ['parent'])
            parent_keys, leaf_capped = epic_cohort_closed.collect_parent_keys(
                search_pages, leaf_batches, build_leaf, roles.parent_key_of)
            if not parent_keys:
                payload, _none = empty_payload(scope, warnings + ([f'result truncated at {epic_cohort_closed.MAX_TOTAL_PAGES} pages'] if leaf_capped else []))
                payload['meta']['truncated'] = bool(leaf_capped)
                return payload, None
            batches = epic_cohort_closed.key_batches(parent_keys, make_pair, fields)
        else:
            batches = epic_cohort_closed.scope_batches(scoped_components, make_pair, fields)
        result = epic_cohort_closed.fetch_closed_epics(
            search_pages, normalize, mode=mode, start_date=start_date, end_date=end_date,
            batches=batches, make_pair=make_pair, ceiling=ceiling, warnings=warnings, page_capped=leaf_capped)
    except epic_cohort_closed.EpicCohortSearchError as exc:
        return None, exc.response

    return {
        'range': {'startDate': start_date.isoformat(), 'endDate': end_date.isoformat()} if mode == 'closed' else None,
        'issues': result['issues'],
        'meta': {
            'warnings': result['warnings'], 'truncated': result['truncated'],
            'paginationMode': 'nextPageToken/isLast', 'mode': mode, 'scope': scope,
            'windowCeiling': ceiling if mode == 'last_n' else None, 'windowFull': result['windowFull'],
        },
    }, None


def build_missing_info_scope_clause(team_ids, component_names, team_field_name='Team[Team]'):
    clauses = []
    if isinstance(component_names, str):
        component_names = [component_names] if component_names.strip() else []
    component_names = [str(c).strip() for c in (component_names or []) if c and str(c).strip()]
    team_ids = [str(t).strip() for t in (team_ids or []) if t and str(t).strip()]
    team_field = str(team_field_name or '').strip() or 'Team[Team]'

    if len(component_names) == 1:
        clauses.append(f'component = "{_escape_jql_literal(component_names[0])}"')
    elif len(component_names) > 1:
        quoted = ', '.join(f'"{_escape_jql_literal(c)}"' for c in component_names)
        clauses.append(f'component in ({quoted})')
    if team_ids:
        if len(team_ids) == 1:
            clauses.append(f'"{_escape_jql_literal(team_field)}" = "{_escape_jql_literal(team_ids[0])}"')
        else:
            quoted = ', '.join(f'"{_escape_jql_literal(t)}"' for t in team_ids)
            clauses.append(f'"{_escape_jql_literal(team_field)}" in ({quoted})')

    if not clauses:
        return ''
    if len(clauses) == 1:
        return clauses[0]
    return f"({ ' OR '.join(clauses) })"


def build_excluded_capacity_stats_jql(sprint_ids, team_ids=None, roles=None):
    base_jql = strip_sprint_clause(roles.base_jql(JQL_QUERY) if roles is not None else build_base_jql())
    scoped_team_ids = normalize_team_ids(team_ids or [])
    if scoped_team_ids and JQL_QUERY_TEMPLATE:
        templated = apply_team_ids_to_template(scoped_team_ids)
        if templated:
            base_jql = strip_sprint_clause(templated)
    elif scoped_team_ids and roles is not None:
        base_jql = add_clause_to_jql(remove_team_filter_from_jql(base_jql), roles.team_clause(scoped_team_ids))
    elif scoped_team_ids:
        base_jql = remove_team_filter_from_jql(base_jql)
        if len(scoped_team_ids) == 1:
            base_jql = add_clause_to_jql(base_jql, f'"Team[Team]" = "{_escape_jql_literal(scoped_team_ids[0])}"')
        else:
            quoted_teams = ', '.join(f'"{_escape_jql_literal(team_id)}"' for team_id in scoped_team_ids)
            base_jql = add_clause_to_jql(base_jql, f'"Team[Team]" in ({quoted_teams})')

    sprint_values = []
    for sprint_id in sprint_ids:
        text = str(sprint_id or '').strip()
        if not text:
            continue
        sprint_values.append(text if text.isdigit() else f'"{_escape_jql_literal(text)}"')
    base_jql = add_clause_to_jql(base_jql, f'{roles.sprint_ref if roles is not None else "Sprint"} in ({", ".join(sprint_values)})')

    if roles is not None:
        return add_clause_to_jql(base_jql, roles.planning_clause())
    issue_types = get_configured_issue_types()
    if issue_types:
        if len(issue_types) == 1:
            base_jql = add_clause_to_jql(base_jql, f'type = "{_escape_jql_literal(issue_types[0])}"')
        else:
            quoted_types = ', '.join(f'"{_escape_jql_literal(issue_type)}"' for issue_type in issue_types)
            base_jql = add_clause_to_jql(base_jql, f'type in ({quoted_types})')
    return base_jql


def build_excluded_capacity_issue_payload(issue, team_field_id, epic_link_field_id, sprint_field_id, epic_summary_by_key=None, team_name_by_id=None, roles=None):
    fields = issue.get('fields', {}) or {}
    raw_team = fields.get(team_field_id) if team_field_id and fields.get(team_field_id) is not None else None
    team_payload = build_team_value(raw_team) if raw_team is not None else {}
    team_id = team_payload.get('id') if isinstance(team_payload, dict) else None
    team_name = team_payload.get('name') if isinstance(team_payload, dict) else None
    if not team_name:
        team_name = extract_team_name(raw_team)
    if (not team_name) and team_id and team_name_by_id:
        resolved = team_name_by_id.get(str(team_id).strip())
        if resolved:
            team_name = resolved
    if isinstance(team_payload, dict) and team_name and not team_payload.get('name'):
        team_payload['name'] = team_name

    epic_key = None
    parent_field = fields.get('parent') or {}
    parent_summary = (parent_field.get('fields') or {}).get('summary')
    if roles is not None:
        epic_key = roles.epic_key_of(issue, epic_link_field_id)  # Epic Link only for the Legacy compatibility parent
    elif epic_link_field_id and fields.get(epic_link_field_id):
        epic_key = fields.get(epic_link_field_id)
    elif parent_field.get('key') and \
            (parent_field.get('fields') or {}).get('issuetype', {}).get('name', '').lower() == 'epic':
        epic_key = parent_field.get('key')

    epic_meta = {}
    if epic_summary_by_key and epic_key:
        raw_meta = epic_summary_by_key.get(epic_key)
        if isinstance(raw_meta, dict):
            epic_meta = raw_meta
        elif raw_meta:
            epic_meta = {'summary': raw_meta}
    epic_summary = str(epic_meta.get('summary') or '').strip()
    if not epic_summary and epic_key and parent_field.get('key') == epic_key and parent_summary:
        epic_summary = str(parent_summary or '').strip()
    epic_assignee_meta = epic_meta.get('assignee') if isinstance(epic_meta.get('assignee'), dict) else None

    status = fields.get('status') or {}
    priority = fields.get('priority') or {}
    issuetype = fields.get('issuetype') or {}
    assignee = fields.get('assignee') or {}
    project_field = fields.get('project') or {}
    story_points_field = roles.story_points_field_id if roles is not None else get_story_points_field_id()
    normalized_sprints = normalize_epm_sprint_field(fields.get(sprint_field_id)) if sprint_field_id else []

    return {
        'id': issue.get('id'),
        'key': issue.get('key'),
        'fields': {
            'summary': fields.get('summary') or '',
            'status': {'name': status.get('name')} if status else None,
            'priority': {'name': priority.get('name')} if priority else None,
            'issuetype': {'name': issuetype.get('name')} if issuetype else None,
            'assignee': shape_jira_person(assignee),
            'updated': fields.get('updated'),
            'customfield_10004': fields.get(story_points_field),
            'team': team_payload,
            'teamName': team_name,
            'teamId': team_id,
            'epicKey': epic_key,
            'epicSummary': epic_summary,
            'epicProjectTrack': epic_meta.get('projectTrack') or None,
            'epicStatus': epic_meta.get('status') or None,
            'epicAssignee': shape_jira_person(epic_assignee_meta),
            'customfield_10101': normalized_sprints,
            'parentSummary': parent_summary,
            'projectKey': project_field.get('key', ''),
            'projectName': project_field.get('name', '')
        }
    }


def excluded_capacity_epic_summary_cache_key(epic_key, context=None, configuration=None, lineage=None):
    normalized_key = str(epic_key or '').strip().upper()
    segment = work_configuration_cache_segment(configuration)
    extra = ((segment,) if segment else ()) + ((lineage,) if lineage else ())
    if context is not None:
        return build_auth_cache_key(context, 'excluded-capacity-epic-summary', normalized_key, *extra)
    return ('excluded-capacity-epic-summary', 'basic', normalized_key, *extra)
def fetch_cached_excluded_capacity_epic_summaries(epic_keys, context=None, roles=None, allocation_types=(), lineage=None, refresh=False):
    """Parent metadata of the stats source by key, cached 1 h.

    ``lineage`` (``(LineageRoles, cache segment)``, promoted only) also reads each parent's links and keeps only its
    compact ``lineage`` (D-L5); its entries live under the segment, and ``refresh`` then bypasses the cache read.
    """
    cache_generation = get_jira_issue_cache_generation()
    normalized_keys = []
    original_by_normalized = {}
    for key in epic_keys or []:
        original = str(key or '').strip()
        normalized = original.upper()
        if not normalized or normalized in original_by_normalized:
            continue
        original_by_normalized[normalized] = original
        normalized_keys.append(normalized)

    if not normalized_keys:
        return {}

    project_track_field = roles.project_track_field_id if roles is not None else get_project_track_field_id()
    configuration = roles.context if roles is not None else None
    # DELIVERY: each Initiative's own Allocation is its class (``allocationClass``).
    delivery = roles is not None and not roles.is_legacy
    allocation_field = roles.allocation_field_id if delivery else ''
    segment_kwargs = {'lineage': lineage[1]} if lineage is not None else {}
    fields_list = [field for field in ('summary', project_track_field, 'status', 'assignee', allocation_field) if field]
    if lineage is not None:
        fields_list += [field for field in LINEAGE_COHORT_FIELDS if field not in fields_list]

    now = time.time()
    summaries_by_normalized = {}
    missing_keys = []
    with _cache_lock:
        for normalized in normalized_keys:
            cache_key = excluded_capacity_epic_summary_cache_key(normalized, context=context, configuration=configuration, **segment_kwargs)
            entry = None if refresh else EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE.get(cache_key)
            if entry and now - entry.get('timestamp', 0) < EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE_TTL_SECONDS \
                    and 'projectTrack' in entry and 'status' in entry and (not allocation_field or 'allocation' in entry) \
                    and (lineage is None or 'lineage' in entry):
                summaries_by_normalized[normalized] = {key: value for key, value in entry.items() if key != 'timestamp'}
            else:
                missing_keys.append(normalized)

    batch_size = max(1, EXCLUDED_CAPACITY_EPIC_SUMMARY_BATCH_SIZE)
    for index in range(0, len(missing_keys), batch_size):
        batch = missing_keys[index:index + batch_size]
        fetched = {}
        epic_records = fetch_issues_by_keys(batch, fields_list, context=context)
        for epic in epic_records:
            ef = epic.get('fields') or {}
            key = str(epic.get('key') or '').strip().upper()
            if not key:
                continue
            tv = ef.get(project_track_field)
            track = (tv or {}).get('value') if isinstance(tv, dict) else None
            assignee = ef.get('assignee') or None
            fetched[key] = {'summary': str(ef.get('summary') or '').strip(), 'projectTrack': track,
                            'status': (ef.get('status') or {}).get('name'), 'assignee': shape_jira_person(assignee)}
            if allocation_field:
                fetched[key]['allocation'] = _allocation.allocation_value(ef.get(allocation_field))
            if lineage is not None:
                fetched[key]['lineage'] = stats_source_lineage(epic, lineage[0], 'parent')  # never the raw links
        # With lineage, a parent the read did not return (a failed batch is logged and skipped) is neither cached nor
        # taken for a standalone item: it is retried on the next request and counted incomplete.
        unread = {'summary': '', 'projectTrack': None, 'status': None, 'assignee': None,
                  **({'allocation': None} if allocation_field else {}), **({'lineage': None, 'lineageUnread': True} if lineage else {})}
        with _cache_lock:
            if get_jira_issue_cache_generation() == cache_generation:
                for normalized in batch:
                    meta = fetched.get(normalized) or dict(unread)
                    if not (lineage is not None and normalized not in fetched):
                        EXCLUDED_CAPACITY_EPIC_SUMMARY_CACHE[excluded_capacity_epic_summary_cache_key(normalized, context=context, configuration=configuration, **segment_kwargs)] = {**meta, 'timestamp': time.time()}
                    summaries_by_normalized[normalized] = meta
            else:
                summaries_by_normalized.update(fetched)
                if lineage is not None:
                    summaries_by_normalized.update({normalized: dict(unread) for normalized in batch if normalized not in fetched})

    summaries = {original_by_normalized[normalized]: summaries_by_normalized.get(
        normalized, {'summary': '', 'projectTrack': None, 'status': None, 'assignee': None})
        for normalized in normalized_keys}
    if delivery:
        classes = _allocation.initiative_classes(summaries, allocation_field, allocation_types)
        summaries = {key: {**summary, 'allocationClass': classes[str(key).strip().upper()]}
                     for key, summary in summaries.items()}
    return summaries


def stats_source_lineage_scope(entries):
    """``(LineageRoles, cache segment)`` when the stats source carries lineage (D-L5), else None (unchanged reads)."""
    if entries is None or not stats_lineage_links_enabled():
        return None
    roles = _stats_lineage.LineageRoles.from_entries(entries)
    return (roles, _lineage_cache_segment(entries)) if roles is not None else None


def stats_source_lineage(issue, roles, level):
    """Compact lineage of one stats-source item from its own links, the ambiguous marker, or None.

    ``planning`` for a leaf (Legacy Story <-> DELIVERY Epic), ``parent`` for its parent (Legacy Epic <-> DELIVERY
    Initiative).  A Legacy item related to several DELIVERY items gets ``{state: 'ambiguous', headKeys}``, the
    Lead Times convention: nothing merges.
    """
    side = _lineage_issue_side(issue, roles)
    if side not in (_stats_lineage.LEGACY, _stats_lineage.DELIVERY):
        return None
    group = _stats_lineage.issue_lineage_group(issue, level=level, side=side, roles=roles)
    if group is None:
        return None
    if group['state'] == _stats_lineage.STATE_AMBIGUOUS:
        return {'state': _stats_lineage.STATE_AMBIGUOUS, 'headKeys': list(group['head_keys'])}
    return _stats_lineage.compact_lineage(group, surface='stats')


def stats_source_lineage_meta(issues_payload, overlap_skipped, incomplete=0):
    """``meta.lineage`` of the stats source; counts are leaf-level (valid = distinct heads, ambiguous = items).

    ``incomplete`` counts the distinct parents whose read failed (their lineage is unknown, not absent).
    """
    leaves = [item['fields'].get('lineage') for item in issues_payload if item['fields'].get('lineage')]
    return {'computed': True, 'leafComputed': True,
            'valid': len({leaf['headKey'] for leaf in leaves if leaf.get('headKey')}),
            'ambiguous': sum(1 for leaf in leaves if leaf.get('state') == _stats_lineage.STATE_AMBIGUOUS),
            'incomplete': incomplete, 'overlapSkipped': overlap_skipped, 'counterpartPages': 0}


def _record_excluded_capacity_timing(timings_ms, key, started):
    if timings_ms is not None:
        timings_ms[key] = round((time.perf_counter() - started) * 1000, 2)


def _excluded_capacity_server_timing_header(timings_ms):
    if not timings_ms:
        return ''
    if 'cache' in timings_ms:
        return 'cache;dur=1'
    token_names = {
        'field_config': 'field-config',
        'catalog': 'catalog',
        'jira_search': 'jira-search',
        'epic_summaries': 'epic-summaries',
        'build_payload': 'build-payload',
        'cache_store': 'cache-store',
    }
    parts = []
    for key, token in token_names.items():
        value = timings_ms.get(key)
        if value is not None:
            parts.append(f'{token};dur={value}')
    return ', '.join(parts)


def _build_excluded_capacity_stats_source_fields(story_points_field, sprint_field_id, epic_link_field_id, team_field_id):
    fields = []
    for field_id in (story_points_field, 'parent', 'project', sprint_field_id, epic_link_field_id, team_field_id, 'status'):
        if field_id and field_id not in fields:
            fields.append(field_id)
    return fields


def _excluded_capacity_stats_source_cache_key(context, sprint_ids, team_ids, jql, fields_list, configuration=None, department=None):
    sprint_signature = ','.join(str(item or '').strip() for item in (sprint_ids or []) if str(item or '').strip())
    team_signature = ','.join(normalize_team_ids(team_ids or []))
    source_signature = hashlib.sha256(
        json.dumps({
            'jql': jql,
            'fields': fields_list,
        }, sort_keys=True).encode('utf-8')
    ).hexdigest()
    parts = (
        'excluded-capacity-stats-source',
        sprint_signature,
        team_signature,
        source_signature,
    )
    segment = work_configuration_cache_segment(configuration)
    if segment:
        parts = (*parts, segment)
    if department is not None:
        parts = (*parts, _allocation.department_allocation_digest(department))
    if context is not None:
        return build_jira_home_process_cache_key(context, *parts)
    return parts


def fetch_excluded_capacity_stats_source(sprint_ids, context=None, team_ids=None, refresh=False, timings_ms=None, roles=None, department=None, lineage=None):
    """Planning leaves of the Sprints with their parent metadata.

    ``lineage`` (``stats_source_lineage_scope``) adds ``issuetype``/``issuelinks`` to the same searches and reduces
    them to ``fields.lineage``/``fields.epicLineage``; no extra Jira call.
    """
    cache_generation = get_jira_issue_cache_generation()
    field_started = time.perf_counter()
    if roles is not None:
        # An admitted configuration supplies every mapped field; no moved getter, no Epic Link outside Legacy.
        team_field_id = roles.team_field_id
        epic_link_field_id = resolve_epic_link_field_id(None, context=context) if roles.uses_epic_link else None
        sprint_field_id = roles.sprint_field_id
        story_points_field = roles.story_points_field_id
    else:
        team_field_id = resolve_team_field_id(None, context=context)
        epic_link_field_id = resolve_epic_link_field_id(None, context=context)
        sprint_field_id = get_sprint_field_id()
        story_points_field = get_story_points_field_id()
    _record_excluded_capacity_timing(timings_ms, 'field_config', field_started)

    catalog_started = time.perf_counter()
    try:
        catalog = load_team_catalog() or {}
    except Exception:
        catalog = {}
    team_name_by_id = {}
    for cid, entry in (catalog or {}).items():
        if isinstance(entry, dict):
            name = str(entry.get('name') or '').strip()
            if cid and name:
                team_name_by_id[str(cid).strip()] = name
    _record_excluded_capacity_timing(timings_ms, 'catalog', catalog_started)

    jql = build_excluded_capacity_stats_jql(sprint_ids, team_ids=team_ids, roles=roles)
    fields_list = _build_excluded_capacity_stats_source_fields(
        story_points_field,
        sprint_field_id,
        epic_link_field_id,
        team_field_id,
    )
    if lineage is not None:
        fields_list += [field for field in LINEAGE_COHORT_FIELDS if field not in fields_list]

    cache_enabled = context is not None and jira_home_partitioned_process_cache_enabled(context)
    cache_key = _excluded_capacity_stats_source_cache_key(
        context, sprint_ids, team_ids, jql, fields_list, configuration=roles.context if roles is not None else None, department=department)
    if cache_enabled and not refresh:
        now = time.time()
        with _cache_lock:
            cached = EXCLUDED_CAPACITY_STATS_SOURCE_CACHE.get(cache_key)
            if cached and now - cached.get('timestamp', 0) < EXCLUDED_CAPACITY_STATS_SOURCE_CACHE_TTL_SECONDS:
                if timings_ms is not None:
                    timings_ms['cache'] = 1
                return copy.deepcopy(cached.get('data') or {}), None

    warnings = []
    collected_issues = []
    next_page_token = None
    page_count = 0
    page_size = 100

    jira_search_started = time.perf_counter()
    while len(collected_issues) < EXCLUDED_CAPACITY_STATS_MAX_ISSUES:
        payload = {
            'jql': jql,
            'maxResults': min(page_size, EXCLUDED_CAPACITY_STATS_MAX_ISSUES - len(collected_issues)),
            'fields': fields_list
        }
        if next_page_token:
            payload['nextPageToken'] = next_page_token
        response = jira_search_request(payload, context=context)
        if response.status_code != 200:
            return None, response
        data = response.json() or {}
        issues = data.get('issues', []) or []
        collected_issues.extend(issues)
        page_count += 1
        next_page_token = data.get('nextPageToken')
        if data.get('isLast', True) or not next_page_token or not issues:
            break
    _record_excluded_capacity_timing(timings_ms, 'jira_search', jira_search_started)

    if len(collected_issues) >= EXCLUDED_CAPACITY_STATS_MAX_ISSUES:
        warnings.append(f'issue fetch capped at {EXCLUDED_CAPACITY_STATS_MAX_ISSUES} issues')

    epic_keys = []
    seen_epics = set()
    for issue in collected_issues:
        issue_fields = issue.get('fields', {}) or {}
        epic_key = None
        if roles is not None:
            epic_key = roles.epic_key_of(issue, epic_link_field_id)
        elif epic_link_field_id and issue_fields.get(epic_link_field_id):
            epic_key = issue_fields.get(epic_link_field_id)
        else:
            parent_field = issue_fields.get('parent') or {}
            if parent_field.get('key') and \
                    (parent_field.get('fields') or {}).get('issuetype', {}).get('name', '').lower() == 'epic':
                epic_key = parent_field.get('key')
        if epic_key and epic_key not in seen_epics:
            seen_epics.add(epic_key)
            epic_keys.append(epic_key)

    epic_summary_started = time.perf_counter()
    epic_summary_by_key = fetch_cached_excluded_capacity_epic_summaries(
        epic_keys, context=context, roles=roles, allocation_types=_allocation.department_allocation_types(department),
        **({'lineage': lineage, 'refresh': refresh} if lineage is not None else {}))
    _record_excluded_capacity_timing(timings_ms, 'epic_summaries', epic_summary_started)

    build_payload_started = time.perf_counter()
    issues_payload = [
        build_excluded_capacity_issue_payload(issue, team_field_id, epic_link_field_id, sprint_field_id, epic_summary_by_key, team_name_by_id, roles=roles)
        for issue in collected_issues
    ]
    if roles is not None and not roles.is_legacy:
        classifications = allocation_stamps(issues_payload, epic_summary_by_key, roles, _allocation.department_allocation_types(department))
        for item in issues_payload:
            item['fields']['projectClassification'] = classifications.get(item['key'], 'none')
    if lineage is not None:
        for issue, item in zip(collected_issues, issues_payload):
            leaf = stats_source_lineage(issue, lineage[0], 'planning')
            parent = (epic_summary_by_key.get(item['fields']['epicKey']) or {}).get('lineage') \
                if item['fields']['epicKey'] else None
            if leaf:
                item['fields']['lineage'] = leaf
            if parent:
                item['fields']['epicLineage'] = copy.deepcopy(parent)

    result = {
        'issues': issues_payload,
        'meta': {
            'warnings': warnings,
            'truncated': bool(warnings),
            'paginationMode': 'nextPageToken/isLast',
            'queryPages': page_count,
            'issueLimit': EXCLUDED_CAPACITY_STATS_MAX_ISSUES
        }
    }
    unread_parents = set()
    if lineage is not None:
        overlap = _stats_lineage.group_lineages(collected_issues, level='planning', roles=lineage[0])['overlap_skipped']
        unread_parents = {item['fields']['epicKey'] for item in issues_payload if item['fields']['epicKey']
                          and (epic_summary_by_key.get(item['fields']['epicKey']) or {}).get('lineageUnread')}
        result['meta']['lineage'] = stats_source_lineage_meta(issues_payload, overlap, len(unread_parents))
    _record_excluded_capacity_timing(timings_ms, 'build_payload', build_payload_started)

    if cache_enabled and not unread_parents:  # a result with an unread parent is never held, so the next request retries
        cache_store_started = time.perf_counter()
        with _cache_lock:
            if get_jira_issue_cache_generation() == cache_generation:
                EXCLUDED_CAPACITY_STATS_SOURCE_CACHE[cache_key] = {
                    'timestamp': time.time(), 'data': copy.deepcopy(result)
                }
        _record_excluded_capacity_timing(timings_ms, 'cache_store', cache_store_started)

    return result, None


def admit_sprint_id_groups(auth_context, sprint_ids, payload):
    """Admit every Sprint id through its own configuration's source and group the ids by configuration.

    ``(None, None)`` keeps the Legacy flat path.  Otherwise ``(groups, None)`` with one
    ``(WorkRequest, [ids])`` pair per configuration in first-seen order (mixed-era periods are fetched
    per era, never merged under one field mapping).  Optional ``quarter``/``configurationId`` only narrow.
    """
    from backend.routes import work_request as _work_request
    from backend.routes import work_structure_routes as work_routes
    from backend.services import work_structure as _ws
    args = None
    try:
        entries, storage_error = _work_request.storage_guard(lambda: _work_request.active_entries(auth_context))
        if storage_error is not None:
            return None, storage_error
        if entries is None:
            return None, None
        args = _json_selector_args(payload)
        configuration_id, quarter = work_routes.catalog_selectors(args)
        with session_scope() as db_session:
            sources = resolve_request_catalog_sources(db_session, auth_context)
        if sources is None:
            raise WorkConfigError('sprint_catalog_mismatch')
        by_configuration = {}
        for sprint_id in sprint_ids:
            config, row = work_routes.admit_sprint_source(
                auth_context, sources, sprint_id, configuration_id=configuration_id, quarter=quarter)
            slot = by_configuration.setdefault(config.configuration_id, {'quarter': row.get('name'), 'ids': []})
            slot['ids'].append(sprint_id)
        groups = []
        for configuration, slot in by_configuration.items():
            _ws.parse_quarter(slot['quarter'])
            from werkzeug.datastructures import MultiDict
            selectors = MultiDict([('quarter', slot['quarter']), ('configurationId', configuration)])
            groups.append((_work_request.resolve(selectors, auth_context), slot['ids']))
        return groups, None
    except WorkConfigError as error:
        if error.code == 'invalid_quarter' and args is not None and not args.getlist('quarter'):
            error = WorkConfigError('sprint_catalog_mismatch')
        return None, work_routes.work_error_response(error)
    except work_routes.SprintCatalogPending:
        return None, (jsonify({'error': 'sprint_catalog_pending'}), 503)
    except (ConfigStorageError, DatabaseConfigurationError, WorkspaceConfigFenceUnavailable):
        return None, work_routes.storage_unavailable_response()


def get_excluded_capacity_stats_source():
    payload = request.get_json(silent=True) or {}
    raw_sprint_ids = payload.get('sprintIds') if isinstance(payload, dict) else []
    sprint_ids = [str(item or '').strip() for item in (raw_sprint_ids if isinstance(raw_sprint_ids, list) else []) if str(item or '').strip()]
    if not sprint_ids:
        return jsonify({'error': 'sprintIds is required'}), 400
    if len(sprint_ids) > EXCLUDED_CAPACITY_STATS_MAX_SPRINTS:
        return jsonify({'error': f'sprintIds is limited to {EXCLUDED_CAPACITY_STATS_MAX_SPRINTS} sprints'}), 400

    raw_team_ids = payload.get('teamIds') if isinstance(payload, dict) else []
    team_ids = normalize_team_ids(raw_team_ids if isinstance(raw_team_ids, list) else [])
    refresh = bool(payload.get('refresh')) if isinstance(payload, dict) else False

    try:
        auth_context = current_request_auth_context()
        groups, work_error = admit_sprint_id_groups(auth_context, sprint_ids, payload)
        if work_error is not None:
            return work_error
        department = None
        if groups is not None and any(not item.roles.is_legacy for item, _ids in groups):
            department, department_error = classified_department(auth_context, payload.get('groupId'))
            if department_error is not None:
                return department_error
        timings_ms = {}
        lineage = stats_source_lineage_scope(groups[0][0].entries) if groups else None
        if groups is None:
            stats_payload, error_response = fetch_excluded_capacity_stats_source(
                sprint_ids,
                context=auth_context,
                team_ids=team_ids,
                refresh=refresh,
                timings_ms=timings_ms,
            )
        else:
            stats_payload, error_response = None, None
            all_cached, overlap, unread_total = True, 0, 0
            for work_request, group_ids in groups:
                group_timings = {}
                part, error_response = fetch_excluded_capacity_stats_source(
                    group_ids, context=auth_context,
                    team_ids=(team_ids or normalize_team_ids(department.get('teamIds') or []))
                    if not work_request.roles.is_legacy else team_ids, refresh=refresh,
                    timings_ms=group_timings, roles=work_request.roles,
                    department=department if not work_request.roles.is_legacy else None,
                    **({'lineage': lineage} if lineage is not None else {}))
                if error_response is not None:
                    break
                overlap += (part['meta'].get('lineage') or {}).get('overlapSkipped', 0)
                unread_total += (part['meta'].get('lineage') or {}).get('incomplete', 0)
                all_cached = all_cached and 'cache' in group_timings
                for name, value in group_timings.items():
                    timings_ms[name] = timings_ms.get(name, 0) + value
                if stats_payload is None:
                    stats_payload = part
                    continue
                stats_payload['issues'].extend(part['issues'])
                meta, extra = stats_payload['meta'], part['meta']
                meta['warnings'] = list(meta['warnings']) + list(extra['warnings'])
                meta['truncated'] = bool(meta['truncated'] or extra['truncated'])
                meta['queryPages'] = meta.get('queryPages', 0) + extra.get('queryPages', 0)
            if not all_cached:
                timings_ms.pop('cache', None)
            if lineage is not None and error_response is None and stats_payload is not None:
                # Heads are counted once across the merged eras (a pair split across configurations).
                stats_payload['meta']['lineage'] = stats_source_lineage_meta(stats_payload['issues'], overlap, unread_total)
        if error_response is not None:
            log_error(f'Excluded-capacity stats source fetch failed: status={error_response.status_code}')
            return jsonify({
                'error': 'Failed to fetch excluded-capacity stats source',
                'details': f'Jira returned status {error_response.status_code}'
            }), error_response.status_code

        response = jsonify({
            'cached': 'cache' in timings_ms,
            'generatedAt': datetime.now().isoformat(),
            'data': stats_payload
        })
        server_timing = _excluded_capacity_server_timing_header(timings_ms)
        if server_timing:
            response.headers['Server-Timing'] = server_timing
        return response
    except WorkConfigError as error:
        return work_error_json(error)
    except AuthError as error:
        if error.code == "auth_required":
            payload, status = oauth_auth_required_payload()
            return jsonify(payload), status
        raise
    except Exception:
        logger.exception('Failed to fetch excluded-capacity stats source')
        return jsonify({
            'error': 'Failed to fetch excluded-capacity stats source',
            'message': 'Excluded-capacity stats could not be loaded. Try again later.'
        }), 500


def get_completed_sprint_stats():
    """Fetch cached delivery stats for a completed sprint."""
    sprint_name = request.args.get('sprint', '').strip()
    team_id = request.args.get('team', '').strip()
    team_ids_raw = request.args.get('teamIds', '').strip()
    group_id = request.args.get('groupId', '').strip()
    refresh = request.args.get('refresh', '').lower() == 'true'

    if not sprint_name:
        return jsonify({'error': 'Missing sprint name'}), 400

    auth_context = current_request_auth_context()
    # The period is addressed by its quarter name: resolve its configuration before any moved getter.
    work_request, work_error = admit_quarter_work_request(
        auth_context, request.args, quarter_hint=_sprint_name_quarter(sprint_name))
    if work_error is not None:
        return work_error
    roles = work_request.roles if work_request is not None else None
    work_context = work_request.context if work_request is not None else None

    base_jql = STATS_JQL_BASE or (roles.base_jql(JQL_QUERY) if roles is not None else build_base_jql())
    team_ids = []
    if team_ids_raw:
        team_ids = [t.strip() for t in team_ids_raw.split(',') if t.strip()]
    elif team_id:
        team_ids = [team_id]
    else:
        team_ids = get_stats_team_ids(roles)
    cache_enabled = jira_home_process_cache_enabled(auth_context)
    cache_key = build_stats_cache_key(sprint_name, base_jql, team_ids, group_id=group_id, configuration=work_context)
    cache_data = {}
    if cache_enabled:
        cache_data = load_stats_cache()
        if not refresh and cache_key in cache_data:
            cached_payload = cache_data.get(cache_key, {})
            response = {
                'cached': True,
                'generatedAt': cached_payload.get('generatedAt'),
                'data': cached_payload.get('data')
            }
            return jsonify(response)

    try:
        team_field_id = roles.team_field_id if roles is not None else resolve_team_field_id(None, context=auth_context)
        stats_payload, error_response = fetch_stats_for_sprint(
            sprint_name, None, team_field_id, team_ids=team_ids or None, roles=roles)
        if error_response is not None:
            log_error(f'Sprint stats fetch failed: status={error_response.status_code}')
            return jsonify({
                'error': 'Failed to fetch stats',
                'details': f'Jira returned status {error_response.status_code}'
            }), error_response.status_code

        generated_at = datetime.now().isoformat()
        if cache_enabled:
            cache_data[cache_key] = {
                'generatedAt': generated_at,
                'data': stats_payload
            }
            save_stats_cache(cache_data)

        return jsonify({
            'cached': False,
            'generatedAt': generated_at,
            'data': stats_payload
        })
    except WorkConfigError as error:
        return work_error_json(error)
    except AuthError:
        payload, status = oauth_auth_required_payload()
        return jsonify(payload), status


def get_burnout_stats():
    """Fetch sprint burnout events from Jira changelog on demand."""
    payload = request.get_json(silent=True) if request.method == 'POST' else None
    def parse_bool(value):
        if isinstance(value, bool):
            return value
        return str(value or '').strip().lower() in ('1', 'true', 'yes', 'on')
    sprint_name = str((payload or {}).get('sprint') or request.args.get('sprint', '')).strip()
    raw_team_ids = (payload or {}).get('teamIds') if isinstance(payload, dict) else None
    if isinstance(raw_team_ids, list):
        team_ids_raw = ','.join(str(item or '').strip() for item in raw_team_ids if str(item or '').strip())
    else:
        team_ids_raw = str(raw_team_ids or request.args.get('teamIds', '')).strip()
    team_id = str((payload or {}).get('team') or request.args.get('team', '')).strip()
    raw_issue_keys = (payload or {}).get('issueKeys') if isinstance(payload, dict) else None
    include_post_sprint_closures = parse_bool(
        (payload or {}).get('includePostSprintClosures')
        if isinstance(payload, dict)
        else request.args.get('includePostSprintClosures', '')
    )
    issue_keys = []
    if isinstance(raw_issue_keys, list):
        issue_keys = [str(key or '').strip() for key in raw_issue_keys if str(key or '').strip()]
    if not sprint_name:
        return jsonify({'error': 'Missing sprint name'}), 400

    scoped_team_ids = []
    if team_ids_raw:
        scoped_team_ids = normalize_team_ids(team_ids_raw.split(','))
    elif team_id and team_id.lower() != 'all':
        scoped_team_ids = normalize_team_ids([team_id])

    try:
        auth_context = current_request_auth_context()
        selector_args = request.args
        if isinstance(payload, dict):
            selector_args = _json_selector_args(payload)
            for name in ('quarter', 'configurationId', 'configurationRevision'):
                if name not in payload:
                    for value in request.args.getlist(name):
                        selector_args.add(name, value)
        work_request, work_error = admit_quarter_work_request(
            auth_context, selector_args, quarter_hint=_sprint_name_quarter(sprint_name))
        if work_error is not None:
            return work_error
        roles = work_request.roles if work_request is not None else None
        cache_enabled = jira_home_process_cache_enabled(auth_context)
        team_field_id = roles.team_field_id if roles is not None else resolve_team_field_id(None, context=auth_context)
        burnout_payload, error_response, debug_payload = fetch_burnout_events_for_sprint(
            sprint_name,
            None,
            team_field_id,
            team_ids=scoped_team_ids,
            issue_keys=issue_keys,
            include_post_sprint_closures=include_post_sprint_closures,
            cache_enabled=cache_enabled,
            roles=roles
        )
        if error_response is not None:
            log_error(f'Burnout stats fetch failed: status={error_response.status_code}')
            return jsonify({
                'error': 'Failed to fetch burnout stats',
                'details': f'Jira returned status {error_response.status_code}',
                'query': debug_payload
            }), error_response.status_code

        return jsonify({
            'generatedAt': datetime.now().isoformat(),
            'data': burnout_payload
        })
    except AuthError:
        payload, status = oauth_auth_required_payload()
        return jsonify(payload), status


def _cohort_range_fetch(mode, parsed, segments, team_ids, component_names, ad_hoc_epics, auth_context, lineage=None):
    """Run one fetch per configuration segment of a mixed-era range and merge them.

    Returns ``(payload, error_response, first_error_code)``; segments whose configuration is incomplete
    become ``meta.unavailablePeriods`` (an unavailable period, never zero work).
    """
    start_date, end_date = parsed['startDate'], parsed['endDate']
    merged, unavailable, first_error = None, [], None
    for segment in segments:
        span = {'startQuarter': segment['startQuarter'], 'endQuarter': segment['endQuarter'],
                'configurationId': segment['configurationId']}
        if segment['request'] is None:
            unavailable.append({**span, 'reason': segment['error']})
            first_error = first_error or segment['error']
            continue
        roles = segment['request'].roles
        seg_start = max(start_date, quarter_dates_from_label(segment['startQuarter'])[0])
        seg_end = min(end_date, quarter_dates_from_label(segment['endQuarter'])[1])
        if seg_start > seg_end:
            continue
        if mode == 'created':
            seg_payload, error_response = fetch_epic_cohort_data(
                seg_start, seg_end, None, roles.team_field_id, team_ids=team_ids, component_names=component_names,
                context=auth_context, ad_hoc_capacity_epics=ad_hoc_epics, roles=roles, lineage=lineage)
        else:
            seg_payload, error_response = fetch_closed_epic_cohort_data(
                mode, seg_start, seg_end, None, roles.team_field_id, team_ids=team_ids,
                component_names=component_names, context=auth_context, ad_hoc_capacity_epics=ad_hoc_epics, roles=roles,
                lineage=lineage)
        if error_response is not None:
            return None, error_response, None
        if merged is None:
            merged = seg_payload
            merged['range'] = {'startDate': start_date.isoformat(), 'endDate': end_date.isoformat()}
            continue
        merged['issues'].extend(seg_payload['issues'])
        merged['meta']['warnings'] = list(merged['meta']['warnings']) + list(seg_payload['meta']['warnings'])
        merged['meta']['truncated'] = bool(merged['meta']['truncated'] or seg_payload['meta']['truncated'])
    if merged is None:
        return None, None, first_error
    if unavailable:
        merged['meta']['unavailablePeriods'] = unavailable
    return merged, None, None


class CohortLineage:
    """Request-local lineage state of one Lead Times request (plan EXEC-stats-lineage-migration, D-L2..D-L4).

    ``read`` maps each read parent's key to ``(raw issue, normalized row)``: the raw ``issuelinks`` stay here and
    never reach the response.  ``enrich_reads`` counts changelog reads so counterparts get the remaining budget.
    """

    def __init__(self, roles):
        self.roles = roles
        self.read = {}
        self.enrich_reads = [0]

    def collect(self, raw_issues, normalized_rows):
        by_key = {row['key']: row for row in normalized_rows}
        for issue in raw_issues:
            key = str(issue.get('key') or '').strip()
            if key in by_key:
                self.read.setdefault(key, (issue, by_key[key]))


def cohort_lineage_scope(entries):
    """``CohortLineage`` for a promoted request with a Legacy and a DELIVERY entry, else None (unchanged reads)."""
    if entries is None or not stats_lineage_links_enabled():
        return None
    roles = _stats_lineage.LineageRoles.from_entries(entries)
    return CohortLineage(roles) if roles is not None else None


def _lineage_issue_side(issue, roles):
    project = ((issue.get('fields') or {}).get('project') or {}).get('key') or str(issue.get('key') or '').rsplit('-', 1)[0]
    return roles.side_of(project)


def _lineage_aliased(issue, aliases):
    """``issue`` with link ends of moved counterparts re-keyed to the key Jira returned for their id."""
    links = (issue.get('fields') or {}).get('issuelinks') or []
    if not aliases or not links:
        return issue

    def rekey(link):
        link = dict(link)
        for side in ('inwardIssue', 'outwardIssue'):
            end = link.get(side)
            if isinstance(end, dict) and end.get('key') in aliases:
                link[side] = {**end, 'key': aliases[end['key']]}
        return link
    return {**issue, 'fields': {**issue['fields'], 'issuelinks': [rekey(link) for link in links]}}


def _cohort_lineage_groups(lineage, aliases, row_keys):
    """``(groups touching a returned row, overlap-skipped count)`` over every parent read so far."""
    issues = [_lineage_aliased(raw, aliases) for raw, _row in lineage.read.values()]
    result = _stats_lineage.group_lineages(issues, level='parent', roles=lineage.roles)
    states = (_stats_lineage.STATE_VALID, _stats_lineage.STATE_AMBIGUOUS, _stats_lineage.STATE_INCOMPLETE)
    groups = [group for state in states for group in result[state]
              if any(key in row_keys for key in group['member_keys'])]
    return groups, result['overlap_skipped']


def _read_lineage_counterparts(keys, ids, lineage, search_pages, budget, fields):
    """Raw counterparts for ``keys`` by bounded ``key in`` batches (MRT031), matched to their links by Jira id.

    A Jira, transport or scope failure leaves the batch's keys unread, which marks their groups incomplete;
    only ``AuthError`` propagates (the route's 401).  A ``400`` batch (an unreadable or deleted key) is retried
    once per request as two halves.
    """
    projects = sorted(lineage.roles.projects(_stats_lineage.LEGACY) | lineage.roles.projects(_stats_lineage.DELIVERY))
    project_clause = ', '.join(f'"{_escape_jql_literal(project)}"' for project in projects)

    def pair(batch, _since):
        keys_clause = ','.join(f'"{_escape_jql_literal(key)}"' for key in batch)
        return {'read': f'key in ({keys_clause}) AND project in ({project_clause})'}

    try:
        queue = [list(batch) for batch in epic_cohort_closed.key_batches(keys, pair, fields)]
    except epic_cohort_closed.EpicCohortScopeError:
        return {}
    found = []
    while queue and budget['pages'] < LINEAGE_MAX_PAGES:
        batch = queue.pop(0)
        budget['pages'] += 1
        try:
            rows, _stop = search_pages(pair(batch, None)['read'], stop_when=lambda _rows: True)
        except epic_cohort_closed.EpicCohortSearchError as exc:
            if getattr(exc.response, 'status_code', None) == 400 and not budget['bisected'] and len(batch) > 1:
                budget['bisected'] = True
                middle = len(batch) // 2
                queue[0:0] = [batch[:middle], batch[middle:]]
            continue
        except AuthError:
            raise
        except Exception:  # timeout, connection error, open circuit: these keys stay unread
            continue
        found.extend(rows)
    stub_by_id = {str(ids[key]): key for key in keys if ids.get(key)}
    matched = {}
    for issue in found:
        stub_key = stub_by_id.get(str(issue.get('id') or ''))
        if stub_key is not None:
            matched[stub_key] = issue
    return matched


def _cohort_lineage_shape(group, lineage, row_keys):
    """Cohort ``lineage`` object of a valid group whose members were all read, else None."""
    if any(key not in lineage.read for key in group['member_keys']):
        return None
    rows = {key: {**lineage.read[key][1], 'inFetchedSet': key in row_keys} for key in group['member_keys']}
    if any(is_terminal_epic_status(row.get('status')) and not row.get('terminalDate') for row in rows.values()):
        return None  # a closed member without its terminal date (enrichment capped or failed) cannot be placed
    summary = _stats_lineage.lineage_summary(group, rows, today=date.today(), period_of=assign_to_period)
    shape = _stats_lineage.compact_lineage(group, surface='cohort')
    if summary is None or shape is None:
        return None
    head = lineage.read[group['head_key']][1]
    return {**shape, **summary, 'head': {name: head.get(name) for name in ('summary', 'team', 'assignee', 'jiraStatus')}}


def annotate_cohort_lineage(payload, lineage, *, context, team_field_id, ad_hoc_key_set, full_changelog):
    """Annotate merged Lead Times rows with their lineage (D-L2/D-L3) and set ``meta.lineage``.

    Counterparts outside the fetched set are read with the explicit ``context`` through a cohort pager, at most
    two hops, ``LINEAGE_MAX_COUNTERPARTS`` keys and ``LINEAGE_MAX_PAGES`` pages; they are never added as rows.
    Over a cap or after a failed read the affected groups are incomplete and nothing merges.  ``team_field_id``
    is the request's Team field; Team is one field for every configuration (``ALWAYS_SHARED_FIELD_NAMES``),
    so it is also each counterpart's.
    """
    rows = payload['issues']
    row_keys = {row['key'] for row in rows}
    roles = lineage.roles
    fields = ['summary', 'created', 'status', 'resolutiondate', 'assignee', 'project']
    if team_field_id and team_field_id not in fields:
        fields.append(team_field_id)
    fields.extend(LINEAGE_COHORT_FIELDS)
    search_pages = _make_cohort_pager(fields, context, [])
    aliases, requested, budget = {}, set(), {'pages': 0, 'bisected': False, 'keys': 0}
    for _hop in range(2):
        groups, _overlap = _cohort_lineage_groups(lineage, aliases, row_keys)
        wanted = sorted({key for group in groups if group['state'] != _stats_lineage.STATE_AMBIGUOUS
                         for key in group['unread_keys'] + group['unread_heads']} - requested)
        requested.update(wanted)
        ids = {}
        for raw, _row in lineage.read.values():
            side = _lineage_issue_side(raw, roles)
            if side in (_stats_lineage.LEGACY, _stats_lineage.DELIVERY):
                for end in _stats_lineage.lineage_links(raw, level='parent', side=side, roles=roles):
                    if end.id != end.key.upper():  # a stub without its Jira id can never be matched
                        ids.setdefault(end.key, end.id)
        take = [key for key in wanted if key in ids][:max(0, LINEAGE_MAX_COUNTERPARTS - budget['keys'])]
        if not take:
            break
        budget['keys'] += len(take)
        matched = _read_lineage_counterparts(take, ids, lineage, search_pages, budget, fields)
        fresh = {stub: issue for stub, issue in matched.items()
                 if str(issue.get('key') or '').strip() and str(issue.get('key')).strip() not in lineage.read}
        if not fresh:
            continue
        try:
            normalized, _truncated = _normalize_cohort_issues(
                list(fresh.values()), None, team_field_id, ad_hoc_key_set, context, [], today=date.today(),
                full_changelog=full_changelog,
                enrich_limit=max(0, int(EPIC_COHORT_ENRICH_MAX_ISSUES) - lineage.enrich_reads[0]),
                enrich_reads=lineage.enrich_reads)
        except AuthError:
            raise
        except Exception:  # a changelog transport failure leaves these counterparts unread
            continue
        lineage.collect(fresh.values(), normalized)
        for stub, issue in fresh.items():
            if str(issue.get('key')).strip() != stub:
                aliases[stub] = str(issue.get('key')).strip()

    groups, overlap = _cohort_lineage_groups(lineage, aliases, row_keys)
    counts = {'valid': 0, 'ambiguous': 0, 'incomplete': 0}
    by_key = {row['key']: row for row in rows}
    for group in groups:
        if group['state'] == _stats_lineage.STATE_AMBIGUOUS:
            counts['ambiguous'] += 1
            # Operator 2026-12-01 ("hold back"): the group's Legacy rows carry a marker so the client counts a closed
            # one as open until one related DELIVERY item is kept; nothing merges.
            marker = {'state': _stats_lineage.STATE_AMBIGUOUS, 'headKeys': list(group['head_keys'])}
            for key in group['source_keys']:
                if key in by_key:
                    by_key[key]['lineage'] = marker
            continue
        shape = (_cohort_lineage_shape(group, lineage, row_keys)
                 if group['state'] == _stats_lineage.STATE_VALID and group['head_read'] else None)
        if shape is None:
            counts['incomplete'] += 1
            continue
        counts['valid'] += 1
        for key in group['member_keys']:
            if key in by_key:
                by_key[key]['lineage'] = shape
    issues = [_lineage_aliased(raw, aliases) for raw, _row in lineage.read.values()]
    other, link_types = _stats_lineage.other_type_links(issues, level='parent', roles=roles, touching=row_keys)
    payload['meta']['lineage'] = {'computed': True, 'leafComputed': False, **counts, 'overlapSkipped': overlap,
                                  'counterpartPages': budget['pages'], 'otherTypeLinked': other,
                                  'linkTypesSeen': link_types}


def get_epic_cohort_stats():
    payload = request.get_json(silent=True) or {}
    try:
        parsed = parse_epic_cohort_request(payload)
    except PublicValueError as exc:
        return jsonify({'error': exc.public_message}), 400
    mode = parsed['mode']
    start_quarter, end_quarter = parsed['startQuarter'], parsed['endQuarter']
    start_date, end_date = parsed['startDate'], parsed['endDate']

    raw_team_ids = payload.get('teamIds')
    team_ids = normalize_team_ids(raw_team_ids if isinstance(raw_team_ids, list) else [])
    raw_components = payload.get('components')
    component_names = [str(item or '').strip() for item in (raw_components if isinstance(raw_components, list) else []) if str(item or '').strip()]
    raw_ad_hoc_epics = payload.get('adHocCapacityEpics')
    ad_hoc_epics = normalize_epic_keys(raw_ad_hoc_epics if isinstance(raw_ad_hoc_epics, list) else [])[:EPIC_COHORT_ADHOC_MAX_EPICS]
    refresh = _cohort_parse_bool(payload.get('refresh'))
    auth_context = current_request_auth_context()
    # Selector admission precedes _cohort_project_scope() and every moved getter.
    work_request, segments, cache_configuration = None, None, None
    if mode == 'last_n':
        work_request, work_error = admit_last_n_request(auth_context, payload)
        if work_error is not None:
            return work_error
        cache_configuration = work_request.context if work_request is not None else None
    else:
        from backend.routes import work_request as _work_request
        segments, work_error = _work_request.admit_quarter_range(auth_context, start_quarter, end_quarter)
        if work_error is not None:
            return work_error
        cache_configuration = segments
    roles = work_request.roles if work_request is not None else None
    admitted = [work_request] if work_request is not None else [
        item['request'] for item in segments or () if item['request'] is not None]
    # Lineage roles come from the entries the request was admitted with (no further snapshot read).
    lineage = cohort_lineage_scope(admitted[0].entries if admitted else None)
    if segments is not None:
        scoped_projects = sorted({key for item in segments if item['request'] is not None
                                  for key in item['request'].roles.project_keys})
    else:
        scoped_projects = _cohort_project_scope(roles)
    # A closed mode in Component scope ignores Teams, so they must not split its cache entries.
    key_team_ids = [] if mode != 'created' and component_names else team_ids
    cache_key = _build_epic_cohort_cache_key(
        start_quarter, end_quarter, key_team_ids, scoped_projects, component_names, ad_hoc_epics=ad_hoc_epics,
        mode=mode, configuration=cache_configuration)
    cache_generation = get_jira_issue_cache_generation()
    cache_enabled = jira_home_process_cache_enabled(auth_context)
    now_ts = time.time()
    cached = None
    if cache_enabled:
        with _cache_lock:
            cached = EPIC_COHORT_CACHE.get(cache_key)
    if cache_enabled and cached and not refresh and (now_ts - float(cached.get('ts') or 0)) <= EPIC_COHORT_CACHE_TTL_SECONDS:
        return jsonify({
            'cached': True,
            'generatedAt': cached.get('generatedAt'),
            'data': cached.get('data')
        })

    try:
        if segments is not None:
            cohort_payload, error_response, unavailable_code = _cohort_range_fetch(
                mode, parsed, segments, team_ids, component_names, ad_hoc_epics, auth_context, lineage=lineage)
            if unavailable_code is not None:
                return work_error_json(WorkConfigError(unavailable_code))
        elif mode == 'created':
            team_field_id = resolve_team_field_id(None, context=auth_context)
            cohort_payload, error_response = fetch_epic_cohort_data(
                start_date,
                end_date,
                None,
                team_field_id,
                team_ids=team_ids,
                component_names=component_names,
                context=auth_context,
                ad_hoc_capacity_epics=ad_hoc_epics,
            )
        else:
            # With neither Components nor Teams the closed query makes no search request, so it needs no field.
            if roles is not None:
                team_field_id = roles.team_field_id
            else:
                team_field_id = resolve_team_field_id(None, context=auth_context) if (component_names or team_ids) else None
            cohort_payload, error_response = fetch_closed_epic_cohort_data(
                mode,
                start_date,
                end_date,
                None,
                team_field_id,
                team_ids=team_ids,
                component_names=component_names,
                context=auth_context,
                ad_hoc_capacity_epics=ad_hoc_epics,
                roles=roles,
                lineage=lineage,
            )
        if error_response is not None:
            log_error(f'Epic cohort stats fetch failed: status={error_response.status_code}')
            return jsonify({
                'error': 'Failed to fetch epic cohort stats',
                'details': f'Jira returned status {error_response.status_code}'
            }), error_response.status_code
        if lineage is not None and cohort_payload is not None:
            # After the segments merge, so a pair split across configurations is one lineage.
            annotate_cohort_lineage(cohort_payload, lineage, context=auth_context,
                                    team_field_id=admitted[0].roles.team_field_id,
                                    ad_hoc_key_set=set(ad_hoc_epics), full_changelog=mode != 'created')
    except epic_cohort_closed.EpicCohortScopeError:
        return jsonify({'error': 'Component scope too large for Lead Times'}), 400
    except WorkConfigError as error:
        return work_error_json(error)
    except AuthError:
        payload, status = oauth_auth_required_payload()
        return jsonify(payload), status

    generated_at = datetime.now().isoformat()
    if cache_enabled:
        with _cache_lock:
            if get_jira_issue_cache_generation() == cache_generation:
                EPIC_COHORT_CACHE[cache_key] = {
                    'ts': now_ts, 'generatedAt': generated_at, 'data': cohort_payload
                }

    return jsonify({
        'cached': False,
        'generatedAt': generated_at,
        'data': cohort_payload
    })


def _fetch_full_issue_changelog(issue_key, partial_histories, context=None):
    """Collect the complete changelog for an issue when the embedded one is partial.

    The expanded ``/issue/{key}`` response only carries a window of histories. When
    ``changelog.total`` exceeds what was returned, page the dedicated
    ``/rest/api/3/issue/{key}/changelog`` endpoint (``values``/``isLast``) to gather
    the rest before parsing.

    Some Jira deployments re-include the boundary history record in the first paged
    result. De-duplicate by ``id`` (keep the first occurrence, i.e. the embedded copy)
    to prevent double-counting transitions.
    """
    histories = list(partial_histories or [])
    seen_ids = {h['id'] for h in histories if h.get('id') is not None}
    start_at = len(histories)
    max_pages = 20
    for _ in range(max_pages):
        response = current_jira_get(
            f'/rest/api/3/issue/{issue_key}/changelog',
            params={'startAt': start_at, 'maxResults': 100},
            timeout=max(1.0, float(PROJECT_TRACK_PHASE_TIMEOUT_SECONDS)),
            context=context,
        )
        if response.status_code != 200:
            break
        data = response.json() or {}
        values = data.get('values') or []
        for v in values:
            vid = v.get('id')
            if vid is None or vid not in seen_ids:
                histories.append(v)
                if vid is not None:
                    seen_ids.add(vid)
        start_at += len(values)
        if bool(data.get('isLast', True)) or not values:
            break
    return histories


def _fetch_epic_track_phase(issue_key, track_field, context=None):
    response = current_jira_get(
        f'/rest/api/3/issue/{issue_key}',
        params={'expand': 'changelog', 'fields': f'created,summary,{track_field}'},
        timeout=max(1.0, float(PROJECT_TRACK_PHASE_TIMEOUT_SECONDS)),
        context=context,
    )
    if response.status_code != 200:
        return issue_key, None, f'issue fetch failed ({response.status_code})'
    data = response.json() or {}
    fields = data.get('fields') or {}
    changelog = data.get('changelog') or {}
    histories = changelog.get('histories') or []
    total = changelog.get('total')
    if isinstance(total, int) and total > len(histories):
        histories = _fetch_full_issue_changelog(issue_key, histories, context=context)

    track_value_raw = fields.get(track_field)
    current_value = (track_value_raw or {}).get('value') if isinstance(track_value_raw, dict) else None
    transitions = parse_track_transitions(histories, track_field)
    durations = compute_track_phase_durations(
        fields.get('created'), current_value, transitions, datetime.now(timezone.utc)
    )
    return issue_key, {
        'key': issue_key,
        'summary': str(fields.get('summary') or '').strip(),
        'currentValue': current_value,
        'durations': durations,
        'created': fields.get('created'),
        'transitions': transitions,
    }, None


def get_project_track_phase_durations():
    payload = request.get_json(silent=True) or {}
    raw_epic_keys = payload.get('epicKeys')
    epic_keys = normalize_epic_keys(raw_epic_keys if isinstance(raw_epic_keys, list) else [])
    if not epic_keys:
        return jsonify({'error': 'epicKeys is required'}), 400

    cap = max(1, int(PROJECT_TRACK_PHASE_MAX_EPICS))
    workers = max(1, int(PROJECT_TRACK_PHASE_WORKERS))
    timeout_budget = max(1.0, float(PROJECT_TRACK_PHASE_TIMEOUT_SECONDS) * 2)

    truncated = False
    if len(epic_keys) > cap:
        dropped = len(epic_keys) - cap
        log_warning(f'Project Track phase request capped epics, dropped {dropped}')
        epic_keys = epic_keys[:cap]
        truncated = True

    try:
        auth_context = current_request_auth_context()
        # Key-only input: after promotion the selected quarter/configuration supplies the Track field.
        work_request, work_error = admit_quarter_work_request(auth_context, _json_selector_args(payload))
        if work_error is not None:
            return work_error
        if work_request is not None:
            track_field = work_request.roles.project_track_field_id
            if not track_field:
                return work_error_json(WorkConfigError(
                    'configuration_incomplete', paths=['fields.projectTrack.fieldId'],
                    configuration_id=work_request.roles.configuration_id))
        else:
            track_field = get_project_track_field_id()
    except AuthError:
        payload, status = oauth_auth_required_payload()
        return jsonify(payload), status

    epics = []
    warnings = []
    future_map = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for epic_key in epic_keys:
            future = pool.submit(_fetch_epic_track_phase, epic_key, track_field, auth_context)
            future_map[future] = epic_key
        try:
            for future in as_completed(future_map, timeout=timeout_budget):
                epic_key, record, warning = future.result()
                if record:
                    epics.append(record)
                if warning:
                    warnings.append(warning)
        except FuturesTimeoutError:
            warnings.append('phase duration fetch timeout budget exceeded')
            truncated = True
        for future, epic_key in future_map.items():
            if not future.done():
                future.cancel()

    return jsonify({
        'epics': epics,
        'meta': {
            'truncated': truncated,
            'processedEpicCount': len(epic_keys),
            'warnings': warnings,
        }
    })


@app.route('/favicon.ico')
def get_favicon():
    favicon_path = os.path.join(os.path.dirname(__file__), 'assets', 'favicon.ico')
    if os.path.exists(favicon_path):
        return send_file(favicon_path, mimetype='image/x-icon')
    return '', 404


@app.route('/epm-burst.svg')
def get_epm_burst_icon():
    icon_path = os.path.join(os.path.dirname(__file__), 'assets', 'epm-burst.svg')
    if os.path.exists(icon_path):
        return send_file(icon_path, mimetype='image/svg+xml')
    return '', 404


@app.route('/', methods=['GET'])
def serve_dashboard():
    dashboard_path = os.path.join(os.path.dirname(__file__), 'jira-dashboard.html')
    if os.path.exists(dashboard_path):
        return send_file(dashboard_path)
    return 'Dashboard not found', 404


@app.route('/jira-dashboard.html', methods=['GET'])
def serve_dashboard_file():
    return serve_dashboard()


@app.route('/frontend/dist/<path:filename>')
def serve_frontend_dist(filename):
    """Serve the bundled frontend assets."""
    dist_dir = os.path.join(os.path.dirname(__file__), 'frontend', 'dist')
    response = send_from_directory(dist_dir, filename)
    if filename.endswith('.map'):
        response.mimetype = 'application/json'
    return response


STATIC_DIAGNOSTICS_DOCUMENT_PATHS = {'/', '/jira-dashboard.html'}
STATIC_DIAGNOSTICS_ASSET_PREFIX = '/frontend/dist/'
static_diagnostics_logger = logging.getLogger('jep.static_diagnostics')


# EXEC-auth-unfocused-auto-refresh: temporary diagnostics to identify the
# source of repeated static/document requests seen in production; remove
# once the navigation owner is identified from these logs.
@app.after_request
def log_static_document_request_diagnostics(response):
    path = request.path
    if path not in STATIC_DIAGNOSTICS_DOCUMENT_PATHS and not path.startswith(STATIC_DIAGNOSTICS_ASSET_PREFIX):
        return response
    referer = request.headers.get('Referer')
    referer_logged = referer.split('?', 1)[0] if referer else '-'
    if request.headers.get('If-None-Match'):
        validator = 'etag'
    elif request.headers.get('If-Modified-Since'):
        validator = 'modified-since'
    else:
        validator = 'none'
    cookie_header = request.headers.get('Cookie')
    client_hash = hashlib.sha256(cookie_header.encode('utf-8')).hexdigest()[:12] if cookie_header else '-'
    static_diagnostics_logger.info(
        'request_id=%s method=%s path=%s status=%s referer=%s sec_fetch_dest=%s validator=%s client=%s',
        uuid.uuid4().hex[:12],
        request.method,
        path,
        response.status_code,
        referer_logged,
        request.headers.get('Sec-Fetch-Dest', '-'),
        validator,
        client_hash,
    )
    return response


PROJECTS_CACHE = {'data': None, 'timestamp': 0}
PROJECTS_CACHE_TTL = 60 * 60  # 1 hour

COMPONENTS_CACHE = {'data': None, 'timestamp': 0}
COMPONENTS_CACHE_TTL = 60 * 60  # 1 hour

EPICS_SEARCH_CACHE = {}
EPICS_SEARCH_CACHE_TTL = 60 * 5  # 5 minutes

LABELS_CACHE = {'data': None, 'timestamp': 0}
LABELS_CACHE_TTL = 15 * 60  # 15 minutes


def _save_field_config(config_key, cache_name=None):
    """Save a route-owned Jira field configuration."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({'error': 'request body must be a JSON object'}), 400
    allowed = {'fieldId', 'fieldName'} | ({'baseRevision'} if config_storage_db_enabled() else set())
    if set(payload) - allowed:
        return jsonify({'error': 'unsupported configuration field'}), 400
    if config_storage_db_enabled() and 'baseRevision' not in payload:
        return jsonify({'error': 'baseRevision is required'}), 400
    try:
        value = normalize_shared_admin_section(config_key, {key: payload.get(key, '') for key in ('fieldId', 'fieldName')})
    except PublicValueError as error:
        return jsonify({'error': error.public_message}), 400
    try:
        revision = None
        if config_storage_db_enabled():
            revision = save_dashboard_config_section(
                config_key, value, base_revision=payload.get('baseRevision'),
            ).config_revision
        else:
            dashboard_config = load_dashboard_config() or {'version': 1, 'projects': {'selected': []}, 'teamGroups': {}}
            dashboard_config[config_key] = value
            save_dashboard_config(dashboard_config)
        clear_auth_sensitive_caches(reason='jira_field_config_change')
        if cache_name:
            g = globals()
            with _cache_lock:
                g[cache_name] = None
    except WorkspaceConfigConflict as error:
        current_value = (error.current.payload or {}).get(config_key) or {}
        return jsonify({
            'error': 'workspace_config_conflict',
            'message': 'Shared settings changed while you were editing. Your changes are still unsaved.',
            'currentRevision': error.current.config_revision,
            'current': {'section': config_key, 'value': current_value, 'configRevision': error.current.config_revision},
        }), 409
    except WorkspaceConfigFenceUnavailable:
        return jsonify({
            'error': 'config_storage_unavailable',
            'message': 'Configuration storage is temporarily unavailable.',
        }), 503
    except WorkConfigError as error:
        body, status = error.response()
        return jsonify(body), status
    except Exception:
        logger.exception('Failed to save %s config', config_key)
        return jsonify({'error': f'Failed to save {config_key} config', 'message': 'The setting could not be saved. Try again later.'}), 500
    result = dict(value)
    if revision is not None:
        result['configRevision'] = revision
    return jsonify(result)


# --- Issue Types ---
ISSUE_TYPES_CACHE = {'data': None, 'timestamp': 0}
ISSUE_TYPES_CACHE_TTL = 60 * 60  # 1 hour


@app.route('/health', methods=['GET'])
def health_check():
    """Health check endpoint"""
    return jsonify({
        'status': 'OK',
        'message': 'Jira proxy server is running'
    })


def _work_test_connection_response(auth_context):
    """Sanitized DB/OAuth connection test; None when the legacy response applies.

    Only allowlisted fields leave this function: never upstream text, JQL, display
    names, emails or exception text.
    """
    from backend.routes import work_structure_routes as work_routes
    if not work_routes.db_oauth_request(auth_context):
        return None
    try:
        selection = work_routes.resolve_metadata_selection(request.args, auth_context, required=False)
        if not work_routes.work_feature_active(auth_context):
            return None
        response = current_jira_get('/rest/api/3/myself', timeout=15)
        if response.status_code != 200:
            log_error(f'Jira connection test failed: status={response.status_code}')
            return work_routes.upstream_error_response(response.status_code)
        checks = [{'kind': 'connection', 'status': 'ok', 'code': 'connection_ok'}]
        missing = []
        if selection is not None:
            missing = work_routes.entry_missing_fields(selection['entry'])
            checks.append({
                'kind': 'configuration',
                'status': 'incomplete' if missing else 'ok',
                'code': 'configuration_incomplete' if missing else 'configuration_complete',
            })
        return jsonify({
            'ok': not missing,
            'status': 'incomplete' if missing else 'success',
            'code': 'configuration_incomplete' if missing else 'connection_ok',
            'configurationId': selection['id'] if selection else None,
            'configurationRevision': selection['revision'] if selection else None,
            'missingFields': missing,
            'checks': checks,
        }), 200
    except WorkConfigError as error:
        return work_routes.work_error_response(error)
    except AuthError as error:
        if error.code == 'auth_required':
            payload, status = oauth_auth_required_payload()
            return jsonify(payload), status
        return jsonify({'error': 'jira_access_denied', 'status': 'error',
                        'message': 'Jira refused the request.'}), 403
    except (ConfigStorageError, DatabaseConfigurationError, WorkspaceConfigFenceUnavailable):
        return work_routes.storage_unavailable_response()
    except Exception:
        logger.exception('Jira connection test failed')
        return jsonify({'error': 'test_failed', 'status': 'error',
                        'message': 'The connection test failed.'}), 500


def test_connection():
    """Test Jira connection with simple query"""
    try:
        log_info('Testing Jira connection')

        feature_response = _work_test_connection_response(current_request_auth_context())
        if feature_response is not None:
            return feature_response

        response = current_jira_get('/rest/api/3/myself', timeout=15)

        log_info(f'Test response status={response.status_code}')

        if response.status_code != 200:
            log_error(f'Jira connection test failed: status={response.status_code}')
            message = f'Jira returned status {response.status_code}'
            if isinstance(response, SyntheticJiraResponse):
                # Our own open-circuit or retries-exhausted answer, not a Jira body.
                message = response.json()['message']
            return jsonify({
                'status': 'error',
                'code': response.status_code,
                'message': message
            }), response.status_code

        data = response.json()
        return jsonify({
            'status': 'success',
            'message': f'Connection OK! Authenticated as {data.get("displayName") or data.get("emailAddress") or "Jira user"}',
            'sample_issue': None,
        })
    except AuthError as e:
        if e.code == 'auth_required':
            save_oauth_session({})
            return jsonify({
                'error': 'auth_required',
                'message': 'Your Jira sign-in expired. Sign in again to continue.',
                'loginUrl': '/login?reason=session_expired',
            }), 401
        return jsonify({
            'status': 'error',
            'message': e.message,
        }), 500

    except Exception:
        logger.exception('Jira connection test failed')
        return jsonify({
            'status': 'error',
            'message': 'The connection test failed.'
        }), 500


def debug_fields():
    """Debug endpoint to see all fields of a single task"""
    if not dev_diagnostics_allowed():
        return jsonify({'error': 'not_found'}), 404
    try:
        # Get one issue with ALL fields
        payload = {
            'jql': build_base_jql() or 'ORDER BY created DESC',
            'maxResults': 1,
            'fields': ['*all']
        }

        log_info('Fetching all fields for debugging')

        response = jira_search_request(payload)

        if response.status_code != 200:
            log_error(f'Debug fields fetch failed: status={response.status_code}')
            return jsonify({
                'error': f'Jira API error: {response.status_code}',
                'details': f'Jira returned status {response.status_code}'
            }), response.status_code

        data = response.json()

        if data.get('issues') and len(data['issues']) > 0:
            issue = data['issues'][0]
            fields = issue.get('fields', {})

            # Look for Story Points in customfields
            customfields = {}
            for key, value in fields.items():
                if key.startswith('customfield_') and value is not None:
                    customfields[key] = value

            return jsonify({
                'issue_key': issue.get('key'),
                'all_customfields': customfields,
                'fields_keys': list(fields.keys())
            })
        else:
            return jsonify({
                'error': 'No issues found',
                'jql': build_base_jql()
            }), 404

    except Exception:
        logger.exception('Failed to fetch debug fields')
        return jsonify({
            'error': 'Failed to fetch debug fields'
        }), 500


def get_tasks_fields():
    """Return all available fields and values for issues matching JQL_QUERY."""
    if not dev_diagnostics_allowed():
        return jsonify({'error': 'not_found'}), 404
    try:
        limit = request.args.get('limit', '5')
        try:
            limit_value = max(1, min(int(limit), 50))
        except ValueError:
            limit_value = 5

        payload = {
            'jql': build_base_jql() or 'ORDER BY created DESC',
            'maxResults': limit_value,
            'fields': ['*all']
        }

        log_info(f'Fetching all fields for {limit_value} issues')

        response = jira_search_request(payload)

        if response.status_code != 200:
            log_error(f'Task fields fetch failed: status={response.status_code}')
            return jsonify({
                'error': f'Jira API error: {response.status_code}',
                'details': f'Jira returned status {response.status_code}'
            }), response.status_code

        data = response.json()
        issues = data.get('issues', [])

        return jsonify({
            'total': data.get('total'),
            'returned': len(issues),
            'issues': issues
        })

    except Exception:
        logger.exception('Failed to fetch task fields')
        return jsonify({
            'error': 'Failed to fetch task fields'
        }), 500


def export_excel():
    """Export selected tasks to Excel file"""
    try:
        data = request.get_json()
        tasks = data.get('tasks', [])

        if not tasks:
            return jsonify({'error': 'No tasks provided'}), 400

        log_info(f'Exporting {len(tasks)} tasks to Excel')

        # Create a new workbook
        wb = Workbook()
        ws = wb.active
        ws.title = 'Sprint Tasks'

        # Define header style
        header_fill = PatternFill(start_color='107C41', end_color='107C41', fill_type='solid')
        header_font = Font(bold=True, color='FFFFFF', size=12)
        header_alignment = Alignment(horizontal='center', vertical='center')

        # Add headers
        headers = ['ID', 'Subject', 'Story Points']
        for col_num, header in enumerate(headers, 1):
            cell = ws.cell(row=1, column=col_num)
            cell.value = header
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = header_alignment

        # Add data
        for row_num, task in enumerate(tasks, 2):
            ws.cell(row=row_num, column=1, value=task.get('key', ''))
            ws.cell(row=row_num, column=2, value=task.get('summary', ''))
            ws.cell(row=row_num, column=3, value=task.get('storyPoints', 0))

        # Auto-adjust column widths
        ws.column_dimensions['A'].width = 15
        ws.column_dimensions['B'].width = 60
        ws.column_dimensions['C'].width = 15

        # Align Story Points column to center
        for row in range(2, len(tasks) + 2):
            ws.cell(row=row, column=3).alignment = Alignment(horizontal='center')

        # Save to BytesIO
        output = io.BytesIO()
        wb.save(output)
        output.seek(0)

        log_info('Excel file generated successfully')

        return send_file(
            output,
            mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            as_attachment=True,
            download_name=f'sprint_tasks_{datetime.now().strftime("%Y-%m-%d")}.xlsx'
        )

    except Exception:
        logger.exception('Export Excel error')
        return jsonify({
            'error': 'Failed to export to Excel',
            'message': 'The Excel file could not be created.'
        }), 500


def create_serving_app():
    """Validate the application configured at import before exposing it to WSGI."""
    validate_startup_auth_config()
    validate_network_bind(default_bind_host())
    return app


def main():
    global JIRA_URL, JIRA_EMAIL, JIRA_TOKEN, JQL_QUERY, SERVER_PORT

    try:
        args = parse_args()
    except AuthError as error:
        log_error(str(error))
        return 1

    # Apply CLI overrides while keeping env defaults as fallbacks
    if args.jira_url:
        JIRA_URL = args.jira_url
        os.environ['JIRA_URL'] = args.jira_url
    if args.jira_query:
        JQL_QUERY = args.jira_query
    if args.server_port:
        SERVER_PORT = args.server_port

    # Validate configuration
    try:
        validate_startup_auth_config()
    except AuthError as error:
        log_error(str(error))
        log_info('Please copy .env.example to .env and configure DB-backed Atlassian OAuth')
        return 1

    try:
        bind_host = validate_network_bind(default_bind_host())
    except AuthError as error:
        log_error(str(error))
        return 1

    # Only print on first startup, not on reload
    if not DEBUG_MODE or os.environ.get('WERKZEUG_RUN_MAIN') != 'true':
        database_enabled = config_storage_db_enabled()
        summary_parts = []
        if database_enabled:
            summary_parts.append('Database=PostgreSQL')
        summary_parts.extend([
            f'Jira={JIRA_URL}',
            'Auth=atlassian_oauth',  # startup validation above rejects every other mode
        ])
        effective_board_id = '' if database_enabled else get_effective_board_id(source='jsonfile')
        if effective_board_id:
            summary_parts.append(f'Board={effective_board_id}')
        log_info(f'Startup: {" | ".join(summary_parts)}')

    app.run(host=bind_host, port=SERVER_PORT, debug=DEBUG_MODE)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
