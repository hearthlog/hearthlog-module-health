import type { Component } from 'svelte';
import type { ActivityKind } from '../../activities/logic.js';
import IconWalk from '~icons/mdi/walk';
import IconDumbbell from '~icons/mdi/dumbbell';
import IconRun from '~icons/mdi/run';

export function activityIcon(kind: ActivityKind): Component {
    if (kind === 'steps') return IconWalk;
    if (kind === 'workout') return IconDumbbell;
    return IconRun;
}
