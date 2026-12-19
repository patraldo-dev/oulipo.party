// src/lib/server/miroir-gulliver.js
// Gulliver at Miroir: he writes the day's pool of a mirror, ten lines that
// hold the mirror's rule and speak of the day's subject, made once a day for
// a language. His poem is the first six of them in the order he wrote them,
// which a player sees only after sending theirs. His lines are held to the
// rule by the code — the same functions that judge anything else, the
// language's table of words among them — and what three writings leave short
// is filled from lines written by hand (src/lib/oulipo/miroir-reserves.js),
// so that a day is never left without a pool for want of a line or two.
//
// Who writes what was measured on 18 December 2026, on every word and every
// letter of the three languages, the lines judged by the code alone: ● Six
// words and ●● First word the quick model writes whole — 14 of 14 in each
// language and each word, 12 to 23 Neurons a call. ●●● No letter it cannot:
// told to leave a letter out it keeps the rule with nonsense («Tubos dólicos
// bailan»), and Mistral Small does the same; so that one is written by the
// model that thinks, at 8 to 14 of 14, about 130 Neurons a call, a third of
// the calls thinking for two thousand tokens and saying nothing — hence three
// writings, room for 2,500, and lines in reserve. The letters a day may leave
// out are only those he writes honestly (miroir-rules.js): without some he
// wrote two lines of fourteen, and the first pool of the day was then minutes
// in the coming, or missing. A mirror of a last ending was tried the same day
// and set aside: only the thinking model wrote it without sticking the ending
// on, at four times the cost of a word to begin with.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/miroir-rules.js').MiroirTerms} MiroirTerms */
/** @typedef {import('#lib/oulipo/miroir-rules.js').UnknownOf} UnknownOf */

import { MIROIR, keepLines, lettersOf } from '#lib/oulipo/miroir-rules.js';
import { reserveLines } from '#lib/oulipo/miroir-reserves.js';
import { SAPPHO_MODEL, THINKING_MODEL } from './sappho-persona.js';
import { jsonIn, textOf } from './basta-gulliver.js';

/** The letters that are a letter with something written over it, for the lipogram's prompt. */
const MARKED = Object.freeze({
    a: Object.freeze(['á', 'à', 'â', 'ä']),
    e: Object.freeze(['é', 'è', 'ê', 'ë']),
    i: Object.freeze(['í', 'ì', 'î', 'ï']),
    o: Object.freeze(['ó', 'ò', 'ô', 'ö'])
});

/**
 * The ways a forbidden letter may be written in a language, for the prompt to
 * name them. In French the letter E hides in the ligatures too.
 * @param {Lang} locale
 * @param {string} letter
 * @returns {string[]}
 */
export const marksOf = (locale, letter) => [
    ...(MARKED[/** @type {keyof typeof MARKED} */ (letter)] ?? []),
    ...(locale === 'fr' && letter === 'e' ? ['œ', 'æ'] : [])
];

