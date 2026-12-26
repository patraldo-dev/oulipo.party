// src/lib/oulipo/miroir-rules.js
// Pure, isomorphic rules for Miroir: a pool of ten lines that all follow one
// pattern and speak of one thing, and a poem made of six of them in the order
// a player chooses. A day holds three mirrors, from the lightest to the
// hardest: ● Six words, every line in six words; ●● First word, every line
// beginning with the day's word; ●●● No letter, no line carrying the day's
// letter. Checked entirely in code, with zero model calls: the pool Gulliver
// writes is held to the rule by the same functions that hold anything else,
// and in ●●● No letter its words are asked of the language's table of words
// when the table is at hand, for a line can keep the rule by losing its
// letters. A word is what stands between spaces and has a letter in it
// (Snowball's word: `l'amour` is one); an accented letter is its letter (é is
// E), ç is C, ñ is N; punctuation and figures are nothing; the ligatures æ
// and œ are both of theirs.
/** @typedef {import('./types.js').Lang} Lang */

/**
 * What a day asks of its pools.
 * @typedef {object} MiroirTerms
 * @property {string} first The word every line of ●● First word begins with.
 * @property {string} forbidden The letter no line of ●●● No letter carries.
 */

import { wordsOf } from './snowball-rules.js';

export const MIROIR = Object.freeze({
    /** The lines of a pool, and the lines a poem is made of. */
    pool: 10,
    poem: 6,
    /** The lines Gulliver is asked for at once: more than a pool, for some are thrown away. */
    candidates: 14,
    /** The times he is asked again when the lines that hold the rule do not make a pool. */
    attempts: 3,
    /** The words of a line in ● Six words. */
    words: 6,
    maxLineChars: 90,
    /** The other poems a player may make in a mirror after the day's, kept and counting for nothing. */
    replaysPerDay: 30,
    /** The day's poems an address may send: ten guests behind one address, each with their three. */
    anonDailyIpLimit: 30,
    /** The other poems an address may send: far above what the players behind one address make. */
    replaysPerAddress: 270
});

/** The three mirrors, from the lightest to the hardest. `name` and `rule` are keys of the page's language. */
export const MIRRORS = Object.freeze([
    Object.freeze({ id: 'count', name: 'miroir.mirror_count', rule: 'miroir.mirror_count_rule' }),
    Object.freeze({ id: 'first', name: 'miroir.mirror_first', rule: 'miroir.mirror_first_rule' }),
    Object.freeze({ id: 'lipogram', name: 'miroir.mirror_lipogram', rule: 'miroir.mirror_lipogram_rule' })
]);

/** Is this one of the three mirrors? @param {unknown} mirror */
export const isMirror = (mirror) => MIRRORS.some((one) => one.id === mirror);

/**
 * The words a day may ask every line to begin with, by language: chosen for
 * the language and never translated one by one. A day picks one.
 */
export const FIRSTS = Object.freeze({
    es: Object.freeze(['Hoy', 'Si', 'Como', 'Quizá', 'Aunque', 'Nunca']),
    en: Object.freeze(['Today', 'If', 'Like', 'Maybe', 'Although', 'Never']),
    fr: Object.freeze(['Aujourd’hui', 'Si', 'Comme', 'Peut-être', 'Bien que', 'Jamais'])
});

/**
 * The letters ●●● No letter may forbid, by language. A day picks one. Only
 * the letters the model that thinks leaves out honestly are here (measured
 * 2026-12-18, the lines that hold of fourteen in a writing): Spanish without
 * E 11 to 14, without R 11 to 13, without S 6 to 13; English without E, O or
 * T 12 to 14, without A 9 to 13; French without S 13 to 14, without T 11 to
 * 12, without A 8 to 12. Left out of the lists: A and O in Spanish, S in
 * English, E and I in French — two lines of fourteen, or thinking until its
 * room ran out. The lines in reserve (miroir-reserves.js) still hold every
 * letter first chosen, for a day may come when another is measured.
 */
export const FORBIDDEN = Object.freeze({
    es: Object.freeze(['e', 'r', 's']),
    en: Object.freeze(['e', 'o', 't', 'a']),
    fr: Object.freeze(['s', 't', 'a'])
});

/**
 * What a pool's lines all speak of, by language: one thing a day and a
 * mirror, ordinary and concrete, so that any six lines in any order make a
 * poem. Lines written to a subject need not name it.
 */
