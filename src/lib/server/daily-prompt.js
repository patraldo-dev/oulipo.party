// src/lib/server/daily-prompt.js
// The day's prompt, one per language.
//
// On patrouch.ca the duel rode on the prompt its community of writers saw
// that day. Here the site makes its own: the first player to ask for a day
// in a language has the model write it, and it is kept for everyone after.
// A prompt the model fails to write is never stored, so the next request
// tries again instead of inheriting a placeholder.
//
// Two guards stand between the model and a writer. A stimulus that stops
// mid-sentence is asked for again, and a second model proofreads whatever was
// written before it is kept — measured on 2026-12-01: left alone, the writer
// spoiled about one stimulus in four; proofread, two in a hundred. The
// proofreader is only heard when it stays close to what was written, and is
// never allowed to fail a stimulus: if it answers nothing usable, the text is
// kept as written.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */

import { isLang } from '#lib/oulipo/engine.js';
import { responseText } from './oulipo-sappho.js';
import { oneWrites } from './once.js';

export const PROMPT_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';

/** The model that proofreads a stimulus before it is kept. */
export const PROOF_MODEL = '@cf/openai/gpt-oss-120b';

/**
 * How much of the written text the proofreader must keep for its version to
 * be taken: it corrects, it does not rewrite, and it never adds commentary.
 */
export const PROOF_KEEPS = 0.6;

/** @template T @param {readonly T[]} list @returns {T} */
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** Outside these lengths the model has strayed: a fragment, or a whole essay. */
export const PROMPT_CHARS = Object.freeze({ min: 30, max: 400 });

/** How many times the model is asked for a stimulus that reaches its end. */
export const PROMPT_TRIES = 3;

/** What the writer is asked for, in the language asked for. @param {string} language */
const BRIEF = (language) =>
    `You write the one writing prompt of the day for a community of adult writers. ` +
    `It is a single concrete situation, two sentences at most, in the second person, ` +
    `that makes a writer want to start right away. ` +
    `Proofread it: correct grammar, spelling and punctuation, and finish every sentence. ` +
    `Write it in ${language} only. Output the prompt and nothing else: ` +
    `no title, no quotation marks, no translation, no commentary.`;

/** What the proofreader is asked for. @param {string} language */
const PROOF_BRIEF = (language) =>
    `You are a meticulous copy editor for a writing website. You will be given one short writing prompt. ` +
    `Correct only what is wrong: spelling, grammar, agreement, punctuation, a wrong or invented word, ` +
    `a sentence left unfinished, or any text that is not in ${language}. ` +
    `Keep the wording, the meaning, the tone and the length exactly as they are otherwise. ` +
    `If the prompt is already correct, return it unchanged, character for character. ` +
    `Return the prompt alone: no quotes, no explanation.`;

const LANGUAGE = { en: 'English', es: 'Spanish', fr: 'French' };
const LANGS = /** @type {Lang[]} */ (Object.keys(LANGUAGE));
const THEMES = [
    'memory and forgetting',
    'a secret kept too long',
    'an unexpected inheritance',
    'a conversation overheard',
    'something found in an old coat pocket',
    'the last day of a job',
    'a letter that arrives late',
    'a door left open on purpose',
    'a promise made at night',
    'a stranger who knows your name',
    'the smell of a house you left behind',
    'an object that passes through three hands',
    'a map with one street missing',
    'a phone that rings once a year'
];
const TONES = ['tender', 'unsettling', 'wistful', 'quietly funny', 'hopeful', 'melancholy', 'strange'];
const FORMS = ['a scene', 'a letter', 'a monologue', 'a dialogue', 'the start of a story', 'a memory'];

/** Thrown when today's prompt cannot be had. The API turns it into a 503. */
export class PromptError extends Error {
    /**
     * @param {string} code
     * @param {string | null} [detail]
     */
    constructor(code, detail) {
        super(detail ? `${code}: ${detail}` : code);
        this.name = 'PromptError';
        this.code = code;
        this.detail = detail || null;
    }
}

/** @param {unknown} error */
const reason = (error) => (error instanceof Error ? error.message : String(error));

