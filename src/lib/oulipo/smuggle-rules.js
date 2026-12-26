// src/lib/oulipo/smuggle-rules.js
// Pure, isomorphic rules for Smuggle: the daily constraints, inflection-aware
// word matching across en/es/fr, deterministic selection of five distinctive
// words from Gulliver's daily piece, and 3-class prose highlighting.
//
// Leaves src/lib/oulipo/engine.js completely untouched so Duel and Siege keep
// their strict noun/plural folding.
/** @typedef {import('./types.js').Lang} Lang */
/** @typedef {import('./types.js').SmuggleKind} SmuggleKind */
/** @typedef {import('./types.js').SmuggleSpan} SmuggleSpan */
/** @typedef {import('./types.js').SmuggleSegment} SmuggleSegment */

import { analyze, countWords, normalizeText, tokenize } from './engine.js';

export const SMUGGLE = Object.freeze({
    wordCount: 5,
    minWords: 40,
    maxWords: 150,
    maxChars: 1500,
    boardSize: 20,
    /**
     * A guest's rounds a day from one address. Six were meant for one person
     * who has not signed in; a table where everyone shares one address — a
     * shop's, a café's — is one address. It is half Basta's because a round
     * here asks more of the day's writing (2026-12-12).
     */
    anonDailyIpLimit: 30,
    /**
     * Pages a player may have written to play again in one day, in a language
     * (2026-12-16, while few people play: the day's page can be followed by
     * others, kept and not scoring). The day's longest day — far past what
     * anyone writes, and one player's cost ceiling, since every page is
     * written for them alone; the same number caps a guest's address.
     */
    replaysPerDay: 30
});

/** Bland filler words we prefer not to deal when richer candidates exist. */
const BLAND = {
    en: new Set([
        'about', 'after', 'again', 'always', 'another', 'around', 'became', 'because', 'become',
        'before', 'began', 'begin', 'behind', 'being', 'below', 'between', 'could', 'every',
        'everything', 'feeling', 'first', 'found', 'going', 'great', 'heard', 'himself', 'herself',
        'inside', 'itself', 'little', 'looked', 'looking', 'maybe', 'might', 'moment', 'moments',
        'never', 'nothing', 'often', 'other', 'others', 'outside', 'people', 'perhaps', 'place',
        'really', 'right', 'seemed', 'should', 'since', 'slowly', 'small', 'someone', 'something',
        'still', 'stood', 'their', 'there', 'these', 'thing', 'things', 'think', 'those', 'thought',
        'through', 'times', 'today', 'turned', 'under', 'until', 'where', 'which', 'while',
        'without', 'words', 'world', 'would', 'years', 'young'
    ]),
    es: new Set([
        'ahora', 'alguien', 'alguno', 'alguna', 'algunos', 'algunas', 'antes', 'aquel', 'aquella',
        'aunque', 'bueno', 'buena', 'casi', 'como', 'cosas', 'cuando', 'desde', 'despues', 'donde',
        'durante', 'entonces', 'entre', 'estaba', 'estaban', 'forma', 'gente', 'grande', 'habia',
        'hacer', 'hacia', 'hasta', 'hecho', 'horas', 'junto', 'luego', 'lugar', 'manera', 'menos',
        'mientras', 'mismo', 'misma', 'momento', 'mucho', 'mucha', 'muchos', 'mundo', 'nadie',
        'nunca', 'otro', 'otros', 'otras', 'parecia', 'parte', 'pasado', 'pequeno', 'pequena',
        'podia', 'poco', 'porque', 'primero', 'primera', 'puede', 'quien', 'quizas', 'sabia',
        'seguia', 'sentia', 'siempre', 'sobre', 'solo', 'tambien', 'tanto', 'tarde', 'tenia',
        'tiempo', 'todas', 'todos', 'todavia', 'ultimo', 'ultima', 'veces', 'volver'
    ]),
    fr: new Set([
        'ainsi', 'alors', 'apres', 'assez', 'aucun', 'aucune', 'aussi', 'autre', 'autres', 'avant',
        'avait', 'beaucoup', 'celle', 'celui', 'cependant', 'chaque', 'chose', 'choses', 'comme',
        'comment', 'contre', 'debut', 'depuis', 'devant', 'donc', 'encore', 'enfin', 'ensemble',
        'entre', 'etait', 'etaient', 'facon', 'faire', 'faisait', 'femme', 'grand', 'grande',
        'heure', 'heures', 'homme', 'instant', 'jamais', 'jours', 'jusque', 'lequel', 'longtemps',
        'lorsque', 'maintenant', 'malgre', 'meme', 'memes', 'moins', 'moment', 'monde', 'notre',
        'parce', 'parfois', 'parmi', 'passe', 'pendant', 'pense', 'personne', 'petit', 'petite',
        'place', 'plusieurs', 'pourquoi', 'pourtant', 'premier', 'premiere', 'presque', 'puisque',
        'quand', 'quelque', 'quelques', 'savait', 'semblait', 'seulement', 'souvent', 'temps',
        'toujours', 'toute', 'toutes', 'travers', 'votre', 'vraiment'
    ])
};