export const SUBJECTS = Object.freeze({
    es: Object.freeze([
        'la lluvia sobre la ciudad',
        'una estación de trenes al amanecer',
        'el mercado por la mañana',
        'la ventana de una casa antigua',
        'un río que baja lento',
        'la cocina por la noche',
        'el mar en calma',
        'un jardín después de la lluvia',
        'la biblioteca vacía',
        'la luna sobre los tejados',
        'una calle de tierra en el pueblo',
        'el café de la esquina',
        'la niebla en el campo',
        'un puerto de barcos pequeños',
        'la siesta de un gato',
        'el olor del pan recién hecho',
        'una fuente en una plaza',
        'el camino a la escuela',
        'una montaña vista desde lejos',
        'una habitación llena de plantas',
        'el atardecer en el malecón',
        'la primera luz del invierno',
        'un puente de piedra',
        'las estrellas desde el patio',
        'la marea baja',
        'un huerto de limoneros',
        'la música que viene de otra casa',
        'la nieve en las cumbres'
    ]),
    en: Object.freeze([
        'rain on the city',
        'a train station at dawn',
        'the market in the morning',
        'the window of an old house',
        'a slow river',
        'the kitchen at night',
        'a calm sea',
        'a garden after the rain',
        'the empty library',
        'the moon over the rooftops',
        'a dirt road in the village',
        'the café on the corner',
        'fog in the fields',
        'a harbor of small boats',
        'a cat asleep',
        'the smell of fresh bread',
        'a fountain in a square',
        'the road to school',
        'a mountain seen from afar',
        'a room full of plants',
        'sunset on the boardwalk',
        'the first light of winter',
        'a stone bridge',
        'stars from the backyard',
        'low tide',
        'a grove of lemon trees',
        'music from another house',
        'snow on the peaks'
    ]),
    fr: Object.freeze([
        'la pluie sur la ville',
        'une gare à l’aube',
        'le marché du matin',
        'la fenêtre d’une vieille maison',
        'une rivière lente',
        'la cuisine la nuit',
        'la mer calme',
        'un jardin après la pluie',
        'la bibliothèque vide',
        'la lune sur les toits',
        'un chemin de terre au village',
        'le café du coin',
        'la brume dans les champs',
        'un port de petits bateaux',
        'le sommeil d’un chat',
        'l’odeur du pain frais',
        'une fontaine sur une place',
        'la route de l’école',
        'une montagne vue de loin',
        'une pièce pleine de plantes',
        'le soir sur la digue',
        'la première lumière de l’hiver',
        'un pont de pierre',
        'les étoiles depuis le patio',
        'la marée basse',
        'un verger de citronniers',
        'la musique qui vient d’une autre maison',
        'la neige sur les sommets'
    ])
});

