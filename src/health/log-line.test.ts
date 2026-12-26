import { describe, expect, it } from 'vitest';
import { dayFromWord, parseLogLine } from './log-line.js';
import { parseQuickEntry } from './quick-entry.js';

// A Saturday.
const TODAY = '2026-12-26';
const kinds = (text: string) => parseLogLine(text, TODAY).parts.map((part) => part.kind);

describe('parseLogLine', () => {
    it('splits several foods and keeps their amounts', () => {
        const { date, parts } = parseLogLine('2 rohlíky, šunka 30, banán', TODAY);
        expect(date).toBeNull();
        expect(parts.map((part) => part.kind === 'food' && [part.entry.term, part.entry.amount])).toEqual([['rohlíky', 2], ['šunka', 30], ['banán', null]]);
    });

    it('keeps a decimal comma inside a number', () => {
        expect(parseLogLine('1,5 banán,skyr', TODAY).parts).toHaveLength(2);
        expect(parseLogLine('šunka 30,banán', TODAY).parts).toHaveLength(2);
        expect(parseLogLine('82,1', TODAY).parts).toEqual([{ kind: 'weight', text: '82,1', kg: 82.1 }]);
    });

    it('takes a comma still being typed, a plus and a semicolon', () => {
        expect(kinds('rohlík,')).toEqual(['food']);
        expect(kinds('rohlík + šunka; čaj')).toEqual(['food', 'food', 'food']);
        expect(kinds('  ')).toEqual([]);
    });

    it('reads a weigh-in with a decimal or with kg, beside food', () => {
        expect(kinds('82.1, skyr')).toEqual(['weight', 'food']);
        expect(kinds('82 kg')).toEqual(['weight']);
        expect(kinds('váha 82')).toEqual(['weight']);
        // A kilogram of something is food, and 12,5 is nobody's weight.
        expect(kinds('1 kg brambory')).toEqual(['food']);
        expect(kinds('12,5')).toEqual(['unclear']);
    });

    it('asks about a small bare number and takes a large one as energy', () => {
        expect(kinds('82')).toEqual(['unclear']);
        expect(kinds('420')).toEqual(['food']);
        expect(kinds('82 kcal')).toEqual(['food']);
    });

    it('reads a rough day', () => {
        for (const text of ['~2200', '~ 2 200', 'asi 2200', 'about 2200 kcal', 'cca. 2200']) {
            expect(parseLogLine(text, TODAY).parts[0]).toMatchObject({ kind: 'rough', calories: 2200 });
        }
        expect(kinds('about lunch')).toEqual(['food']);
    });

    it('sends the line to the day named in front', () => {
        expect(parseLogLine('včera svíčková, 82,4', TODAY)).toMatchObject({ date: '2026-12-25', parts: [{ kind: 'food' }, { kind: 'weight', kg: 82.4 }] });
        expect(parseLogLine('Čt kapr', TODAY).date).toBe('2026-12-24');
        expect(parseLogLine('friday ~2900', TODAY)).toMatchObject({ date: '2026-12-25', parts: [{ kind: 'rough' }] });
    });

    it('waits for food after a day word, and leaves other words alone', () => {
        expect(parseLogLine('st', TODAY)).toMatchObject({ date: null, parts: [{ kind: 'food' }] });
        expect(parseLogLine('sojový nápoj', TODAY).date).toBeNull();
        expect(parseLogLine('fried egg', TODAY).date).toBeNull();
    });
});

describe('dayFromWord', () => {
    it('counts a weekday back to the last one before today', () => {
        expect(dayFromWord('sobota', TODAY)).toBe('2026-12-19');
        expect(dayFromWord('ne', TODAY)).toBe('2026-12-20');
        expect(dayFromWord('předevčírem', TODAY)).toBe('2026-12-24');
        expect(dayFromWord('dnes', TODAY)).toBe(TODAY);
        expect(dayFromWord('rohlík', TODAY)).toBeNull();
    });
});

describe('parseQuickEntry units', () => {
    it('turns decagrams, kilograms and millilitres into grams', () => {
        expect(parseQuickEntry('10 dkg šunky')).toEqual({ term: 'šunky', amount: 100, unit: 'g' });
        expect(parseQuickEntry('0,5 kg jahod')).toEqual({ term: 'jahod', amount: 500, unit: 'g' });
        expect(parseQuickEntry('mléko 2 dl')).toEqual({ term: 'mléko', amount: 200, unit: 'g' });
    });

    it('reads halves', () => {
        expect(parseQuickEntry('půl banánu')).toEqual({ term: 'banánu', amount: 0.5, unit: null });
        expect(parseQuickEntry('1/2 avokádo')).toEqual({ term: 'avokádo', amount: 0.5, unit: null });
    });
});
