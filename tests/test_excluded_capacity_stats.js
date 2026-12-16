const test = require('node:test');
const assert = require('node:assert/strict');

const loadModule = () => import('../frontend/src/stats/excludedCapacityStats.js');

function story({ key, epicKey, epicSummary, teamId, teamName, sprintId, sprintName, points, projectKey }) {
    const resolvedProjectKey = projectKey || String(key || '').split('-')[0] || '';
    return {
        key,
        fields: {
            epicKey,
            epicSummary,
            teamId,
            teamName,
            customfield_10004: points,
            customfield_10101: [{ id: sprintId, name: sprintName }],
            projectKey: resolvedProjectKey
        }
    };
}

test('buildExcludedCapacityTimeSeries calculates excluded percentage by team and sprint', async () => {
    const { buildExcludedCapacityTimeSeries } = await loadModule();
    const sprints = [
        { id: 101, name: '2025Q4 Sprint 1', startDate: '2025-10-01' },
        { id: 102, name: '2026Q1 Sprint 2', startDate: '2026-01-15' },
    ];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 3 }),
        story({ key: 'SYN-2', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 9 }),
        story({ key: 'SYN-3', epicKey: 'BAU-1', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 2 }),
        story({ key: 'SYN-4', epicKey: 'PLAN-2', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 2 }),
        story({ key: 'SYN-5', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 102, sprintName: '2026Q1 Sprint 2', points: 5 }),
        story({ key: 'SYN-6', epicKey: 'PLAN-3', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 102, sprintName: '2026Q1 Sprint 2', points: 5 }),
    ];

    const rows = buildExcludedCapacityTimeSeries(tasks, sprints, {
        excludedEpicKeys: ['BAU-1'],
        teams: [
            { id: 'team-alpha', name: 'Alpha' },
            { id: 'team-beta', name: 'Beta' },
        ]
    });

    assert.deepEqual(
        rows.map(row => ({
            sprintId: row.sprintId,
            teamId: row.teamId,
            total: row.totalPoints,
            excluded: row.excludedPoints,
            percent: row.percent
        })),
        [
            { sprintId: '101', teamId: 'team-alpha', total: 12, excluded: 3, percent: 0.25 },
            { sprintId: '101', teamId: 'team-beta', total: 4, excluded: 2, percent: 0.5 },
            { sprintId: '102', teamId: 'team-alpha', total: 10, excluded: 5, percent: 0.5 },
            { sprintId: '102', teamId: 'team-beta', total: 0, excluded: 0, percent: 0 },
        ]
    );
});

