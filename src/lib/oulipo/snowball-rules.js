// src/lib/oulipo/snowball-rules.js
// Pure, isomorphic rules for Snowball: a daily snowball in three forms. Every
// line grows by exactly one over the line before, starting from one — in
// ● Palabras by a word, in ●● Letras by a letter (in as many words as the
// writer likes), in ●●● Una palabra by a letter, in one word of the language.
// A day holds one ball in each form: it earns its medals at 5, 7 and 10 lines,
// and may roll on to fourteen. Checked entirely in code, with zero model
// calls. A word is what stands between spaces and has a letter in it; only
// letters are letters, so punctuation and figures are nothing; an accented
// letter is its letter (é is E), ç is C, ñ is N, and the ligatures æ and œ
// are both of theirs. A blank line is no line, and a title would be the first
// line. In ●●● Una palabra the word is asked of the language's table of words
// (src/lib/words.js) — the same table on the page and on the server.
/** @typedef {import('./types.js').Lang} Lang */
/** @typedef {import('../words.js').WordTable} WordTable */

import { unknownWords, wordKnown } from '../words.js';
import { sparkOf } from './vanish-rules.js';

export const SNOWBALL = Object.freeze({
    /** The lines a ball must reach clean for its medals, the small ball first. */
    medals: Object.freeze([5, 7, 10]),
    /** The ball may roll on past its last medal, to here. */
    mostLines: 14,
    maxChars: 1500,
    /** The balls a player may roll again in a form after the day's, kept and scoring nothing. */
    replaysPerDay: 30,
    /** The day's balls an address may send: ten guests behind one address, each with their three. */
    anonDailyIpLimit: 30,
    /** The balls rolled again an address may send: far above what the players behind one address write. */
    replaysPerAddress: 270,
    boardSize: 20
});

/** The three forms, from the lightest to the hardest. `name` and `rule` are keys of the page's language. */
export const FORMS = Object.freeze([
    Object.freeze({ id: 'words', name: 'snowball.form_words', rule: 'snowball.form_words_rule' }),
    Object.freeze({ id: 'letters', name: 'snowball.form_letters', rule: 'snowball.form_letters_rule' }),
    Object.freeze({ id: 'single', name: 'snowball.form_single', rule: 'snowball.form_single_rule' })
]);

/**
 * One line of a snowball as it was counted.
 * @typedef {object} SnowballLine
 * @property {number} n Which line it is, counting from 1: blank lines are not counted.
 * @property {number} words
 * @property {number} letters
 * @property {boolean} ok It holds exactly what its number asks — and in ●●● Una palabra, in one word the language knows.
 * @property {boolean} unknown In ●●● Una palabra: one word, which the language's table does not know.
 * @property {number} start Where the line begins in the text, at its first character that is not a space.
 * @property {number} end Where the line ends.
 */

/**
 * What a text is as a snowball of one form.
 * @typedef {object} SnowballCheck
 * @property {string} form
 * @property {SnowballLine[]} lines
 * @property {SnowballLine[]} slips The lines from the first that broke the rule on.
 * @property {string[]} strange In ● Palabras and ●● Letras, when a table was given: the words the language does not know. A hint, never a refusal; and never the word a page is still writing.
 * @property {number} lineCount
 * @property {number} wordCount
 * @property {number} letterCount
 * @property {number} reached How far the ball rolled: the lines in a row, from the first, that keep the rule.
 * @property {number} medals The medals that far: 0, 1, 2 or 3.
 * @property {boolean} clean No line broke the rule.
 * @property {boolean} tooShort The ball did not reach its first medal.
 * @property {boolean} tooLong
 * @property {boolean} empty No line at all.
 * @property {boolean} unchecked In ●●● Una palabra, no table was given: the words were not asked of the language.
 * @property {boolean} ready Clean, as far as its first medal, and not too long: what may be sent.
 */

/** A letter with whatever is written over it in the same cluster, so that a decomposed é is one letter. */
const CLUSTER = /\p{L}\p{M}*/gu;
/** What is not a space. */
const TOKEN = /\S+/gu;
const A_LETTER = /\p{L}/u;
/** What writes nothing: zero-width characters, a soft hyphen, a byte-order mark. */
const NOTHING = /\p{Cf}/gu;
/** The end of a line, as any keyboard, any paste or any other system writes it. */
const BREAK = /\r\n|\n|\r|\u2028|\u2029/g;
/** The ligatures, worth both of their letters. */
const TWO = new Set(['æ', 'œ', 'Æ', 'Œ']);

/** Is this one of the three forms? @param {unknown} form */
export const isForm = (form) => FORMS.some((one) => one.id === form);

/**
 * The medals a ball earns by its `reached`-th line.
 * @param {number} reached
 * @returns {number}
 */
