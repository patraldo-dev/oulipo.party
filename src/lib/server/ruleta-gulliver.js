// src/lib/server/ruleta-gulliver.js
// Gulliver at Ruleta: he writes the hidden phrase of a secret, once for a
// round of the day in a language, in words the language knows and by the
// secret's rule as the code holds it — the same check that refuses a phrase
// keeping a stronger secret than its own, so the secret is never a lesser
// truth of the phrase. A letter left out or a single vowel is written by the
// model that thinks: measured at Miroir on 2026-12-18, told to leave a letter
// out, the quick model keeps the rule with nonsense. He is asked up to three
// times; when none of his phrases may be the round's, it is played on a
// phrase written by hand (src/lib/oulipo/ruleta-reserves.js), under the
// secret that phrase was written for.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */

import { HARD_KINDS, LETTERS, RULETA, VOWELS, checkPhrase, parametersOf, phraseWords } from '#lib/oulipo/ruleta-rules.js';
import { SAPPHO_MODEL, THINKING_MODEL } from './sappho-persona.js';
import { jsonIn, textOf } from './basta-gulliver.js';
import { marksOf } from './miroir-gulliver.js';

/**
 * What Gulliver is told, by language. Each kind says its secret as the code
 * holds it, and what would make the phrase keep another secret too.
 */
