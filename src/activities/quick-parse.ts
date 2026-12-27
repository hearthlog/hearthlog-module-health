/**
 * Parses a single typed Activity line into a ready-to-save draft:
 *
 *   8500 steps           steps
 *   + 2 000 steps        steps
 *   8.5k                 steps
 *   40m run              timed workout (vigorous inferred)
 *   45 min strength      timed workout (moderate inferred)
 *   20m walk             timed workout (light inferred)
 *   1h 15m cycling       hours + minutes workout
 *   easy 30m run         explicit intensity modifier
 *   5 km run             custom activity with unit
 *   yesterday 8500 steps leading day word (English or Czech)
 */

import { dayFromWord } from '../health/log-line.js';
import type { ActivityEntryDraft, ActivityIntensity, ActivityKind } from './logic.js';

export interface ParsedActivityEntry {
    kind: ActivityKind;
    name: string;
    amount: number;
    unit: string;
    durationMinutes: number | null;
    intensity: ActivityIntensity;
    /** True when the user explicitly typed light/moderate/vigorous/easy/hard. */
    intensityExplicit: boolean;
    manualActiveCalories: number | null;
    notes: string;
}

export interface ParsedActivityLine {
    /** Leading day word parsed relative to `today`, or null when none was typed. */
    date: string | null;
    /** Ready entry when the input was understood; null while incomplete or unclear. */
    entry: ParsedActivityEntry | null;
    /** Short guidance when the user typed something we cannot save yet. */
    hint: string;
}

export interface QuickActivityChip {
    id: string;
    label: string;
    entry: ParsedActivityEntry;
}

export const QUICK_ACTIVITY_CHIPS: readonly QuickActivityChip[] = [
    {
        id: 'steps-2000',
        label: '+ 2 000 steps',
        entry: {
            kind: 'steps',
            name: 'Steps',
            amount: 2000,
            unit: 'steps',
            durationMinutes: null,
            intensity: 'moderate',
            intensityExplicit: false,
            manualActiveCalories: null,
            notes: '',
        },
    },
    {
        id: 'run-30',
        label: '30m run',
        entry: {
            kind: 'workout',
            name: 'Run',
            amount: 1,
            unit: 'session',
            durationMinutes: 30,
            intensity: 'vigorous',
            intensityExplicit: false,
            manualActiveCalories: null,
            notes: '',
        },
    },
    {
        id: 'strength-45',
        label: '45m strength',
        entry: {
            kind: 'workout',
            name: 'Strength',
            amount: 1,
            unit: 'session',
            durationMinutes: 45,
            intensity: 'moderate',
            intensityExplicit: false,
            manualActiveCalories: null,
            notes: '',
        },
    },
    {
        id: 'walk-20',
        label: '20m walk',
        entry: {
            kind: 'workout',
            name: 'Walk',
            amount: 1,
            unit: 'session',
            durationMinutes: 20,
            intensity: 'light',
            intensityExplicit: false,
            manualActiveCalories: null,
            notes: '',
        },
    },
];

const MAX_STEPS = 200_000;
const MIN_BARE_STEPS = 500;
const MAX_DURATION_MINUTES = 24 * 60;

const EXPLICIT_INTENSITY: Array<[RegExp, ActivityIntensity]> = [
    [/\b(?:light|easy|gentle|recovery)\b/iu, 'light'],
    [/\b(?:moderate|steady)\b/iu, 'moderate'],
    [/\b(?:vigorous|hard|intense|fast)\b/iu, 'vigorous'],
];

const VIGOROUS_KEYWORDS = /\b(?:run|running|sprint|hiit|crossfit|boxing|spin|spinning|squash|football|soccer|basketball|rowing|swim|swimming|interval|intervals|tempo)\b/iu;
const LIGHT_KEYWORDS = /\b(?:walk|walking|stroll|yoga|stretch|stretching|pilates|mobility|tai\s*chi)\b/iu;

function parseLocaleNumber(raw: string): number {
    const compact = raw.trim().replace(/\s+/g, '');
    // `8,500` or `12,000` is a thousands separator; `8,5` or `1,25` is a decimal comma.
    const normalized = /^\d{1,3}(?:,\d{3})+$/.test(compact)
        ? compact.replace(/,/g, '')
        : compact.replace(',', '.');
    return Number(normalized);
}

function capitalize(name: string): string {
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (!trimmed) return '';
    return trimmed.charAt(0).toLocaleUpperCase() + trimmed.slice(1);
}