export function medalsOf(reached) {
    let medals = 0;
    for (const lines of SNOWBALL.medals) if (reached >= lines) medals++;
    return medals;
}

/**
 * A text as it is counted: one accent to a letter, and nothing zero-width.
 * @param {string} text
 */
const counted = (text) => text.normalize('NFC').replace(NOTHING, '');

/**
 * How many letters a cluster of text holds: one, and two for a ligature.
 * @param {string} cluster
 */
function lettersOf(cluster) {
    return TWO.has(cluster.normalize('NFC')) ? 2 : 1;
}

/**
 * The letters of a text: each is one, whatever is written over it, and the
 * ligatures are both of theirs. Punctuation and figures are nothing.
 * @param {string} text
 */
export function countLetters(text) {
    let letters = 0;
    for (const found of counted(String(text ?? '')).matchAll(CLUSTER)) letters += lettersOf(found[0]);
    return letters;
}

/**
 * The words of a text: what stands between spaces and has a letter in it. A
 * sign on its own is no word, and `l'amour` is one word.
 * @param {string} text
 * @returns {{ word: string, start: number }[]}
 */
export function wordsOf(text) {
    /** @type {{ word: string, start: number }[]} */
    const out = [];
    for (const found of counted(String(text ?? '')).matchAll(TOKEN)) {
        if (A_LETTER.test(found[0])) out.push({ word: found[0], start: found.index ?? 0 });
    }
    return out;
}

/**
 * The optional spark of one form on `(day, locale)`: one of the lines Vanish
 * is lit by, picked by the day and the form — a subject to roll the ball on.
 * Zero AI calls.
 * @param {string} day @param {Lang} locale @param {string} form
 * @returns {string}
 */
export const snowballSpark = (day, locale, form) => sparkOf(`snowball:spark:${day}:${form}`, locale);

/**
 * Count a text as a snowball of `form`. In ●●● Una palabra the word of each
 * line is asked of the language's table when one is given, and never refused
 * without one: the server has a table of its own. Offsets are those of the
 * text as it was given, so a tap on a slip can carry the cursor straight to
 * its line. A page still being written in (`writing`) is not told of its last
 * word in the hint.
 * @param {string} text
 * @param {string} form
 * @param {WordTable | null} [table]
 * @param {{ writing?: boolean }} [how]
 * @returns {SnowballCheck}
 */
export function checkSnowball(text, form, table = null, { writing = false } = {}) {
    const raw = String(text ?? '');
    const known = isForm(form) ? /** @type {string} */ (form) : FORMS[0].id;
    /** @type {SnowballLine[]} */
    const lines = [];
    let n = 0;
    let start = 0;
    let wordCount = 0;
    let letterCount = 0;
    let rest = raw;
    for (;;) {
        BREAK.lastIndex = 0;
        const cut = BREAK.exec(rest);
        const piece = cut ? rest.slice(0, cut.index) : rest;
        const trimmed = piece.trim();
        const words = wordsOf(trimmed);
        const letters = countLetters(trimmed);
        // What a line is held to: its words in ● Palabras, its letters in the other two.
        const holds = known === 'words' ? words.length : letters;
        if (holds > 0) {
            n++;
            const one = known === 'single' && words.length === 1;
            // The word as it reads, without the marks that hug it: «chat», (año), chat.
            const bare = words[0].word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
            const unknown = one && table !== null && !wordKnown(table, bare);
            const ok = holds === n && (known !== 'single' || (one && !unknown));
            const from = start + piece.indexOf(trimmed);
            lines.push({ n, words: words.length, letters, ok, unknown, start: from, end: from + trimmed.length });
        }
        wordCount += words.length;
        letterCount += letters;
        if (!cut) break;
        start += piece.length + cut[0].length;
        rest = rest.slice(cut.index + cut[0].length);
    }
    /** @type {SnowballLine[]} */
    const slips = [];
    for (const line of lines) if (!line.ok) slips.push(line);
    const firstBroken = lines.findIndex((one) => !one.ok);
    const reached = firstBroken < 0 ? lines.length : firstBroken;
    const clean = slips.length === 0;
    const tooLong = lines.length > SNOWBALL.mostLines || raw.trim().length > SNOWBALL.maxChars;
    const unchecked = known === 'single' && table === null;
    return {
        form: known,
        lines,
        slips,
        // A hint for the two forms that take any words: never a refusal, and never a word not finished.
        strange: known !== 'single' && table !== null ? unknownWords(table, raw, { writing }) : [],
        lineCount: lines.length,
        wordCount,
        letterCount,
        reached,
        medals: medalsOf(reached),
        clean,
        tooShort: reached < SNOWBALL.medals[0],
        tooLong,
        empty: lines.length === 0,
        unchecked,
        ready: clean && reached >= SNOWBALL.medals[0] && !tooLong
    };
}