/** Simple deterministic 32-bit hash (FNV-1a), the twin of Vanish's. @param {string} seed */
function fnv1a(seed) {
    let h = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

/** A day counted from the first of 1970, to know its place in a run of days. @param {string} day */
const daysSince = (day) => Math.floor(Date.parse(`${day}T12:00:00Z`) / 86400000);

/** The day the shuffle was mended: a run of days that had begun by then keeps the order it was given. */
const MENDED = '2026-12-25';

/**
 * The place a day takes in a list: the list is shuffled once for every run of
 * days as long as itself, and the day takes the next place in the shuffle — so
 * every word comes once in six days and every letter once in five, in an
 * order each run draws for itself. A run whose first day would take what the
 * run before closed with trades that one with the day after it: nothing stays
 * two days. The same for a day and a language, wherever it is asked.
 * @param {number} length
 * @param {string} prefix
 * @param {string} day
 * @param {string} locale
 * @returns {number}
 */
function placeOf(length, prefix, day, locale) {
    const today = daysSince(day);
    const run = Math.floor(today / length);
    // Each run keeps the order it was given if it had begun when the shuffle was mended.
    const drawn = (/** @type {number} */ which) => seededOrder(length, `${prefix}:${locale}:${which}`, which * length <= daysSince(MENDED));
    const order = drawn(run);
    if (length > 2 && order[0] === drawn(run - 1)[length - 1]) [order[0], order[1]] = [order[1], order[0]];
    return order[((today % length) + length) % length] ?? 0;
}

/**
 * One of a day's list by its place: the day's word, or its forbidden letter.
 * @template T
 * @param {readonly T[]} list
 * @param {string} prefix
 * @param {string} day
 * @param {string} locale
 * @returns {T}
 */
const oneADay = (list, prefix, day, locale) => /** @type {T} */ (list[placeOf(list.length, prefix, day, locale)]);

/**
 * What `(day, locale)` asks of its pools: the word of ●● First word and the
 * forbidden letter of ●●● No letter, the same for everyone who plays that day
 * in that language. Zero model calls.
 * @param {string} day
 * @param {Lang} locale
 * @returns {MiroirTerms}
 */
export function miroirTerms(day, locale) {
    // A language the site does not speak reads as English, place and all.
    const lang = FIRSTS[locale] ? locale : 'en';
    return {
        first: oneADay(FIRSTS[lang], 'miroir:first', day, lang),
        forbidden: oneADay(FORBIDDEN[lang], 'miroir:letter', day, lang)
    };
}

/** How far into the day's list each mirror looks, so that the three of a day never speak of one thing. */
const SUBJECT_STEP = Object.freeze({ count: 0, first: 9, lipogram: 18 });

/**
 * What a pool's lines all speak of: one subject for `(day, locale, mirror)`.
 * The day picks a place in the list and each mirror looks a step on from it,
 * so the three mirrors of a day speak of three things. Zero model calls.
 * @param {string} day
 * @param {Lang} locale
 * @param {string} mirror
 * @returns {string}
 */
export function miroirSubject(day, locale, mirror) {
    // A language the site does not speak reads as English, place and all.
    const lang = SUBJECTS[locale] ? locale : 'en';
    const subjects = SUBJECTS[lang];
    const place = placeOf(subjects.length, 'miroir:subject', day, lang);
    return subjects[(place + (SUBJECT_STEP[/** @type {keyof typeof SUBJECT_STEP} */ (mirror)] ?? 0)) % subjects.length] ?? '';
}

/**
 * A text as its letters are read here: lowercase, one accent to its letter,
 * each ligature both of its letters (æ is AE, œ is OE), and nothing that is
 * not a letter.
 * @param {string} text
 */
export function lettersOf(text) {
    return String(text ?? '')
        .normalize('NFC')
        .replace(/[æœ]/g, (one) => (one === 'œ' ? 'oe' : 'ae'))
        .replace(/[ÆŒ]/g, (one) => (one === 'Œ' ? 'OE' : 'AE'))
        .normalize('NFD')
        .replace(/\p{M}+/gu, '')
        .toLowerCase()
        .replace(/[^a-z]/g, '');
}

/**
 * What asks the dictionary of a text: the words of it the language does not
 * know, as the table of its words tells (src/lib/words.js). Without one
 * nothing is refused over a word.
 * @typedef {(text: string) => string[]} UnknownOf
 */

/**
 * Does one line hold the rule of a mirror?
 * @param {string} line
 * @param {string} mirror
 * @param {MiroirTerms} terms
 * @param {UnknownOf | null} [unknownOf]
 * @returns {{ ok: boolean, reason: '' | 'long' | 'words' | 'first' | 'letter' | 'unknown' }}
 */
export function checkLine(line, mirror, terms, unknownOf = null) {
    const text = String(line ?? '').trim();
    if (text.length > MIROIR.maxLineChars) return { ok: false, reason: 'long' };
    if (mirror === 'count') {
        return wordsOf(text).length === MIROIR.words ? { ok: true, reason: '' } : { ok: false, reason: 'words' };
    }
    if (mirror === 'first') {
        // The day's word as it is written may be two (Bien que): the line begins with each of them.
        const wanted = String(terms.first ?? '')
            .split(/\s+/)
            .filter(Boolean)
            .map(lettersOf);
        const words = wordsOf(text);
        return wanted.length && wanted.every((one, index) => one && lettersOf(words[index]?.word ?? '') === one)
            ? { ok: true, reason: '' }
            : { ok: false, reason: 'first' };
    }
    if (mirror === 'lipogram') {
        if (lettersOf(text).includes(lettersOf(terms.forbidden))) return { ok: false, reason: 'letter' };
        // A line can keep the rule by losing its letters («Silnc dans la rang d'ouvrgs»): its words are the language's.
        return unknownOf && unknownOf(text).length ? { ok: false, reason: 'unknown' } : { ok: true, reason: '' };
    }
    return { ok: false, reason: 'words' };
}

/** Why a line was thrown away, as the functions here say it. @typedef {'' | 'long' | 'words' | 'first' | 'letter' | 'unknown' | 'again' | 'surplus'} Why */

/**
 * The lines of a candidate's answer that hold the rule: trimmed, each once
 * (two lines that differ only in case or accents are one), each beginning
 * with a capital, the first ten in the order they came. What was thrown away is said, with why — and a line
 * that holds the rule past the tenth is said too, as surplus.
 * @param {unknown} candidates
 * @param {string} mirror
 * @param {MiroirTerms} terms
 * @param {UnknownOf | null} [unknownOf]
 * @returns {{ kept: string[], dropped: { line: string, reason: Why }[] }}
 */
export function keepLines(candidates, mirror, terms, unknownOf = null) {
    /** @type {string[]} */
    const kept = [];
    /** @type {{ line: string, reason: Why }[]} */
    const dropped = [];
    const seen = new Set();
    for (const one of Array.isArray(candidates) ? candidates : []) {
        const line = String(one ?? '').replace(/\s+/g, ' ').trim();
        const verdict = line ? checkLine(line, mirror, terms, unknownOf) : { ok: false, reason: /** @type {const} */ ('words') };
        const key = lettersOf(line);
        if (!verdict.ok || seen.has(key)) {
            dropped.push({ line, reason: verdict.ok ? 'again' : verdict.reason });
            continue;
        }
        seen.add(key);
        // Judged as it came; kept as the other mirrors keep theirs, with a capital first — the first letter made upper never brings a letter in.
        const capital = line.charAt(0).toUpperCase() + line.slice(1);
        if (kept.length < MIROIR.pool) kept.push(capital);
        else dropped.push({ line, reason: 'surplus' });
    }
    return { kept, dropped };
}

/**
 * Is this a pool: ten lines, each holding the rule, no two the same?
 * @param {unknown} lines
 * @param {string} mirror
 * @param {MiroirTerms} terms
 * @param {UnknownOf | null} [unknownOf]
 * @returns {{ ok: boolean, reason: '' | 'count' | 'line' | 'again' }}
 */
export function validatePool(lines, mirror, terms, unknownOf = null) {
    if (!Array.isArray(lines) || lines.length !== MIROIR.pool) return { ok: false, reason: 'count' };
    const seen = new Set();
    for (const one of lines) {
        if (typeof one !== 'string' || !checkLine(one, mirror, terms, unknownOf).ok) return { ok: false, reason: 'line' };
        const key = lettersOf(one);
        if (seen.has(key)) return { ok: false, reason: 'again' };
        seen.add(key);
    }
    return { ok: true, reason: '' };
}

/**
 * Is this a poem: six places of the pool, each taken once, in the order chosen.
 * @param {unknown} order
 */
export function checkOrder(order) {
    if (!Array.isArray(order) || order.length !== MIROIR.poem) return false;
    const seen = new Set();
    for (const one of order) {
        if (!Number.isInteger(one) || one < 0 || one >= MIROIR.pool || seen.has(one)) return false;
        seen.add(one);
    }
    return true;
}

/**
 * A shuffled order of `count` places, the same for a seed on every page and
 * on the server: the pool is shown out of the order it was kept in. The draw
 * is taken from the upper half of the generator's state, for its low bits
 * turn in short cycles and kept the first places in front; `legacy` draws
 * as it was before, for a run that began by the mending.
 * @param {number} count
 * @param {string} seed
 * @param {boolean} [legacy]
 * @returns {number[]}
 */
export function seededOrder(count, seed, legacy = false) {
    const out = Array.from({ length: count }, (_, index) => index);
    let state = fnv1a(seed) || 1;
    for (let index = out.length - 1; index > 0; index--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const other = (legacy ? state : state >>> 16) % (index + 1);
        [out[index], out[other]] = [out[other], out[index]];
    }
    return out;
}

/**
 * The order a pool is shown in for `(day, locale, mirror)`: ten places, each
 * naming a line of the pool as it was kept. The same wherever it is asked.
 * @param {string} day
 * @param {Lang} locale
 * @param {string} mirror
 * @returns {number[]}
 */
export const shownOrder = (day, locale, mirror) => seededOrder(MIROIR.pool, `miroir:shown:${day}:${locale}:${mirror}`);

/**
 * The places of a poem as the page shows them (0 to 9, in the order the pool
 * was shown in), from the lines of the pool they name — and back.
 * @param {number[]} order
 * @param {number[]} shown
 * @returns {number[]}
 */
export const toPlaces = (order, shown) => order.map((line) => shown.indexOf(line));

/** @param {number[]} places @param {number[]} shown @returns {number[]} */
export const toLines = (places, shown) => places.map((place) => shown[place] ?? -1);

/**
 * A poem as the shared line writes it: its places in the pool, counted from
 * one, in the order chosen.
 * @param {number[]} places
 */
export const orderText = (places) => places.map((one) => one + 1).join('·');
