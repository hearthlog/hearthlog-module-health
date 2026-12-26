/** Dates and times the way Health writes them: day first, 24-hour clock. */

import { shiftLocalDate } from '../calories/logic.js';

function at(date: string): Date {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(year, month - 1, day, 12);
}

/** `1 Nov`, with the year when it is not the reference date's. */
export function shortDate(date: string, reference: string): string {
    const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
    if (date.slice(0, 4) !== reference.slice(0, 4)) options.year = 'numeric';
    return new Intl.DateTimeFormat('en-GB', options).format(at(date));
}

/** `Sun 1 Nov`. */
export function weekdayDate(date: string): string {
    return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(at(date));
}

/** `October 2026`. */
export function monthTitle(month: string): string {
    return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(at(`${month}-01`));
}

/** `08:10` from a stored local date-time. */
export function clockTime(loggedAt: string): string {
    const match = /[T ](\d{2}:\d{2})/.exec(String(loggedAt));
    return match ? match[1] : '';
}

/** Whole days from one local date to another. */
export function daysBetween(from: string, to: string): number {
    return Math.round((at(to).getTime() - at(from).getTime()) / 86_400_000);
}

/** A day the way it is said in a sentence: `today`, `yesterday`, `Wednesday`, `22 Nov`. */
export function dayWord(date: string, today: string): string {
    if (date === today) return 'today';
    if (date === shiftLocalDate(today, -1)) return 'yesterday';
    if (date > shiftLocalDate(today, -7) && date < today) return new Intl.DateTimeFormat('en-GB', { weekday: 'long' }).format(at(date));
    return shortDate(date, today);
}

/** A day ahead: `22 Feb`, with the year only when that would be a guess. */
export function comingDate(date: string, today: string): string {
    return shortDate(date, daysBetween(today, date) < 300 ? date : today);
}

/** `Fri`. */
export function weekdayName(date: string): string {
    return new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(at(date));
}

/** What the clock says in words, for the foods usual then. */
export function partOfDay(minute: number): string {
    if (minute < 4 * 60 || minute >= 21 * 60 + 30) return 'late';
    if (minute < 11 * 60) return 'in the morning';
    if (minute < 14 * 60) return 'at noon';
    if (minute < 17 * 60 + 30) return 'in the afternoon';
    return 'in the evening';
}