/** What Gulliver is told to write a pool, by language and mirror. */
const LINES = Object.freeze({
    es: Object.freeze({
        intro: (/** @type {string} */ subject) =>
            `Eres Gulliver, en oulipo.party, y escribes el montón de líneas de Miroir en español. Cada quien arma después su poema tomando seis de estas líneas y poniéndolas en el orden que quiera: por eso cada línea tiene que sostenerse sola y tener sentido en cualquier posición. Todas hablan de lo mismo: ${subject}. Cada una dice algo distinto. Son versos cortos y concretos, de cosas que se ven, se oyen y se tocan; sin frases hechas, sin moralejas, sin explicar. No hace falta nombrar el tema. Nada de armas, de guerras ni de caza. `,
        count: () =>
            'Regla del espejo: cada línea tiene exactamente seis palabras. Palabra es lo que está entre dos espacios: «la luna» son dos palabras, «sin embargo» son dos, «luna,» es una, y un guion suelto no es ninguna. Cuenta antes de escribir. Nunca partas una palabra en dos para llegar a seis. Sin cifras. ',
        first: (/** @type {string} */ word) =>
            `Regla del espejo: todas las líneas empiezan con la palabra «${word}»: es la primera palabra de la línea, tal cual, y después sigue lo que quieras. Dos líneas no dicen lo mismo. `,
        lipogram: (/** @type {string} */ letter, /** @type {string[]} */ marked) =>
            `Regla del espejo: ninguna línea lleva la letra ${letter.toUpperCase()}: ${marked.length ? `ni ${letter}, ni ${marked.join(', ')}, en ninguna palabra` : `${letter}, en ninguna palabra`}. Antes de responder, mira cada línea letra por letra y cambia toda línea que tenga una ${letter.toUpperCase()}. `,
        ask: (/** @type {number} */ n) =>
            `Escribe ${n} líneas, distintas entre sí. Responde SOLO con JSON válido: {"lines":["primera línea","segunda línea"]}. Nada más.`
    }),
    en: Object.freeze({
        intro: (/** @type {string} */ subject) =>
            `You are Gulliver, on oulipo.party, writing the pool of lines for Miroir in English. Each player then builds a poem by taking six of these lines and setting them in whatever order they like: so every line has to stand on its own and make sense in any position. All of them speak of one thing: ${subject}. Each says something different. Short, concrete verses, of things seen, heard and touched; no set phrases, no morals, no explaining. The subject need not be named. Nothing of weapons, wars or hunting. `,
        count: () =>
            'The mirror’s rule: every line has exactly six words. A word is what stands between two spaces: “the moon” is two words, “however,” is one, and a dash on its own is none. Count before you write. Never split one word in two to make six. No figures. ',
        first: (/** @type {string} */ word) =>
            `The mirror’s rule: every line begins with the word “${word}”: it is the first word of the line, as written, and anything may follow. No two lines say the same. `,
        lipogram: (/** @type {string} */ letter, /** @type {string[]} */ marked) =>
            `The mirror’s rule: no line carries the letter ${letter.toUpperCase()}: ${marked.length ? `not ${letter}, nor ${marked.join(', ')}, in any word` : `${letter}, in any word`}. Before you answer, look at each line letter by letter and change any line that has a ${letter.toUpperCase()} in it. `,
        ask: (/** @type {number} */ n) =>
            `Write ${n} lines, all different. Reply ONLY with valid JSON: {"lines":["first line","second line"]}. Nothing else.`
    }),
    fr: Object.freeze({
        intro: (/** @type {string} */ subject) =>
            `Tu es Gulliver, sur oulipo.party, et tu écris le tas de lignes de Miroir en français. Chacun compose ensuite son poème en prenant six de ces lignes et en les rangeant dans l’ordre qui lui plaît : chaque ligne doit donc se tenir seule et avoir sens à n’importe quelle place. Toutes parlent d’une même chose : ${subject}. Chacune dit autre chose. Des vers courts et concrets, de choses vues, entendues et touchées ; pas de phrases toutes faites, pas de morale, pas d’explication. Il n’est pas nécessaire de nommer le sujet. Rien d’armes, de guerres ni de chasse. `,
        count: () =>
            'Règle du miroir : chaque ligne a exactement six mots. Un mot est ce qui se trouve entre deux espaces : « la lune » fait deux mots, « l’amour » en fait un, et un tiret seul n’en fait aucun. Compte avant d’écrire. Ne coupe jamais un mot en deux pour arriver à six. Pas de chiffres. ',
        first: (/** @type {string} */ word) =>
            `Règle du miroir : toutes les lignes commencent par le mot « ${word} » : c’est le premier mot de la ligne, tel quel, et ensuite ce que tu veux. Deux lignes ne disent pas la même chose. `,
        lipogram: (/** @type {string} */ letter, /** @type {string[]} */ marked) =>
            `Règle du miroir : aucune ligne ne porte la lettre ${letter.toUpperCase()} : ${marked.length ? `ni ${letter}, ni ${marked.join(', ')}, dans aucun mot` : `${letter}, dans aucun mot`}. Avant de répondre, regarde chaque ligne lettre par lettre et change toute ligne qui a un ${letter.toUpperCase()}. `,
        ask: (/** @type {number} */ n) =>
            `Écris ${n} lignes, toutes différentes. Réponds UNIQUEMENT par du JSON valide : {"lines":["première ligne","deuxième ligne"]}. Rien d’autre.`
    })
});

/**
 * The model that writes a mirror's lines: the quick one for the two light
 * mirrors, the one that thinks for a letter left out (measured — the header
 * of this file).
 * @param {string} mirror
 */
export const modelFor = (mirror) => (mirror === 'lipogram' ? THINKING_MODEL : SAPPHO_MODEL);

