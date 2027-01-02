// src/lib/oulipo/basta-rules.js
// Pure, isomorphic rules for Basta: the paper game of categories, played once
// a day, in variants that stand on a second wall under the game's name. The
// classic gives one letter; in a minute the player writes one answer for each
// of five categories, all beginning with that letter. A variant keeps the
// sheet and changes the rule (no letter E, the word ends with the letter),
// the lines (the literary ones) or the clock (Relámpago). Gulliver plays the
// same sheet, and when a round closes he referees it.
//
// What code settles, with no model: the day's letter; whether an answer
// begins with it (accents folded, ligatures as both their letters, and ñ
// apart from n, as in Vanish) or ends with it; whether it holds a letter the
// variant forbids; whether a word has the five letters asked; whether the
// sheet repeats itself; and the points, which are the paper game's own.
/** @typedef {import('./types.js').Lang} Lang */

export const BASTA = Object.freeze({
    /** How long a round runs, in seconds, where the variant says no other. */
    seconds: 60,
    /** The table a round is scored against: Gulliver and the last players to close a round. */
    tableSize: 8,
    boardSize: 20,
    /**
     * A guest's rounds a day from one address, counted across every variant.
     * Twelve let two people try every variant and no more, and a table where
     * everyone shares one address — a shop's, a café's — is one address
     * (2026-12-12).
     */
    anonDailyIpLimit: 60,
    /** The most characters an answer may have. */
    maxChars: 40,
    /** The paper game's points: alone at the table, shared with one, shared with more. */
    points: Object.freeze({ alone: 10, shared: 5, crowded: 0 }),
    /** The letters of the word Literario asks for. */
    wordLength: 5,
    /**
     * Rounds a player may have had written to play again in one day, in a
     * language and a variant (2026-12-16, while few people play: the day's
     * round can be followed by others, kept and not scoring). The day's
     * longest day — far past what anyone plays, and one player's cost
     * ceiling, since a sheet of Gulliver's is written for each; the same
     * number caps a guest's address.
     */
    replaysPerDay: 30
});

/**
 * A round of Basta in a room: one letter for the whole table, which nobody is
 * told until one clock starts for everybody, and the sheets scored against
 * each other (and Gulliver's).
 */
export const BASTA_ROOM = Object.freeze({
    /** Rounds a room may play in a day. */
    roundsPerDay: 16,
    /** How long the table counts down before the letter appears. */
    countdownSeconds: 5,
    /**
     * How long before the start the letter leaves the server. Every page asks
     * for it this early and shows it at the start, so the road to each one
     * gives nobody an advantage.
     */
    leadMs: 1200,
    /** How often a page asks while its player writes: for nothing but to learn of being taken out. */
    writingPollMs: 10000,
    /** How recently a player's page must have asked after the room for them to be counted into a round that opens. */
    openSeconds: 60,
    /** How long a sheet may take to arrive once the clock has stopped. */
    graceSeconds: 10,
    /** How long the page waits for the room to answer the sending of a sheet before it lets go and tries again: a road that says nothing says no. */
    callMs: 12000,
    /** How soon the page tries again with a sheet that did not take. */
    retryMs: 1500,
    /** How often Gulliver is asked to read a sheet before it stands as unread. */
    judgeTries: 3
});

/** The five categories of the classic, in the order they stand on the sheet. `label` names the line said in each language. */
export const CATEGORIES = Object.freeze(
    [
        { id: 'name', label: 'basta.cat_name' },
        { id: 'animal', label: 'basta.cat_animal' },
        { id: 'fruit', label: 'basta.cat_fruit' },
        { id: 'place', label: 'basta.cat_place' },
        { id: 'thing', label: 'basta.cat_thing' }
    ].map((category) => Object.freeze(category))
);

/** The classic's ids, in the order they stand on the sheet. */
export const CATEGORY_IDS = Object.freeze(CATEGORIES.map((category) => category.id));

/** The most a sheet of the classic can score: every answer standing, and none of them written by anyone else. */
export const FULL_SHEET = BASTA.points.alone * CATEGORIES.length;

/** Every line a sheet of any variant can have. `label` names the line said in each language. */
export const LINES = Object.freeze(
    Object.fromEntries(
        /** @type {[string, string][]} */ ([
            ['name', 'basta.cat_name'],
            ['animal', 'basta.cat_animal'],
            ['fruit', 'basta.cat_fruit'],
            ['place', 'basta.cat_place'],
            ['thing', 'basta.cat_thing'],
            // The lines of Literario.
            ['hero', 'basta.cat_hero'],
            ['verb', 'basta.cat_verb'],
            ['five', 'basta.cat_five'],
            ['tongue', 'basta.cat_tongue'],
            ['big', 'basta.cat_big']
        ]).map(([id, label]) => [id, Object.freeze({ id, label })])
    )
);