const WORDS = Object.freeze({
    es: Object.freeze({
        intro: () =>
            'Eres Gulliver, en oulipo.party, y escribes la frase oculta de Ruleta en español. La frase se muestra con las letras tapadas y cada quien pide letras para descubrirla: por eso tiene que ser una frase natural y corriente, que se pueda adivinar letra a letra, con sentido completo y de cosas de todos los días. Con mayúscula al principio y punto al final. Sin nombres propios, sin cifras, sin comas ni comillas. Nada de armas, de guerras ni de caza. ',
        size: (/** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ least, /** @type {number} */ most) =>
            `Tiene entre ${min} y ${max} palabras, de ${least} a ${most} letras en total, y ninguna palabra pasa de doce letras: cuenta las letras de cada palabra antes de escribirla, y evita los adverbios terminados en -mente. `,
        words: () => 'Usa solo palabras corrientes del idioma, de todos los días. ',
        tautogram: (/** @type {string} */ letter) =>
            `Restricción secreta: todas las palabras de la frase empiezan por la letra ${letter.toUpperCase()}, todas, también las cortas: no puede haber «y», «o», «de», «la», «el», «en», «con», «que» ni «un» si no empiezan por esa letra. `,
        acrostic: (/** @type {string} */ word, /** @type {string[]} */ initials) =>
            `Restricción secreta: las iniciales de las palabras, leídas en orden, deletrean ${word.toUpperCase()}: la frase tiene exactamente ${initials.length} palabras, y empiezan por ${initials.join(', ')}. `,
        onevowel: (/** @type {string} */ vowel, /** @type {string[]} */ others) =>
            `Restricción secreta: en toda la frase solo aparece la vocal ${vowel.toUpperCase()}: ninguna palabra lleva ${others.join(', ')}, con tilde o sin ella. `,
        carries: (/** @type {string} */ letter, /** @type {string} */ others) =>
            `Restricción secreta: todas las palabras de la frase llevan la letra ${letter.toUpperCase()}, y no todas empiezan por ella. Que no haya otra letra que lleven todas las palabras (mira sobre todo ${others}). `,
        vowelstart: () => `Restricción secreta: todas las palabras de la frase empiezan por vocal (a, e, i, o, u). Que no empiecen todas por la misma letra, y que no haya una letra que lleven todas. `,
        without: (/** @type {string} */ letter, /** @type {string} */ marked, /** @type {string} */ others) =>
            `Restricción secreta: ninguna palabra de la frase lleva la letra ${letter.toUpperCase()}${marked ? ` (ni ${marked})` : ''}. La frase lleva al menos una vez cada una de estas otras letras: ${others}. Antes de responder, mira la frase letra por letra. `,
        ask: () => 'Responde SOLO con JSON válido: {"phrases":["…","…","…","…","…"]}, con cinco frases distintas que cumplan todo. Nada más.'
    }),
    en: Object.freeze({
        intro: () =>
            'You are Gulliver, on oulipo.party, writing the hidden phrase for Ruleta in English. The phrase is shown with its letters covered and each player asks for letters to uncover it: so it has to be a natural, everyday sentence that can be guessed letter by letter, complete in its sense. A capital to begin with and a full stop at the end. No proper names, no figures, no commas, no quotation marks. Nothing of weapons, wars or hunting. ',
        size: (/** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ least, /** @type {number} */ most) =>
            `It has from ${min} to ${max} words and from ${least} to ${most} letters in all, and no word over twelve letters: count the letters of every word before you write it. `,
        words: () => 'Use only everyday words of the language. ',
        tautogram: (/** @type {string} */ letter) =>
            `The secret restriction: every word of the phrase begins with the letter ${letter.toUpperCase()} — every word, the short ones too: no "the", "of", "and", "a", "to", "in", "for" or "with" unless it begins with that letter. `,
        acrostic: (/** @type {string} */ word, /** @type {string[]} */ initials) =>
            `The secret restriction: the first letters of the words, read in order, spell ${word.toUpperCase()}: the phrase has exactly ${initials.length} words, and they begin with ${initials.join(', ')}. `,
        onevowel: (/** @type {string} */ vowel, /** @type {string[]} */ others) =>
            `The secret restriction: the only vowel in the whole phrase is ${vowel.toUpperCase()}: no word has ${others.join(', ')}. `,
        carries: (/** @type {string} */ letter, /** @type {string} */ others) =>
            `The secret restriction: every word of the phrase carries the letter ${letter.toUpperCase()}, and not all of them begin with it. Let no other letter be carried by every word (look above all at ${others}). `,
        vowelstart: () =>
            `The secret restriction: every word of the phrase begins with a vowel (a, e, i, o, u). Let them not all begin with the same letter, and let no letter be carried by every word. `,
        without: (/** @type {string} */ letter, /** @type {string} */ marked, /** @type {string} */ others) =>
            `The secret restriction: no word of the phrase carries the letter ${letter.toUpperCase()}${marked ? ` (nor ${marked})` : ''}. The phrase carries at least once each of these other letters: ${others}. Before you answer, look at the phrase letter by letter. `,
        ask: () => 'Reply ONLY with valid JSON: {"phrases":["…","…","…","…","…"]}, five different phrases that keep to all of it. Nothing else.'
    }),
    fr: Object.freeze({
        intro: () =>
            'Tu es Gulliver, sur oulipo.party, et tu écris la phrase cachée de Ruleta en français. La phrase est montrée ses lettres couvertes et chacun demande des lettres pour la découvrir : elle doit donc être une phrase naturelle et courante, qu’on puisse deviner lettre par lettre, complète dans son sens et parlant de choses de tous les jours. Une majuscule au début et un point à la fin. Pas de noms propres, pas de chiffres, pas de virgules ni de guillemets. Rien d’armes, de guerres ni de chasse. ',
        size: (/** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ least, /** @type {number} */ most) =>
            `Elle a entre ${min} et ${max} mots, de ${least} à ${most} lettres en tout, et aucun mot ne dépasse douze lettres : compte les lettres de chaque mot avant de l’écrire, et évite les adverbes en -ment. `,
        words: () => 'N’utilise que des mots courants de la langue. ',
        tautogram: (/** @type {string} */ letter) =>
            `Restriction secrète : tous les mots de la phrase commencent par la lettre ${letter.toUpperCase()}, tous, aussi les mots courts : pas de « et », « ou », « de », « le », « la », « un » ni « une » s’ils ne commencent pas par cette lettre. `,
        acrostic: (/** @type {string} */ word, /** @type {string[]} */ initials) =>
            `Restriction secrète : les initiales des mots, lues dans l’ordre, épèlent ${word.toUpperCase()} : la phrase a exactement ${initials.length} mots, qui commencent par ${initials.join(', ')}. `,
        onevowel: (/** @type {string} */ vowel, /** @type {string[]} */ others) =>
            `Restriction secrète : la seule voyelle de toute la phrase est ${vowel.toUpperCase()} : aucun mot ne porte ${others.join(', ')}, accentué ou non. `,
        carries: (/** @type {string} */ letter, /** @type {string} */ others) =>
            `Restriction secrète : tous les mots de la phrase portent la lettre ${letter.toUpperCase()}, et ils ne commencent pas tous par elle. Qu’aucune autre lettre ne soit portée par tous les mots (regarde surtout ${others}). `,
        vowelstart: () =>
            `Restriction secrète : tous les mots de la phrase commencent par une voyelle (a, e, i, o, u). Qu’ils ne commencent pas tous par la même lettre, et qu’aucune lettre ne soit portée par tous les mots. `,
        without: (/** @type {string} */ letter, /** @type {string} */ marked, /** @type {string} */ others) =>
            `Restriction secrète : aucun mot de la phrase ne porte la lettre ${letter.toUpperCase()}${marked ? ` (ni ${marked})` : ''}. La phrase porte au moins une fois chacune de ces autres lettres : ${others}. Avant de répondre, regarde la phrase lettre par lettre. `,
        ask: () => 'Réponds UNIQUEMENT par du JSON valide : {"phrases":["…","…","…","…","…"]}, cinq phrases différentes qui obéissent à tout. Rien d’autre.'
    })
});

