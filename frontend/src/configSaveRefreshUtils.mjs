export function getConfigSaveRefreshTarget({ selectedSprint, scenarioSurfaceActive }) {
    if (!selectedSprint) {
        return 'none';
    }
    return scenarioSurfaceActive ? 'scenario' : 'tasks';
}
