// What to do with the EPM view when Home access changes. `epmReadReady` is false until access has resolved, so a cold
// `null` access never evicts. A dirty Scenario draft is held (surface kept, Save/Discard offered) instead of evicted;
// the hold clears by itself when access returns. `offerSave` mirrors scenarioCanSaveDraft.
export function decideEpmAccessEviction({ epmReadReady, epmNavigationVisible, inEpmView, dirty, canSave }) {
    if (!epmReadReady || epmNavigationVisible || !inEpmView) return { action: 'none', offerSave: false };
    if (dirty) return { action: 'hold', offerSave: Boolean(canSave) };
    return { action: 'evict', offerSave: false };
}
