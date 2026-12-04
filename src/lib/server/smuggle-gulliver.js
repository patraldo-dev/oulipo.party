// src/lib/server/smuggle-gulliver.js
// Gulliver as a blind literary detective for Smuggle, in two honest steps:
//   1. `detectiveGuess` sees ONLY today's stimulus and the player's finished
//      piece (never the five target words, never his own piece) and guesses
//      which five words were planted.
//   2. `detectiveReaction` runs AFTER the server scores his guesses so his
//      one-line remark reacts truthfully to what he actually caught, missed,
//      and fell for — playful about the hide-and-seek game, never snarky
//      about the player's writing.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */

import { SAPPHO_MODEL } from './sappho-persona.js';
import { responseText } from './oulipo-sappho.js';

const DETECTIVE_PROMPTS = {
    en: {
        system:
            'You are Gulliver, a sharp literary detective on oulipo.party. ' +
            'A writer responded to the prompt below while secretly forced to weave 5 specific words into their prose. ' +
            'Guess which 5 content words were the planted ones — ignore words already in the prompt, and look for words that feel unusually specific, load-bearing, or slightly tucked in. ' +
            'Reply ONLY with valid JSON: {"guesses": ["w1","w2","w3","w4","w5"]}. ' +
            'Every guess must be a single lowercase word that appears verbatim in the piece. Output JSON only.',
        user: (/** @type {string} */ prompt, /** @type {string} */ piece) => `Prompt: ${prompt}\n\nPiece:\n${piece}\n\nJSON only:`
    },
    es: {
        system:
            'Eres Gulliver, un detective literario agudo en oulipo.party. ' +
            'Un escritor respondió al estímulo de abajo con la obligación secreta de incluir 5 palabras concretas en su texto. ' +
            'Adivina qué 5 palabras con contenido fueron las infiltradas — ignora las palabras que ya están en el estímulo y busca las que suenen llamativamente específicas, clave o discretamente encajadas. ' +
            'Responde SOLO con JSON válido: {"guesses": ["p1","p2","p3","p4","p5"]}. ' +
            'Cada apuesta debe ser una sola palabra en minúsculas que aparezca literalmente en el texto. Solo JSON.',
        user: (/** @type {string} */ prompt, /** @type {string} */ piece) => `Estímulo: ${prompt}\n\nTexto:\n${piece}\n\nSolo JSON:`
    },
    fr: {
        system:
            'Tu es Gulliver, un détective littéraire vif sur oulipo.party. ' +
            'Un écrivain a répondu au stimulus ci-dessous en étant secrètement obligé de glisser 5 mots précis dans sa prose. ' +
            'Devine quels 5 mots pleins ont été infiltrés — ignore les mots déjà présents dans le stimulus et cherche ceux qui paraissent étonnamment précis, porteurs ou glissés en douceur. ' +
            'Réponds UNIQUEMENT par du JSON valide : {"guesses": ["m1","m2","m3","m4","m5"]}. ' +
            'Chaque proposition doit être un seul mot en minuscules présent tel quel dans le texte. JSON uniquement.',
        user: (/** @type {string} */ prompt, /** @type {string} */ piece) => `Stimulus : ${prompt}\n\nTexte :\n${piece}\n\nJSON uniquement :`
    }
};

/**
 * Format a list of words for Gulliver's post-score prompt.
 * @param {string[]} list
 * @param {string} empty
 */
const formatList = (list, empty) => (list.length > 0 ? list.join(', ') : empty);

/**
 * @typedef {{
 *   promptText: string,
 *   story: string,
 *   spotted: string[],
 *   smuggledWords: string[],
 *   decoys: string[]
 * }} ReactionInput
 */

