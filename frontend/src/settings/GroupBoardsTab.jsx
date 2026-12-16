import * as React from 'react';
import GroupBoardSettings from './GroupBoardSettings.jsx';

// The Department rail owns selection. Remount the composer when that identity changes.
export default function GroupBoardsTab(props) {
    const {
        activeGroupDraft,
        board,
        backendUrl,
        boardId,
        projectScopeKey,
        catalogScope,
        groupName,
        sourceLabel,
        epicsByStatus,
        onChange,
        random,
    } = props;

    if (!activeGroupDraft) {
        return <div className="group-pane-empty">Select a Department to configure its board.</div>;
    }
    return (
        <GroupBoardSettings
            key={activeGroupDraft.id}
            {...{
                board,
                backendUrl,
                boardId,
                projectScopeKey,
                catalogScope,
                groupName,
                sourceLabel,
                epicsByStatus,
                onChange,
                random,
            }}
        />
    );
}
