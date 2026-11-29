// src/lib/pattern.js
// How the wager walks through the piece. The slider says how many words; the
// pattern says which ones. The words themselves stay in the order the piece
// wrote them — the patterns are ways of stepping through that order, so a
// small wager need not mean "the words from the opening line".

/** The patterns, in the order their buttons stand. */
export const PATTERNS = /** @type {const} */ (['order', 'every2', 'every3', 'fibonacci', 'powers']);

/** @typedef {typeof PATTERNS[number]} Pattern */

/** Is the pattern one the picker knows? @param {unknown} pattern @returns {pattern is Pattern} */
export function isPattern(pattern) {
    return PATTERNS.includes(/** @type {Pattern} */ (pattern));
}

/** Fibonacci positions, one-based: 1, 2, 3, 5, 8, 13… capped at `limit`. */
function fibonacci(/** @type {number} */ limit) {
    const picks = [];
    let a = 1;
    let b = 2;
    while (a <= limit) {
        picks.push(a);
        const next = a + b;
        a = b;
        b = next;
    }
    return picks;
}

/** Powers of two, one-based: 1, 2, 4, 8, 16… capped at `limit`. */
function powers(/** @type {number} */ limit) {
    const picks = [];
    let p = 1;
    while (p <= limit) {
        picks.push(p);
        p *= 2;
    }
    return picks;
}

/**
 * The words a pattern selects out of the piece's order: every one, every
 * second, every third, the Fibonacci positions, or the powers of two.
 * @template T
 * @param {T[]} list
 * @param {Pattern} pattern
 * @returns {T[]}
 */
export function patternPick(list, /** @type {Pattern} */ pattern) {
    if (pattern === 'every2') return list.filter((_, index) => index % 2 === 1);
    if (pattern === 'every3') return list.filter((_, index) => index % 3 === 2);
    if (pattern === 'fibonacci') return fibonacci(list.length).map((position) => list[position - 1]);
    if (pattern === 'powers') return powers(list.length).map((position) => list[position - 1]);
    return list;
}