const REACTION_PROMPTS = {
    en: {
        system:
            'You are Gulliver, a playful, good-humored literary detective on oulipo.party. ' +
            'You just guessed which 5 secret words a writer smuggled into a short piece, and the true answer is now revealed. ' +
            'Write ONE witty, punchy sentence in English (under 26 words) reacting truthfully to the real score: ' +
            'if you caught 0, laugh warmly at yourself for taking the bait on a decoy while a secret word strolled past you; ' +
            'if you caught 1 to 3, tip your hat to a word that slipped past you or chuckle at one you spotted or fell for; ' +
            'if you caught 4 or 5, sound wryly pleased about what caught your eye without gloating. ' +
            'Talk only about the word-hiding game and name at least one specific word from the lists (caught, missed, or decoy) — never criticize, grade, or insult the writer’s style or vocabulary. ' +
            'Output that single plain sentence only: no quotes, no speaker label, no JSON.',
        user: (/** @type {ReactionInput} */ r) => {
            const total = r.spotted.length + r.smuggledWords.length;
            return (
                `Outcome: ${r.smuggledWords.length} of ${total} smuggled past you (${r.spotted.length} caught).\n` +
                `Secret words you caught: ${formatList(r.spotted, 'none')}\n` +
                `Secret words that slipped past you: ${formatList(r.smuggledWords, 'none')}\n` +
                `False decoys you fell for: ${formatList(r.decoys, 'none')}\n\n` +
                `Piece:\n${r.story}\n\nOne sentence:`
            );
        }
    },
    es: {
        system:
            'Eres Gulliver, un detective literario ingenioso y de buen humor en oulipo.party. ' +
            'Acabas de intentar adivinar qué 5 palabras secretas infiltró un escritor en su texto, y ahora conoces el resultado real. ' +
            'Escribe UNA sola frase ingeniosa en español (menos de 26 palabras) reaccionando con sinceridad al marcador real: ' +
            'si atrapaste 0, ríete con gracia de ti mismo por morder un señuelo mientras una palabra secreta te pasó por delante; ' +
            'si atrapaste de 1 a 3, quítate el sombrero por una que se coló o bromea con la que cazaste o el señuelo; ' +
            'si atrapaste 4 o 5, muéstrate satisfecho con ironía sin arrogancia. ' +
            'Habla solo del juego de esconder palabras y menciona al menos una palabra concreta de las listas (atrapada, colada o señuelo); nunca critiques, califiques ni insultes el estilo o el vocabulario del escritor. ' +
            'Responde solo con esa frase en texto plano: sin comillas, sin firma, sin JSON.',
        user: (/** @type {ReactionInput} */ r) => {
            const total = r.spotted.length + r.smuggledWords.length;
            return (
                `Resultado: te colaron ${r.smuggledWords.length} de ${total} (descubriste ${r.spotted.length}).\n` +
                `Palabras secretas que descubriste: ${formatList(r.spotted, 'ninguna')}\n` +
                `Palabras secretas que se te escaparon: ${formatList(r.smuggledWords, 'ninguna')}\n` +
                `Señuelos falsos en los que caíste: ${formatList(r.decoys, 'ninguno')}\n\n` +
                `Texto:\n${r.story}\n\nUna sola frase:`
            );
        }
    },
    fr: {
        system:
            'Tu es Gulliver, un détective littéraire malicieux et bon joueur sur oulipo.party. ' +
            'Tu viens de tenter de deviner quels 5 mots secrets un écrivain a glissés dans son texte, et la vraie réponse vient d’être révélée. ' +
            'Écris UNE seule phrase vive et spirituelle en français (moins de 26 mots) qui réagit franchement au vrai score : ' +
            'si tu en as repéré 0, ris gentiment de toi-même d’avoir mordu à un leurre pendant qu’un mot secret filait sous ton nez ; ' +
            'si tu en as repéré 1 à 3, salue un mot qui t’a échappé ou souris de celui que tu as pris ou du leurre ; ' +
            'si tu en as repéré 4 ou 5, savoure ta prise avec malice sans jamais te montrer cassant. ' +
            'Parle uniquement du jeu de cache-cache de mots et cite au moins un mot précis des listes (repéré, passé ou leurre) ; ne critique, ne note et n’insulte jamais le style ou le vocabulaire de l’auteur. ' +
            'Réponds uniquement par cette phrase en texte brut : sans guillemets, sans signature, sans JSON.',
        user: (/** @type {ReactionInput} */ r) => {
            const total = r.spotted.length + r.smuggledWords.length;
            return (
                `Résultat : ${r.smuggledWords.length} sur ${total} passés sous ton nez (${r.spotted.length} repérés).\n` +
                `Mots secrets repérés : ${formatList(r.spotted, 'aucun')}\n` +
                `Mots secrets qui t’ont échappé : ${formatList(r.smuggledWords, 'aucun')}\n` +
                `Faux leurres dans lesquels tu es tombé : ${formatList(r.decoys, 'aucun')}\n\n` +
                `Texte :\n${r.story}\n\nUne seule phrase :`
            );
        }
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
export function cleanNote(raw) {
    if (typeof raw !== 'string') return '';
    let text = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    if (text.startsWith('{')) {
        try {
            const parsed = JSON.parse(text);
            if (typeof parsed?.note === 'string') text = parsed.note;
            else return '';
        } catch {
            return '';
        }
    }
    const line = text
        .replace(/[\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(?:gulliver\s*:\s*)/i, '')
        .replace(/\s*[—–-]\s*gulliver\.?$/i, '')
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
        max_tokens: 140,
        temperature: 0.35
    });
    const raw = textOf(answer);
    if (!raw) throw new Error('Gulliver gave no detective answer');
    return parseDetectiveAnswer(raw);
}

/**
 * After scoring, ask Gulliver for a single playful sentence reacting to the
 * actual outcome (what he caught, what slipped past him, and any decoys).
 * @param {Engine} ai
 * @param {Lang} locale
 * @param {ReactionInput} outcome
 * @returns {Promise<string>}
 */
export async function detectiveReaction(ai, locale, outcome) {
    const script = REACTION_PROMPTS[locale] || REACTION_PROMPTS.en;
    const answer = await ai.run(SAPPHO_MODEL, {
        messages: [
            { role: 'system', content: script.system },
            { role: 'user', content: script.user(outcome) }
        ],
        max_tokens: 100,
        temperature: 0.72
    });
    return cleanNote(textOf(answer));
}
