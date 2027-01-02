// src/lib/oulipo/ruleta-rules.js
// Pure, isomorphic rules for Ruleta: a phrase Gulliver wrote under one secret
// restriction, shown with its letters hidden. A player has eight turns; each
// turn the wheel gives a restriction on the letter they may ask for, and every
// place that letter has in the phrase comes to light. Naming the secret
// restriction is the top prize — gold with five turns or more to spare, silver
// after — and saying the phrase is the bronze. A letter is a letter whatever is
// written over it (é is E, ç is C, ñ is N), as everywhere on the site.
//
// The secrets are of six kinds, each with a parameter where it has one, so
// that they are not learned in days:
//   tautogram  every word begins with one letter
//   acrostic   the first letters of the words spell a word
//   onevowel   one vowel, and no other, in the whole phrase
//   carries    every word carries one letter
//   vowelstart every word begins with a vowel
//   without    one letter is in no word
// They stand in that order from the strongest to the weakest: a phrase may
// well keep a weaker one too (every word of a tautogram carries its letter),
// and then only the secret is the answer. A phrase that keeps a stronger one
// than its secret is refused, so that the secret is never a lesser truth.
/** @typedef {import('./types.js').Lang} Lang */

import { lettersOf } from './miroir-rules.js';
import { wordsOf } from './snowball-rules.js';

export const RULETA = Object.freeze({
    /** The turns a round holds. */
    turns: 8,
    /** The turns that name the secret with this many to spare earn the gold. */
    goldLeft: 5,
    /** The rounds a player may play again after the day's, kept and scoring nothing. */
    replaysPerDay: 9,
    /** The day's rounds an address may keep: ten guests behind one address, each with three. */
    anonDailyIpLimit: 30,
    /** The rounds played again an address may keep: far above what the players behind one address play. */
    replaysPerAddress: 270,
    boardSize: 20,
    /** The fewest and the most words a phrase holds. */
    words: Object.freeze([6, 10]),
    /** The fewest and the most letters a phrase holds. */
    letters: Object.freeze([24, 60]),
    /** The most letters a word of a phrase holds. */
    wordLetters: 12,
    /** How many times Gulliver is asked for a phrase before the reserve is read. */
    attempts: 3
});

/** The kinds of secret, from the strongest to the weakest. `name`, `hint` and `note` are keys of the page's language. */
export const KINDS = Object.freeze([
    Object.freeze({ id: 'tautogram', name: 'ruleta.kind_tautogram', param: 'letter', note: 'ruleta.note_tautogram', hint: 'ruleta.hint_tautogram' }),
    Object.freeze({ id: 'acrostic', name: 'ruleta.kind_acrostic', param: 'word', note: 'ruleta.note_acrostic', hint: 'ruleta.hint_acrostic' }),
    Object.freeze({ id: 'onevowel', name: 'ruleta.kind_onevowel', param: 'vowel', note: 'ruleta.note_onevowel', hint: 'ruleta.hint_onevowel' }),
    Object.freeze({ id: 'carries', name: 'ruleta.kind_carries', param: 'letter', note: 'ruleta.note_carries', hint: 'ruleta.hint_carries' }),
    Object.freeze({ id: 'vowelstart', name: 'ruleta.kind_vowelstart', param: '', note: 'ruleta.note_vowelstart', hint: 'ruleta.hint_vowelstart' }),
    Object.freeze({ id: 'without', name: 'ruleta.kind_without', param: 'letter', note: 'ruleta.note_without', hint: 'ruleta.hint_without' })
]);

/** The kinds the quick model cannot write honestly (measured at Miroir, 2026-12-18: told to leave a letter out it keeps the rule with nonsense): they are written by the model that thinks. */
export const HARD_KINDS = Object.freeze(['onevowel', 'without']);

/** The vowels, as the wheel and the secrets count them. */
export const VOWELS = Object.freeze(['a', 'e', 'i', 'o', 'u']);