/**
 * The model that writes a kind's phrase: the quick one, but the one that
 * thinks for a letter left out or a single vowel (measured — the header of
 * this file).
 * @param {string} kind
 */
export const modelFor = (kind) => (HARD_KINDS.includes(kind) ? THINKING_MODEL : SAPPHO_MODEL);

/**
 * What a call for a phrase asks of the model: room for the five phrases of
 * an answer, and for a thinking model's thinking, which turns over longer
 * than the phrases. A kind the quick model writes is asked of the model
 * that thinks with `thinking`.
 * @param {string} kind
 * @param {boolean} [thinking]
 * @returns {{ max_tokens: number, temperature: number, reasoning_effort?: 'low' }}
 */
export const phraseCall = (kind, thinking = HARD_KINDS.includes(kind)) =>
    thinking ? { max_tokens: 2500, temperature: 0.7, reasoning_effort: /** @type {'low'} */ ('low') } : { max_tokens: 440, temperature: 0.9 };

/**
 * The other letters a secret is told apart from, as a line: those of its
 * kind's list, or the other vowels.
 * @param {string} kind
 * @param {string} locale
 * @param {string} param
 * @param {(one: string) => string} say
 */
const apart = (kind, locale, param, say) =>
    parametersOf(kind, locale)
        .filter((one) => one !== param && one.toLowerCase() !== param.toLowerCase())
        .map(say)
        .join(', ');

/**
 * What Gulliver is told to write the phrase of a secret.
 * @param {Lang} locale
 * @param {{ kind: string, param: string }} secret
 * @returns {string}
 */
export function phrasePrompt(locale, secret) {
    const script = WORDS[locale] ?? WORDS.en;
    const { kind, param } = secret;
    const cap = (/** @type {string} */ one) => one.toUpperCase();
    const rule =
        kind === 'tautogram'
            ? script.tautogram(param)
            : kind === 'acrostic'
              ? script.acrostic(param, [...param].map(cap))
              : kind === 'onevowel'
                ? script.onevowel(param, VOWELS.filter((one) => one !== param).flatMap((one) => [one.toUpperCase(), ...marksOf(locale, one)]))
                : kind === 'carries'
                  ? script.carries(param, apart('carries', locale, param, cap))
                  : kind === 'vowelstart'
                    ? script.vowelstart()
                    : kind === 'without'
                      ? script.without(param, marksOf(locale, param).join(', '), LETTERS[locale]?.without.filter((one) => one !== param).map(cap).join(', ') ?? '')
                      : '';
    return `${script.intro()}${script.size(RULETA.words[0], RULETA.words[1], RULETA.letters[0], RULETA.letters[1])}${script.words()}${rule}${script.ask()}`;
}

/**
 * The phrases in a model's answer, in its order, wherever it put them: a JSON
 * object with several under a telling name or with one, a JSON array of
 * them, or a bare sentence. Nothing when none could be read.
 * @param {string} raw
 * @returns {string[]}
 */
