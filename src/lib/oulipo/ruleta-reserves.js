// src/lib/oulipo/ruleta-reserves.js
// The phrases written by hand for Ruleta. Gulliver is asked three times for
// the phrase of a secret; when none of his phrases may be the day's, the
// round is played on one of these — with the secret it was written under,
// which may be another of its kind — so that a day is never left without a
// phrase. Three for every kind the quick model writes and two for the
// others, in every language, each keeping its secret by the code that holds
// his (tests/ruleta.test.js asks it of every phrase, the language's table of
// words among them). They are not told apart on the page. On the first day
// on production (2026-12-20) there was one per kind, the quick model wrote
// one phrase of five, and a round played again was given the day's own
// phrase a second time: hence these, and a phrase the day has already used
// in a language is not given again while the reserve has another.
/** @typedef {import('./types.js').Lang} Lang */

import { seededOrder } from './miroir-rules.js';

/** @typedef {{ readonly param: string, readonly phrase: string }} Kept */

/**
 * The reserve, by language and kind. `param` is the parameter the phrase
 * keeps, written as the rules write it.
 */
const RESERVE = Object.freeze({
    es: Object.freeze({
        tautogram: Object.freeze([
            { param: 'c', phrase: 'Cada casa cuenta con cuatro camas' },
            { param: 'a', phrase: 'Aquella anciana ama a aquel artista' },
            { param: 't', phrase: 'Tu tren trajo trigo tras tanto trayecto' }
        ]),
        acrostic: Object.freeze([
            { param: 'OULIPO', phrase: 'Oigo un largo idioma para otros' },
            { param: 'SECRETO', phrase: 'Sueña el cielo rojo esta tarde oscura' },
            { param: 'PALABRA', phrase: 'Pequeña ave levanta alas bajo radiante amanecer' }
        ]),
        onevowel: Object.freeze([
            { param: 'a', phrase: 'La gata mala salta a la sala baja' },
            { param: 'e', phrase: 'Este terrestre ser debe ser breve' }
        ]),
        carries: Object.freeze([
            { param: 'a', phrase: 'Las mañanas traen calma a las casas' },
            { param: 'e', phrase: 'Este verano necesito escribir ese relato breve' },
            { param: 'o', phrase: 'Los dos comemos tomates con vino' }
        ]),
        vowelstart: Object.freeze([
            { param: '', phrase: 'Aún anoche él olió a azahar en aquella isla' },
            { param: '', phrase: 'Un oso enorme olfatea una uva' },
            { param: '', phrase: 'Esa ave era única en aquella isla' }
        ]),
        // A phrase without E that lacked R and D too would keep three secrets at once: this one carries every other letter the list names.
        without: Object.freeze([
            { param: 'e', phrase: 'Un cálido sol ilumina tu rostro y los patios' },
            { param: 'e', phrase: 'Cinco cuadros con luz y una cortina' }
        ])
    }),
    en: Object.freeze({
        tautogram: Object.freeze([
            { param: 'w', phrase: 'We went walking with wild winter winds' },
            { param: 't', phrase: 'The tiny train took ten travelers' },
            { param: 's', phrase: 'Six small ships sail south slowly' }
        ]),
        acrostic: Object.freeze([
            { param: 'OULIPO', phrase: 'Old umbrellas lean in puddles outside' },
            { param: 'SECRET', phrase: 'Seven eager cats run every Tuesday' },
            { param: 'PHRASE', phrase: 'Purple hens run across sleepy evenings' }
        ]),
        onevowel: Object.freeze([
            { param: 'a', phrase: 'A cat that was black ran back fast' },
            { param: 'o', phrase: 'Frogs hop on rocks on top of logs' }
        ]),
        carries: Object.freeze([
            { param: 'e', phrase: 'The green trees sleep beside the quiet stream' },
            { param: 'a', phrase: 'A happy man sat at a garden table' },
            { param: 'o', phrase: 'Both old dogs go home before tomorrow' }
        ]),
        vowelstart: Object.freeze([
            { param: '', phrase: 'An old owl eyed an early autumn insect' },
            { param: '', phrase: 'An eager owl eats an icy orange' },
            { param: '', phrase: 'Our uncle owns an old umbrella' }
        ]),
        without: Object.freeze([
            { param: 'e', phrase: 'A soft wind blows through a dark wood' },
            { param: 'e', phrase: 'All tall ships sail north at dusk' }
        ])
    }),
    fr: Object.freeze({
        tautogram: Object.freeze([
            { param: 'm', phrase: 'Mercredi matin mon merle mange mes mûres' },
            { param: 'c', phrase: 'Ce cher chien court comme cinq chats' },
            { param: 's', phrase: 'Seul son sourire soutient sa soirée' }
        ]),
        acrostic: Object.freeze([
            { param: 'OULIPO', phrase: 'Ose une longue image pour octobre' },
            { param: 'SECRET', phrase: 'Sans effort cette route est tracée' },
            { param: 'PHRASE', phrase: 'Petite hirondelle revient avec ses enfants' },
            { param: 'MIROIR', phrase: 'Mon iris rose ouvre irisés rayons' }
        ]),
        onevowel: Object.freeze([
            { param: 'a', phrase: 'Ma maman dansa la samba là-bas' },
            { param: 'e', phrase: 'Elle se lève et rêve des rêves célestes' }
        ]),
        carries: Object.freeze([
            { param: 'e', phrase: 'Le renard regarde les belles étoiles' },
            { param: 'a', phrase: 'La brave maman acheta ça au bazar' },
            { param: 'o', phrase: 'Mon gros cochon dort sous ton pont' }
        ]),
        vowelstart: Object.freeze([
            { param: '', phrase: 'Un élégant oiseau a élu un arbre' },
            { param: '', phrase: 'Un ours énorme écoute une idée' },
            { param: '', phrase: 'Elle a oublié un instant ailleurs' }
        ]),
        without: Object.freeze([
            { param: 'e', phrase: 'Un gros chat noir dort sur un lit' },
            { param: 'e', phrase: 'Un gros chat dort ici sur un lit blanc' }
        ])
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
 * seed: of that kind when the language has one, and otherwise of any kind —
 * and never one of `kept` while the language has another. The phrases a day
 * has already used in a language are kept there, so that a round played
 * again is not given the day's own phrase over again. Null when the language
 * has none at all.
 * @param {string} locale
 * @param {string} kind
 * @param {string} [seed]
 * @param {readonly string[]} [kept] Phrases not to be given again.
 * @returns {{ kind: string, param: string, phrase: string } | null}
 */
export function reservePhrase(locale, kind, seed = '', kept = []) {
    const lang = tongue(locale);
    const own = reservePhrases(lang, kind);
    /** @template {{ phrase: string }} T */
    const unused = (/** @type {readonly T[]} */ list) => {
        // What was not used yet, when there is something; the whole list otherwise.
        const fresh = list.filter((one) => !kept.includes(one.phrase));
        return fresh.length ? fresh : list;
    };
    if (own.length) {
        const pool = unused(own);
        const drawn = pool[seededOrder(pool.length, `ruleta:reserve:${lang}:${kind}:${seed}`)[0]];
        return drawn ? { kind, param: drawn.param, phrase: drawn.phrase } : null;
    }
    const every = Object.entries(RESERVE[lang]).flatMap(([one, list]) => list.map((entry) => ({ kind: one, param: entry.param, phrase: entry.phrase })));
    if (every.length === 0) return null;
    const pool = unused(every);
    const drawn = pool[seededOrder(pool.length, `ruleta:reserve:${lang}:${kind}:${seed}`)[0]];
    return drawn ? { ...drawn } : null;
}

/**
 * Every phrase of the reserve, for the tests: with its language, its kind
 * and its parameter.
 * @returns {{ locale: string, kind: string, param: string, phrase: string }[]}
 */
export function everyReservePhrase() {
    return Object.entries(RESERVE).flatMap(([locale, kinds]) => Object.entries(kinds).flatMap(([kind, kept]) => kept.map((entry) => ({ locale, kind, param: entry.param, phrase: entry.phrase }))));
}
