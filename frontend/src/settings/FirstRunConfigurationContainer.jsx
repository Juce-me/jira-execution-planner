import * as React from 'react';

import FirstRunGroupSelectionModal from './FirstRunGroupSelectionModal.jsx';
import FirstRunGroupSetupChoice from './FirstRunGroupSetupChoice.jsx';

export default function FirstRunConfigurationContainer({
    closeFirstRunSetupChoice,
    configureFirstRunGroup,
    continueFirstRunSetupChoice,
    firstRunError,
    firstRunFavoriteGroupId,
    firstRunSaving,
    firstRunSetupChoice,
    groupsConfig,
    linkedGroupId,
    openFirstRunSetupChoice,
    saveFirstRunGroupPreferences,
    selectFirstRunFavoriteGroup,
    setFirstRunSetupChoice,
}) {
    return (
        <>
            <FirstRunGroupSelectionModal
                groups={groupsConfig.groups || []}
                linkedGroupId={linkedGroupId}
                selectedGroupId={firstRunFavoriteGroupId}
                onSelectGroup={selectFirstRunFavoriteGroup}
                onContinue={saveFirstRunGroupPreferences}
                onAddDepartment={openFirstRunSetupChoice}
                onConfigureGroup={configureFirstRunGroup}
                saving={firstRunSaving}
                error={firstRunError}
                setupChoiceOpen={Boolean(firstRunSetupChoice)}
            />
            {firstRunSetupChoice && (
                <FirstRunGroupSetupChoice
                    groups={groupsConfig.groups || []}
                    value={firstRunSetupChoice}
                    onChange={setFirstRunSetupChoice}
                    onBack={closeFirstRunSetupChoice}
                    onContinue={continueFirstRunSetupChoice}
                />
            )}
        </>
    );
}