/**
 * What a call for the lines asks of the model: room for fourteen lines, and
 * for a thinking model's thinking — more for a letter left out, which it
 * turns over longer.
 * @param {string} mirror
 * @returns {{ max_tokens: number, temperature: number, reasoning_effort?: 'low' }}
 */
export const linesCall = (mirror) => ({
    max_tokens: mirror === 'lipogram' ? 2500 : 700,
    temperature: 0.7,
    ...(mirror === 'lipogram' ? { reasoning_effort: 'low' } : {})
});

/**
 * What Gulliver is told to write the lines of a pool.
 * @param {Lang} locale
 * @param {string} mirror
 * @param {MiroirTerms} terms
 * @param {string} [subject]
 * @returns {string}
 */
export function linesPrompt(locale, mirror, terms, subject = '') {
    const script = LINES[locale] ?? LINES.en;
    const rule = mirror === 'count' ? script.count() : mirror === 'first' ? script.first(terms.first) : script.lipogram(terms.forbidden, marksOf(locale, terms.forbidden));
    return `${script.intro(subject)}${rule}${script.ask(MIROIR.candidates)}`;
}

/**
 * The lines in a model's answer, wherever he put them: an array, or an object
 * holding one under a telling name. Empty when nothing could be read.
 * @param {string} raw
 * @returns {string[]}
 */
export function parseLines(raw) {
    const parsed = jsonIn(raw);
    if (!parsed) return [];
    const list = Array.isArray(parsed)
        ? parsed
        : [parsed.lines, parsed.v, parsed.verses, parsed.results].find((one) => Array.isArray(one)) ?? [];
    return list
        .map((/** @type {any} */ one) => (typeof one === 'string' ? one : typeof one?.line === 'string' ? one.line : typeof one?.text === 'string' ? one.text : ''))
        .filter((/** @type {string} */ one) => one.trim());
}

/**
 * The pool of a mirror out of Gulliver's writings: the lines that hold the
 * rule, each once, the first ten in the order they came. He is asked up to
 * three times, keeping what each writing adds; what is still short comes from
 * the lines written by hand, which hold the rule as he was asked to.
 * @param {Engine} ai
 * @param {Lang} locale
 * @param {string} mirror
 * @param {MiroirTerms} terms
 * @param {string} [subject]
 * @param {UnknownOf | null} [unknownOf] The language's table of words, to refuse a line that is not the language's.
 * @returns {Promise<{ lines: string[], model: string, reserved: number, faults: number }>}
 */
export async function writeLines(ai, locale, mirror, terms, subject = '', unknownOf = null) {
    const model = modelFor(mirror);
    /** @type {string[]} */
    const lines = [];
    const seen = new Set();
    const take = (/** @type {string[]} */ kept) => {
        for (const line of kept) {
            const key = lettersOf(line);
            if (seen.has(key)) continue;
            seen.add(key);
            lines.push(line);
        }
    };
    let faults = 0;
    let writings = 0;
    for (let attempt = 0; attempt < MIROIR.attempts && lines.length < MIROIR.pool; attempt++) {
        try {
            const answer = await ai.run(model, {
                messages: [{ role: 'system', content: linesPrompt(locale, mirror, terms, subject) }],
                ...linesCall(mirror)
            });
            take(keepLines(parseLines(textOf(answer)), mirror, terms, unknownOf).kept);
            writings++;
        } catch {
            // A writing that did not come: the next is asked, and the reserve waits.
            faults++;
        }
    }
    const before = lines.length;
    take(keepLines(reserveLines(locale, mirror, terms), mirror, terms, unknownOf).kept);
    const reserved = Math.max(0, Math.min(lines.length, MIROIR.pool) - before);
    // What a pool was made of, for the server's log: counts alone, never a line.
    console.log(`[miroir] ${locale} ${mirror} ${terms.forbidden}: ${Math.min(before, MIROIR.pool)} lines of Gulliver's in ${writings} writing(s)${faults ? `, ${faults} that did not come` : ''}, ${reserved} from the reserve`);
    return { lines: lines.slice(0, MIROIR.pool), model, reserved, faults };
}

/**
 * Gulliver's poem of a pool: its first six lines, in the order he wrote them.
 * He was asked for lines that stand on their own, and he writes them in the
 * order of a poem of his own; the pool is shown shuffled, so nobody sees
 * which they are before choosing.
 * @param {string[]} lines
 * @returns {number[]}
 */
export const hisPoem = (lines) => Array.from({ length: Math.min(MIROIR.poem, lines.length) }, (_, place) => place);
