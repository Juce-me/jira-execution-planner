"""Viewer-specific My Team worklog snapshots and independent append revisions."""
from alembic import op
import sqlalchemy as sa

revision = '20261218_0025'
down_revision = '20261106_0024'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('auth_connections', sa.Column('identity_epoch', sa.Integer(), nullable=False, server_default='1'))
    op.create_table('my_team_worklog_snapshots',
        sa.Column('connection_id', sa.String(36), sa.ForeignKey('auth_connections.id', ondelete='CASCADE'), nullable=False),
        sa.Column('known', sa.JSON(), nullable=False),
        sa.Column('key', sa.String(64), primary_key=True),
        sa.Column('partition', sa.String(64), nullable=False),
        sa.Column('generation', sa.Integer(), nullable=False),
        sa.Column('step', sa.Integer(), nullable=False),
        sa.Column('lease', sa.String(64)),
        sa.Column('lease_until', sa.DateTime(timezone=True)),
        sa.Column('checked_at', sa.DateTime(timezone=True)),
        sa.Column('expires_at', sa.DateTime(timezone=True)),
        sa.Column('retry_at', sa.DateTime(timezone=True)),
        sa.Column('snapshot', sa.JSON()),
        sa.Column('progress', sa.JSON()),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False))
    for column in ('connection_id', 'partition', 'expires_at', 'updated_at'):
        op.create_index(f'ix_my_team_worklog_snapshots_{column}', 'my_team_worklog_snapshots', [column])
    op.create_table('my_team_worklog_targets',
        sa.Column('partition', sa.String(64), primary_key=True),
        sa.Column('issue_id', sa.String(19), primary_key=True),
        sa.Column('revision', sa.Integer(), nullable=False),
        sa.Column('reserved_at', sa.DateTime(timezone=True)),
        sa.Column('pending', sa.JSON(), nullable=False),
        sa.Column('confirmed', sa.JSON(), nullable=False),
        sa.Column('uncertain_at', sa.DateTime(timezone=True)))


def downgrade():
    op.drop_table('my_team_worklog_targets')
    op.drop_table('my_team_worklog_snapshots')
    op.drop_column('auth_connections', 'identity_epoch')