/**
 * The letters a secret may be drawn with, by language and kind: those the
 * phrases of the language lean on, so that a letter missing or carried
 * everywhere is something a player can notice — and those a phrase can be
 * made of. A secret is drawn for Gulliver to write under before a player
 * reads it, and the quick model writes nothing under most consonants
 * carried everywhere: on production's first day (2026-12-20) it was asked
 * three times in Spanish for a phrase whose every word carries an S, and
 * three times in French for one whose every word begins with an I, and
 * nothing came. So a letter carried everywhere is a vowel, and a letter
 * every word begins with is one the small words of the language begin with
 * too. A letter left out stays as it was: that kind the model that thinks
 * writes. What the days keep is told by their `reserved` flag.
 */
export const LETTERS = Object.freeze({
    es: Object.freeze({
        without: Object.freeze(['e', 'a', 'o', 's', 'r', 'n', 'i', 'l', 'd', 't', 'c', 'u']),
        carries: Object.freeze(['a', 'e', 'o']),
        tautogram: Object.freeze(['a', 'c', 'd', 'e', 'l', 'm', 'n', 'p', 's', 't', 'v'])
    }),
    en: Object.freeze({
        without: Object.freeze(['e', 'a', 'o', 'i', 'r', 's', 't', 'n', 'h', 'l', 'd', 'u']),
        carries: Object.freeze(['a', 'e', 'o']),
        tautogram: Object.freeze(['a', 'b', 'c', 'd', 'f', 'h', 'i', 'l', 'm', 'p', 's', 't', 'w'])
    }),
    fr: Object.freeze({
        without: Object.freeze(['e', 'a', 's', 'i', 'n', 't', 'r', 'u', 'l', 'o', 'd', 'c']),
        carries: Object.freeze(['a', 'e', 'o']),
        tautogram: Object.freeze(['a', 'c', 'd', 'e', 'l', 'm', 'n', 'p', 's', 't', 'v'])
    })
});

/**
 * The vowels a phrase of one vowel may be drawn with, by language: the
 * others have too few words of their own to make a phrase of, and none has
 * a phrase of U.
 */
export const ONE_VOWELS = Object.freeze({
    es: Object.freeze(['a', 'e']),
    en: Object.freeze(['a', 'e', 'o']),
    fr: Object.freeze(['a', 'e'])
});

/**
 * The words an acrostic may spell, by language: each as long as the phrase
 * has words, so every one has from six to ten letters.
 */
export const ACROSTICS = Object.freeze({
    es: Object.freeze(['OULIPO', 'SECRETO', 'PALABRA', 'FUTURO', 'VENTANA', 'HISTORIA', 'SORPRESA', 'AVENTURA', 'TRAVESIA', 'MARAVILLA', 'BIBLIOTECA']),
    en: Object.freeze(['OULIPO', 'SECRET', 'PHRASE', 'LETTER', 'MIRROR', 'TOMORROW', 'SENTENCE', 'SYLLABLE', 'SURPRISE', 'ADVENTURE', 'RESTRAINT', 'CONSTRAINT']),
    fr: Object.freeze(['OULIPO', 'SECRET', 'PHRASE', 'LETTRE', 'MIROIR', 'DEMAIN', 'AVENTURE', 'HISTOIRE', 'SURPRISE', 'TOUJOURS', 'CONTRAINTE'])
});

/** Is this one of the kinds? @param {unknown} kind */
export const isKind = (kind) => KINDS.some((one) => one.id === kind);

/** @param {string} kind */
export const kindOf = (kind) => KINDS.find((one) => one.id === kind) ?? KINDS[KINDS.length - 1];

/** How strong a kind is: the less the stronger. @param {string} kind */
export const strengthOf = (kind) => KINDS.findIndex((one) => one.id === kind);

/** The language as the rules know it: any other is English. @param {string} locale */
const tongue = (locale) => /** @type {keyof typeof LETTERS} */ (locale in LETTERS ? locale : 'en');

/**
 * The parameter a kind may be drawn with, in a language.
 * @param {string} kind
 * @param {string} locale
 * @returns {readonly string[]}
 */
