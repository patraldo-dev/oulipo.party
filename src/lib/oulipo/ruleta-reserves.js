// src/lib/oulipo/ruleta-reserves.js
// The phrases written by hand for Ruleta. Gulliver is asked three times for
// the phrase of a secret; when none of his phrases may be the day's, the
// round is played on one of these — with the secret it was written under,
// which may be another of its kind — so that a day is never left without a
// phrase. One phrase for every kind in every language, each keeping its
// secret by the code that holds his (tests/ruleta.test.js asks it of every
// phrase, the language's table of words among them). They are not told
// apart on the page.
/** @typedef {import('./types.js').Lang} Lang */

import { seededOrder } from './miroir-rules.js';

/** @typedef {{ readonly param: string, readonly phrase: string }} Kept */

/**
 * The reserve, by language and kind. `param` is the parameter the phrase
 * keeps, written as the rules write it.
 */
const RESERVE = Object.freeze({
    es: Object.freeze({
        tautogram: Object.freeze([{ param: 'c', phrase: 'Cada casa cuenta con cuatro camas' }]),
        acrostic: Object.freeze([{ param: 'OULIPO', phrase: 'Oigo un largo idioma para otros' }]),
        onevowel: Object.freeze([{ param: 'a', phrase: 'La gata mala salta a la sala baja' }]),
        carries: Object.freeze([{ param: 'a', phrase: 'Las mañanas traen calma a las casas' }]),
        vowelstart: Object.freeze([{ param: '', phrase: 'Aún anoche él olió a azahar en aquella isla' }]),
        // A phrase without E that lacked R and D too would keep three secrets at once: this one carries every other letter the list names.
        without: Object.freeze([{ param: 'e', phrase: 'Un cálido sol ilumina tu rostro y los patios' }])
    }),
    en: Object.freeze({
        tautogram: Object.freeze([{ param: 'w', phrase: 'We went walking with wild winter winds' }]),
        acrostic: Object.freeze([{ param: 'OULIPO', phrase: 'Old umbrellas lean in puddles outside' }]),
        onevowel: Object.freeze([{ param: 'a', phrase: 'A cat that was black ran back fast' }]),
        carries: Object.freeze([{ param: 'e', phrase: 'The green trees sleep beside the quiet stream' }]),
        vowelstart: Object.freeze([{ param: '', phrase: 'An old owl eyed an early autumn insect' }]),
        without: Object.freeze([{ param: 'e', phrase: 'A soft wind blows through a dark wood' }])
    }),
    fr: Object.freeze({
        tautogram: Object.freeze([{ param: 'm', phrase: 'Mercredi matin mon merle mange mes mûres' }]),
        acrostic: Object.freeze([
            { param: 'OULIPO', phrase: 'Ose une longue image pour octobre' },
            { param: 'SECRET', phrase: 'Sans effort cette route est tracée' }
        ]),
        onevowel: Object.freeze([{ param: 'a', phrase: 'Ma maman dansa la samba là-bas' }]),
        carries: Object.freeze([{ param: 'e', phrase: 'Le renard regarde les belles étoiles' }]),
        vowelstart: Object.freeze([{ param: '', phrase: 'Un élégant oiseau a élu un arbre' }]),
        without: Object.freeze([{ param: 'e', phrase: 'Un gros chat noir dort sur un lit' }])
    })
});

/** @param {string} locale */
const tongue = (/** @type {string} */ locale) => (/** @type {keyof typeof RESERVE} */ (locale in RESERVE ? locale : 'en'));

/**
 * The phrases kept in a language for a kind, in the order they were written.
 * @param {string} locale
 * @param {string} kind
 * @returns {readonly Kept[]}
 */
export function reservePhrases(locale, kind) {
    return RESERVE[tongue(locale)][/** @type {keyof (typeof RESERVE)[keyof typeof RESERVE]} */ (kind)] ?? [];
}

/**
 * One phrase of the reserve for a round on `(locale, kind)`, drawn by its
 * seed: of that kind when the language has one, and otherwise of any kind.
 * Null when the language has none at all.
 * @param {string} locale
 * @param {string} kind
 * @param {string} [seed]
 * @returns {{ kind: string, param: string, phrase: string } | null}
 */
export function reservePhrase(locale, kind, seed = '') {
    const lang = tongue(locale);
    const own = reservePhrases(lang, kind);
    if (own.length) {
        const kept = own[seededOrder(own.length, `ruleta:reserve:${lang}:${kind}:${seed}`)[0]];
        return { kind, param: kept.param, phrase: kept.phrase };
    }
    const every = Object.entries(RESERVE[lang]).flatMap(([one, kept]) => kept.map((entry) => ({ kind: one, param: entry.param, phrase: entry.phrase })));
    if (every.length === 0) return null;
    return every[seededOrder(every.length, `ruleta:reserve:${lang}:${seed}`)[0]];
}

/**
 * Every phrase of the reserve, for the tests: with its language, its kind
 * and its parameter.
 * @returns {{ locale: string, kind: string, param: string, phrase: string }[]}
 */
export function everyReservePhrase() {
    return Object.entries(RESERVE).flatMap(([locale, kinds]) => Object.entries(kinds).flatMap(([kind, kept]) => kept.map((entry) => ({ locale, kind, param: entry.param, phrase: entry.phrase }))));
}
