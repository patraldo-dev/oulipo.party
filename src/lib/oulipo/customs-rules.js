// src/lib/oulipo/customs-rules.js
// The Aduana (Customs), a memory game: a text anybody may half remember — a
// fable, a sonnet, the opening of a novel, a speech, the lead of an article —
// stands before the player with five words changed: two that ring false at
// once, two of the same field that are only a little off, and one that slips
// by (a number, a date, a name, a near-synonym). The player marks the five they
// think were changed and inspects: each changed word they marked counts.
// Pure, and small enough for the page: what the rules are, how a text is
// printed, the judging and the squares. Which text a day takes, and its five
// changes, is the bank's (canon/deal.js), read on the server alone — the page
// never holds the bank, lest every answer came with it.
/** @typedef {import('./types.js').Lang} Lang */

export const CUSTOMS = Object.freeze({
    /** The words a day changes. */
    wordCount: 5,
    /** The hints a day may give of a text of the bank, one at a time. */
    hints: 3,
    /** How many the day's table holds. */
    boardSize: 10
});

/** What a day takes of each tier: two jarring, two medium, one sneaky. */
export const DAY_TIERS = Object.freeze({ jarring: 2, medium: 2, sneaky: 1 });

/** A word as the rules count it: a run of letters and digits, with apostrophes and hyphens within — a French elided word (`l’été`) is one. */
export const TOKEN = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

/**
 * The words of a line.
 * @param {string} line
 */
export const tokensOf = (line) => line.match(TOKEN) ?? [];

/**
 * A key's hash, for a choosing that comes out the same every time it is made
 * from the same day (FNV-1a).
 * @param {string} key
 */
export function hashKey(key) {
    let hash = 0x811c9dc5;
    for (let at = 0; at < key.length; at++) {
        hash ^= key.charCodeAt(at);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
}

/**
 * A line of numbers from a seed: the upper half of a generator's state, one
 * after another — the upper half, for the low bits of this generator turn in
 * short cycles.
 * @param {number} seed
 */
export function steps(seed) {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state >>> 16;
    };
}

/**
 * The list in another order, worked out from a seed: the same list and the
 * same seed always give the same order.
 * @template T
 * @param {T[]} list
 * @param {number} seed
 * @returns {T[]}
 */
export function shuffled(list, seed) {
    const next = steps(seed);
    const order = list.map((_, at) => at);
    for (let at = order.length - 1; at > 0; at--) {
        const other = Math.floor((next() / 0x10000) * (at + 1));
        [order[at], order[other]] = [order[other], order[at]];
    }
    return order.map((at) => list[at]);
}

/**
 * The days from `since` to `date`, both civil dates: whole days, whatever the
 * hour they are read at.
 * @param {string} since
 * @param {string} date
 */
export function daysBetween(since, date) {
    const day = (/** @type {string} */ iso) => {
        const [y, m, d] = iso.split('-').map(Number);
        return Date.UTC(/** @type {number} */ (y), /** @type {number} */ (m) - 1, /** @type {number} */ (d));
    };
    return Math.round((day(date) - day(since)) / 86400000);
}

/**
 * The word as the text prints it, with another word's first letter taking its
 * case.
 * @param {string} word
 * @param {string} other
 */
export const fit = (word, other) => (/^\p{Lu}/u.test(word) ? other.charAt(0).toLocaleUpperCase() + other.slice(1) : other);

/**
 * A text as a day holds its changes: each change knows the place of its word,
 * `the line:the word's number in it`, which is what a mark names.
 * @typedef {{ line: number, word: string, with: string, tier: 'jarring' | 'medium' | 'sneaky', k: string }} PlacedSwap
 * @typedef {{ lines: string[], swaps: PlacedSwap[] }} DayText
 */
/** A piece of a printed line: a string where no word stands alone, or one word with the key a mark names and what stands in its place. @typedef {string | { k: string, w: string }} Piece */

