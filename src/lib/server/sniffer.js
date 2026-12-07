// src/lib/server/sniffer.js
// Gulliver's customs scanner. Asked in words to pick the planted words out of
// a piece, he can only go by how vivid a word looks — and a fluent writer's
// five are plain. So instead of asking, the scanner measures: every word that
// could have been dealt is set against the stretch of prose around it, and the
// words that fit their place least well are his suspects. A word the writer
// chose for themselves usually belongs; a word they were handed belongs only
// as well as they made it. That is what the game rewards, and what a decoy of
// the writer's own can beat.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */

import { normalizeText, tokenize } from '#lib/oulipo/engine.js';
import { keysOverlap, smuggleCandidates, smuggleKeys } from '#lib/oulipo/smuggle-rules.js';

/** A multilingual embedding model: a text goes in, a vector of its meaning comes out. */
export const SNIFF_MODEL = '@cf/baai/bge-m3';

const SNIFF = Object.freeze({
    /** Fewer words than this and a ranking of five would be most of the piece. */
    minRank: 8,
    /** Texts to the model at a time. */
    batch: 96,
    /** How much prose either side of a word is its place. */
    before: 320,
    after: 240
});

const POLICY = Object.freeze({ verbs: /** @type {const} */ ('families') });

/** @param {number[]} a @param {number[]} b */
function cosine(a, b) {
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length && i < b.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Every text as a vector, whatever shape the model answers in; null if the
 * answer does not hold one vector per text.
 * @param {Engine} ai
 * @param {string[]} texts
 * @returns {Promise<number[][] | null>}
 */
async function embedAll(ai, texts) {
    /** @type {number[][]} */
    const rows = [];
    for (let at = 0; at < texts.length; at += SNIFF.batch) {
        const batch = texts.slice(at, at + SNIFF.batch);
        const answer = /** @type {any} */ (await ai.run(SNIFF_MODEL, /** @type {any} */ ({ text: batch })));
        const data = answer?.data;
        if (!data || typeof data.length !== 'number') return null;
        /** @type {number[][]} */
        let part;
        if (Array.isArray(data) && Array.isArray(data[0])) part = data;
        else {
            // A flat list of numbers: cut it with the width the answer names.
            const width = Number(answer.shape?.[1] ?? 0);
            if (!(width > 16) || data.length !== batch.length * width) return null;
            part = Array.from({ length: batch.length }, (_, i) => Array.from(data.slice(i * width, (i + 1) * width)));
        }
        if (part.length !== batch.length) return null;
        for (const row of part) {
            if (row.length <= 16 || !row.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
            rows.push(row);
        }
    }
    return rows;
}

/**
 * Scan a finished piece and rank the words that could have been dealt, the
 * ones that fit their place least well first. Never shown which words were
 * planted, nor Gulliver's own piece.
 * @param {Engine} ai
 * @param {string} story
 * @param {string} promptText
 * @param {Lang} locale
 * @returns {Promise<{ ranked: string[], fit: { word: string, fit: number }[] } | null>} null when there is nothing to go on
 */
export async function sniffWords(ai, story, promptText, locale) {
    // The dealer never hands out a word of the stimulus or a filler word, so
    // those are not suspects.
    const eligible = smuggleCandidates(story, promptText, locale).filter((one) => !one.bland && one.len >= 4);
    if (eligible.length < SNIFF.minRank) return null;

    const text = normalizeText(story);
    const tokens = tokenize(text, locale, POLICY).filter((tok) => tok.content);
    const tokenKeys = tokens.map((tok) => smuggleKeys(tok.form, locale, tok.key));

    /** @type {{ word: string, surface: string, context: string }[]} */
    const items = [];
    for (const one of eligible) {
        const at = tokenKeys.findIndex((keys) => keysOverlap(one.keys, keys));
        if (at < 0) continue;
        const tok = tokens[at];
        const from = Math.max(0, tok.start - SNIFF.before);
        const to = Math.min(text.length, tok.end + SNIFF.after);
        // Where the window cuts into a word at either end, that word goes whole.
        let before = text.slice(from, tok.start);
        if (from > 0 && /[\p{L}\p{N}]/u.test(text[from - 1] ?? '')) before = before.replace(/^\S+\s*/, '');
        let after = text.slice(tok.end, to);
        if (to < text.length && /[\p{L}\p{N}]/u.test(text[to] ?? '')) after = after.replace(/\S+\s*$/, '');
        items.push({
            word: one.display,
            surface: text.slice(tok.start, tok.end),
            context: `${before.trim()} ${after.trim()}`.replace(/\s+/g, ' ').trim()
        });
    }
    if (items.length < SNIFF.minRank) return null;

    const texts = items.flatMap((item) => [item.surface, item.context]);
    const vectors = await embedAll(ai, texts);
    if (!vectors) return null;

    const fit = items.map((item, i) => ({ word: item.word, fit: cosine(vectors[2 * i], vectors[2 * i + 1]) }));
    // Least at home first; between two words equally ill at ease, the longer.
    fit.sort((a, b) => a.fit - b.fit || b.word.length - a.word.length);
    return { ranked: fit.map((one) => one.word), fit };
}