/** The letters of the classic, by language. Those left out leave a line with nothing to answer. */
export const ALPHABETS = Object.freeze({
    en: Object.freeze('ABCDEFGHIJKLMNOPQRSTUVWYZ'.split('')),
    es: Object.freeze('ABCDEFGHIJKLMNOPQRSTUVYZ'.split('')),
    fr: Object.freeze('ABCDEFGHIJKLMNOPQRSTUVYZ'.split(''))
});

/**
 * Literario's letters. In Spanish no verb begins with K, and in French hardly
 * a word of five letters begins with Y: both stay out there.
 */
const LITERARY = Object.freeze({
    en: ALPHABETS.en,
    es: Object.freeze(ALPHABETS.es.filter((letter) => letter !== 'K')),
    fr: Object.freeze(ALPHABETS.fr.filter((letter) => letter !== 'K' && letter !== 'Y'))
});

/**
 * Al revés asks that the answer end with the letter, and few letters close
 * enough words of every line. Measured letter by letter with the model that
 * writes Gulliver's sheet (11 December 2026), and read against the language:
 * D stays out (no fruit in the singular, in the three languages), S in
 * Spanish and in English and Y in Spanish (no fruit in the singular either),
 * and L and U in English (no fruit, and no first name, to be found).
 */
const ENDING = Object.freeze({
    en: Object.freeze('AEIMNORTY'.split('')),
    es: Object.freeze('AEILNOU'.split('')),
    fr: Object.freeze('EILNOSU'.split(''))
});

/**
 * A variant of Basta. `rule` is what code asks of every answer besides its
 * line: `start`, it begins with the day's letter; `end`, it ends with it;
 * `noLetter`, it begins with the letter and holds none of the one it forbids.
 * A variant still to come has `soon`, a name, and no page.
 * @typedef {{
 *   id: string,
 *   name: string,
 *   short?: string,
 *   path?: string,
 *   soon?: true,
 *   rule?: 'start' | 'end' | 'noLetter',
 *   forbids?: string,
 *   lines?: readonly string[],
 *   seconds?: number,
 *   alphabets?: Partial<Record<Lang, readonly string[]>>
 * }} Variant
 */

/** The variants in the order they stand on the wall, the easiest first. */
export const VARIANTS = Object.freeze(
    /** @type {Variant[]} */ ([
        { id: 'classico', name: 'basta.v_classico', short: 'basta.v_classico_short', path: '/basta', rule: 'start', lines: CATEGORY_IDS },
        { id: 'relampago', name: 'basta.v_relampago', short: 'basta.v_relampago_short', path: '/basta/relampago', rule: 'start', lines: Object.freeze(['name', 'animal', 'thing']), seconds: 30 },
        { id: 'sin-e', name: 'basta.v_sin_e', short: 'basta.v_sin_e_short', path: '/basta/sin-e', rule: 'noLetter', forbids: 'e', lines: CATEGORY_IDS },
        { id: 'literario', name: 'basta.v_literario', short: 'basta.v_literario_short', path: '/basta/literario', rule: 'start', lines: Object.freeze(['hero', 'verb', 'five', 'tongue', 'big']), alphabets: LITERARY },
        { id: 'al-reves', name: 'basta.v_al_reves', short: 'basta.v_al_reves_short', path: '/basta/al-reves', rule: 'end', lines: CATEGORY_IDS, alphabets: ENDING },
        { id: 'cadena', name: 'basta.v_cadena', soon: true },
        { id: 'casa', name: 'basta.v_casa', soon: true }
    ]).map((variant) => Object.freeze(variant))
);

/** The classic. @type {Variant} */
const CLASSIC = /** @type {Variant} */ (VARIANTS.find((one) => one.id === 'classico'));

/** The variant's id as the texts name it: no hyphen. @param {string} id */
export const keyOf = (id) => id.replace(/-/g, '_');

/** The variants that are played today, in the order of the wall. */
export const LIVE_VARIANTS = Object.freeze(VARIANTS.filter((one) => !one.soon));

/**
 * The variant called `id`, or null when there is none.
 * @param {unknown} id
 * @returns {Variant | null}
 */