const FAMILY_POLICY = Object.freeze({ verbs: /** @type {const} */ ('families') });

/**
 * Strip diacritics, spell the ligatures of print as every keyboard spells
 * them (cœur is coeur), make the apostrophes straight, and lowercase. The
 * eñe is not kept apart: año and ano read the same here, as they have.
 * @param {string} word
 */
export function stripAccents(word) {
    return word
        .normalize('NFC')
        .toLowerCase()
        .replace(/œ/g, 'oe')
        .replace(/æ/g, 'ae')
        .replace(/[’ʼ]/g, "'")
        .normalize('NFD')
        .replace(/\p{M}/gu, '');
}

/**
 * Expand a single word form into its set of matching stems/keys for Smuggle.
 * Starts from engine.js's irregular verb family key + plural/gender fold, then
 * adds safe regular-inflection roots so verb tenses match naturally.
 *
 * @param {string} form
 * @param {Lang} lang
 * @param {string} [familyKey]
 * @returns {Set<string>}
 */
export function smuggleKeys(form, lang, familyKey) {
    const raw = form.toLowerCase();
    const ascii = stripAccents(raw);
    const out = new Set([ascii]);

    let fk = familyKey;
    if (!fk) {
        // The word of the form, not an elision before it: l'amour goes by amour, never by l —
        // which every l' of a text would answer.
        const tok = tokenize(raw, lang, FAMILY_POLICY).find((one) => one.form.replace(/[^\p{L}]/gu, '').length >= 2);
        if (tok) fk = tok.key;
    }
    if (fk) out.add(stripAccents(fk));

    if (lang === 'en') {
        addEnglishStems(ascii, out);
        if (fk) addEnglishStems(stripAccents(fk), out);
    } else if (lang === 'es') {
        addSpanishStems(raw, ascii, out);
    } else if (lang === 'fr') {
        addFrenchStems(raw, ascii, out);
    }
    return out;
}

/** @param {string} w @param {Set<string>} out */
function addEnglishStems(w, out) {
    if (w.length < 4) return;
    if (w.endsWith('ing') && w.length >= 6) {
        const base = w.slice(0, -3);
        if (/(bb|dd|ff|gg|ll|mm|nn|pp|rr|tt|zz)$/.test(base)) {
            if (base.length - 1 >= 3) out.add(base.slice(0, -1));
        } else {
            if (base.length >= 4) out.add(base);
            out.add(base + 'e');
        }
    } else if (w.endsWith('ied') && w.length >= 5) {
        out.add(w.slice(0, -3) + 'y');
    } else if (w.endsWith('ed') && w.length >= 5) {
        const base = w.slice(0, -2);
        if (/(bb|dd|ff|gg|ll|mm|nn|pp|rr|tt|zz)$/.test(base)) {
            if (base.length - 1 >= 3) out.add(base.slice(0, -1));
        } else {
            if (base.length >= 4) out.add(base);
            out.add(base + 'e');
        }
    } else if (w.endsWith('ies') && w.length >= 5) {
        out.add(w.slice(0, -3) + 'y');
    } else if (w.endsWith('es') && w.length >= 5) {
        out.add(w.slice(0, -2));
        out.add(w.slice(0, -1));
    } else if (w.endsWith('s') && w.length >= 5 && !/(ss|us|is)$/.test(w)) {
        out.add(w.slice(0, -1));
    }
    if (w.endsWith('ically') && w.length >= 9) {
        out.add(w.slice(0, -4));
    } else if (w.endsWith('ily') && w.length >= 6) {
        out.add(w.slice(0, -3) + 'y');
    } else if (w.endsWith('ly') && w.length >= 6) {
        out.add(w.slice(0, -2));
    }
}