/** @param {Db} db @param {string} day @param {string} locale @returns {Promise<import('#lib/oulipo/types.js').Row | null>} */
export function readPrompt(db, day, locale) {
    return db
        .prepare('SELECT id, prompt_text FROM daily_prompts WHERE prompt_date = ? AND locale = ?')
        .bind(day, locale)
        .first();
}

/** The prompt without anything the model wrapped around it. @param {string} text */
function clean(text) {
    const bare = text
        .replace(/\s*\([^)]*\)\s*/g, ' ')
        .trim();
    // Quotes that wrap the whole prompt come off together; a quotation inside
    // it is the writer's and stays, closed or not — the finish guard decides.
    const unwrapped = /^["'\u201c\u201d]/.test(bare) && /["'\u201c\u201d]$/.test(bare) ? bare.slice(1, -1) : bare;
    return unwrapped.replace(/\s+/g, ' ').trim();
}

/**
 * Written to the end. A stimulus that stops mid-sentence was cut off — by
 * the length limit, or by the model losing the thread — and half a situation
 * is the first thing a writer notices. A trailing ellipsis and a quotation
 * left open are the two ways a cut-off text still ends in a mark.
 * @param {string} text
 */
const isFinished = (text) =>
    /[.!?]["'\u201D\u2019)\]]*$/.test(text) &&
    !/(?:\.\.\.|…)\s*["'\u201D\u2019)\]]*$/.test(text) &&
    (text.match(/"/g) ?? []).length % 2 === 0 &&
    (text.match(/\u201C/g) ?? []).length === (text.match(/\u201D/g) ?? []).length;

/**
 * The small words each language leans on most. They tell a stimulus written
 * in one language from one written in another, where the script cannot: on
 * 2026-12-01 the writer answered a French round in English.
 */
const GLUE = {
    en: ['the', 'you', 'your', 'and', 'that', 'with', 'have', 'this', 'of', 'to', 'a', 'in', 'is', 'are'],
    es: ['el', 'la', 'los', 'las', 'de', 'que', 'y', 'en', 'un', 'una', 'tu', 'tus', 'te', 'con', 'por', 'es', 'se', 'al'],
    fr: ['le', 'la', 'les', 'de', 'et', 'un', 'une', 'tu', 'te', 'ton', 'ta', 'est', 'dans', 'vous', 'des', 'que', 'au']
};

/** How many of the text's words are a language's small words. @param {string} text @param {Lang} lang */
function glueIn(text, lang) {
    const glue = new Set(GLUE[lang]);
    let found = 0;
    for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) if (glue.has(word)) found++;
    return found;
}

/**
 * Whether the text reads as the language it was asked in: no other of the
 * site's languages has more of its small words in it.
 * @param {string} text
 * @param {Lang} locale
 */
const isWrittenIn = (text, locale) => {
    const mine = glueIn(text, locale);
    return LANGS.every((lang) => lang === locale || glueIn(text, lang) <= mine);
};

/**
 * The text of a model's answer, in either of the two shapes the models on
 * this account answer in: `{ response }`, or an OpenAI-style completion with
 * the text under its first choice.
 * @param {unknown} answer
 */
function textOf(answer) {
    if (typeof answer === 'string') return answer;
    const out = /** @type {any} */ (answer);
    if (typeof out?.response === 'string') return out.response;
    return String(out?.choices?.[0]?.message?.content ?? out?.choices?.[0]?.text ?? '');
}

/** The share of `text`'s words that `other` keeps. @param {string} text @param {string} other */
function wordsKept(text, other) {
    const mine = new Set(text.toLowerCase().match(/\p{L}+/gu) ?? []);
    if (!mine.size) return 0;
    const theirs = new Set(other.toLowerCase().match(/\p{L}+/gu) ?? []);
    let kept = 0;
    for (const word of mine) if (theirs.has(word)) kept++;
    return kept / mine.size;
}

/** @param {string} text @param {Lang} locale */
const isPlausible = (text, locale) =>
    text.length >= PROMPT_CHARS.min &&
    text.length <= PROMPT_CHARS.max &&
    // A prompt in one of the three languages has no use for other scripts.
    !/[\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u3040-\u30FF\u4E00-\u9FFF]/u.test(text) &&
    isLang(locale) &&
    // And it is written in the language that was asked for.
    isWrittenIn(text, locale);

/**
 * Ask the model for a prompt, up to PROMPT_TRIES times until one is written
 * to its end. Throws PromptError rather than return anything that is not a
 * usable prompt.
 * @param {Engine} ai
 * @param {Lang} locale
 * @returns {Promise<string>}
 */
export async function writePrompt(ai, locale) {
    const language = LANGUAGE[locale];
    let last = '';
    for (let attempt = 0; attempt < PROMPT_TRIES; attempt++) {
        const text = await askForPrompt(ai, language);
        if (!isPlausible(text, locale)) {
            last = text;
            continue;
        }
        if (isFinished(text)) return proofread(ai, text, locale);
        last = text;
    }
    throw new PromptError('bad_prompt', last.slice(0, 80) || 'empty');
}

/**
 * Have a second model proofread a stimulus. Its version is taken only when
 * it is a whole stimulus that keeps most of what was written; anything else
 * — no answer, a thrown error, a rewrite, a commentary — leaves the text as
 * written. Never throws.
 * @param {Engine} ai
 * @param {string} text
 * @param {Lang} locale
 * @returns {Promise<string>}
 */
export async function proofread(ai, text, locale) {
    try {
        const answer = await ai.run(PROOF_MODEL, {
            messages: [
                { role: 'system', content: PROOF_BRIEF(LANGUAGE[locale]) },
                { role: 'user', content: text }
            ],
            max_tokens: 2500,
            temperature: 0,
            // It reasons before it answers; the least it will do is plenty for a copy edit.
            reasoning_effort: 'low'
        });
        const raw = textOf(answer).trim();
        // One paragraph, and about as long as what was written: a stimulus is
        // a single paragraph, so a line break is a commentary underneath, and
        // a correction does not make a text a third longer or a third shorter.
        if (!raw || /[\r\n]/.test(raw)) return text;
        if (raw.length < text.length * 0.7 || raw.length > text.length * 1.3) return text;
        const corrected = clean(raw);
        if (!isPlausible(corrected, locale) || !isFinished(corrected)) return text;
        if (wordsKept(text, corrected) < PROOF_KEEPS) return text;
        return corrected;
    } catch {
        return text;
    }
}

/** One request for a prompt, cleaned. @param {Engine} ai @param {string} language @returns {Promise<string>} */
async function askForPrompt(ai, language) {
    let text;
    try {
        const response = await ai.run(PROMPT_MODEL, {
            messages: [
                { role: 'system', content: BRIEF(language) },
                {
                    role: 'user',
                    content: `Theme: ${pick(THEMES)}. Tone: ${pick(TONES)}. Form: ${pick(FORMS)}.`
                }
            ],
            max_tokens: 300,
            temperature: 0.6
        });
        return clean(responseText(response));
    } catch (error) {
        throw new PromptError('engine_failed', reason(error));
    }
}

/**
 * The day's prompt for a language, written if nobody has asked for it yet.
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {Lang} locale
 * @param {string} day
 * @returns {Promise<{ id: string, prompt_text: string }>}
 */
export async function ensurePrompt(db, ai, locale, day) {
    const existing = await readPrompt(db, day, locale);
    if (existing) {
        return { id: String(existing.id), prompt_text: String(existing.prompt_text) };
    }
    if (!ai) throw new PromptError('no_engine', 'no model to write the prompt');

    // Whoever asks first writes the day's prompt; anyone who arrives meanwhile
    // waits for that writing instead of ordering another (once.js).
    return oneWrites(db, `prompt:${day}:${locale}`, {
        isDone: async () => {
            const row = await readPrompt(db, day, locale);
            return row ? { id: String(row.id), prompt_text: String(row.prompt_text) } : null;
        },
        write: async () => {
            const promptText = await writePrompt(ai, locale);
            const id = crypto.randomUUID();
            try {
                await db
                    .prepare('INSERT INTO daily_prompts (id, locale, prompt_date, prompt_text, model) VALUES (?, ?, ?, ?, ?)')
                    .bind(id, locale, day, promptText, PROMPT_MODEL)
                    .run();
            } catch (error) {
                // Another writing got there first: the prompt that won is the day's.
                const winner = await readPrompt(db, day, locale);
                if (winner) return { id: String(winner.id), prompt_text: String(winner.prompt_text) };
                throw error;
            }
            return { id, prompt_text: promptText };
        }
    });
}