export function variantOf(id) {
    return typeof id === 'string' ? (VARIANTS.find((one) => one.id === id) ?? null) : null;
}

/** The variant a round asks for by id or by its address, or null: a variant still to come is named on the wall and plays nowhere. `/basta`, and no name at all, are the classic. @param {unknown} named */
export function namedVariant(named) {
    // Only nothing at all is the classic: anything else that is not a text names no variant.
    if (named === undefined || named === null || named === '') return CLASSIC;
    const one = variantOf(named) ?? VARIANTS.find((candidate) => candidate.path === named) ?? null;
    return one && !one.soon ? one : null;
}

/**
 * The lines of a variant's sheet, in their order.
 * @param {Variant} variant
 * @returns {{ id: string, label: string }[]}
 */
export function linesOf(variant) {
    return (variant.lines ?? CATEGORY_IDS).map((id) => LINES[id]);
}

/** The most a sheet of `variant` can score. @param {Variant} variant */
export const fullSheet = (variant) => BASTA.points.alone * linesOf(variant).length;

/** How long a round of `variant` runs, in seconds. @param {Variant} variant */
export const secondsOf = (variant) => variant.seconds ?? BASTA.seconds;

/** The letters a day may give in `variant`, by language. @param {Variant} variant @param {Lang} locale */
export function alphabetOf(variant, locale) {
    return variant.alphabets?.[locale] ?? ALPHABETS[locale] ?? ALPHABETS.en;
}

