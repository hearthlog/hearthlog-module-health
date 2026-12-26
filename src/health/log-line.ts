/**
 * The Log's typed line. One line can hold several foods, a weigh-in and a
 * rough day, and a day word in front sends all of it to that day:
 *
 *   2 rohlíky, šunka 30, banán     three foods
 *   canteen 650                    a number with a name
 *   82,1                           a weigh-in
 *   ~2200                          the whole day was about 2 200 kcal
 *   včera svíčková                 yesterday
 *
 * This only reads the text. Matching foods is SQL's job (`line-foods.ts`).
 */

import { shiftLocalDate } from '../calories/logic.js';
import { parseQuickEntry, type QuickEntry } from './quick-entry.js';

export type LinePart =
    | { kind: 'food'; text: string; entry: QuickEntry }
    | { kind: 'weight'; text: string; kg: number }
    | { kind: 'rough'; text: string; calories: number }
    /** A number that could be several things, such as "82" on its own. */
    | { kind: 'unclear'; text: string };

export interface LogLine {
    /** The day named at the start of the line; null when none is. */
    date: string | null;
    parts: LinePart[];
}

/** Lower case without accents, so "včera", "Vcera" and "VČERA" are one word. */
function plain(text: string): string {
    return text.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Monday first, in Czech and English. A two-letter Czech day ("po", "st") only counts at the start of a line.
const WEEKDAYS = [
    ['po', 'pondeli', 'mon', 'monday'],
    ['ut', 'utery', 'tue', 'tuesday'],
    ['st', 'streda', 'stredu', 'wed', 'wednesday'],
    ['ct', 'ctvrtek', 'thu', 'thursday'],
    ['pa', 'patek', 'fri', 'friday'],
    ['so', 'sobota', 'sobotu', 'sat', 'saturday'],
    ['ne', 'nedele', 'nedeli', 'sun', 'sunday'],
];
const DAYS_AGO: Record<string, number> = { dnes: 0, dneska: 0, today: 0, vcera: 1, yesterday: 1, predevcirem: 2 };

function weekdayOf(date: string): number {
    const [year, month, day] = date.split('-').map(Number);
    return (new Date(year, month - 1, day, 12).getDay() + 6) % 7;
}

/** The day a word names, counting back from today; a weekday is the last one before today. Null for any other word. */
export function dayFromWord(word: string, today: string): string | null {
    const value = plain(word).replace(/[.:]$/, '');
    if (value in DAYS_AGO) return shiftLocalDate(today, -DAYS_AGO[value]);
    const weekday = WEEKDAYS.findIndex((names) => names.includes(value));
    if (weekday === -1) return null;
    return shiftLocalDate(today, -((weekdayOf(today) - weekday + 7) % 7 || 7));
}

function splitDay(text: string, today: string): { date: string | null; rest: string } {
    const match = /^\s*(\S+)(?:\s+([\s\S]*))?$/.exec(text);
    if (!match) return { date: null, rest: text };
    const date = dayFromWord(match[1], today);
    // The word alone is a day still waiting for its food; "so" could also be the start of a name.
    return date && match[2] !== undefined ? { date, rest: match[2] } : { date: null, rest: text };
}

/** Commas, semicolons, plus signs and new lines part the foods; the comma inside "82,1" does not. */
function splitParts(text: string): string[] {
    return text
        .split(/;|\n|\s\+\s|,(?!\d)|(?<!\d),/)
        .map((part) => part.trim().replace(/\s+/g, ' '))
        .filter(Boolean);
}

const WEIGHT = /^(?:(?:váha|vaha|weight)\s+)?(\d{2,3}(?:[.,]\d{1,2})?)\s*kg$|^(?:váha|vaha|weight)\s+(\d{2,3}(?:[.,]\d{1,2})?)$|^(\d{2,3}[.,]\d{1,2})$/iu;
const ROUGH = /^(?:~|≈|asi\s|cca\.?\s|about\s|roughly\s|zhruba\s)\s*(\d{1,2}\s?\d{3}|\d{3})\s*(?:kcal|kal|cal)?$/iu;
/** Outside this a number is a typo or a food, never a person's weight. */
const PLAUSIBLE_KG = { min: 30, max: 300 };

function readPart(text: string): LinePart {
    const weight = WEIGHT.exec(text);
    if (weight) {
        const kg = Number((weight[1] ?? weight[2] ?? weight[3]).replace(',', '.'));
        if (kg >= PLAUSIBLE_KG.min && kg <= PLAUSIBLE_KG.max) return { kind: 'weight', text, kg };
    }
    const rough = ROUGH.exec(text);
    if (rough) return { kind: 'rough', text, calories: Number(rough[1].replace(/\s/g, '')) };
    const entry = parseQuickEntry(text);
    // A small number alone is more likely a weight without its decimal than 82 kcal of nothing.
    if (!entry.term && entry.unit !== 'kcal' && (entry.amount ?? 0) <= PLAUSIBLE_KG.max) return { kind: 'unclear', text };
    return { kind: 'food', text, entry };
}

export function parseLogLine(text: string, today: string): LogLine {
    const { date, rest } = splitDay(text, today);
    return { date, parts: splitParts(rest).map(readPart) };
}
