// src/lib/server/smuggle-gulliver.js
// Gulliver as a blind literary detective for Smuggle. He sees ONLY today's
// stimulus and the player's finished piece — never the five target words, and
// never his own daily piece — and tries to spot the five planted words, adding
// a wry one-sentence remark in character.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */

import { SAPPHO_MODEL } from './sappho-persona.js';
import { responseText } from './oulipo-sappho.js';

const DETECTIVE_PROMPTS = {
    en: {
        system:
            'You are Gulliver, a sharp, slightly wry literary detective on oulipo.party. ' +
            'A writer responded to the prompt below while secretly forced to weave 5 specific words into their prose. ' +
            'Guess which 5 content words were the planted ones — ignore words already in the prompt, and look for words that feel oddly specific, load-bearing, or slightly shoe-horned. ' +
            'Reply ONLY with valid JSON: {"guesses": ["w1","w2","w3","w4","w5"], "note": "one punchy, witty sentence in character (under 25 words) about what gave them away or caught your eye"}. ' +
            'Every guess must be a single lowercase word that appears verbatim in the piece. Output JSON only.',
        user: (/** @type {string} */ prompt, /** @type {string} */ piece) => `Prompt: ${prompt}\n\nPiece:\n${piece}\n\nJSON only:`
    },
    es: {
        system:
            'Eres Gulliver, un detective literario agudo y ligeramente irónico en oulipo.party. ' +
            'Un escritor respondió al estímulo de abajo con la obligación secreta de incluir 5 palabras concretas en su texto. ' +
            'Adivina qué 5 palabras con contenido fueron las infiltradas — ignora las palabras que ya están en el estímulo y busca las que suenen demasiado específicas, forzadas o sospechosamente colocadas. ' +
            'Responde SOLO con JSON válido: {"guesses": ["p1","p2","p3","p4","p5"], "note": "una sola frase ingeniosa en español (menos de 25 palabras) en tu voz de Gulliver sobre lo que te llamó la atención"}. ' +
            'Cada apuesta debe ser una sola palabra en minúsculas que aparezca literalmente en el texto. Solo JSON.',
        user: (/** @type {string} */ prompt, /** @type {string} */ piece) => `Estímulo: ${prompt}\n\nTexto:\n${piece}\n\nSolo JSON:`
    },
    fr: {
        system:
            'Tu es Gulliver, un détective littéraire vif et légèrement ironique sur oulipo.party. ' +
            'Un écrivain a répondu au stimulus ci-dessous en étant secrètement obligé de glisser 5 mots précis dans sa prose. ' +
            'Devine quels 5 mots pleins ont été infiltrés — ignore les mots déjà présents dans le stimulus et cherche ceux qui paraissent trop précis, forcés ou suspects dans la scène. ' +
            'Réponds UNIQUEMENT par du JSON valide : {"guesses": ["m1","m2","m3","m4","m5"], "note": "une seule phrase malicieuse en français (moins de 25 mots) dans ta voix de Gulliver sur ce qui t’a mis la puce à l’oreille"}. ' +
            'Chaque proposition doit être un seul mot en minuscules présent tel quel dans le texte. JSON uniquement.',
        user: (/** @type {string} */ prompt, /** @type {string} */ piece) => `Stimulus : ${prompt}\n\nTexte :\n${piece}\n\nJSON uniquement :`
    }
};

/** Extract text from either `{ response }` or OpenAI-style `{ choices }`. @param {unknown} answer */
function textOf(answer) {
    const direct = responseText(answer);
    if (direct) return direct;
    const out = /** @type {any} */ (answer);
    return String(out?.choices?.[0]?.message?.content ?? out?.choices?.[0]?.text ?? '').trim();
}

/** Clean Gulliver's one-line detective remark. @param {unknown} raw */
function cleanNote(raw) {
    if (typeof raw !== 'string') return '';
    const line = raw
        .replace(/[\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^["'«“]+|["'»”]+$/g, '')
        .trim();
    if (!line || line.startsWith('{') || line.startsWith('[')) return '';
    return line.slice(0, 220);
}

/**
 * Parse Gulliver's JSON answer (tolerating fenced JSON or a bare array fallback).
 * @param {string} raw
 * @returns {{ guesses: string[], note: string }}
 */
export function parseDetectiveAnswer(raw) {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
        try {
            const parsed = JSON.parse(objMatch[0]);
            if (Array.isArray(parsed.guesses)) {
                return {
                    guesses: parsed.guesses
                        .map((/** @type {unknown} */ w) => String(w ?? '').trim().toLowerCase())
                        .filter(Boolean),
                    note: cleanNote(parsed.note)
                };
            }
        } catch {
            // Fall through to array / word fallback.
        }
    }

    const arrMatch = cleaned.match(/\[[\s\S]*?\]/);
    if (arrMatch) {
        try {
            const parsed = JSON.parse(arrMatch[0]);
            if (Array.isArray(parsed)) {
                return {
                    guesses: parsed
                        .map((/** @type {unknown} */ w) => String(w ?? '').trim().toLowerCase())
                        .filter(Boolean),
                    note: ''
                };
            }
        } catch {
            // Fall through to word list extraction.
        }
    }

    const words = [...cleaned.toLowerCase().matchAll(/\p{L}{4,}/gu)].map((m) => m[0]);
    return { guesses: words.slice(0, 10), note: '' };
}

/**
 * Ask Gulliver (blind to the 5 target words) to spot the 5 planted words in `story`.
 * @param {Engine} ai
 * @param {Lang} locale
 * @param {string} promptText
 * @param {string} story
 * @returns {Promise<{ guesses: string[], note: string }>}
 */
export async function detectiveGuess(ai, locale, promptText, story) {
    const script = DETECTIVE_PROMPTS[locale] || DETECTIVE_PROMPTS.en;
    const answer = await ai.run(SAPPHO_MODEL, {
        messages: [
            { role: 'system', content: script.system },
            { role: 'user', content: script.user(promptText, story) }
        ],
        max_tokens: 220,
        temperature: 0.35
    });
    const raw = textOf(answer);
    if (!raw) throw new Error('Gulliver gave no detective answer');
    return parseDetectiveAnswer(raw);
}