/** Simple deterministic 32-bit hash (FNV-1a), as Vanish's letters are drawn. @param {string} seed */
function fnv1a(seed) {
    let h = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

/** Whole days from the epoch to `day`, a date as YYYY-MM-DD. @param {string} day */
function dayNumber(day) {
    const [y, m, d] = String(day).split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/** The day the shuffle was mended: a cycle of letters that had begun by then keeps the order it was given. */
const MENDED = '2026-12-25';

/**
 * `items` in an order fixed by `seed`: every one of them, once. The draw is
 * taken from the upper half of the generator's state, for its low bits turn
 * in short cycles and kept the first letters of the alphabet to the front;
 * `legacy` draws as it was before, for a cycle that began by the mending.
 * @template T @param {readonly T[]} items @param {string} seed @param {boolean} [legacy]
 */
function shuffled(items, seed, legacy = false) {
    const out = [...items];
    let state = fnv1a(seed) || 1;
    for (let i = out.length - 1; i > 0; i--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const j = (legacy ? state : state >>> 16) % (i + 1);
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/**
 * The letter of `(day, locale)` in a variant. A language's letters come out
 * in a seeded order, once each, and then in a new order: so no letter stays
 * away for long, and the same day gives the same letter to everybody. Each
 * variant draws from an order of its own, so what was thought in one serves
 * in no other; the classic keeps the letters it has always had.
 * @param {string} day
 * @param {Lang} locale
 * @param {string} [variant]
 * @returns {string}
 */
export function dailyLetter(day, locale, variant = 'classico') {
    const one = variantOf(variant) ?? CLASSIC;
    const alphabet = alphabetOf(one, locale);
    const number = dayNumber(day);
    const cycle = Math.floor(number / alphabet.length);
    const seat = ((number % alphabet.length) + alphabet.length) % alphabet.length;
    const seed = one.id === CLASSIC.id ? `basta:${locale}:${cycle}` : `basta:${one.id}:${locale}:${cycle}`;
    // The cycle that was running when the shuffle was mended keeps its letters where they stood.
    return shuffled(alphabet, seed, cycle * alphabet.length <= dayNumber(MENDED))[seat];
}

/** A whole number from 0 to `n - 1`, as the runtime draws them. @param {number} n */
function drawnBelow(n) {
    return crypto.getRandomValues(new Uint32Array(1))[0] % n;
}

/**
 * The letter of a round in a room: one of `alphabet`, and none of `avoid`
 * while any other is left. A room does not give the day's letter, which a
 * player who already played alone may have ready, nor one it gave earlier
 * that day; Al revés has seven letters in Spanish, and a long evening comes
 * back on its own letters.
 * @param {readonly string[]} alphabet
 * @param {readonly string[]} [avoid]
 * @returns {string}
 */
export function roomLetter(alphabet, avoid = []) {
    const free = alphabet.filter((letter) => !avoid.includes(letter));
    const pool = free.length > 0 ? free : [...alphabet];
    return pool[drawnBelow(pool.length)] ?? '';
}

/**
 * The letter a variant forbids in a round of `letter`, or '' when it forbids
 * none. Sin E forbids E, and A when the round's letter is E.
 * @param {string} variant
 * @param {string} letter
 * @returns {string}
 */
export function forbiddenFor(variant, letter) {
    const one = variantOf(variant);
    if (one?.rule !== 'noLetter' || !one.forbids) return '';
    return String(letter ?? '').toLowerCase() === one.forbids ? 'a' : one.forbids;
}

/**
 * The letter of a round played again: drawn for that player and that round
 * of the day, from the variant's own letters, never the day's own and never
 * one this player already had that day. The same seed gives the same letter,
 * so a round left open is found again with its letter.
 * @param {string} day
 * @param {Lang} locale
 * @param {string} seedKey What makes it this player's and this round's
 * @param {string[]} [used] The letters this player already had that day, the day's among them
 * @param {string} [variant]
 * @returns {string}
 */
export function replayLetter(day, locale, seedKey, used = [], variant = 'classico') {
    const one = variantOf(variant) ?? CLASSIC;
    const order = shuffled(alphabetOf(one, locale), `basta:${one.id}:${locale}:${day}:${seedKey}`);
    return order.find((letter) => !used.includes(letter)) ?? order[0];
}

/**
 * The letter a variant forbids on `(day, locale)`, or '' when it forbids
 * none. Sin E forbids E, and A on the day its own letter is E.
 * @param {string} day
 * @param {Lang} locale
 * @param {string} [variant]
 * @returns {string}
 */
export function forbiddenLetter(day, locale, variant = 'classico') {
    const one = variantOf(variant);
    if (one?.rule !== 'noLetter' || !one.forbids) return '';
    return forbiddenFor(variant, dailyLetter(day, locale, one.id));
}

/**
 * The letters a word may be said to begin with: its first character after
 * composing, lowercased; accented forms count as their base letter, the
 * ligatures æ and œ as both of theirs, and ñ as itself and never as n.
 * @param {unknown} word
 * @returns {string[]}
 */
export function firstLetters(word) {
    const first = Array.from(String(word ?? '').normalize('NFC').trim())[0];
    if (!first) return [];
    const lower = first.toLowerCase();
    if (lower === 'ñ') return ['ñ'];
    if (lower === 'æ') return ['a', 'e'];
    if (lower === 'œ') return ['o', 'e'];
    return [lower.normalize('NFD').replace(/\p{M}/gu, '')];
}

/**
 * Whether `word` begins with `letter`, by the rule of `firstLetters`. The
 * letter asked for is folded the same way, so an accented one may be asked.
 * @param {unknown} word
 * @param {string} letter
 * @returns {boolean}
 */
export function startsWithLetter(word, letter) {
    const asked = String(letter ?? '').normalize('NFC').trim().toLowerCase();
    if (!asked) return false;
    const want = asked === 'ñ' ? 'ñ' : (firstLetters(asked)[0] ?? '');
    return want.length > 0 && firstLetters(word).includes(want);
}

/**
 * One letter as the rules compare letters: composed, lowercased, its accent
 * taken, and ñ kept apart from n. '' for what is not one letter.
 * @param {string} letter
 * @returns {string}
 */
function plainLetter(letter) {
    const one = firstLetters(letter);
    return one.length === 1 && /^\p{L}$/u.test(one[0] ?? '') ? (one[0] ?? '') : '';
}

/**
 * The letters of a word one by one, as the rules compare them: accents
 * folded, a ligature as both of its letters, and nothing that is not a letter.
 * @param {unknown} word
 * @returns {string[]}
 */
function lettersOf(word) {
    return Array.from(String(word ?? '').normalize('NFC'))
        .flatMap(firstLetters)
        .filter((one) => /^\p{L}$/u.test(one));
}

/** Whether `word` holds `letter` anywhere, accents folded. @param {unknown} word @param {string} letter */
export const containsLetter = (word, letter) => lettersOf(word).includes(plainLetter(letter));

/** Whether the last letter of `word` is `letter`, accents folded. @param {unknown} word @param {string} letter */
export const endsWithLetter = (word, letter) => {
    const all = lettersOf(word);
    return all.length > 0 && all[all.length - 1] === plainLetter(letter);
};

/** How many letters `word` has, a ligature counting for two. @param {unknown} word */
export const letterCount = (word) => lettersOf(word).length;

/**
 * An answer as it is kept: what is typed, with nothing but letters, digits,
 * apostrophes and spaces, and within the length allowed.
 * @param {unknown} value
 * @returns {string}
 */
export function cleanAnswer(value) {
    return String(value ?? '')
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}'’\- ]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, BASTA.maxChars)
        .trim();
}

/**
 * What two answers must share to be the same word: case and accents folded,
 * spaces and marks set right, and a simple plural taken as its singular.
 * @param {unknown} word
 * @returns {string}
 */
export function wordKey(word) {
    const lower = cleanAnswer(word)
        .normalize('NFC')
        .toLowerCase();
    // The tilde is a letter of its own — año is not ano, as the rule of the first letter already knows —
    // and the ligatures of print are two letters: cœur is coeur. The eñe is set aside while the accents go.
    const kept = lower.replace(/ñ/g, '\u0001').replace(/œ/g, 'oe').replace(/æ/g, 'ae');
    // A word whose last letter is stressed keeps its s: parís is no plural of pari.
    const stressed = /[áéíóúàèìòùâêîôûäëïöü]s$/u.test(kept);
    const base = kept
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .replace(/['’\- ]+/g, ' ')
        .replace(/\u0001/g, 'ñ')
        .trim();
    return base.length > 4 && base.endsWith('s') && !stressed ? base.slice(0, -1) : base;
}

/**
 * A line of a sheet as code reads it, before Gulliver sees it. `fault` says
 * what the code settled: nothing, a blank, the wrong first letter or the
 * wrong last one, a forbidden letter held, not the letters asked for, or a
 * repeat of an earlier answer of the sheet.
 * @typedef {{ id: string, word: string, key: string, fault: '' | 'blank' | 'not_letter' | 'not_end' | 'forbidden' | 'not_five' | 'repeated' }} SheetLine
 */

/**
 * A line once the round is closed.
 * @typedef {SheetLine & { valid: boolean, why: string, others: number, points: number }} ScoredLine
 */

/**
 * Read a sheet as the code can, before Gulliver sees it: each answer cleaned,
 * and marked where the code can tell it does not follow the variant's rule.
 * @param {Record<string, unknown> | null | undefined} answers
 * @param {string} letter
 * @param {string} [variant]
 * @param {string} [forbidden] The letter the variant forbids that day, if any
 * @returns {SheetLine[]}
 */
export function checkSheet(answers, letter, variant = 'classico', forbidden = '') {
    const one = variantOf(variant) ?? CLASSIC;
    const seen = new Set();
    return linesOf(one).map(({ id }) => {
        const word = cleanAnswer(answers?.[id]);
        const key = wordKey(word);
        /** @type {SheetLine['fault']} */
        let fault = '';
        if (!word) fault = 'blank';
        else if (one.rule === 'end' && !endsWithLetter(word, letter)) fault = 'not_end';
        else if (one.rule !== 'end' && !startsWithLetter(word, letter)) fault = 'not_letter';
        else if (forbidden && containsLetter(word, forbidden)) fault = 'forbidden';
        else if (id === 'five' && letterCount(word) !== BASTA.wordLength) fault = 'not_five';
        else if (seen.has(key)) fault = 'repeated';
        else seen.add(key);
        return { id, word, key, fault };
    });
}

/** The points for an answer that Gulliver let pass, by how many others at the table wrote it. @param {number} others */
export const pointsFor = (others) => (others <= 0 ? BASTA.points.alone : others === 1 ? BASTA.points.shared : BASTA.points.crowded);

/**
 * Score a closed sheet. `verdicts` says, by the answer's key, whether Gulliver
 * let it pass and, when not, why; `table` holds for each category the keys
 * written by the others at the table, Gulliver among them.
 * @param {SheetLine[]} rows
 * @param {{ [key: string]: { ok: boolean, why?: string } }} verdicts
 * @param {{ [category: string]: readonly string[] }} table
 * @returns {ScoredLine[]}
 */
export function scoreSheet(rows, verdicts, table) {
    return rows.map((row) => {
        const verdict = row.fault === '' ? verdicts[row.key] : undefined;
        const valid = row.fault === '' && verdict?.ok === true;
        const others = valid ? (table[row.id] ?? []).filter((key) => key === row.key).length : 0;
        return {
            ...row,
            valid,
            why: valid ? '' : String(verdict?.why ?? ''),
            others,
            points: valid ? pointsFor(others) : BASTA.points.crowded
        };
    });
}

/** The points of a scored sheet. @param {{ points: number }[]} rows */
export const totalOf = (rows) => rows.reduce((sum, row) => sum + Number(row.points || 0), 0);