const ES_SUFFIXES = [
    'iendo', 'ando', 'yendo', 'ieron', 'aron', 'aban', 'abas', 'iamos', 'emos', 'amos', 'imos',
    'ados', 'adas', 'idos', 'idas', 'ado', 'ada', 'ido', 'ida', 'aba', 'ian', 'ias', 'ia',
    'mente', 'ar', 'er', 'ir', 'an', 'en', 'es', 'as'
];

/** @param {string} raw @param {string} ascii @param {Set<string>} out */
function addSpanishStems(raw, ascii, out) {
    // Accented preterite endings (susurró, miré, partí) checked before accent stripping.
    if (/[óéí]$/.test(raw) && ascii.length >= 5) {
        out.add(ascii.slice(0, -1));
    }
    for (const suffix of ES_SUFFIXES) {
        if (ascii.endsWith(suffix) && ascii.length - suffix.length >= 4) {
            out.add(ascii.slice(0, -suffix.length));
        }
    }
}

const FR_SUFFIXES = [
    'aient', 'ions', 'iez', 'ais', 'ait', 'ant', 'ees', 'ee', 'ent', 'ons',
    'ment', 'er', 'ir', 're', 'ez', 'es'
];

/** @param {string} raw @param {string} ascii @param {Set<string>} out */
function addFrenchStems(raw, ascii, out) {
    // Past participles (murmuré, murmurés, murmurée, murmurées) checked with accents intact.
    if (/ée?s?$/.test(raw)) {
        const stem = stripAccents(raw.replace(/ée?s?$/, ''));
        if (stem.length >= 4) out.add(stem);
    }
    for (const suffix of FR_SUFFIXES) {
        if (ascii.endsWith(suffix) && ascii.length - suffix.length >= 4) {
            out.add(ascii.slice(0, -suffix.length));
        }
    }
}

/** True when two expanded key sets share any stem/family. @param {Set<string>} a @param {Set<string>} b */
export function keysOverlap(a, b) {
    for (const key of a) if (b.has(key)) return true;
    return false;
}

/** True when two words match under Smuggle's inflection-aware rules. @param {string} a @param {string} b @param {Lang} lang */
export function wordsMatch(a, b, lang) {
    return keysOverlap(smuggleKeys(a, lang), smuggleKeys(b, lang));
}

/**
 * Deterministic 32-bit FNV-1a hash so daily word selection is reproducible in
 * tests and stable if ever recomputed.
 * @param {string} text
 */