function splitDayPrefix(text: string, today: string): { date: string | null; rest: string } {
    const match = /^\s*(\S+)(?:\s+([\s\S]*))?$/.exec(text);
    if (!match) return { date: null, rest: text };
    const date = dayFromWord(match[1], today);
    return date && match[2] !== undefined ? { date, rest: match[2] } : { date: null, rest: text };
}

function extractCalories(text: string): { calories: number | null; rest: string } {
    const match = /(?:^|\s)(\d{1,4})\s*(?:kcal|cal|kal)\b/iu.exec(text);
    if (!match) return { calories: null, rest: text };
    const calories = Number(match[1]);
    if (!Number.isFinite(calories) || calories < 0) return { calories: null, rest: text };
    const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`.replace(/\s+/g, ' ').trim();
    return { calories, rest };
}

function extractIntensity(text: string): { intensity: ActivityIntensity | null; rest: string } {
    for (const [pattern, intensity] of EXPLICIT_INTENSITY) {
        const match = pattern.exec(text);
        if (match) {
            const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`.replace(/\s+/g, ' ').trim();
            return { intensity, rest };
        }
    }
    return { intensity: null, rest: text };
}

function inferIntensity(name: string): ActivityIntensity {
    if (VIGOROUS_KEYWORDS.test(name)) return 'vigorous';
    if (LIGHT_KEYWORDS.test(name)) return 'light';
    return 'moderate';
}

function parseSteps(text: string): number | null {
    const stripped = text.replace(/^\+\s*/, '').trim();
    // `8.5k steps`, `10k`, `8,5k kroků`
    const kMatch = /^(?:(?:steps|step|kroky|krok[uů]?)\s+)?(\d+(?:[.,]\d{1,2})?)\s*k(?:\s*(?:steps|step|kroky|krok[uů]?))?$/iu.exec(stripped);
    if (kMatch) {
        const value = Math.round(parseLocaleNumber(kMatch[1]) * 1000);
        return value > 0 && value <= MAX_STEPS ? value : null;
    }
    // `8500 steps`, `8 500 steps`, `8,500 steps`, `steps 8500`
    const unitMatch = /^(\d{1,3}(?:[\s,]\d{3})+|\d+)\s*(?:steps|step|kroky|krok[uů]?)$/iu.exec(stripped)
        ?? /^(?:steps|step|kroky|krok[uů]?)\s+(\d{1,3}(?:[\s,]\d{3})+|\d+)$/iu.exec(stripped);
    if (unitMatch) {
        const value = Math.round(parseLocaleNumber(unitMatch[1]));
        return value > 0 && value <= MAX_STEPS ? value : null;
    }
    // Bare large integer like `8500` or `10 000`
    const bareMatch = /^(\d{1,3}(?:[\s,]\d{3})+|\d+)$/.exec(stripped);
    if (bareMatch) {
        const value = Math.round(parseLocaleNumber(bareMatch[1]));
        if (value >= MIN_BARE_STEPS && value <= MAX_STEPS) return value;
    }
    return null;
}

function extractDuration(text: string): { minutes: number | null; rest: string } {
    // Compound hours + minutes: `1h 30m`, `1h30m`, `1h 30`, `1 hr 15 min`
    const compound = /(?:^|\s)(\d+)\s*(?:h|hr|hrs|hour|hours|hod)\s*(\d{1,2})\s*(?:m|min|mins|minute|minutes|minut)?(?=$|\s)/iu.exec(text);
    if (compound) {
        const hours = Number(compound[1]);
        const mins = Number(compound[2]);
        const total = hours * 60 + mins;
        if (total > 0 && total <= MAX_DURATION_MINUTES && mins < 60) {
            const rest = `${text.slice(0, compound.index)} ${text.slice(compound.index + compound[0].length)}`.replace(/\s+/g, ' ').trim();
            return { minutes: total, rest };
        }
    }
    // Hours only: `1h`, `1.5h`, `2 hours`
    const hoursOnly = /(?:^|\s)(\d+(?:[.,]\d{1,2})?)\s*(?:h|hr|hrs|hour|hours|hod)(?=$|\s)/iu.exec(text);
    if (hoursOnly) {
        const total = Math.round(parseLocaleNumber(hoursOnly[1]) * 60);
        if (total > 0 && total <= MAX_DURATION_MINUTES) {
            const rest = `${text.slice(0, hoursOnly.index)} ${text.slice(hoursOnly.index + hoursOnly[0].length)}`.replace(/\s+/g, ' ').trim();
            return { minutes: total, rest };
        }
    }
    // Minutes only: `40m`, `45 min`, `30 minutes`, `20m`
    const minsOnly = /(?:^|\s)(\d+)\s*(?:m|min|mins|minute|minutes|minut)(?=$|\s)/iu.exec(text);
    if (minsOnly) {
        const total = Number(minsOnly[1]);
        if (total > 0 && total <= MAX_DURATION_MINUTES) {
            const rest = `${text.slice(0, minsOnly.index)} ${text.slice(minsOnly.index + minsOnly[0].length)}`.replace(/\s+/g, ' ').trim();
            return { minutes: total, rest };
        }
    }
    return { minutes: null, rest: text };
}