/**
 * The text as the page prints it: for each line, the pieces of it — a string
 * where no word is a piece of its own, and `{ k, w }` for a word, with what
 * stands in its place. The text's own marks are kept (its unbreakable spaces,
 * its dashes, its quotes): the lines are sliced, never rebuilt.
 * `every` makes a piece of every word, so that what leaves the server does not
 * say which five were changed: before the inspection every word looks alike.
 * @param {{ lines: string[], swaps: PlacedSwap[] }} text
 * @param {{ every?: boolean }} [opts]
 * @returns {Piece[][]}
 */
export function printLines(text, { every = false } = {}) {
    const changed = new Map(text.swaps.map((one) => [one.k, one]));
    return text.lines.map((line, at) => {
        if (!line) return [];
        /** @type {Piece[]} */
        const pieces = [];
        let from = 0;
        let number = 0;
        for (const found of line.matchAll(TOKEN)) {
            const k = `${at}:${number++}`;
            const start = found.index ?? 0;
            const swap = changed.get(k);
            if (!swap && !every) continue;
            if (start > from) pieces.push(line.slice(from, start));
            pieces.push({ k, w: swap ? fit(found[0], swap.with) : found[0] });
            from = start + found[0].length;
        }
        if (from < line.length) pieces.push(line.slice(from));
        return pieces;
    });
}

/**
 * The keys a mark may name: every word of the printed text.
 * @param {Piece[][]} printed
 */
export const keysOf = (printed) => new Set(printed.flatMap((line) => line.flatMap((piece) => (typeof piece === 'object' ? [piece.k] : []))));

/** One of the five changed words as the inspection shows it. @typedef {{ k: string, word: string, with: string, found: boolean }} Fake */

/**
 * Judge five marks against the day's text: which changed words were caught,
 * which slipped past, and which marks fell on a word the text says itself.
 * Null when the marks are not five different words of the text.
 * @param {unknown} marks
 * @param {Piece[][]} printed
 * @param {PlacedSwap[]} swaps
 * @returns {{ chosen: string[], fakes: Fake[], wrong: string[] } | null}
 */
export function judgeMarks(marks, printed, swaps) {
    if (!Array.isArray(marks)) return null;
    const may = keysOf(printed);
    const chosen = [...new Set(marks.map(String))];
    if (chosen.length !== CUSTOMS.wordCount || chosen.some((k) => !may.has(k))) return null;
    return {
        // The five marks in the order they were made.
        chosen,
        // The five changed words as they stand in the text, each with what it says and what it said.
        fakes: swaps.map((one) => ({ k: one.k, word: one.word, with: one.with, found: chosen.includes(one.k) })),
        // The marks that fell on a word the text says itself.
        wrong: chosen.filter((k) => !swaps.some((one) => one.k === k))
    };
}

/**
 * How many of the five were caught.
 * @param {{ found: boolean }[]} fakes
 */
export const countFound = (fakes) => fakes.filter((one) => one.found).length;

/**
 * Five squares for a line of sharing: a green one for a changed word caught
 * and a white one for one that slipped past, in the order of the text. They
 * name nothing, so whoever reads them has not had the day spoiled.
 * @param {{ found: boolean }[]} fakes
 */
export const squaresOf = (fakes) => fakes.map((one) => (one.found ? '🟩' : '⬜')).join('');

/**
 * A century as the Romans wrote it, for a hint.
 * @param {number} century
 */
export function roman(century) {
    /** @type {[number, string][]} */
    const table = [
        [10, 'X'],
        [9, 'IX'],
        [5, 'V'],
        [4, 'IV'],
        [1, 'I']
    ];
    let left = Math.max(1, Math.min(39, Math.floor(century)));
    return table
        .map(([value, sign]) => {
            const times = Math.floor(left / value);
            left -= times * value;
            return sign.repeat(times);
        })
        .join('');
}