test('buildExcludedCapacityTimeSeries respects multi-key filter without changing the denominator', async () => {
    const { buildExcludedCapacityTimeSeries } = await loadModule();
    const sprints = [{ id: 101, name: '2025Q4 Sprint 1', startDate: '2025-10-01' }];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 3 }),
        story({ key: 'SYN-2', epicKey: 'INT-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 2 }),
        story({ key: 'SYN-3', epicKey: 'OPS-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 1 }),
        story({ key: 'SYN-4', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 5 }),
    ];

    const rows = buildExcludedCapacityTimeSeries(tasks, sprints, {
        excludedEpicKeys: ['BAU-1', 'INT-1', 'OPS-1'],
        excludedEpicKeyFilters: ['BAU-1', 'INT-1']
    });

    assert.equal(rows.length, 1);
    assert.equal(rows[0].totalPoints, 11);
    assert.equal(rows[0].excludedPoints, 5);
    assert.equal(rows[0].percent, roundMetric(5 / 11));
});

function roundMetric(value) {
    return Math.round(value * 1000) / 1000;
}

test('buildEffortTypeSplitRows splits selected-sprint effort by excluded capacity, tech, and product', async () => {
    const { buildEffortTypeSplitRows } = await loadModule();
    const selectedSprint = { id: 101, name: 'S1', startDate: '2026-04-01' };
    const tasks = [
        story({ key: 'PROD-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3, projectKey: 'PROD' }),
        story({ key: 'TECH-2', epicKey: 'TECH-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 5, projectKey: 'TECH' }),
        story({ key: 'PROD-3', epicKey: 'PROD-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 2, projectKey: 'PROD' }),
        story({ key: 'TECH-4', epicKey: 'BAU-2', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: 'S1', points: 4, projectKey: 'TECH' }),
        story({ key: 'PROD-5', epicKey: 'PROD-EPIC', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: 'S1', points: 6, projectKey: 'PROD' }),
        story({ key: 'TECH-6', epicKey: 'TECH-EPIC', teamId: 'team-beta', teamName: 'Beta', sprintId: 102, sprintName: 'S2', points: 8, projectKey: 'TECH' })
    ];

    const rows = buildEffortTypeSplitRows(tasks, selectedSprint, {
        excludedEpicKeys: ['BAU-1', 'BAU-2'],
        excludedEpicKeyFilters: ['BAU-1'],
        techProjectKeys: ['TECH'],
        teams: [
            { id: 'team-alpha', name: 'Alpha' },
            { id: 'team-beta', name: 'Beta' }
        ]
    });

    assert.deepEqual(
        rows.map(row => ({
            teamId: row.teamId,
            total: row.totalPoints,
            excluded: row.excludedCapacityPoints,
            tech: row.techPoints,
            product: row.productPoints,
            excludedPercent: row.segments.excludedCapacity.percent,
            techPercent: row.segments.tech.percent,
            productPercent: row.segments.product.percent
        })),
        [
            { teamId: 'team-alpha', total: 10, excluded: 3, tech: 5, product: 2, excludedPercent: 0.3, techPercent: 0.5, productPercent: 0.2 },
            { teamId: 'team-beta', total: 10, excluded: 0, tech: 4, product: 6, excludedPercent: 0, techPercent: 0.4, productPercent: 0.6 }
        ]
    );
});

test('buildEffortTypeSplitRows reports Ad Hoc as an included Product bucket and never subtracts it', async () => {
    const { buildEffortTypeSplitRows, summarizeEffortTypeSplitTotals } = await loadModule();
    const selectedSprint = { id: 101, name: 'S1', startDate: '2026-04-01' };
    const tasks = [
        // Excluded wins over Ad Hoc / Tech / Product.
        story({ key: 'PROD-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 2, projectKey: 'PROD' }),
        // Ad Hoc under a Tech project still counts as Ad Hoc (Product), never Tech.
        story({ key: 'TECH-2', epicKey: 'ADHOC-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 4, projectKey: 'TECH' }),
        // Ordinary Tech.
        story({ key: 'TECH-3', epicKey: 'TECH-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 1, projectKey: 'TECH' }),
        // Ordinary Product.
        story({ key: 'PROD-4', epicKey: 'PROD-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3, projectKey: 'PROD' })
    ];

    const rows = buildEffortTypeSplitRows(tasks, selectedSprint, {
        excludedEpicKeys: ['BAU-1'],
        adHocEpicKeys: ['ADHOC-1'],
        techProjectKeys: ['TECH'],
        teams: [{ id: 'team-alpha', name: 'Alpha' }]
    });

    assert.deepEqual(
        rows.map(row => ({
            teamId: row.teamId,
            total: row.totalPoints,
            excluded: row.excludedCapacityPoints,
            adHoc: row.adHocPoints,
            tech: row.techPoints,
            product: row.productPoints
        })),
        [
            // product is Product-other (excluding Ad Hoc): only PROD-4 (3).
            { teamId: 'team-alpha', total: 10, excluded: 2, adHoc: 4, tech: 1, product: 3 }
        ]
    );

    const totals = summarizeEffortTypeSplitTotals(rows);
    assert.equal(totals.adHocPoints, 4);
    assert.equal(totals.productPoints, 3);
    // Ad Hoc is included Product capacity: Product total = Product other + Ad Hoc.
    assert.equal(totals.productTotalPoints, 7);
    assert.equal(totals.totalPoints, 10);
    assert.equal(totals.adHocPercent, 0.4);
    assert.equal(totals.productPercent, 0.3);
    assert.equal(totals.productTotalPercent, 0.7);
});

test('buildEffortTypeSplitRows treats an empty Ad Hoc set as all Product/Tech', async () => {
    const { buildEffortTypeSplitRows } = await loadModule();
    const selectedSprint = { id: 101, name: 'S1', startDate: '2026-04-01' };
    const tasks = [
        story({ key: 'TECH-2', epicKey: 'TECH-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 4, projectKey: 'TECH' }),
        story({ key: 'PROD-4', epicKey: 'PROD-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3, projectKey: 'PROD' })
    ];

    const rows = buildEffortTypeSplitRows(tasks, selectedSprint, {
        techProjectKeys: ['TECH'],
        teams: [{ id: 'team-alpha', name: 'Alpha' }]
    });

    assert.deepEqual(
        rows.map(row => ({ adHoc: row.adHocPoints, tech: row.techPoints, product: row.productPoints })),
        [{ adHoc: 0, tech: 4, product: 3 }]
    );
});

test('buildEffortTypeSplitRows aggregates the selected sprint range', async () => {
    const { buildEffortTypeSplitRows } = await loadModule();
    const sprintRange = [
        { id: 101, name: 'S1', startDate: '2026-04-01' },
        { id: 102, name: 'S2', startDate: '2026-04-15' }
    ];
    const tasks = [
        story({ key: 'PROD-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3, projectKey: 'PROD' }),
        story({ key: 'TECH-2', epicKey: 'TECH-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 102, sprintName: 'S2', points: 5, projectKey: 'TECH' }),
        story({ key: 'PROD-3', epicKey: 'PROD-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 103, sprintName: 'S3', points: 8, projectKey: 'PROD' })
    ];

    const rows = buildEffortTypeSplitRows(tasks, sprintRange, {
        excludedEpicKeys: ['BAU-1'],
        techProjectKeys: ['TECH'],
        teams: [{ id: 'team-alpha', name: 'Alpha' }]
    });

    assert.deepEqual(
        rows.map(row => ({
            teamId: row.teamId,
            total: row.totalPoints,
            excluded: row.excludedCapacityPoints,
            tech: row.techPoints,
            product: row.productPoints
        })),
        [
            { teamId: 'team-alpha', total: 8, excluded: 3, tech: 5, product: 0 }
        ]
    );
});

test('buildEffortTypeSplitRows falls back to key prefix and keeps scoped empty teams', async () => {
    const { buildEffortTypeSplitRows } = await loadModule();
    const selectedSprint = { id: 101, name: 'S1', startDate: '2026-04-01' };
    const tasks = [
        story({ key: 'TECH-1', epicKey: 'TECH-EPIC', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 5, projectKey: '' }),
        story({ key: 'PROD-2', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3, projectKey: '' })
    ];

    const rows = buildEffortTypeSplitRows(tasks, selectedSprint, {
        excludedEpicKeys: ['BAU-1'],
        techProjectKeys: ['TECH'],
        teams: [
            { id: 'team-alpha', name: 'Alpha' },
            { id: 'team-beta', name: 'Beta' }
        ]
    });

    assert.deepEqual(
        rows.map(row => ({
            teamId: row.teamId,
            total: row.totalPoints,
            excluded: row.excludedCapacityPoints,
            tech: row.techPoints,
            product: row.productPoints
        })),
        [
            { teamId: 'team-alpha', total: 8, excluded: 3, tech: 5, product: 0 },
            { teamId: 'team-beta', total: 0, excluded: 0, tech: 0, product: 0 }
        ]
    );
});

test('Effort Split adds a no_allocation series for the new model only', async () => {
    const { buildEffortTypeSplitRows } = await loadModule();
    const selectedSprint = { id: 101, name: 'S1', startDate: '2026-04-01' };
    const stamped = (stamp, values) => ({ ...story({ teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', projectKey: 'DLV', ...values }), stamp });
    const tasks = [
        stamped('product', { key: 'DLV-1', epicKey: 'INI-P', points: 3 }),
        stamped('tech', { key: 'DLV-2', epicKey: 'INI-T', points: 5 }),
        stamped('none', { key: 'DLV-3', epicKey: 'INI-N', points: 2 }),
        // Excluded scope still wins first; Ad Hoc keeps its own bucket whatever its side.
        stamped('none', { key: 'DLV-4', epicKey: 'INI-X', points: 4 }),
        stamped('none', { key: 'DLV-5', epicKey: 'INI-ADHOC', points: 1 }),
    ].map(({ stamp, ...task }) => ({ ...task, fields: { ...task.fields, projectClassification: stamp } }));
    const options = { excludedEpicKeys: ['INI-X'], adHocEpicKeys: ['INI-ADHOC'], techProjectKeys: ['DLV'], teams: [{ id: 'team-alpha', name: 'Alpha' }, { id: 'team-beta', name: 'Beta' }] };
    const [alpha, beta] = buildEffortTypeSplitRows(tasks, selectedSprint, options);
    assert.deepEqual(
        { total: alpha.totalPoints, excluded: alpha.excludedCapacityPoints, adHoc: alpha.adHocPoints, product: alpha.productPoints, tech: alpha.techPoints, none: alpha.nonePoints },
        { total: 15, excluded: 4, adHoc: 1, product: 3, tech: 5, none: 2 }
    );
    assert.deepEqual(alpha.segments.none, { key: 'none', label: 'No Allocation', points: 2, percent: 0.133 });
    assert.deepEqual(Object.keys(alpha.segments), ['excludedCapacity', 'adHoc', 'product', 'tech', 'none']);
    // A DELIVERY team with no work still carries an empty No Allocation segment.
    assert.equal(beta.nonePoints, 0);
    assert.deepEqual(beta.segments.none, { key: 'none', label: 'No Allocation', points: 0, percent: 0 });

    // Legacy (no stamp): the same rows keep exactly the four buckets and no nonePoints key.
    const legacy = buildEffortTypeSplitRows(tasks.map(task => ({ ...task, fields: { ...task.fields, projectClassification: undefined } })), selectedSprint, options);
    assert.equal('nonePoints' in legacy[0], false);
    assert.deepEqual(Object.keys(legacy[0].segments), ['excludedCapacity', 'adHoc', 'product', 'tech']);
    assert.equal(legacy[0].techPoints, 10);
});

test('summarizeEffortTypeSplitTotals aggregates type shares for summary cards', async () => {
    const { summarizeEffortTypeSplitTotals } = await loadModule();
    const totals = summarizeEffortTypeSplitTotals([
        { totalPoints: 10, excludedCapacityPoints: 3, adHocPoints: 1, techPoints: 5, productPoints: 1 },
        { totalPoints: 30, excludedCapacityPoints: 5, adHocPoints: 4, techPoints: 10, productPoints: 11 }
    ]);

    assert.deepEqual(totals, {
        totalPoints: 40,
        excludedCapacityPoints: 8,
        adHocPoints: 5,
        techPoints: 15,
        productPoints: 12,
        productTotalPoints: 17,
        excludedCapacityPercent: 0.2,
        adHocPercent: 0.125,
        techPercent: 0.375,
        productPercent: 0.3,
        productTotalPercent: 0.425,
        nonePoints: 0,
        nonePercent: 0,
        noAllocation: false
    });
});

test('buildExcludedEpicCatalog returns configured epics with summaries when known and key fallback otherwise', async () => {
    const { buildExcludedEpicCatalog } = await loadModule();
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', epicSummary: 'BAU Workstream', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 3 }),
        story({ key: 'SYN-2', epicKey: 'OPS-1', epicSummary: 'Ad Hoc Requests', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 1 }),
        story({ key: 'SYN-3', epicKey: 'INT-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2025Q4 Sprint 1', points: 2 })
    ];
    const catalog = buildExcludedEpicCatalog(tasks, {
        excludedEpicKeys: ['BAU-1', 'OPS-1', 'INT-1', 'GHOST-1']
    });
    const byKey = Object.fromEntries(catalog.map(entry => [entry.key, entry.summary]));
    assert.equal(byKey['BAU-1'], 'BAU Workstream');
    assert.equal(byKey['OPS-1'], 'Ad Hoc Requests');
    assert.equal(byKey['INT-1'], '');
    assert.equal(byKey['GHOST-1'], '');
});

test('buildExcludedCapacityLineSeries returns one series per team in teams mode', async () => {
    const { buildExcludedCapacityLineSeries } = await loadModule();
    const sprints = [
        { id: 101, name: 'S1', startDate: '2025-10-01' },
        { id: 102, name: 'S2', startDate: '2026-01-15' }
    ];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 4 }),
        story({ key: 'SYN-2', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 6 }),
        story({ key: 'SYN-3', epicKey: 'BAU-1', teamId: 'team-beta', teamName: 'Beta', sprintId: 102, sprintName: 'S2', points: 3 }),
        story({ key: 'SYN-4', epicKey: 'PLAN-2', teamId: 'team-beta', teamName: 'Beta', sprintId: 102, sprintName: 'S2', points: 3 })
    ];
    const result = buildExcludedCapacityLineSeries(tasks, sprints, {
        excludedEpicKeys: ['BAU-1'],
        teams: [
            { id: 'team-alpha', name: 'Alpha' },
            { id: 'team-beta', name: 'Beta' }
        ],
        mode: 'teams'
    });
    assert.equal(result.mode, 'teams');
    assert.equal(result.series.length, 2);
    const alpha = result.series.find(s => s.seriesId === 'team-alpha');
    const beta = result.series.find(s => s.seriesId === 'team-beta');
    assert.deepEqual(alpha.points.map(p => p.percent), [0.4, 0]);
    assert.deepEqual(beta.points.map(p => p.percent), [0, 0.5]);
});

test('buildExcludedCapacityLineSeries aggregates across teams in group mode', async () => {
    const { buildExcludedCapacityLineSeries } = await loadModule();
    const sprints = [
        { id: 101, name: 'S1', startDate: '2025-10-01' },
        { id: 102, name: 'S2', startDate: '2026-01-15' }
    ];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 4 }),
        story({ key: 'SYN-2', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 6 }),
        story({ key: 'SYN-3', epicKey: 'BAU-1', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: 'S1', points: 2 }),
        story({ key: 'SYN-4', epicKey: 'PLAN-2', teamId: 'team-beta', teamName: 'Beta', sprintId: 102, sprintName: 'S2', points: 10 })
    ];
    const result = buildExcludedCapacityLineSeries(tasks, sprints, {
        excludedEpicKeys: ['BAU-1'],
        teams: [
            { id: 'team-alpha', name: 'Alpha' },
            { id: 'team-beta', name: 'Beta' }
        ],
        mode: 'group',
        groupName: 'Squad'
    });
    assert.equal(result.mode, 'group');
    assert.equal(result.series.length, 1);
    const overall = result.series[0];
    assert.equal(overall.label, 'Squad');
    assert.deepEqual(overall.points.map(p => ({ excluded: p.excludedPoints, total: p.totalPoints, percent: p.percent })), [
        { excluded: 6, total: 12, percent: 0.5 },
        { excluded: 0, total: 10, percent: 0 }
    ]);
});

test('buildExcludedCapacityLineSeries supports story-point and percent metrics consistently', async () => {
    const { buildExcludedCapacityLineSeries } = await loadModule();
    const sprints = [{ id: 101, name: 'S1', startDate: '2025-10-01' }];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 7 }),
        story({ key: 'SYN-2', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3 })
    ];
    const teams = [{ id: 'team-alpha', name: 'Alpha' }];
    const result = buildExcludedCapacityLineSeries(tasks, sprints, {
        excludedEpicKeys: ['BAU-1'],
        teams,
        mode: 'teams'
    });
    const point = result.series[0].points[0];
    assert.equal(point.excludedPoints, 7);
    assert.equal(point.totalPoints, 10);
    assert.equal(point.percent, 0.7);
});

test('mergeExcludedCapacityStatsSourceChunks deduplicates sprint chunks and suppresses summary cap warnings', async () => {
    const { mergeExcludedCapacityStatsSourceChunks } = await loadModule();
    const chunks = [
        {
            issues: [
                story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3 }),
                story({ key: 'SYN-2', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 5 })
            ],
            meta: {
                warnings: ['epic summary enrichment capped at 200 epics'],
                queryPages: 1
            }
        },
        {
            issues: [
                story({ key: 'SYN-1', epicKey: 'BAU-1', epicSummary: 'BAU Workstream', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3 }),
                story({ key: 'SYN-3', epicKey: 'OPS-1', teamId: 'team-beta', teamName: 'Beta', sprintId: 102, sprintName: 'S2', points: 2 })
            ],
            meta: {
                warnings: ['issue fetch capped at 2000 issues'],
                queryPages: 2
            }
        }
    ];

    const merged = mergeExcludedCapacityStatsSourceChunks(chunks, { totalSprintCount: 2 });

    assert.deepEqual(merged.issues.map(issue => issue.key), ['SYN-1', 'SYN-2', 'SYN-3']);
    assert.equal(merged.issues[0].fields.epicSummary, 'BAU Workstream');
    assert.deepEqual(merged.meta.warnings, ['issue fetch capped at 2000 issues']);
    assert.equal(merged.meta.queryPages, 3);
    assert.equal(merged.meta.loadedSprintCount, 2);
    assert.equal(merged.meta.totalSprintCount, 2);
});

test('loadExcludedCapacityStatsSourceChunks loads sprint chunks with bounded concurrency and keeps partial failures', async () => {
    const { loadExcludedCapacityStatsSourceChunks, mergeExcludedCapacityStatsSourceChunks } = await loadModule();
    const activeCounts = [];
    let active = 0;
    const releases = [];
    const fetchSprintChunk = async (sprintId) => {
        active += 1;
        activeCounts.push(active);
        await new Promise(resolve => {
            releases.push(resolve);
        });
        active -= 1;
        if (sprintId === '102') {
            throw Object.assign(new Error('Excluded capacity fetch failed (409)'), { code: 'sprint_catalog_mismatch' });
        }
        return {
            issues: [story({ key: `SYN-${sprintId}`, epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId, sprintName: sprintId, points: 1 })],
            meta: { warnings: [], queryPages: 1 }
        };
    };

    const progress = [];
    const loading = loadExcludedCapacityStatsSourceChunks(['101', '102', '103'], fetchSprintChunk, {
        maxConcurrent: 2,
        onProgress: (chunks, meta) => {
            progress.push({ loaded: meta.loadedSprintCount, failed: meta.failedSprintIds.length, chunks: chunks.length });
        }
    });
    while (releases.length < 2) {
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(Math.max(...activeCounts), 2);
    releases.shift()();
    while (releases.length < 2) {
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(activeCounts[activeCounts.length - 1], 2);
    releases.forEach(resolve => resolve());
    const result = await loading;

    assert.deepEqual(result.errors, [{ sprintId: '102', reason: 'sprint_catalog_mismatch' }]);
    assert.equal(result.chunks.length, 3);
    assert.equal(result.loadedSprintCount, 2, 'a failed Sprint is not loaded');
    assert.deepEqual(result.chunks.map(chunk => chunk.issues.length), [1, 0, 1]);
    assert.deepEqual(result.chunks.map(chunk => chunk.meta.sprintId), ['101', '102', '103']);
    assert.deepEqual(result.chunks[1].meta.warnings, [], 'the raw failure never reaches the warnings block');
    assert.deepEqual(result.chunks[1].meta.unavailableReasons, { 102: 'sprint_catalog_mismatch' });
    assert.deepEqual(progress.map(item => [item.loaded, item.failed]), [[1, 0], [1, 1], [2, 1]]);
    const merged = mergeExcludedCapacityStatsSourceChunks(result.chunks, { loadedSprintCount: result.loadedSprintCount, totalSprintCount: 3 });
    assert.equal(merged.meta.loadedSprintCount, 2);
    assert.deepEqual(merged.meta.loadedSprintIds, ['101', '103']);
    assert.deepEqual(merged.meta.unavailableSprintIds, ['102']);
    assert.deepEqual(merged.meta.unavailableReasons, { 102: 'sprint_catalog_mismatch' });
    assert.deepEqual(merged.meta.warnings, []);
});

test('failure reasons: known server codes are kept, timeouts named, anything else unknown', async () => {
    const { sourceFailureReason } = await loadModule();
    for (const code of ['sprint_catalog_mismatch', 'sprint_catalog_pending', 'configuration_incomplete', 'config_storage_unavailable', 'invalid_quarter', 'jira_unavailable']) {
        assert.equal(sourceFailureReason(Object.assign(new Error('x'), { code })), code);
    }
    assert.equal(sourceFailureReason(Object.assign(new Error('request timed out after 30s'), { name: 'ExcludedCapacitySprintTimeout' })), 'timeout');
    assert.equal(sourceFailureReason(Object.assign(new Error('x'), { code: 'department_not_found' })), 'unknown');
    assert.equal(sourceFailureReason(new Error('Upstream said <b>no</b>')), 'unknown');
    assert.equal(sourceFailureReason(null), 'unknown');
});

test('the loader propagates authentication and superseded aborts without failure chunks', async () => {
    const { loadExcludedCapacityStatsSourceChunks } = await loadModule();
    const auth = Object.assign(new Error('auth'), { name: 'AuthenticationRequiredError' });
    await assert.rejects(loadExcludedCapacityStatsSourceChunks(['101', '102'], async id => { if (id === '102') throw auth; return { issues: [], meta: {} }; }, {
        maxConcurrent: 1, isFatalError: error => error?.name === 'AuthenticationRequiredError',
    }), error => error === auth);
    const stale = Object.assign(new Error('stale'), { name: 'AbortError', code: 'configuration_context_changed' });
    await assert.rejects(loadExcludedCapacityStatsSourceChunks(['101'], async () => { throw stale; }), error => error === stale);
});

test('a range result is stored only when every requested Sprint loaded', async () => {
    const { shouldStoreRangeResult } = await loadModule();
    const meta = (loaded, failed = []) => ({ loadedSprintIds: loaded, unavailableSprintIds: failed });
    assert.equal(shouldStoreRangeResult(meta(['1', '2', '3']), ['1', '2', '3']), true);
    assert.equal(shouldStoreRangeResult(meta(['1', '3'], ['2']), ['1', '2', '3']), false, 'partial');
    assert.equal(shouldStoreRangeResult(meta(['1', '3']), ['1', '2', '3']), false, 'pending');
    assert.equal(shouldStoreRangeResult(meta([], ['1']), ['1']), false, 'all failed');
    assert.equal(shouldStoreRangeResult(meta(['1', '2'], ['2']), ['1', '2']), false, 'a failure always blocks');
    assert.equal(shouldStoreRangeResult(null, ['1']), false);
    assert.equal(shouldStoreRangeResult(meta([]), []), false, 'empty range');
});

test('a chunk keeps its Sprint id without mutating the cached payload', async () => {
    const { withChunkSprintId } = await loadModule();
    const cached = Object.freeze({ issues: [], meta: Object.freeze({ warnings: [] }) });
    const stamped = withChunkSprintId(cached, 101);
    assert.equal(stamped.meta.sprintId, '101');
    assert.equal(cached.meta.sprintId, undefined);
    assert.equal(withChunkSprintId(stamped, '101'), stamped, 'already stamped is reused');
    assert.deepEqual(withChunkSprintId(null, '7').meta, { warnings: [], sprintId: '7' });
});

test('buildEpicTeamModeShare classifies cross only from story teams in the same sprint', async () => {
    const { buildEpicTeamModeShare, buildEpicTeamModeOverall, buildEpicTeamModeSprintRows } = await loadModule();
    const sprints = [
        { id: 101, name: 'S1', startDate: '2025-10-01' },
        { id: 102, name: 'S2', startDate: '2025-10-15' }
    ];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-MONO', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3 }),
        story({ key: 'SYN-2', epicKey: 'BAU-CROSS', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 2 }),
        story({ key: 'SYN-3', epicKey: 'BAU-CROSS', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: 'S1', points: 4 }),
        story({ key: 'SYN-4', epicKey: 'BAU-LINKED', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 102, sprintName: 'S2', points: 1 }),
        story({ key: 'SYN-5', epicKey: 'OPS-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 102, sprintName: 'S2', points: 8 })
    ];
    const rows = buildEpicTeamModeShare(tasks, {
        excludedEpicKeys: ['BAU-MONO', 'BAU-CROSS', 'BAU-LINKED', 'OPS-1'],
        excludedEpicKeyFilters: ['BAU-MONO', 'BAU-CROSS', 'BAU-LINKED'],
        sprints
    });
    assert.deepEqual(
        rows.map(row => ({
            teamId: row.teamId,
            mono: row.monoPoints,
            cross: row.crossPoints,
            shared: row.sharedPoints,
            percent: row.crossPercent
        })),
        [
            { teamId: 'team-alpha', mono: 4, cross: 2, shared: 6, percent: roundMetric(2 / 6) },
            { teamId: 'team-beta', mono: 0, cross: 4, shared: 4, percent: 1 }
        ]
    );
    const overall = buildEpicTeamModeOverall(tasks, {
        excludedEpicKeys: ['BAU-MONO', 'BAU-CROSS', 'BAU-LINKED', 'OPS-1'],
        excludedEpicKeyFilters: ['BAU-MONO', 'BAU-CROSS', 'BAU-LINKED'],
        sprints
    });
    assert.equal(overall.monoPoints, 4);
    assert.equal(overall.crossPoints, 6);
    assert.equal(overall.sharedPoints, 10);
    assert.equal(overall.totalPoints, 10);
    assert.equal(overall.crossPercent, 0.6);

    const sprintRows = buildEpicTeamModeSprintRows(tasks, {
        excludedEpicKeys: ['BAU-MONO', 'BAU-CROSS', 'BAU-LINKED', 'OPS-1'],
        excludedEpicKeyFilters: ['BAU-MONO', 'BAU-CROSS', 'BAU-LINKED'],
        sprints
    });
    assert.deepEqual(
        sprintRows.map(row => ({
            sprintId: row.sprintId,
            cross: row.crossPoints,
            shared: row.sharedPoints,
            percent: row.crossPercent
        })),
        [
            { sprintId: '101', cross: 6, shared: 9, percent: roundMetric(6 / 9) },
            { sprintId: '102', cross: 0, shared: 1, percent: 0 }
        ]
    );
});

test('buildEpicTeamModeShare counts included and excluded epics together when requested', async () => {
    const { buildEpicTeamModeShare, buildEpicTeamModeOverall, buildEpicTeamModeSprintRows } = await loadModule();
    const sprints = [{ id: 101, name: 'S1', startDate: '2025-10-01' }];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3 }),
        story({ key: 'SYN-2', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 2 }),
        story({ key: 'SYN-3', epicKey: 'PLAN-1', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: 'S1', points: 5 })
    ];
    const options = {
        includeAllEpics: true,
        excludedEpicKeys: ['BAU-1'],
        excludedEpicKeyFilters: ['BAU-1'],
        sprints
    };

    const rows = buildEpicTeamModeShare(tasks, options);
    assert.deepEqual(
        rows.map(row => ({
            teamId: row.teamId,
            mono: row.monoPoints,
            cross: row.crossPoints,
            shared: row.sharedPoints,
            percent: row.crossPercent
        })),
        [
            { teamId: 'team-alpha', mono: 3, cross: 2, shared: 5, percent: 0.4 },
            { teamId: 'team-beta', mono: 0, cross: 5, shared: 5, percent: 1 }
        ]
    );

    const overall = buildEpicTeamModeOverall(tasks, options);
    assert.equal(overall.monoPoints, 3);
    assert.equal(overall.crossPoints, 7);
    assert.equal(overall.sharedPoints, 10);
    assert.equal(overall.crossPercent, 0.7);

    const sprintRows = buildEpicTeamModeSprintRows(tasks, options);
    assert.deepEqual(
        sprintRows.map(row => ({
            sprintId: row.sprintId,
            cross: row.crossPoints,
            shared: row.sharedPoints,
            percent: row.crossPercent
        })),
        [{ sprintId: '101', cross: 7, shared: 10, percent: 0.7 }]
    );
});

test('buildEpicTeamCrossShareLineSeries uses total sprint team story points as denominator', async () => {
    const { buildEpicTeamCrossShareLineSeries } = await loadModule();
    const sprints = [{ id: 101, name: 'S1', startDate: '2025-10-01' }];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3 }),
        story({ key: 'SYN-2', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 2 }),
        story({ key: 'SYN-3', epicKey: 'PLAN-1', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: 'S1', points: 5 }),
        story({ key: 'SYN-4', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 4 })
    ];

    const model = buildEpicTeamCrossShareLineSeries(tasks, sprints, {
        teams: [
            { id: 'team-alpha', name: 'Alpha' },
            { id: 'team-beta', name: 'Beta' }
        ]
    });

    assert.deepEqual(
        model.series.map(row => ({
            teamId: row.seriesId,
            points: row.points.map(point => ({
                sprintId: point.sprintId,
                cross: point.excludedPoints,
                total: point.totalPoints,
                percent: point.percent
            }))
        })),
        [
            { teamId: 'team-alpha', points: [{ sprintId: '101', cross: 2, total: 9, percent: roundMetric(2 / 9) }] },
            { teamId: 'team-beta', points: [{ sprintId: '101', cross: 5, total: 5, percent: 1 }] }
        ]
    );
});

test('Mono vs Cross denominators include Ad Hoc stories and apply no excluded-capacity filter', async () => {
    const { buildEpicTeamModeOverall, buildEpicTeamModeSprintRows, buildEpicTeamModeShare } = await loadModule();
    const sprints = [{ id: 101, name: 'S1', startDate: '2025-10-01' }];
    // ADHOC-MONO is single-team (mono); ADHOC-CROSS is multi-team (cross).
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'ADHOC-MONO', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3 }),
        story({ key: 'SYN-2', epicKey: 'ADHOC-CROSS', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 2 }),
        story({ key: 'SYN-3', epicKey: 'ADHOC-CROSS', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: 'S1', points: 4 }),
        story({ key: 'SYN-4', epicKey: 'PLAN-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 1 })
    ];

    // includeAllEpics is how Mono vs Cross is invoked; it must not subset by excluded keys.
    const options = {
        includeAllEpics: true,
        excludedEpicKeys: ['BAU-1'],
        excludedEpicKeyFilters: ['BAU-1'],
        sprints,
        teams: [
            { id: 'team-alpha', name: 'Alpha' },
            { id: 'team-beta', name: 'Beta' }
        ]
    };

    const overall = buildEpicTeamModeOverall(tasks, options);
    // Total SP must include Ad Hoc (and the ordinary PLAN epic): 3 + 6 + 1 = 10.
    assert.equal(overall.sharedPoints, 10);
    assert.equal(overall.totalPoints, 10);
    // Cross = ADHOC-CROSS multi-team bucket = 6.
    assert.equal(overall.crossPoints, 6);
    assert.equal(overall.crossPercent, 0.6);

    const sprintRows = buildEpicTeamModeSprintRows(tasks, options);
    assert.deepEqual(
        sprintRows.map(row => ({ sprintId: row.sprintId, cross: row.crossPoints, shared: row.sharedPoints })),
        [{ sprintId: '101', cross: 6, shared: 10 }]
    );

    const share = buildEpicTeamModeShare(tasks, options);
    // Cross Share = cross SP / total team SP across all scoped epics including Ad Hoc.
    assert.deepEqual(
        share.map(row => ({ teamId: row.teamId, cross: row.crossPoints, shared: row.sharedPoints })),
        [
            { teamId: 'team-alpha', cross: 2, shared: 6 },
            { teamId: 'team-beta', cross: 4, shared: 4 }
        ]
    );
});

test('buildEpicTeamModeShare keeps scoped teams that have no excluded stories', async () => {
    const { buildEpicTeamModeShare } = await loadModule();
    const sprints = [{ id: 101, name: 'S1', startDate: '2025-10-01' }];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 3 }),
        story({ key: 'SYN-2', epicKey: 'PLAN-1', teamId: 'team-beta', teamName: 'Beta', sprintId: 101, sprintName: 'S1', points: 5 })
    ];
    const rows = buildEpicTeamModeShare(tasks, {
        excludedEpicKeys: ['BAU-1'],
        sprints,
        teams: [
            { id: 'team-alpha', name: 'Alpha' },
            { id: 'team-beta', name: 'Beta' }
        ]
    });

    assert.deepEqual(
        rows.map(row => ({ teamId: row.teamId, mono: row.monoPoints, cross: row.crossPoints, shared: row.sharedPoints })),
        [
            { teamId: 'team-alpha', mono: 3, cross: 0, shared: 3 },
            { teamId: 'team-beta', mono: 0, cross: 0, shared: 0 }
        ]
    );
});

test('buildEpicTeamModeOverall classifies the same epic separately per sprint', async () => {
    const { buildEpicTeamModeOverall } = await loadModule();
    const sprints = [
        { id: 101, name: 'S1', startDate: '2025-10-01' },
        { id: 102, name: 'S2', startDate: '2025-10-15' },
        { id: 103, name: 'S3', startDate: '2025-10-29' }
    ];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: 'S1', points: 5 }),
        story({ key: 'SYN-2', epicKey: 'BAU-1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 102, sprintName: 'S2', points: 5 }),
        story({ key: 'SYN-3', epicKey: 'BAU-1', teamId: 'team-beta', teamName: 'Beta', sprintId: 103, sprintName: 'S3', points: 5 })
    ];
    const overall = buildEpicTeamModeOverall(tasks, {
        excludedEpicKeys: ['BAU-1'],
        sprints
    });
    assert.equal(overall.totalPoints, 15);
    assert.equal(overall.monoPoints, 15);
    assert.equal(overall.crossPoints, 0);
    assert.equal(overall.sharedPoints, 15);
    assert.equal(overall.monoPercent, 1);
});

test('getSprintQuarterLabel groups by explicit sprint quarter before date fallback', async () => {
    const { getSprintQuarterLabel } = await loadModule();

    assert.equal(
        getSprintQuarterLabel({ id: 101, name: '2025Q4 Sprint 1', startDate: '2026-01-01' }),
        '2025 Q4'
    );
    assert.equal(
        getSprintQuarterLabel({ id: 102, name: 'Sprint 2', startDate: '2026-02-01' }),
        '2026 Q1'
    );
});

test('sortSprintsNewestFirst lists unscheduled and future Sprints before archived ones without mutating the catalog', async () => {
    const { sortSprintsNewestFirst } = await loadModule();
    const catalog = [
        { id: 1, name: '2025Q3', startDate: '2025-07-01' },
        { id: 2, name: '2026Q1', startDate: '2026-01-01' },
        { id: 3, name: '2026Q3' },
        { id: 4, name: '2025Q4', startDate: '2025-10-01' }
    ];
    const before = catalog.map(sprint => sprint.id);

    assert.deepEqual(sortSprintsNewestFirst(catalog).map(sprint => sprint.name), ['2026Q3', '2026Q1', '2025Q4', '2025Q3']);
    assert.deepEqual(catalog.map(sprint => sprint.id), before);
    assert.deepEqual(sortSprintsNewestFirst(undefined), []);
});

// ---- Legacy <-> DELIVERY lineage (plan EXEC-stats-lineage-migration, D-L5). Synthetic keys only.
// LEG-1 (Legacy Story, under LEG-10, Legacy Sprint 101) continues in DLV-1 (DELIVERY Epic, under DLV-10, DELIVERY
// Sprint 201), 5 SP each; LEG-10 continues in DLV-10. CTL-1 is a control Story rolled over from 101 to 201.
const LINEAGE_SPRINTS = [
    { id: 101, name: 'Legacy Sprint', startDate: '2026-10-01' },
    { id: 201, name: 'Delivery Sprint', startDate: '2027-01-04' },
];
function lineageStory(key, { epicKey, teamId, sprintIds, status = 'In Progress', points = 5 }) {
    const task = story({ key, epicKey, teamId, teamName: `Name ${teamId}`, sprintId: sprintIds[0], sprintName: '', points });
    task.fields.customfield_10101 = sprintIds.map(id => ({ id, name: LINEAGE_SPRINTS.find(sprint => sprint.id === id)?.name || String(id) }));
    task.fields.status = { name: status };
    return task;
}
function lineageFixture({ legacySprint = 101, headSprint = 201, legacyStatus = 'Killed', headStatus = 'In Progress', legacyTeam = 'team-leg', headTeam = 'team-dlv' } = {}) {
    const legacy = lineageStory('LEG-1', { epicKey: 'LEG-10', teamId: legacyTeam, sprintIds: [legacySprint], status: legacyStatus });
    const head = lineageStory('DLV-1', { epicKey: 'DLV-10', teamId: headTeam, sprintIds: [headSprint], status: headStatus });
    // Each side's lineage comes from its own links, so the ids differ; the head key is the shared identity.
    legacy.fields.lineage = { id: 'DLV-1,LEG-1', headKey: 'DLV-1', headStatus, memberKeys: ['DLV-1', 'LEG-1'], sourceKeys: ['LEG-1'] };
    head.fields.lineage = { id: 'DLV-1,LEG-1,LEG-5', headKey: 'DLV-1', headStatus, memberKeys: ['DLV-1', 'LEG-1', 'LEG-5'], sourceKeys: ['LEG-1', 'LEG-5'] };
    legacy.fields.epicLineage = { id: 'DLV-10,LEG-10', headKey: 'DLV-10', headStatus: 'In Progress', memberKeys: ['DLV-10', 'LEG-10'], sourceKeys: ['LEG-10'] };
    head.fields.epicLineage = { id: 'DLV-10,LEG-10,LEG-50', headKey: 'DLV-10', headStatus: 'In Progress', memberKeys: ['DLV-10', 'LEG-10', 'LEG-50'], sourceKeys: ['LEG-10', 'LEG-50'] };
    const control = lineageStory('CTL-1', { epicKey: 'CTL-10', teamId: 'team-ctl', sprintIds: [101, 201] });
    return { legacy, head, control };
}
const stripLineage = tasks => tasks.map(task => {
    const { lineage, epicLineage, ...fields } = task.fields;
    return { ...task, fields };
});
const pointsByTeam = rows => Object.fromEntries(rows.map(row => [row.teamId, row.totalPoints]));

test('lineage Effort Split counts the pair once under the Legacy Team, equal to the rolled-over control', async () => {
    const { buildEffortTypeSplitRows } = await loadModule();
    const { legacy, head, control } = lineageFixture();
    const rows = buildEffortTypeSplitRows([legacy, head, control], LINEAGE_SPRINTS, {});
    assert.deepEqual(pointsByTeam(rows), { 'team-ctl': 5, 'team-leg': 5 });
    const killedHead = lineageFixture({ legacyStatus: 'In Progress', headStatus: 'Killed' });
    assert.deepEqual(pointsByTeam(buildEffortTypeSplitRows([killedHead.legacy, killedHead.head], LINEAGE_SPRINTS, {})), { 'team-leg': 5 });
});

test('lineage Effort Split places the pair by its earliest in-range member and keeps that member\'s own parent for exclusion', async () => {
    const { buildEffortTypeSplitRows } = await loadModule();
    const { legacy, head } = lineageFixture();
    const onlyDelivery = buildEffortTypeSplitRows([legacy, head], [LINEAGE_SPRINTS[1]], { excludedEpicKeys: ['LEG-10'] });
    assert.deepEqual(onlyDelivery.map(row => [row.teamId, row.totalPoints, row.excludedCapacityPoints]), [['team-dlv', 5, 0]]);
    const both = buildEffortTypeSplitRows([legacy, head], LINEAGE_SPRINTS, { excludedEpicKeys: ['LEG-10'] });
    assert.deepEqual(both.map(row => [row.teamId, row.totalPoints, row.excludedCapacityPoints]), [['team-leg', 5, 5]]);
});

test('lineage Effort Split keeps a null Story Points value as zero for the counted member', async () => {
    const { buildEffortTypeSplitRows } = await loadModule();
    const { legacy, head } = lineageFixture();
    legacy.fields.customfield_10004 = null;
    assert.deepEqual(pointsByTeam(buildEffortTypeSplitRows([legacy, head], LINEAGE_SPRINTS, {})), { 'team-leg': 0 });
});

test('lineage Excluded Capacity trend counts each member in its own Sprint, like the control', async () => {
    const { buildExcludedCapacityTimeSeries } = await loadModule();
    const { legacy, head, control } = lineageFixture({ headTeam: 'team-leg' });
    const controlAsLeg = { ...control, fields: { ...control.fields, teamId: 'team-ctl' } };
    const pair = buildExcludedCapacityTimeSeries([legacy, head], LINEAGE_SPRINTS, { excludedEpicKeys: ['LEG-10'] });
    const ctl = buildExcludedCapacityTimeSeries([controlAsLeg], LINEAGE_SPRINTS, { excludedEpicKeys: ['CTL-10'] });
    assert.deepEqual(pair.map(row => [row.sprintId, row.totalPoints, row.excludedPoints]), [['101', 5, 5], ['201', 5, 0]],
        'Excluded membership is each leaf\'s own parent');
    assert.deepEqual(pair.map(row => row.totalPoints), ctl.map(row => row.totalPoints));
    assert.deepEqual(pair, buildExcludedCapacityTimeSeries(stripLineage([legacy, head]), LINEAGE_SPRINTS, { excludedEpicKeys: ['LEG-10'] }));
});

test('lineage Mono vs Cross counts each member in its own Sprint, equal to the control', async () => {
    const { buildEpicTeamModeOverall, buildEpicTeamModeSprintRows } = await loadModule();
    const { legacy, head, control } = lineageFixture();
    const opts = { includeAllEpics: true, sprints: LINEAGE_SPRINTS };
    const pair = buildEpicTeamModeOverall([legacy, head], opts);
    assert.deepEqual(pair, buildEpicTeamModeOverall([control], opts));
    assert.deepEqual(buildEpicTeamModeSprintRows([legacy, head], opts), buildEpicTeamModeSprintRows([control], opts));
});

test('lineage same-Sprint pair lands in one parent-group Sprint bucket and counts once, as the head', async () => {
    const { buildEpicTeamModeOverall, buildEpicTeamModeShare, buildExcludedCapacityTimeSeries, classifyEpicTeamMode, buildEpicTeamCrossShareLineSeries } = await loadModule();
    const { legacy, head } = lineageFixture({ legacySprint: 201, headSprint: 201 });
    const opts = { includeAllEpics: true, sprints: [LINEAGE_SPRINTS[1]] };
    assert.deepEqual(classifyEpicTeamMode([legacy, head], { sprints: [LINEAGE_SPRINTS[1]] }), { 'DLV-10::201': 'mono' });
    const overall = buildEpicTeamModeOverall([legacy, head], opts);
    assert.equal(overall.sharedPoints, 5);
    assert.equal(overall.crossPoints, 0, 'the two teams of one counted item never make the bucket cross');
    assert.deepEqual(buildEpicTeamModeShare([legacy, head], opts).map(row => [row.teamId, row.sharedPoints]), [['team-dlv', 5]]);
    const trend = buildExcludedCapacityTimeSeries([legacy, head], [LINEAGE_SPRINTS[1]], {});
    assert.deepEqual(trend.map(row => [row.teamId, row.totalPoints]), [['team-dlv', 5], ['team-leg', 0]]);
    const share = buildEpicTeamCrossShareLineSeries([legacy, head], [LINEAGE_SPRINTS[1]], {});
    assert.deepEqual(share.series.map(item => [item.seriesId, item.points[0].totalPoints]), [['team-dlv', 5], ['team-leg', 0]]);
});

test('lineage same-Sprint pair counts once even when the parents are not linked', async () => {
    const { buildExcludedCapacityTimeSeries, buildEpicTeamCrossShareLineSeries } = await loadModule();
    const { legacy, head } = lineageFixture({ legacySprint: 201, headSprint: 201 });
    delete legacy.fields.epicLineage;
    delete head.fields.epicLineage;
    const trend = buildExcludedCapacityTimeSeries([legacy, head], [LINEAGE_SPRINTS[1]], {});
    assert.deepEqual(trend.map(row => [row.teamId, row.totalPoints]), [['team-dlv', 5], ['team-leg', 0]], 'the pair is 5 SP, not 10');
    const share = buildEpicTeamCrossShareLineSeries([legacy, head], [LINEAGE_SPRINTS[1]], {});
    assert.deepEqual(share.series.map(item => [item.seriesId, item.points[0].totalPoints]), [['team-dlv', 5], ['team-leg', 0]]);
});

test('lineage Team Cross Share never shows cross points of a Team that has no counted total', async () => {
    const { buildEpicTeamCrossShareLineSeries } = await loadModule();
    const { legacy, head } = lineageFixture({ legacySprint: 201, headSprint: 201 });
    head.fields.epicKey = '';
    delete legacy.fields.epicLineage;
    delete head.fields.epicLineage;
    const share = buildEpicTeamCrossShareLineSeries([legacy, head], [LINEAGE_SPRINTS[1]], {});
    share.series.forEach(item => {
        const point = item.points[0];
        assert.ok(point.excludedPoints <= point.totalPoints, `${item.seriesId}: cross ${point.excludedPoints} within total ${point.totalPoints}`);
        assert.ok(point.percent <= 1);
    });
});

test('lineage parent grouping joins Legacy and DELIVERY siblings of one Initiative in a Sprint', async () => {
    const { classifyEpicTeamMode, buildEpicTeamModeOverall } = await loadModule();
    const sprint = LINEAGE_SPRINTS[1];
    const legacy = lineageStory('LEG-2', { epicKey: 'LEG-10', teamId: 'team-leg', sprintIds: [201] });
    legacy.fields.epicLineage = { id: 'DLV-10,LEG-10', headKey: 'DLV-10', headStatus: 'In Progress', memberKeys: ['DLV-10', 'LEG-10'], sourceKeys: ['LEG-10'] };
    const delivery = lineageStory('DLV-2', { epicKey: 'DLV-10', teamId: 'team-dlv', sprintIds: [201] });
    assert.deepEqual(classifyEpicTeamMode([legacy, delivery], { sprints: [sprint] }), { 'DLV-10::201': 'cross' });
    assert.equal(buildEpicTeamModeOverall([legacy, delivery], { includeAllEpics: true, sprints: [sprint] }).crossPoints, 10);
    const ambiguous = { ...legacy, fields: { ...legacy.fields, epicLineage: { state: 'ambiguous', headKeys: ['DLV-10', 'DLV-11'] } } };
    assert.deepEqual(classifyEpicTeamMode([ambiguous, delivery], { sprints: [sprint] }), { 'LEG-10::201': 'mono', 'DLV-10::201': 'mono' },
        'an ambiguous parent groups by its own key');
});

test('lineage Team Cross Share is unchanged when the members are in different Sprints', async () => {
    const { buildEpicTeamCrossShareLineSeries } = await loadModule();
    const { legacy, head, control } = lineageFixture();
    const tasks = [legacy, head, control];
    assert.deepEqual(buildEpicTeamCrossShareLineSeries(tasks, LINEAGE_SPRINTS, {}),
        buildEpicTeamCrossShareLineSeries(stripLineage(tasks), LINEAGE_SPRINTS, {}));
});

test('without lineage the stats-source outputs are today\'s: the pair counts twice in range-once views', async () => {
    const { buildEffortTypeSplitRows, buildEpicTeamModeOverall, classifyEpicTeamMode } = await loadModule();
    const { legacy, head, control } = lineageFixture({ legacySprint: 201 });
    const plain = stripLineage([legacy, head, control]);
    assert.deepEqual(pointsByTeam(buildEffortTypeSplitRows(plain, LINEAGE_SPRINTS, {})), { 'team-ctl': 5, 'team-dlv': 5, 'team-leg': 5 });
    assert.deepEqual(classifyEpicTeamMode(plain, { sprints: [LINEAGE_SPRINTS[1]] }), { 'LEG-10::201': 'mono', 'DLV-10::201': 'mono', 'CTL-10::201': 'mono' });
    assert.equal(buildEpicTeamModeOverall(plain, { includeAllEpics: true, sprints: [LINEAGE_SPRINTS[1]] }).sharedPoints, 15);
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Task 3: a failed or pending Sprint is a gap, never zero.
const GAP_SPRINTS = [{ id: '301', name: '2026Q2' }, { id: '302', name: '2026Q3' }, { id: '303', name: '2026Q4' }, { id: '304', name: '2027Q1' }];
const GAP_LOADED = ['301', '303', '304'];
function historyStory(key, epicKey, teamId, points, history) {
    return { key, fields: { epicKey, teamId, teamName: teamId, customfield_10004: points, projectKey: 'SYN',
        customfield_10101: history.map(id => ({ id, name: GAP_SPRINTS.find(sprint => sprint.id === id).name })) } };
}
const GAP_TASKS = [
    historyStory('SYN-1', 'EXC-1', 'team-a', 3, ['301']),
    historyStory('SYN-2', 'EXC-1', 'team-b', 5, ['302', '303']), // failed first Sprint, loaded later Sprint
    historyStory('SYN-3', 'PLAN-1', 'team-a', 2, ['303']),
];

test('gaps: per-Sprint series keep a failed Sprint\'s position with null values, and a loaded empty Sprint stays zero', async () => {
    const { buildExcludedCapacityTimeSeries, buildExcludedCapacityLineSeries, buildEpicTeamCrossShareLineSeries, buildEpicTeamModeSprintRows } = await loadModule();
    const options = { excludedEpicKeys: ['EXC-1'], teams: [{ id: 'team-a', name: 'team-a' }, { id: 'team-b', name: 'team-b' }], loadedSprintIds: GAP_LOADED };
    const rows = buildExcludedCapacityTimeSeries(GAP_TASKS, GAP_SPRINTS, options);
    assert.deepEqual(rows.filter(row => row.sprintId === '302').map(row => [row.totalPoints, row.excludedPoints, row.percent, row.unavailable]), [[null, null, null, true], [null, null, null, true]]);
    assert.deepEqual(rows.filter(row => row.sprintId === '304').map(row => row.totalPoints), [0, 0], 'loaded empty Sprint is zero');
    assert.equal(rows.find(row => row.sprintId === '303' && row.teamId === 'team-b').excludedPoints, 5);
    for (const mode of ['group', 'teams']) {
        const line = buildExcludedCapacityLineSeries(GAP_TASKS, GAP_SPRINTS, { ...options, mode });
        assert.deepEqual(line.sprints.map(sprint => Boolean(sprint.unavailable)), [false, true, false, false]);
        line.series.forEach(series => {
            assert.equal(series.points.length, 4, `${mode}: position kept`);
            assert.equal(series.points[1].totalPoints, null);
            assert.equal(series.points[1].percent, null);
            assert.equal(series.points[3].totalPoints, 0);
        });
    }
    const cross = buildEpicTeamCrossShareLineSeries(GAP_TASKS, GAP_SPRINTS, options);
    cross.series.forEach(series => { assert.equal(series.points[1].percent, null); assert.equal(series.points[3].percent, 0); });
    const modeRows = buildEpicTeamModeSprintRows(GAP_TASKS, { includeAllEpics: true, sprints: GAP_SPRINTS, loadedSprintIds: GAP_LOADED });
    assert.deepEqual(modeRows.map(row => row.unavailable === true), [false, true, false, false]);
    assert.equal(modeRows[1].crossPercent, null);
    assert.equal(modeRows[1].sharedPoints, null);
    assert.equal(modeRows[3].sharedPoints, 0);
});

test('gaps: range totals count only loaded Sprints, placing a failed-first issue by its loaded Sprint', async () => {
    const { buildEffortTypeSplitRows, summarizeEffortTypeSplitTotals, buildEpicTeamModeOverall, buildEpicTeamModeShare } = await loadModule();
    const split = buildEffortTypeSplitRows(GAP_TASKS, GAP_SPRINTS, { excludedEpicKeys: ['EXC-1'], loadedSprintIds: GAP_LOADED });
    assert.equal(summarizeEffortTypeSplitTotals(split).totalPoints, 10);
    const overall = buildEpicTeamModeOverall(GAP_TASKS, { includeAllEpics: true, sprints: GAP_SPRINTS, loadedSprintIds: GAP_LOADED });
    assert.equal(overall.sharedPoints, 10, 'SYN-2 counts in 2026Q4 only, never in the failed 2026Q3');
    assert.equal(overall.crossPoints, 0);
    const share = buildEpicTeamModeShare(GAP_TASKS, { includeAllEpics: true, sprints: GAP_SPRINTS, loadedSprintIds: GAP_LOADED });
    assert.deepEqual(share.flatMap(row => row.sprintRows.map(item => item.sprintId)).sort(), ['301', '303', '303']);
    const none = buildEpicTeamModeOverall(GAP_TASKS, { includeAllEpics: true, sprints: GAP_SPRINTS, loadedSprintIds: [] });
    assert.equal(none.sharedPoints, 0, 'an empty loaded set admits nothing');
    assert.deepEqual(buildEffortTypeSplitRows(GAP_TASKS, GAP_SPRINTS, { loadedSprintIds: [] }), []);
});

test('Sprint matcher: a numeric Sprint id token never matches a canonical Sprint name by substring', async () => {
    const { buildExcludedCapacityTimeSeries } = await loadModule();
    const task = { key: 'SYN-9', fields: { epicKey: 'EXC-1', teamId: 'team-a', customfield_10004: 4, customfield_10101: [{ id: '202', name: 'Other Sprint' }] } };
    const rows = buildExcludedCapacityTimeSeries([task], [{ id: '999', name: '2026Q4' }, { id: '202', name: 'Other Sprint' }], { excludedEpicKeys: ['EXC-1'] });
    assert.equal(rows.find(row => row.sprintId === '999').totalPoints, 0, 'id 202 is not inside "2026Q4"');
    assert.equal(rows.find(row => row.sprintId === '202').totalPoints, 4);
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Task 4: Mono vs Cross states parentless rows instead of dropping them silently.
test('buildEpicTeamModeOverall counts parentless rows in loaded Sprints only', async () => {
    const { buildEpicTeamModeOverall } = await loadModule();
    const sprints = [{ id: 101, name: '2026Q3' }, { id: 102, name: '2026Q4' }];
    const tasks = [
        story({ key: 'SYN-1', epicKey: 'SYN-E1', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2026Q3', points: 3 }),
        story({ key: 'SYN-2', teamId: 'team-alpha', teamName: 'Alpha', sprintId: 101, sprintName: '2026Q3', points: 2 }),
        story({ key: 'SYN-3', teamId: 'team-beta', teamName: 'Beta', sprintId: 102, sprintName: '2026Q4', points: 5 }),
    ];
    assert.equal(buildEpicTeamModeOverall(tasks, { includeAllEpics: true, sprints }).parentlessCount, 2);
    assert.equal(buildEpicTeamModeOverall(tasks, { includeAllEpics: true, sprints, loadedSprintIds: ['101'] }).parentlessCount, 1, 'a gap Sprint is not counted');
    assert.equal(buildEpicTeamModeOverall(tasks, { includeAllEpics: true, sprints, loadedSprintIds: [] }).parentlessCount, 0);
    assert.equal(buildEpicTeamModeOverall(tasks, { includeAllEpics: true, sprints }).totalPoints, 3, 'parentless rows stay out of the totals');
});

// Plan Task 7: each merged row carries the configuration owning its chunk's Sprint.
test('merged rows carry their chunk owner (workConfigurationId, workModel) on copies; the kept duplicate payload keeps its tag', async () => {
    const { mergeExcludedCapacityStatsSourceChunks } = await loadModule();
    const owners = { 7: { id: 'legacy', model: 'legacy' }, 91: { id: 'delivery', model: 'rnd_2027' } };
    const ownerFor = id => owners[id] || null;
    const legacyRow = story({ key: 'SYN-1', epicKey: 'LEG-1', teamId: 't', sprintId: 7, sprintName: '2026Q4', points: 3 });
    const sharedLegacy = story({ key: 'SYN-9', epicKey: 'LEG-2', teamId: 't', sprintId: 7, sprintName: '2026Q4', points: 2 });
    const deliveryRow = story({ key: 'SYN-2', epicKey: 'INI-1', teamId: 't', sprintId: 91, sprintName: '2027Q1', points: 5 });
    const sharedDelivery = story({ key: 'SYN-9', epicKey: 'INI-2', teamId: 't', sprintId: 91, sprintName: '2027Q1', points: 2 });
    const legacyChunk = { issues: [legacyRow, sharedLegacy], meta: { sprintId: '7', warnings: [] } };
    const deliveryChunk = { issues: [deliveryRow, sharedDelivery], meta: { sprintId: '91', warnings: [] } };
    const unknownChunk = { issues: [story({ key: 'SYN-3', epicKey: 'X-1', teamId: 't', sprintId: 5, sprintName: 'Sprint 5', points: 1 })], meta: { sprintId: '5', warnings: [] } };
    const merged = mergeExcludedCapacityStatsSourceChunks([legacyChunk, deliveryChunk, unknownChunk], { ownerFor });
    const byKey = Object.fromEntries(merged.issues.map(issue => [issue.key, issue.fields]));
    assert.deepEqual([byKey['SYN-1'].workConfigurationId, byKey['SYN-1'].workModel], ['legacy', 'legacy']);
    assert.deepEqual([byKey['SYN-2'].workConfigurationId, byKey['SYN-2'].workModel], ['delivery', 'rnd_2027']);
    assert.equal(byKey['SYN-9'].epicKey, 'LEG-2', 'the first (earliest Sprint) payload is kept, as before');
    assert.equal(byKey['SYN-9'].workConfigurationId, 'legacy', 'the tag follows the kept payload');
    assert.equal('workConfigurationId' in byKey['SYN-3'], false, 'an unowned Sprint gets no inferred tag');
    assert.equal('workConfigurationId' in legacyRow.fields, false, 'cached source payloads are never mutated');
    const untagged = mergeExcludedCapacityStatsSourceChunks([legacyChunk, deliveryChunk]);
    assert.equal(untagged.issues.some(issue => 'workConfigurationId' in issue.fields), false, 'without an owner resolver (unpromoted) rows stay untagged');
    assert.equal(untagged.issues[0], legacyRow, 'and untouched');
});

// Plan Task 8: No Allocation follows the rows, not the viewed quarter, and the totals sum to 100%.
test('effort split totals carry No Allocation when any row is DELIVERY, so the shares sum to 100%', async () => {
    const { summarizeEffortTypeSplitTotals, buildEffortTypeSplitRows } = await loadModule();
    const rows = [
        { teamId: 'a', excludedCapacityPoints: 2, adHocPoints: 1, techPoints: 3, productPoints: 2, totalPoints: 10, nonePoints: 2 },
        { teamId: 'b', excludedCapacityPoints: 0, adHocPoints: 0, techPoints: 1, productPoints: 2, totalPoints: 3 },
    ];
    const totals = summarizeEffortTypeSplitTotals(rows);
    assert.equal(totals.noAllocation, true);
    assert.equal(totals.nonePoints, 2);
    assert.ok(Math.abs(totals.nonePercent - 2 / 13) < 0.01);
    const sum = totals.excludedCapacityPercent + totals.productTotalPercent + totals.techPercent + totals.nonePercent;
    assert.ok(Math.abs(sum - 1) < 0.01, `shares sum to 100% (got ${sum})`);
    const legacy = summarizeEffortTypeSplitTotals([rows[1]]);
    assert.equal(legacy.noAllocation, false);
    assert.equal(legacy.nonePoints, 0);
    const sprints = [{ id: 91, name: '2027Q1' }];
    const tagged = story({ key: 'SYN-1', epicKey: 'INI-1', teamId: 't', sprintId: 91, sprintName: '2027Q1', points: 3 });
    tagged.fields.workModel = 'rnd_2027';
    assert.equal('nonePoints' in buildEffortTypeSplitRows([tagged], sprints)[0], true, 'a DELIVERY-tagged row opens the No Allocation bucket');
    const untagged = story({ key: 'SYN-2', epicKey: 'LEG-1', teamId: 't', sprintId: 91, sprintName: '2027Q1', points: 3 });
    assert.equal('nonePoints' in buildEffortTypeSplitRows([untagged], sprints)[0], false);
});

test('Mono vs Cross buckets each era by its own parent: Legacy Epic and DELIVERY Initiative per Sprint', async () => {
    const { buildEpicTeamModeSprintRows } = await loadModule();
    const sprints = [{ id: 7, name: '2026Q4' }, { id: 91, name: '2027Q1' }];
    const row = (key, parent, team, sprintId, sprintName, model) => {
        const issue = story({ key, epicKey: parent, teamId: team, sprintId, sprintName, points: 2 });
        issue.fields.workModel = model;
        return issue;
    };
    const tasks = [
        row('SYN-1', 'LEG-1', 'a', 7, '2026Q4', 'legacy'), row('SYN-2', 'LEG-1', 'b', 7, '2026Q4', 'legacy'),
        row('SYN-3', 'INI-1', 'a', 91, '2027Q1', 'rnd_2027'), row('SYN-4', 'INI-2', 'b', 91, '2027Q1', 'rnd_2027'),
    ];
    const rows = buildEpicTeamModeSprintRows(tasks, { sprints, includeAllEpics: true });
    const bySprint = Object.fromEntries(rows.map(item => [item.sprintName, [item.crossPoints, item.monoPoints]]));
    assert.deepEqual(bySprint, { '2026Q4': [4, 0], '2027Q1': [0, 4] }, 'the Legacy Epic spans two Teams; the two Initiatives each stay in one');
});
