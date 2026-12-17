// src/lib/oulipo/vanish-rules.js
// Pure, isomorphic rules for Vanish: a daily three-step solo lipogram.
// Step 1 drops a common consonant (R, S, N, T or L), Step 2 drops a vowel
// (A, O, I or U), and Step 3 always drops E — the Perec. Checked entirely in
// code, with zero model calls: accented vowels count as their base letter,
// ligatures (æ, œ) count as both of their letters, ç counts as c, and ñ stands
// apart from n.
/** @typedef {import('./types.js').Lang} Lang */

import { countWords } from './engine.js';

export const VANISH = Object.freeze({
    steps: 3,
    minWords: 40,
    maxWords: 150,
    maxChars: 1500,
    boardSize: 20,
    anonDailyIpLimit: 24,
    /**
     * Passes a player may have asked for again in one day, in a language
     * (2026-12-16, while few people play: once the day's three steps are done
     * for, other passes may be played, kept and not scoring). No model is
     * asked for any of it; the number keeps one player's day from growing
     * without end.
     */
    replaysPerDay: 30
});

/** The three escalating letter pools: consonant, vowel, and always E. */
export const VANISH_TIERS = Object.freeze([
    Object.freeze(['R', 'S', 'N', 'T', 'L']),
    Object.freeze(['A', 'O', 'I', 'U']),
    Object.freeze(['E'])
]);

/**
 * Optional one-line sparks (aligned across en/es/fr) so no writer has to face
 * a blank page, with zero model calls.
 * @type {Record<Lang, readonly string[]>}
 */
const SPARKS = Object.freeze({
    en: Object.freeze([
        'A rainy morning on a quiet train platform.',
        'Something found inside a coat you had not worn in years.',
        'A light left burning in a house nobody lives in.',
        'Two old friends meeting by chance in a bakery.',
        'A clock in a hallway that stopped at an odd hour.',
        'The last bus home through a foggy town.',
        'A map with one street drawn in pencil.',
        'A dog waiting outside a shop that closed yesterday.',
        'An unsigned postcard tucked inside a library book.',
        'A kitchen table just after everyone has left.',
        'A musician tuning up before anyone sits down.',
        'A borrowed umbrella that never found its way back.',
        'A storm rolling in over an empty harbour.',
        'A suitcase packed for a trip you did not take.',
        'A neighbour watering plants at midnight.',
        'A key on a brass ring with no label.',
        'A small shop selling only clocks and buttons.',
        'A ferry pulling away from a stone quay.',
        'A photograph whose corner was torn off on purpose.',
        'A garden gate that will not quite shut.',
        'A letter slid under the wrong door.',
        'A pair of boots left muddy on a clean porch.',
        'A lighthouse keeper watching a calm sea.',
        'A bench in a park where someone forgot a scarf.',
        'A cinema marquee with two bulbs out.',
        'A bridge at dawn before the first car crosses.',
        'A notebook whose last page is missing.',
        'A teacup cracked down the side, still used daily.',
        'A market stall packing up in the dusk.',
        'A quiet room after a long journey.'
    ]),
    es: Object.freeze([
        'Una mañana lluviosa en un andén tranquilo.',
        'Algo encontrado en un abrigo que llevaba años sin usarse.',
        'Una luz encendida en una casa donde ya no vive nadie.',
        'Dos viejos amigos que se cruzan por azar en una panadería.',
        'Un reloj de pasillo detenido a una hora extraña.',
        'El último autobús hacia casa por un pueblo con niebla.',
        'Un mapa con una calle añadida a lápiz.',
        'Un perro esperando frente a una tienda que cerró ayer.',
        'Una postal sin firma metida dentro de un libro prestado.',
        'Una mesa de cocina justo cuando todos se marchan.',
        'Un músico afinando antes de que el público se siente.',
        'Un paraguas prestado que nunca volvió a su dueño.',
        'Una tormenta acercándose a un puerto vacío.',
        'Una maleta hecha para un viaje que no se hizo.',
        'Un vecino regando sus plantas a medianoche.',
        'Una llave en un aro de latón sin etiqueta.',
        'Una pequeña tienda que solo vende relojes y botones.',
        'Un transbordador alejándose de un muelle de piedra.',
        'Una fotografía con una esquina rasgada a propósito.',
        'Una verja de jardín que nunca termina de cerrar.',
        'Una carta deslizada bajo la puerta equivocada.',
        'Unas botas con barro dejadas en un porche limpio.',
        'Un farero mirando un mar en calma.',
        'Un banco de parque donde alguien olvidó una bufanda.',
        'La marquesina de un cine con dos bombillas fundidas.',
        'Un puente al alba antes de que cruce el primer coche.',
        'Un cuaderno al que le falta la última página.',
        'Una taza agrietada de lado que se sigue usando cada día.',
        'Un puesto del mercado recogiendo al caer la tarde.',
        'Un cuarto silencioso al final de un viaje largo.'
    ]),
    fr: Object.freeze([
        'Un matin de pluie sur un quai de gare tranquille.',
        'Un objet retrouvé dans un manteau oublié depuis des années.',
        'Une lumière allumée dans une maison que personne n’habite plus.',
        'Deux vieux amis qui se croisent par hasard dans une boulangerie.',
        'Une horloge de couloir arrêtée à une heure étrange.',
        'Le dernier bus du soir dans une ville prise par le brouillard.',
        'Une carte où une rue a été ajoutée au crayon.',
        'Un chien qui attend devant une boutique fermée hier.',
        'Une carte postale sans signature glissée dans un livre emprunté.',
        'Une table de cuisine juste après le départ de tout le monde.',
        'Un musicien qui s’accorde avant l’arrivée de la salle.',
        'Un parapluie prêté qui n’est jamais revenu.',
        'Un orage qui approche d’un port vide.',
        'Une valise bouclée pour un voyage qui n’a pas eu lieu.',
        'Un voisin qui arrose ses plantes à minuit.',
        'Une clé sur un anneau de laiton sans étiquette.',
        'Une petite boutique qui ne vend que des montres et des boutons.',
        'Un bac qui s’éloigne d’un quai de pierre.',
        'Une photographie au coin déchiré à dessein.',
        'Un portillon de jardin qui ne ferme jamais tout à fait.',
        'Une lettre glissée sous la mauvaise porte.',
        'Des bottes pleines de boue laissées sur un perron propre.',
        'Un gardien de phare devant une mer d’huile.',
        'Un banc de square où quelqu’un a oublié une écharpe.',
        'L’enseigne d’un cinéma où deux ampoules manquent.',
        'Un pont à l’aube avant le passage de la première voiture.',
        'Un carnet dont la dernière page a disparu.',
        'Une tasse fêlée sur le côté, dont on se sert encore chaque jour.',
        'Un étal de marché qu’on remballe au crépuscule.',
        'Une pièce calme au bout d’un long voyage.'
    ])
});