const CUSTOM_UNIT_PATTERN = /(?:^|\s)(\d+(?:[.,]\d{1,2})?)\s*(km|mi|miles|mile|laps|lap|sets|set|classes|class|sessions|session)(?=$|\s)/iu;

function extractCustomAmount(text: string): { amount: number; unit: string; rest: string } | null {
    const match = CUSTOM_UNIT_PATTERN.exec(text);
    if (!match) return null;
    const amount = parseLocaleNumber(match[1]);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const unit = match[2].toLocaleLowerCase();
    const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`.replace(/\s+/g, ' ').trim();
    return { amount, unit, rest };
}

export function parseActivityLine(raw: string, today: string): ParsedActivityLine {
    const trimmed = raw.trim();
    if (!trimmed) return { date: null, entry: null, hint: '' };

    const { date, rest: afterDay } = splitDayPrefix(trimmed, today);
    if (!afterDay.trim()) {
        return { date, entry: null, hint: 'Add steps or a workout, e.g. “8500 steps” or “40m run”.' };
    }

    const { calories, rest: afterCalories } = extractCalories(afterDay);
    const cleaned = afterCalories.replace(/^\+\s*/, '').trim();

    // 1. Steps check first (explicit unit, k-shorthand, or large bare integer)
    const steps = parseSteps(cleaned);
    if (steps !== null) {
        return {
            date,
            entry: {
                kind: 'steps',
                name: 'Steps',
                amount: steps,
                unit: 'steps',
                durationMinutes: null,
                intensity: 'moderate',
                intensityExplicit: false,
                manualActiveCalories: calories,
                notes: '',
            },
            hint: '',
        };
    }

    // 2. Timed workout check
    const { minutes, rest: afterDuration } = extractDuration(cleaned);
    if (minutes !== null) {
        const customMeasure = extractCustomAmount(afterDuration);
        const withoutMeasure = customMeasure ? customMeasure.rest : afterDuration;
        const { intensity: explicitIntensity, rest: nameRaw } = extractIntensity(withoutMeasure);
        const name = capitalize(nameRaw) || 'Workout';
        const intensity = explicitIntensity ?? inferIntensity(name);
        return {
            date,
            entry: {
                kind: 'workout',
                name,
                amount: 1,
                unit: 'session',
                durationMinutes: minutes,
                intensity,
                intensityExplicit: explicitIntensity !== null,
                manualActiveCalories: calories,
                notes: customMeasure ? `${customMeasure.amount} ${customMeasure.unit}` : '',
            },
            hint: '',
        };
    }

    // 3. Custom distance/unit check (e.g. `5 km run`, `20 laps swim`)
    const custom = extractCustomAmount(cleaned);
    if (custom) {
        const name = capitalize(custom.rest) || 'Activity';
        return {
            date,
            entry: {
                kind: 'custom',
                name,
                amount: custom.amount,
                unit: custom.unit,
                durationMinutes: null,
                intensity: 'moderate',
                intensityExplicit: false,
                manualActiveCalories: calories,
                notes: '',
            },
            hint: '',
        };
    }

    // 4. Helpful hint for incomplete/unclear text
    if (/^\d+$/.test(cleaned)) {
        return {
            date,
            entry: null,
            hint: `Add “steps” or “m”, e.g. “${cleaned}m run” or “${cleaned}00 steps”.`,
        };
    }
    return {
        date,
        entry: null,
        hint: `Add a duration, e.g. “30m ${cleaned}”.`,
    };
}

export function parsedToEntryDraft(
    parsed: ParsedActivityEntry,
    loggedAt: string,
    intensityOverride?: ActivityIntensity,
): ActivityEntryDraft {
    return {
        name: parsed.name,
        kind: parsed.kind,
        amount: parsed.amount,
        unit: parsed.unit,
        durationMinutes: parsed.durationMinutes,
        intensity: intensityOverride ?? parsed.intensity,
        loggedAt,
        manualActiveCalories: parsed.manualActiveCalories,
        notes: parsed.notes,
    };
}