export function parsePhrases(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return [];
    const parsed = jsonIn(text);
    /** @param {unknown} one */
    const line = (one) => (typeof one === 'string' ? one.trim() : '');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const name of ['phrases', 'frases', 'candidates']) {
            const list = parsed[name];
            if (Array.isArray(list)) return list.map(line).filter(Boolean);
        }
        const one = [parsed.phrase, parsed.sentence, parsed.text, parsed.frase].map(line).filter(Boolean);
        if (one.length) return one;
        return [];
    }
    if (Array.isArray(parsed)) return parsed.map(line).filter(Boolean);
    if (typeof parsed === 'string') return [parsed.trim()].filter(Boolean);
    if (/^[{\[]/.test(text.replace(/^```(?:json)?\s*/i, ''))) return [];
    // A bare sentence: the first line that has letters of its own.
    const bare = text
        .split(/\r?\n/)
        .map((row) => row.replace(/^["'«“]+|["'»”.]+$/g, '').trim())
        .find((row) => /\p{L}/u.test(row) && row.split(/\s+/).length >= 4);
    return bare ? [bare] : [];
}

/** The first phrase in a model's answer; empty when there is none. @param {string} raw */
export const parsePhrase = (raw) => parsePhrases(raw)[0] ?? '';

/**
 * Write the phrase of a secret: the first of Gulliver's that may be the
 * round's, among the phrases of at most three writings — five are asked for
 * in each. Null when none may — and then the caller reads the reserve. A
 * writing that does not come is asked again. For the day's own phrase
 * (`lastResort`), when the quick model has written nothing, the model that
 * thinks is asked once before the reserve is read, so that a day's phrase is
 * Gulliver's every day (the user's word, 2026-12-20); a round played again,
 * which scores nothing, is never asked of it.
 * @param {Engine} ai
 * @param {Lang} locale
 * @param {{ kind: string, param: string }} secret
 * @param {((text: string) => string[]) | null} [unknownOf] The language's table of words, to refuse a word that is not the language's.
 * @param {boolean} [lastResort] Whether the model that thinks may be asked once more.
 * @returns {Promise<{ phrase: string, model: string, attempts: number, faults: number } | null>}
 */
export async function writePhrase(ai, locale, secret, unknownOf = null, lastResort = false) {
    // The writings asked for, in order: the kind's own model, three times at most, and then the model that thinks once.
    const writings = Array.from({ length: RULETA.attempts }, () => ({ model: modelFor(secret.kind), call: phraseCall(secret.kind) }));
    if (lastResort && !HARD_KINDS.includes(secret.kind)) writings.push({ model: THINKING_MODEL, call: phraseCall(secret.kind, true) });
    /** @type {string[]} */
    const refused = [];
    let faults = 0;
    for (const [index, writing] of writings.entries()) {
        const attempt = index + 1;
        try {
            const answer = await ai.run(writing.model, {
                messages: [{ role: 'system', content: phrasePrompt(locale, secret) }],
                ...writing.call
            });
            // The phrases of the answer, in its order: the first that may be the round's.
            /** @type {string[]} */
            const nothing = [];
            const verdict = parsePhrases(textOf(answer))
                .map((one) => checkPhrase(one, secret.kind, secret.param, locale, unknownOf))
                .find((one) => {
                    if (one.ok) return true;
                    nothing.push(one.reason);
                    return false;
                });
            if (verdict) {
                // What the server's log sees: counts and reasons, never a letter of the phrase.
                if (refused.length) console.log(`[ruleta] ${locale} ${secret.kind}: kept on the writing ${attempt}, after ${refused.join(', ')}`);
                return { phrase: verdict.words.join(' '), model: writing.model, attempts: attempt, faults };
            }
            refused.push(nothing.join(', ') || 'no phrase in the answer');
        } catch {
            faults++;
            refused.push('no answer');
        }
    }
    console.log(`[ruleta] ${locale} ${secret.kind}: no phrase of Gulliver's may be kept (${refused.join(', ')})`);
    return null;
}

/** The words of a phrase as they are kept: for a test to read what was written. @param {string} phrase */
export const keptPhrase = (phrase) => phraseWords(phrase).join(' ');