/** Simple deterministic 32-bit hash (FNV-1a). @param {string} seed */
function fnv1a(seed) {
    let h = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

/**
 * Today's three banned letters for `(day, locale)`: one common consonant,
 * one non-E vowel, and E. Deterministic across server and browser.
 * @param {string} day
 * @param {Lang} locale
 * @returns {[string, string, string]}
 */
export function dailyLetters(day, locale) {
    const t1 = VANISH_TIERS[0];
    const t2 = VANISH_TIERS[1];
    const first = t1[fnv1a(`vanish:1:${day}:${locale}`) % t1.length];
    const second = t2[fnv1a(`vanish:2:${day}:${locale}`) % t2.length];
    return [first, second, 'E'];
}

/**
 * The three letters of a pass played again, numbered from 2: the consonant
 * and the vowel that follow the day's in their tiers, around — the same for
 * everyone who plays that pass that day, as the day's letters are — and E, as
 * every third step is. A pass under way keeps its letters whoever holds it.
 * @param {string} day
 * @param {Lang} locale
 * @param {number} pass
 * @returns {[string, string, string]}
 */
export function replayLetters(day, locale, pass) {
    const [dayConsonant, dayVowel] = dailyLetters(day, locale);
    /** @param {readonly string[]} pool @param {string} had */
    const onwards = (pool, had) => pool[(pool.indexOf(had) + pass - 1) % pool.length];
    return [onwards(VANISH_TIERS[0], dayConsonant), onwards(VANISH_TIERS[1], dayVowel), 'E'];
}

/**
 * Today's optional writing spark for `(day, locale)`. Zero AI calls.
 * @param {string} day
 * @param {Lang} locale
 * @returns {string}
 */
export function dailySpark(day, locale) {
    return sparkOf(`vanish:spark:${day}`, locale);
}

/**
 * One of the sparks, picked by a seed: another game is lit by them too
 * (Snowball asks with the day and one of its forms). Zero AI calls.
 * @param {string} seed
 * @param {Lang} locale
 * @returns {string}
 */
export function sparkOf(seed, locale) {
    const list = SPARKS[locale] ?? SPARKS.en;
    return list[fnv1a(seed) % list.length];
}

/**
 * Does a single letter cluster (base letter + any combining accents) match
 * `bannedLetter`?
 * - Case-insensitive
 * - Accented vowels count as their base letter (`é/è/ê/ë` → `e`, etc.)
 * - Ligatures count as both letters (`æ` → `a` and `e`; `œ` → `o` and `e`)
 * - `ç` counts as `c`
 * - `ñ` is its own letter and never matches `n`
 * @param {string} cluster
 * @param {string} bannedLetter
 * @returns {boolean}
 */
export function matchesBanned(cluster, bannedLetter) {
    const banned = bannedLetter.normalize('NFC').toLowerCase();
    if (!banned || !cluster) return false;
    const nfc = cluster.normalize('NFC').toLowerCase();
    if (nfc === 'ñ') return banned === 'ñ';
    if (nfc === 'æ') return banned === 'a' || banned === 'e';
    if (nfc === 'œ') return banned === 'o' || banned === 'e';
    const base = nfc.normalize('NFD').replace(/\p{M}/gu, '');
    return base === banned;
}

/**
 * Find every occurrence of `bannedLetter` in `text`, returning both exact
 * UTF-16 character spans and offending words broken into hit/plain segments
 * (so the editor can list each slip and jump the cursor straight to it).
 * @param {string} text
 * @param {string} bannedLetter
 * @returns {{
 *   count: number,
 *   spans: { start: number, end: number, char: string }[],
 *   words: { word: string, start: number, end: number, firstHitStart: number, firstHitEnd: number, parts: { text: string, hit: boolean }[] }[]
 * }}
 */
export function findSlips(text, bannedLetter) {
    /** @type {{ start: number, end: number, char: string }[]} */
    const spans = [];
    /** @type {{ word: string, start: number, end: number, firstHitStart: number, firstHitEnd: number, parts: { text: string, hit: boolean }[] }[]} */
    const words = [];

    if (!text || !bannedLetter) return { count: 0, spans, words };

    const wordRe = /\p{L}[\p{L}\p{M}]*/gu;
    const clusterRe = /\p{L}\p{M}*/gu;

    for (const wm of text.matchAll(wordRe)) {
        const word = wm[0];
        const wordStart = wm.index ?? 0;
        /** @type {{ text: string, hit: boolean }[]} */
        const parts = [];
        let firstHitStart = -1;
        let firstHitEnd = -1;

        for (const cm of word.matchAll(clusterRe)) {
            const cluster = cm[0];
            const cStart = wordStart + (cm.index ?? 0);
            const cEnd = cStart + cluster.length;
            const hit = matchesBanned(cluster, bannedLetter);
            if (hit) {
                spans.push({ start: cStart, end: cEnd, char: cluster });
                if (firstHitStart < 0) {
                    firstHitStart = cStart;
                    firstHitEnd = cEnd;
                }
            }
            const prev = parts[parts.length - 1];
            if (prev && prev.hit === hit) prev.text += cluster;
            else parts.push({ text: cluster, hit });
        }

        if (firstHitStart >= 0) {
            words.push({
                word,
                start: wordStart,
                end: wordStart + word.length,
                firstHitStart,
                firstHitEnd,
                parts
            });
        }
    }

    return { count: spans.length, spans, words };
}

/**
 * Evaluate a draft against one Vanish step's banned letter and length bounds.
 * Uses raw `story` offsets for `words` so cursor jumps match the textarea.
 * @param {string} story
 * @param {string} bannedLetter
 */
export function checkVanish(story, bannedLetter) {
    const clean = story.trim();
    const wordCount = countWords(clean);
    const found = findSlips(story, bannedLetter);
    const tooShort = wordCount < VANISH.minWords;
    const tooLong = wordCount > VANISH.maxWords || clean.length > VANISH.maxChars;
    return {
        wordCount,
        slips: found.count,
        spans: found.spans,
        words: found.words,
        clean: found.count === 0,
        tooShort,
        tooLong,
        ready: found.count === 0 && !tooShort && !tooLong && clean.length > 0
    };
}