function hashString(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/**
 * Every word of a piece that could be dealt to a player: its content words,
 * one per word family and in order of appearance, with any word already in
 * the stimulus left out. `bland` marks the filler the dealer prefers not to
 * choose. pickFiveWords deals from this list, and the sniffer scans it.
 * @param {string} piece
 * @param {string} promptText
 * @param {Lang} lang
 * @returns {{ display: string, keys: Set<string>, count: number, first: number, len: number, bland: boolean }[]}
 */
export function smuggleCandidates(piece, promptText, lang) {
    const promptSets = tokenize(promptText, lang, FAMILY_POLICY)
        .filter((tok) => tok.content)
        .map((tok) => smuggleKeys(tok.form, lang, tok.key));

    const inPrompt = (/** @type {Set<string>} */ ks) => promptSets.some((ps) => keysOverlap(ks, ps));
    const bland = BLAND[lang] ?? BLAND.en;

    const analysis = analyze(piece, lang, FAMILY_POLICY);

    /** @type {{ display: string, keys: Set<string>, count: number, first: number, len: number, bland: boolean }[]} */
    const unique = [];
    for (const type of analysis.types) {
        const display = type.display.toLowerCase();
        const ks = smuggleKeys(display, lang, type.key);
        if (inPrompt(ks)) continue;
        if (unique.some((other) => keysOverlap(other.keys, ks))) continue;
        unique.push({
            display,
            keys: ks,
            count: type.count,
            first: type.first,
            len: display.length,
            bland: bland.has(stripAccents(display))
        });
    }
    return unique;
}

/**
 * The words of a piece a dealer may choose from, in order of appearance: its
 * richest words if there are enough of them, widening to plainer ones when
 * there are not, until `wanted` can be had.
 * @param {string} piece
 * @param {string} promptText
 * @param {Lang} lang
 * @param {number} [wanted]
 * @returns {{ display: string, keys: Set<string>, count: number, first: number, len: number, bland: boolean }[]}
 */
export function dealingPool(piece, promptText, lang, wanted = SMUGGLE.wordCount) {
    const unique = smuggleCandidates(piece, promptText, lang);

    // Tiered preference: rich longer words first, widening gracefully on very short texts.
    const tiers = [
        unique.filter((c) => !c.bland && c.len >= 6 && c.count <= 2),
        unique.filter((c) => !c.bland && c.len >= 5),
        unique.filter((c) => !c.bland && c.len >= 4),
        unique
    ];
    const pool = tiers.find((list) => list.length >= wanted) ?? unique;
    return [...pool].sort((a, b) => a.first - b.first);
}

/**
 * Pick 5 distinctive content words from Gulliver's hidden piece, excluding any
 * word already in the stimulus and spreading picks across the prose.
 *
 * @param {string} piece
 * @param {string} promptText
 * @param {Lang} lang
 * @param {string} [seedKey]
 * @returns {string[]}
 */
export function pickFiveWords(piece, promptText, lang, seedKey = '') {
    const pool = dealingPool(piece, promptText, lang);

    if (pool.length <= SMUGGLE.wordCount) {
        return pool.map((c) => c.display);
    }

    // Spread 5 picks across 5 equal slices of Gulliver's piece, with a seeded offset inside each slice.
    let h = hashString(seedKey || `${lang}:${piece.slice(0, 64)}`);
    const picked = [];
    const used = new Set();
    for (let slot = 0; slot < SMUGGLE.wordCount; slot++) {
        const start = Math.floor((slot * pool.length) / SMUGGLE.wordCount);
        const end = Math.max(start + 1, Math.floor(((slot + 1) * pool.length) / SMUGGLE.wordCount));
        h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
        // The upper half of the state: its low bits turn in short cycles, and a slice whose width is a power of two would give as few deals as it has places.
        let idx = start + ((h >>> 16) % (end - start));
        while (used.has(idx) && idx < pool.length) idx++;
        if (used.has(idx)) idx = pool.findIndex((_, i) => !used.has(i));
        used.add(idx);
        picked.push(pool[idx].display);
    }
    return picked;
}

/**
 * Check which of the 5 target words are currently woven into `story`.
 * Runs live in the browser as the player types, and again on the server on submit.
 *
 * @param {string} story
 * @param {string[]} words
 * @param {Lang} lang
 * @returns {{ word: string, found: boolean, matchedForm: string | null }[]}
 */
export function matchSmuggleWords(story, words, lang) {
    const tokens = tokenize(story, lang, FAMILY_POLICY).map((tok) => ({
        tok,
        keys: smuggleKeys(tok.form, lang, tok.key)
    }));

    return words.map((word) => {
        const targetKeys = smuggleKeys(word, lang);
        const hit = tokens.find(({ keys }) => keysOverlap(targetKeys, keys));
        return { word, found: Boolean(hit), matchedForm: hit ? hit.tok.form : null };
    });
}

/**
 * Validate a story's length and target words. Pure, used on both client and server.
 * @param {string} story
 * @param {string[]} words
 * @param {Lang} lang
 */
export function checkSubmission(story, words, lang) {
    const wordCount = countWords(story);
    const matches = matchSmuggleWords(story, words, lang);
    const missing = matches.filter((m) => !m.found).map((m) => m.word);
    // And no longer than the server keeps, so that a page's ready is the server's.
    const fits = wordCount >= SMUGGLE.minWords && wordCount <= SMUGGLE.maxWords && story.trim().length <= SMUGGLE.maxChars;
    return {
        wordCount,
        matches,
        missing,
        fits,
        ready: fits && missing.length === 0 && words.length === SMUGGLE.wordCount
    };
}

/**
 * Filter Gulliver's raw guesses to unique words that actually appear in `story`,
 * then score how many of the 5 target words he caught vs. which decoys he bit on.
 *
 * @param {string} story
 * @param {string[]} targetWords
 * @param {string[]} rawGuesses
 * @param {Lang} lang
 */
export function scoreGuesses(story, targetWords, rawGuesses, lang) {
    const tokens = tokenize(story, lang, FAMILY_POLICY).map((tok) => ({
        tok,
        keys: smuggleKeys(tok.form, lang, tok.key)
    }));

    /** @type {{ word: string, keys: Set<string> }[]} */
    const validGuesses = [];
    for (const raw of rawGuesses) {
        const cleaned = String(raw ?? '')
            .trim()
            .toLowerCase()
            .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
        if (!cleaned || /\s/.test(cleaned)) continue;
        const gKeys = smuggleKeys(cleaned, lang);
        // Must genuinely appear in the player's prose (no hallucinated guesses).
        const inStory = tokens.find(({ keys }) => keysOverlap(gKeys, keys));
        if (!inStory) continue;
        if (validGuesses.some((existing) => keysOverlap(existing.keys, gKeys))) continue;
        validGuesses.push({ word: inStory.tok.form, keys: gKeys });
        if (validGuesses.length >= SMUGGLE.wordCount) break;
    }

    const targetSets = targetWords.map((word) => ({ word, keys: smuggleKeys(word, lang) }));
    const spotted = [];
    const smuggledWords = [];
    const absent = [];
    for (const target of targetSets) {
        // A dealt word the piece does not hold (a round written under the clock
        // need not use all five) is nobody's: neither caught nor smuggled.
        if (!tokens.some(({ keys }) => keysOverlap(target.keys, keys))) absent.push(target.word);
        else if (validGuesses.some((g) => keysOverlap(target.keys, g.keys))) spotted.push(target.word);
        else smuggledWords.push(target.word);
    }

    const decoys = validGuesses
        .filter((g) => !targetSets.some((t) => keysOverlap(t.keys, g.keys)))
        .map((g) => g.word);

    return {
        guesses: validGuesses.map((g) => g.word),
        spotted,
        smuggledWords,
        absent,
        decoys,
        smuggled: smuggledWords.length,
        spottedCount: spotted.length
    };
}

/**
 * Build non-overlapping ordered segments of `story` tagged as:
 *   - 'caught'   (red): target word Gulliver spotted
 *   - 'smuggled' (green): target word Gulliver missed
 *   - 'decoy'    (amber): non-target word Gulliver fell for
 *
 * @param {string} story
 * @param {string[]} smuggledWords
 * @param {string[]} spotted
 * @param {string[]} decoys
 * @param {Lang} lang
 * @returns {SmuggleSegment[]}
 */
export function smuggleSegments(story, smuggledWords, spotted, decoys, lang) {
    const normalized = normalizeText(story);
    const caughtSets = spotted.map((w) => smuggleKeys(w, lang));
    const smuggledSets = smuggledWords.map((w) => smuggleKeys(w, lang));
    const decoySets = decoys.map((w) => smuggleKeys(w, lang));

    /** @type {SmuggleSpan[]} */
    const spans = [];
    for (const tok of tokenize(normalized, lang, FAMILY_POLICY)) {
        const ks = smuggleKeys(tok.form, lang, tok.key);
        /** @type {SmuggleKind | null} */
        let kind = null;
        if (caughtSets.some((s) => keysOverlap(s, ks))) kind = 'caught';
        else if (smuggledSets.some((s) => keysOverlap(s, ks))) kind = 'smuggled';
        else if (decoySets.some((s) => keysOverlap(s, ks))) kind = 'decoy';
        if (kind) spans.push({ start: tok.start, end: tok.end, kind, word: tok.form });
    }

    /** @type {SmuggleSegment[]} */
    const out = [];
    let cursor = 0;
    for (const span of spans) {
        if (span.start < cursor) continue;
        if (span.start > cursor) out.push({ text: normalized.slice(cursor, span.start), kind: null });
        out.push({ text: normalized.slice(span.start, span.end), kind: span.kind });
        cursor = span.end;
    }
    if (cursor < normalized.length) out.push({ text: normalized.slice(cursor), kind: null });
    return out;
}

/**
 * Highlight the five target words inside Gulliver's own daily piece, for the
 * post-submit disclosure drawer.
 *
 * @param {string} piece
 * @param {string[]} words
 * @param {Lang} lang
 * @returns {SmuggleSegment[]}
 */
export function gulliverPieceSegments(piece, words, lang) {
    return smuggleSegments(piece, words, [], [], lang);
}
