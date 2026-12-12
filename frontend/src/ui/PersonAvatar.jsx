import React, { useState } from 'react';
import { AVATAR_HOSTS } from './avatarHosts.js';

// Fills an existing person slot (.task-assignee-icon, .epm-project-board-owner-avatar): the
// slot keeps its box and size, only its content changes. Photo when the URL is an allowlisted
// https avatar that has not failed to load, else `children` (the glyph or the initials).
// A failure is learned once per URL in this module-level set, so no per-row state is kept.
const failedAvatarUrls = new Set();

export function isAllowedAvatarUrl(value) {
    if (typeof value !== 'string' || !value) return false;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password && !url.port && AVATAR_HOSTS.includes(url.host);
    } catch (error) {
        return false;
    }
}

// The larger slots (My Team #311: 20px attention row, 30px stack and People rows, 34px person chip, 48px lead) are opt-in through
// an explicit `size`; any other value keeps the 14px default.
const AVATAR_SLOT_SIZES = new Set([20, 30, 34, 48]);

export default function PersonAvatar({ avatarUrl, children, size }) {
    const [, setFailureCount] = useState(0);
    if (!isAllowedAvatarUrl(avatarUrl) || failedAvatarUrls.has(avatarUrl)) return <>{children}</>;
    const pixels = AVATAR_SLOT_SIZES.has(size) ? String(size) : '14';
    return (
        <img
            src={avatarUrl}
            alt=""
            width={pixels}
            height={pixels}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => {
                failedAvatarUrls.add(avatarUrl);
                setFailureCount(count => count + 1);
            }}
        />
    );
}

// The leading person mark for sites that had no glyph slot before (Board cards, Planning Table cells): the
// shared `.task-assignee-icon` box with the photo, else the same glyph the ENG rows use.
export function PersonAvatarSlot({ avatarUrl }) {
    return (
        <span className="task-assignee-icon" aria-hidden="true">
            <PersonAvatar avatarUrl={avatarUrl}>
                <svg viewBox="0 0 24 24" fill="none">
                    <path d="M12 12a4.5 4.5 0 1 0-4.5-4.5A4.5 4.5 0 0 0 12 12Z" stroke="currentColor" strokeWidth="1.6" />
                    <path d="M4 20c1.8-4 6-5.5 8-5.5S18.2 16 20 20" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
            </PersonAvatar>
        </span>
    );
}