export function parametersOf(kind, locale) {
    const lang = tongue(locale);
    if (kind === 'onevowel') return ONE_VOWELS[lang];
    if (kind === 'acrostic') return ACROSTICS[lang];
    // A kind with no parameter has the empty one, and no other.
    if (kind === 'vowelstart') return [''];
    const list = LETTERS[lang][/** @type {'carries' | 'tautogram' | 'without'} */ (kind)];
    return list ?? [];
}

/**
 * Is this a parameter the kind takes? A letter is one of the kind's letters,
 * a vowel one of the language's, a word one of its acrostics (whatever
 * its case or its accents), and the kind with no parameter the empty one.
 * @param {string} kind
 * @param {string} param
 * @param {string} locale
 */
export function isParam(kind, param, locale) {
    if (kind === 'acrostic') return parametersOf('acrostic', locale).some((one) => lettersOf(one) === lettersOf(param));
    if (kind === 'vowelstart') return String(param ?? '') === '';
    return parametersOf(kind, locale).includes(String(param ?? '').toLowerCase());
}

/** The day's round is the first; another is told by its number, from 2. */
export const DAYS_OWN = 1;

/**
 * The numbers a room's phrases are kept under in `ruleta_days` (Ruleta in a
 * room, ruleta-room-rules.js): never the day's own nor a replay's, so that a
 * room never plays a phrase a player may have read in the daily.
 */
// Nine thousand nine hundred phrases a day for the rooms of a language: written one at a time, as rounds ask for them.
export const ROOM_POOL = Object.freeze([100, 9999]);

/**
 * Whether `no` names a phrase of the day at all: the day's own, a replay's,
 * or one a room may play.
 * @param {unknown} no
 */
export const isDayNumber = (no) => {
    const number = Number(no);
    return Number.isInteger(number) && ((number >= DAYS_OWN && number <= RULETA.replaysPerDay + 1) || (number >= ROOM_POOL[0] && number <= ROOM_POOL[1]));
};

/**
 * A seed as a number of thirty-two bits, well mixed in every bit: FNV-1a
 * and the final stir of MurmurHash3, so that seeds which differ in one
 * character fall all over the range.
 * @param {string} seed
 */
function hash(seed) {
    let h = 0x811c9dc5;
    for (const ch of String(seed)) {
        h ^= ch.codePointAt(0) ?? 0;
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
}

/** One of `count`, drawn by a seed: the same wherever it is asked. @param {number} count @param {string} seed */
const draw = (count, seed) => hash(seed) % Math.max(1, count);

/**
 * The secret of a round on `(day, locale)`: the day's own by 1, and another
 * by its number. The same wherever it is asked. A round played again draws
 * from the kinds the quick model writes: whoever asks for one by day should
 * not wait for the model that thinks.
 * @param {string} day
 * @param {Lang} locale
 * @param {number} [no]
 * @returns {{ kind: string, param: string }}
 */
export function ruletaSecret(day, locale, no = DAYS_OWN) {
    const lang = tongue(locale);
    const pool = no > DAYS_OWN ? KINDS.filter((one) => !HARD_KINDS.includes(one.id)) : KINDS;
    const kind = pool[draw(pool.length, `ruleta:kind:${day}:${lang}:${no}`)];
    const list = parametersOf(kind.id, lang);
    return { kind: kind.id, param: list.length ? list[draw(list.length, `ruleta:param:${day}:${lang}:${no}`)] : '' };
}

/**
 * The words of a phrase as the rules read them: what stands between spaces
 * and has a letter in it, a final full stop left out. Empty for anything else.
 * @param {unknown} phrase
 * @returns {string[]}
 */
export function phraseWords(phrase) {
    return wordsOf(String(phrase ?? '').trim().replace(/[.!?]+$/u, '')).map((one) => one.word);
}

/** The letters of one word, or of a whole phrase. @param {string} text */
export const folded = (text) => lettersOf(text);

/**
 * What a phrase shows so far, read at a glance where a rule is named: the
 * first letter of each word as it stands on the tiles — '' where it is still
 * hidden — and every letter come to light, each once, in the order of the
 * alphabet. The page hands the phrase as its tiles hold it: a letter not yet
 * asked for is a line, and a mark (an apostrophe, a hyphen, the final stop)
 * stands as it is. Nothing is here that the tiles do not show; it is only
 * nearer to the lists, which on a telephone stand a screen below them.
 * @param {string[]} words
 * @returns {{ initials: string[], letters: string[] }}
 */
export function readPhrase(words) {
    const initials = [];
    const letters = new Set();
    for (const word of words) {
        const chars = [...String(word ?? '')];
        // A leading mark (an apostrophe a word may open with) is no initial.
        let at = 0;
        while (at < chars.length && chars[at] !== '_' && !/\p{L}/u.test(chars[at])) at += 1;
        const first = chars[at] ?? '';
        initials.push(first === '_' ? '' : folded(first));
        for (const ch of chars) {
            if (ch !== '_' && /\p{L}/u.test(ch)) letters.add(folded(ch));
        }
    }
    return { initials, letters: [...letters].sort() };
}

/**
 * Does a phrase, as its words, keep a secret?
 * @param {string[]} words
 * @param {string} kind
 * @param {string} param
 * @returns {boolean}
 */
export function holdsRule(words, kind, param) {
    if (words.length === 0) return false;
    const each = words.map(lettersOf);
    if (each.some((one) => one.length === 0)) return false;
    const all = each.join('');
    const first = each.map((one) => one[0]);
    switch (kind) {
        case 'tautogram':
            return isLetter(param) && first.every((one) => one === param);
        case 'acrostic':
            return first.join('') === lettersOf(param) && lettersOf(param).length > 0;
        case 'onevowel':
            return VOWELS.includes(param) && [...new Set(all.match(/[aeiou]/g) ?? [])].join('') === param;
        case 'carries':
            return isLetter(param) && each.every((one) => one.includes(param));
        case 'vowelstart':
            return first.every((one) => VOWELS.includes(one));
        case 'without':
            return isLetter(param) && !all.includes(param);
        default:
            return false;
    }
}

/**
 * Every other secret of the language's lists that the phrase also keeps, the
 * stronger before the weaker: none but the secret itself may be stronger than
 * it, or as strong.
 * @param {string[]} words
 * @param {string} kind
 * @param {string} param
 * @param {string} locale
 * @returns {{ kind: string, param: string }[]}
 */
export function alsoKeeps(words, kind, param, locale) {
    /** @type {{ kind: string, param: string }[]} */
    const kept = [];
    for (const one of KINDS) {
        for (const other of parametersOf(one.id, locale)) {
            if (one.id === kind && other === param) continue;
            if (one.id === kind && lettersOf(other) === lettersOf(param)) continue;
            if (holdsRule(words, one.id, other)) kept.push({ kind: one.id, param: other });
        }
    }
    return kept.sort((a, b) => strengthOf(a.kind) - strengthOf(b.kind));
}

/**
 * A mark a turn leaves on the round's trail: a letter asked for, the hint
 * taken, or a naming — of the phrase, or of a secret with its kind and its
 * parameter. A naming of the last chance says so (`last`): it cost no turn.
 * @typedef {{ type: 'letter' | 'hint' | 'guess' | 'lose', letter?: string, found?: boolean, refunded?: boolean, right?: boolean, weaker?: boolean, phrase?: boolean, kind?: string, param?: string, last?: boolean }} Mark
 */

/**
 * What a phrase is as a Ruleta phrase under its secret.
 * @typedef {object} PhraseCheck
 * @property {boolean} ok It may be the day's phrase.
 * @property {'' | 'empty' | 'words' | 'letters' | 'long_word' | 'marks' | 'unknown' | 'rule' | 'shadowed'} reason Why it may not.
 * @property {string[]} words The words as the rules read them.
 * @property {number} letterCount
 * @property {string[]} strange The words the language does not know.
 * @property {{ kind: string, param: string }[]} stronger The secrets stronger than this one that the phrase also keeps.
 */

/**
 * May this phrase be the day's? From six to ten words and from twenty-four
 * to sixty letters, no word over twelve; nothing in it but letters, the
 * apostrophe of l'amour and the hyphen of là-bas, and a final stop; every word
 * one the language knows, when its table is given; it keeps the secret; and
 * it keeps no secret as strong or stronger — so that the secret is never a
 * lesser truth of the phrase.
 * @param {unknown} phrase
 * @param {string} kind
 * @param {string} param
 * @param {string} locale
 * @param {((text: string) => string[]) | null} [unknownOf] The language's table of words, to refuse a word that is not the language's.
 * @returns {PhraseCheck}
 */
export function checkPhrase(phrase, kind, param, locale, unknownOf = null) {
    // As it is read: one space between words, a final stop left out, and a comma, a semicolon or a colon left out too — a breath is no letter, and nothing of it shows on the tiles.
    const text = String(phrase ?? '').trim().replace(/[.!?]+$/u, '').replace(/[,;:]+/gu, ' ').replace(/\s+/gu, ' ').trim();
    const fail = (/** @type {PhraseCheck['reason']} */ reason, /** @type {[strange?: string[], stronger?: { kind: string, param: string }[]]} */ [strange = [], stronger = []] = []) => ({ ok: false, reason, words: [], letterCount: 0, strange, stronger });
    if (!text) return fail('empty');
    // Only letters, apostrophes and hyphens: nothing else shows on the wheel's tiles.
    if (/[^\p{L}'’ -]/u.test(text)) return fail('marks');
    const words = wordsOf(text).map((one) => one.word);
    if (words.length === 0 || words.join(' ') !== text) return fail('empty');
    if (words.length < RULETA.words[0] || words.length > RULETA.words[1]) return fail('words');
    const letterCount = words.reduce((sum, one) => sum + lettersOf(one).length, 0);
    if (letterCount < RULETA.letters[0] || letterCount > RULETA.letters[1]) return fail('letters');
    if (words.some((one) => lettersOf(one).length > RULETA.wordLetters)) return fail('long_word');
    // The first word may be written with a capital: it is asked of the table as any other.
    const strange = unknownOf ? unknownOf(words.join(' ').toLowerCase()) : [];
    if (strange.length > 0) return fail('unknown', [strange]);
    if (!holdsRule(words, kind, param)) return fail('rule');
    const stronger = alsoKeeps(words, kind, param, locale).filter((one) => strengthOf(one.kind) <= strengthOf(kind));
    if (stronger.length > 0) return fail('shadowed', [[], stronger]);
    return { ok: true, reason: '', words, letterCount, strange, stronger: [] };
}

/**
 * What a naming of the secret comes to: the secret itself; another secret of
 * the lists the phrase keeps as well, a lesser truth; or nothing of the phrase.
 * @param {string[]} words
 * @param {{ kind: string, param: string }} secret
 * @param {string} locale
 * @param {string} kind
 * @param {string} param
 * @returns {'right' | 'weaker' | 'wrong'}
 */
export function judgeSecret(words, secret, locale, kind, param) {
    if (kind === secret.kind && (kind === 'acrostic' ? lettersOf(param) === lettersOf(secret.param) : String(param).toLowerCase() === secret.param)) return 'right';
    if (isKind(kind) && isParam(kind, param, locale) && holdsRule(words, kind, String(param).toLowerCase())) return 'weaker';
    return 'wrong';
}

/**
 * A phrase as a player says it, to be compared with the day's: accents and
 * case gone, punctuation gone, one space between words.
 * @param {unknown} said
 */
export const saidPhrase = (said) => phraseWords(said).map(lettersOf).join(' ');

/**
 * The phrase with its letters hidden: one string a word, a line for each
 * letter not yet asked, a letter asked shown as the phrase writes it, and an
 * apostrophe or a hyphen shown as it stands.
 * @param {string} phrase
 * @param {string[]} asked The letters asked for, whether or not they are in the phrase.
 * @returns {string[]}
 */
export function masked(phrase, asked) {
    const known = new Set(asked.map((one) => lettersOf(one)));
    return phraseWords(phrase).map((word) =>
        Array.from(word.normalize('NFC'))
            .map((cluster) => {
                const letters = lettersOf(cluster);
                if (letters.length === 0) return cluster;
                return [...letters].every((one) => known.has(one)) ? cluster : '_'.repeat(letters.length);
            })
            .join('')
    );
}

/** Is this one letter of the alphabet, small? @param {unknown} letter */
export const isLetter = (letter) => typeof letter === 'string' && /^[a-z]$/.test(letter);

/** Is the letter in the phrase, as the phrase writes it? @param {string} phrase @param {string} letter */
export const letterIn = (phrase, letter) => lettersOf(phrase).includes(letter);

/**
 * The nine slices of the wheel: each a restriction on the letter asked for
 * next, the one that gives a hint, and — since 2027-01-01 — the one that
 * loses the turn, as a wheel of fortune has. `name` and `note` are keys of
 * the page's language.
 */
export const SLICES = Object.freeze([
    Object.freeze({ id: 'vowel', name: 'ruleta.slice_vowel', note: 'ruleta.slice_vowel_note' }),
    Object.freeze({ id: 'consonant', name: 'ruleta.slice_consonant', note: 'ruleta.slice_consonant_note' }),
    Object.freeze({ id: 'common', name: 'ruleta.slice_common', note: 'ruleta.slice_common_note' }),
    Object.freeze({ id: 'oulipo', name: 'ruleta.slice_oulipo', note: 'ruleta.slice_oulipo_note' }),
    Object.freeze({ id: 'noe', name: 'ruleta.slice_noe', note: 'ruleta.slice_noe_note' }),
    Object.freeze({ id: 'free', name: 'ruleta.slice_free', note: 'ruleta.slice_free_note' }),
    Object.freeze({ id: 'double', name: 'ruleta.slice_double', note: 'ruleta.slice_double_note' }),
    Object.freeze({ id: 'hint', name: 'ruleta.slice_hint', note: 'ruleta.slice_hint_note' }),
    Object.freeze({ id: 'lose', name: 'ruleta.slice_lose', note: 'ruleta.slice_lose_note' })
]);

/** Is this one of the slices? @param {unknown} slice */
export const isSlice = (slice) => SLICES.some((one) => one.id === slice);

/** @param {string} slice */
export const sliceOf = (slice) => SLICES.find((one) => one.id === slice) ?? SLICES[0];

/** The five consonants a language leans on, which one slice leaves out. */
export const COMMON = Object.freeze({ en: Object.freeze(['r', 's', 't', 'n', 'l']), es: Object.freeze(['r', 's', 'n', 'l', 'd']), fr: Object.freeze(['r', 's', 'n', 't', 'l']) });

/** The letters of the site's own name, which one slice asks of. */
export const OF_OULIPO = Object.freeze(['o', 'u', 'l', 'i', 'p']);

/**
 * The slice at a byte's place among the slices, round and round.
 * @param {number} byte
 */
export const sliceAt = (byte) => SLICES[Math.abs(Math.floor(Number(byte) || 0)) % SLICES.length];

/**
 * May this letter be asked for under this slice? Never one that is not a
 * letter; never anything under the slice that gives a hint or the one that
 * loses the turn.
 * @param {string} slice
 * @param {string} letter
 * @param {string} locale
 * @returns {boolean}
 */
export function letterAllowed(slice, letter, locale) {
    if (!isLetter(letter) || slice === 'hint' || slice === 'lose') return false;
    const vowel = VOWELS.includes(letter);
    switch (slice) {
        case 'vowel':
            return vowel;
        case 'consonant':
            return !vowel;
        case 'common':
            return !vowel && !COMMON[tongue(locale)].includes(letter);
        case 'oulipo':
            return OF_OULIPO.includes(letter);
        case 'noe':
            return vowel && letter !== 'e';
        default:
            return true;
    }
}

/**
 * The slice of the wheel where a letter may be asked for, by whether it
 * stands: to draw the keyboard's open keys.
 * @param {string} slice
 * @param {string} locale
 * @returns {string[]}
 */
export function allowedLetters(slice, locale) {
    return 'abcdefghijklmnopqrstuvwxyz'.split('').filter((letter) => letterAllowed(slice, letter, locale));
}

/**
 * May the wheel give this slice now? The slice that loses the turn always may,
 * for it asks nothing. Never one that could not be played — the hint to one
 * who took it already — nor one that would tell nothing:
 * some letter the slice lets be asked for must be in the phrase and not
 * asked for yet, so that the slice the wheel stops on always holds a letter
 * to find. The slice that asks any letter stands or falls with the phrase
 * alone: it holds while a letter of the phrase is hidden.
 * @param {string} slice
 * @param {string[]} asked The letters asked for, whether or not they are in the phrase.
 * @param {string} locale
 * @param {string} phrase
 * @param {boolean} [hinted] The hint was taken already.
 * @returns {boolean}
 */
export function slicePlayable(slice, asked, locale, phrase, hinted = false) {
    if (slice === 'lose') return true;
    if (slice === 'hint') return !hinted;
    const had = new Set(asked);
    return allowedLetters(slice, locale).some((one) => !had.has(one) && letterIn(phrase, one));
}

/**
 * The slices the wheel may give now, in the order they stand on it.
 * @param {string[]} asked
 * @param {string} locale
 * @param {string} phrase
 * @param {boolean} [hinted]
 * @returns {string[]}
 */
export function playableSlices(asked, locale, phrase, hinted = false) {
    return SLICES.map((one) => one.id).filter((one) => slicePlayable(one, asked, locale, phrase, hinted));
}

/**
 * The slice of a turn, drawn by a byte among the slices the wheel may give
 * now: each as likely as another, and never one that could not be played. (Until
 * 2027-01-01 the byte named a slice among the eight, and a spent one was drawn
 * again up to sixteen times — and «Libre» given when none came, which made it
 * come more often than its share.) The slice that asks any letter stands when
 * none could. `wheel` is a variable of the Worker's own for the walks (never
 * in production): 'no-lose' keeps the slice that loses the turn out of the
 * wheel, and the name of a slice gives that slice alone while it may come —
 * 'lose' always may, and so it always comes; '' is the game.
 * @param {number} byte
 * @param {string[]} asked
 * @param {string} locale
 * @param {string} phrase
 * @param {boolean} [hinted]
 * @param {string} [wheel]
 * @returns {string}
 */
export function drawSlice(byte, asked, locale, phrase, hinted = false, wheel = '') {
    const live = playableSlices(asked, locale, phrase, hinted);
    const held = wheel === 'no-lose' ? live.filter((one) => one !== 'lose') : isSlice(wheel) ? live.filter((one) => one === wheel) : live;
    return held.length ? held[Math.abs(Math.floor(Number(byte) || 0)) % held.length] : 'free';
}

/**
 * The medal a round ends with: three for the secret named with five turns or
 * more to spare, two for the secret named later, one for the phrase said
 * without the secret, and nothing for a round that ran out.
 * @param {'' | 'rule' | 'phrase'} how
 * @param {number} left
 * @returns {0 | 1 | 2 | 3}
 */
export function medalOf(how, left) {
    if (how === 'rule') return left >= RULETA.goldLeft ? 3 : 2;
    if (how === 'phrase') return 1;
    return 0;
}

/**
 * The trail of a round as one glyph a turn, for a line that is copied or
 * shared: a letter found, a letter asked for in vain, a turn the wheel gave
 * back, a hint, the secret named, the phrase said, a lesser truth, a wrong
 * naming. Nothing in it tells a letter of the phrase or the secret.
 * @param {Mark[]} trail
 * @returns {string}
 */
export function trailGlyphs(trail) {
    return trail
        .map((one) =>
            one.type === 'lose' ? '✖' : one.type === 'hint' ? '💡' : one.type === 'letter' ? (one.refunded ? '🔄' : one.found ? '🟩' : '⬜') : one.right ? (one.phrase ? '📝' : '🎯') : one.weaker ? '↩️' : '✖'
        )
        .join('');
}
