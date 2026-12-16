// src/lib/server/basta-gulliver.js
// Gulliver at a game of Basta, in two parts. He plays the day's sheet first:
// the answers anyone would write, made once a day for a language and a
// variant. And when a round closes he referees it, saying of each answer
// whether it belongs to its line. He speaks of the word, never of who wrote
// it. The prompts are built from the variant's lines, so the classic's are
// what they have always been and a variant's say only what it changes.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/basta-rules.js').Variant} Variant */

import { CATEGORY_IDS, linesOf, namedVariant, variantOf } from '#lib/oulipo/basta-rules.js';
import { SAPPHO_MODEL, THINKING_MODEL } from './sappho-persona.js';
import { responseText } from './oulipo-sappho.js';

/** The lines as the prompts name them to the referee. */
const NAMES = Object.freeze({
    en: Object.freeze({
        name: 'First name',
        animal: 'Animal',
        fruit: 'Fruit or vegetable',
        place: 'Country or city',
        thing: 'Thing',
        hero: 'Character from a book',
        verb: 'Verb',
        five: 'Five-letter word',
        tongue: 'Language',
        big: 'Something that will not fit in a suitcase'
    }),
    es: Object.freeze({
        name: 'Nombre',
        animal: 'Animal',
        fruit: 'Fruta o verdura',
        place: 'País o ciudad',
        thing: 'Cosa',
        hero: 'Personaje de un libro',
        verb: 'Verbo',
        five: 'Palabra de cinco letras',
        tongue: 'Idioma',
        big: 'Algo que no cabe en una maleta'
    }),
    fr: Object.freeze({
        name: 'Prénom',
        animal: 'Animal',
        fruit: 'Fruit ou légume',
        place: 'Pays ou ville',
        thing: 'Objet',
        hero: 'Personnage d’un livre',
        verb: 'Verbe',
        five: 'Mot de cinq lettres',
        tongue: 'Langue',
        big: 'Quelque chose qui ne tient pas dans une valise'
    })
});

/**
 * What the referee is told a line holds, a clause a line, in the order he
 * reads them. The classic's five are the sentences he has always been given.
 */
const DEFINITIONS = Object.freeze({
    en: Object.freeze({
        name: 'a first name is a person’s given name, of any origin',
        animal: 'an animal is a real one',
        fruit: 'a fruit or vegetable is a plant or what it gives, to eat',
        place: 'a country or city is a real one, under its English name or its own',
        thing: 'a thing is any object or article, of a brand or not',
        hero: 'a character from a book is someone a novel or a story tells of, of any book, and stands under his own name even when the book is foreign',
        verb: 'a verb is one in the infinitive, as to run or to sleep',
        five: 'a five-letter word is a real word of the language, a single word',
        tongue: 'a language is one that is spoken, under its English name or its own',
        big: 'something that will not fit in a suitcase is any thing too large for a suitcase one travels with'
    }),
    es: Object.freeze({
        name: 'un nombre es un nombre de pila de persona, de cualquier origen',
        animal: 'un animal es uno real',
        fruit: 'una fruta o verdura es una planta o lo que da, para comer',
        place: 'un país o ciudad es uno real, con su nombre en español o con el propio',
        thing: 'una cosa es cualquier objeto o artículo, de marca o no',
        hero: 'un personaje es alguien de quien habla un libro o un cuento, de cualquier libro, y vale con su nombre propio aunque el libro sea extranjero',
        verb: 'un verbo está en infinitivo, como correr o dormir',
        five: 'una palabra de cinco letras es una palabra real de la lengua, una sola palabra',
        tongue: 'un idioma es una lengua que se habla, con su nombre en español o con el propio',
        big: 'algo que no cabe en una maleta es cualquier cosa demasiado grande para una maleta de viaje'
    }),
    fr: Object.freeze({
        name: 'un prénom est le prénom d’une personne, de toute origine',
        animal: 'un animal en est un réel',
        fruit: 'un fruit ou légume est une plante ou ce qu’elle donne, à manger',
        place: 'un pays ou une ville en est un réel, sous son nom français ou sous le sien',
        thing: 'un objet est n’importe quel objet ou article, de marque ou non',
        hero: 'un personnage est quelqu’un dont parle un livre ou un récit, de n’importe quel livre, et il vaut sous son nom propre même si le livre est étranger',
        verb: 'un verbe est à l’infinitif, comme courir ou dormir',
        five: 'un mot de cinq lettres est un mot réel de la langue, un seul mot',
        tongue: 'une langue en est une qui se parle, sous son nom français ou sous le sien',
        big: 'quelque chose qui ne tient pas dans une valise est toute chose trop grande pour une valise de voyage'
    })
});

/** The rest of what the referee is told, by language. */
const REFEREE = Object.freeze({
    en: Object.freeze({
        intro:
            'You are Gulliver, the referee of Basta on oulipo.party: a traveller who has seen animals, markets, countries, cities and objects of many lands. ' +
            'You are given the letter of the day and the answers of one sheet, each with its category. Say of each whether it stands: ',
        joiner: '; ',
        language:
            'Before anything else, the answer has to be a word in English: if it is a word of another language, it does not stand, even when it is of the category. ',
        properNames: 'A character stands under its own name, from whatever language its book comes. ',
        sayLanguage: 'Say so: “it is a word in Spanish”. ',
        ofTheWord: 'You speak of the word, never of who wrote it: you say nothing of spelling, style or the person. ',
        json:
            'Reply ONLY with valid JSON: {"v":[{"lang":true,"ok":true},{"lang":false,"ok":false,"why":"it is a word in Spanish"}]}, one object per answer and in the same order. ' +
            '"lang" is false when the answer is a word of another language (in an English sheet, “cow” is lang true and “vaca” is lang false), and then ok is false too. ' +
            '"ok" is false when the word is not of its category. ' +
            '"why" comes whenever something does not stand, in a few words that say what the word is: "it is a word in Spanish", "it is a thing, not an animal". Never a false without a why.',
        sheet: 'Sheet language: English. An answer that is not in English does not stand.',
        ask: 'JSON only:',
        letter: 'Letter'
    }),
    es: Object.freeze({
        intro:
            'Eres Gulliver, el árbitro de Basta en oulipo.party: un viajero que ha conocido animales, mercados, países, ciudades y objetos de muchas partes. ' +
            'Recibes la letra del día y las respuestas de una hoja, cada una con su categoría. Di de cada una si vale: ',
        joiner: '; ',
        language: 'Antes de nada, la respuesta tiene que ser una palabra en español: si es una palabra en inglés o en otro idioma, no vale, aunque sea de la categoría. ',
        properNames: 'Un personaje vale con su nombre propio, venga su libro del idioma que venga. ',
        sayLanguage: 'Dilo así: «es una palabra en inglés». ',
        ofTheWord: 'Hablas de la palabra, nunca de quien la escribió: no dices nada de la ortografía, el estilo ni la persona. ',
        json:
            'Responde SOLO con JSON válido: {"v":[{"lang":true,"ok":true},{"lang":false,"ok":false,"why":"es una palabra en inglés"}]}, un objeto por respuesta y en el mismo orden. ' +
            '"lang" es false cuando la respuesta es una palabra en inglés o en otro idioma (en español, «vaca» es lang true y «cow» es lang false), y entonces ok es false también. ' +
            '"ok" es false cuando la palabra no es de su categoría. ' +
            '"why" va siempre que algo no valga, en pocas palabras que digan qué es la palabra: "es una palabra en inglés", "es una cosa, no un animal". Nunca un false sin why.',
        sheet: 'Idioma de la hoja: español. Una respuesta que no esté en español no vale.',
        ask: 'Solo JSON:',
        letter: 'Letra'
    }),
    fr: Object.freeze({
        intro:
            'Tu es Gulliver, l’arbitre de Basta sur oulipo.party : un voyageur qui a vu des animaux, des marchés, des pays, des villes et des objets de bien des contrées. ' +
            'Tu reçois la lettre du jour et les réponses d’une feuille, chacune avec sa catégorie. Dis de chacune si elle vaut : ',
        joiner: ' ; ',
        language: 'Avant toute chose, la réponse doit être un mot en français : si c’est un mot en anglais ou dans une autre langue, elle ne vaut pas, même si elle est de la catégorie. ',
        properNames: 'Un personnage vaut sous son nom propre, de quelque langue que vienne son livre. ',
        sayLanguage: 'Dis-le ainsi : « c’est un mot en anglais ». ',
        ofTheWord: 'Tu parles du mot, jamais de qui l’a écrit : tu ne dis rien de l’orthographe, du style ni de la personne. ',
        json:
            'Réponds UNIQUEMENT par du JSON valide : {"v":[{"lang":true,"ok":true},{"lang":false,"ok":false,"why":"c’est un mot en anglais"}]}, un objet par réponse et dans le même ordre. ' +
            '"lang" est false quand la réponse est un mot d’une autre langue (en français, « vache » est lang true et « cow » est lang false), et alors ok est false aussi. ' +
            '"ok" est false quand le mot n’est pas de sa catégorie. ' +
            '"why" vient chaque fois que quelque chose ne vaut pas, en peu de mots qui disent ce qu’est le mot : "c’est un mot en anglais", "c’est un objet, pas un animal". Jamais un false sans why.',
        sheet: 'Langue de la feuille : français. Une réponse qui n’est pas en français ne vaut pas.',
        ask: 'JSON uniquement :',
        letter: 'Lettre'
    })
});

/** The rest of what Gulliver is told to play a sheet, by language. */
const PLAY = Object.freeze({
    en: Object.freeze({
        intro: (/** @type {string} */ letter) =>
            `You are Gulliver, on oulipo.party, playing Basta in English. Answer as someone playing fast does: the first thing that comes to mind in each category, what most people would write. `,
        lines: (/** @type {string} */ names) => `The categories, in this order: ${names}. `,
        ask: 'Reply ONLY with valid JSON',
        start: (/** @type {string} */ letter) => `One word or a short expression per category, in English, each beginning with the letter ${letter}. JSON only.`,
        noLetter: (/** @type {string} */ letter, /** @type {string} */ forbidden) =>
            `One word or a short expression per category, in English, each beginning with the letter ${letter} and holding no letter ${forbidden} anywhere. JSON only.`,
        end: (/** @type {string} */ letter) => `One word or a short expression per category, in English, each ending with the letter ${letter}, however it begins. JSON only.`,
        lineJoiner: ', '
    }),
    es: Object.freeze({
        intro: () => 'Eres Gulliver, en oulipo.party, jugando Basta en español. Contesta como quien juega rápido: lo primero que se te viene a la cabeza en cada categoría, lo que escribiría cualquiera. ',
        lines: (/** @type {string} */ names) => `Las categorías, en este orden: ${names}. `,
        ask: 'Responde SOLO con JSON válido',
        start: (/** @type {string} */ letter) => `Una palabra o una expresión corta por categoría, en español, cada una empezando por la letra ${letter}. Solo JSON.`,
        noLetter: (/** @type {string} */ letter, /** @type {string} */ forbidden) =>
            `Una palabra o una expresión corta por categoría, en español, cada una empezando por la letra ${letter} y sin que aparezca ninguna letra ${forbidden} en ninguna respuesta. Solo JSON.`,
        end: (/** @type {string} */ letter) => `Una palabra o una expresión corta por categoría, en español, cada una terminando con la letra ${letter}, por la que empiece no importa. Solo JSON.`,
        lineJoiner: ', '
    }),
    fr: Object.freeze({
        intro: () => 'Tu es Gulliver, sur oulipo.party, et tu joues à Basta en français. Réponds comme quelqu’un qui joue vite : la première chose qui vient dans chaque catégorie, ce que la plupart écriraient. ',
        lines: (/** @type {string} */ names) => `Les catégories, dans cet ordre : ${names}. `,
        ask: 'Réponds UNIQUEMENT par du JSON valide',
        start: (/** @type {string} */ letter) => `Un mot ou une expression courte par catégorie, en français, commençant chacun par la lettre ${letter}. JSON uniquement.`,
        noLetter: (/** @type {string} */ letter, /** @type {string} */ forbidden) =>
            `Un mot ou une expression courte par catégorie, en français, commençant chacun par la lettre ${letter} et sans aucune lettre ${forbidden} nulle part. JSON uniquement.`,
        end: (/** @type {string} */ letter) => `Un mot ou une expression courte par catégorie, en français, terminant chacun par la lettre ${letter}, par où qu’il commence. JSON uniquement.`,
        lineJoiner: ', '
    })
});

/** The classic, as the prompts know it. @type {Variant} */
const CLASSIC = /** @type {Variant} */ (variantOf('classico'));

/** A name from a table of names, by line id. @template {{ [id: string]: string }} T @param {T} names @param {string} id */
const named = (names, id) => names[/** @type {keyof T} */ (id)] ?? names[CATEGORY_IDS[0] ?? 'name'];

/**
 * The lines the prompts work with: those of `variant`, or the classic's.
 * @param {string} [variant]
 * @returns {Variant}
 */
function played(variant = 'classico') {
    return namedVariant(variant) ?? CLASSIC;
}

/**
 * What Gulliver is told to play the sheet of a letter in a variant.
 * @param {Lang} locale
 * @param {string} letter
 * @param {string} [variant]
 * @param {string} [forbidden] The letter the variant forbids that day, if any
 * @returns {string}
 */
export function playPrompt(locale, letter, variant = 'classico', forbidden = '') {
    const one = played(variant);
    const script = PLAY[locale] ?? PLAY.en;
    const ids = linesOf(one).map((line) => line.id);
    const shape = `{${ids.map((id) => `"${id}":"…"`).join(',')}}`;
    // The classic's keys say what they are; a variant's are named.
    const lines = one.id === CLASSIC.id ? '' : script.lines(ids.map((id) => named(NAMES[locale] ?? NAMES.en, id).toLowerCase()).join(script.lineJoiner));
    const rule =
        one.rule === 'noLetter' ? script.noLetter(letter, forbidden) : one.rule === 'end' ? script.end(letter) : script.start(letter);
    return `${script.intro(letter)}${script.ask}: ${shape}. ${lines}${rule}`;
}

/**
 * What Gulliver is told to referee a sheet of a variant: the system prompt,
 * and the words of the user's that change with the sheet.
 * @param {Lang} locale
 * @param {string} [variant]
 * @returns {{ system: string, user: (letter: string, items: { id: string, word: string }[]) => string }}
 */
export function refereePrompt(locale, variant = 'classico') {
    const one = played(variant);
    const script = REFEREE[locale] ?? REFEREE.en;
    const definitions = DEFINITIONS[locale] ?? DEFINITIONS.en;
    const names = NAMES[locale] ?? NAMES.en;
    const ids = linesOf(one).map((line) => line.id);
    const clauses = ids.map((id) => definitions[/** @type {keyof typeof DEFINITIONS.en} */ (id)]);
    const system =
        script.intro +
        `${clauses.join(script.joiner)}. ` +
        script.language +
        (ids.includes('hero') ? script.properNames : '') +
        script.sayLanguage +
        script.ofTheWord +
        script.json;
    return {
        system,
        user: (letter, items) =>
            `${script.letter}: ${letter}\n${items.map((item, i) => `${i + 1}. ${named(names, item.id)}: ${item.word}`).join('\n')}\n${script.sheet}\n\n${script.ask}`
    };
}

/** Extract text from either `{ response }` or OpenAI-style `{ choices }`. @param {unknown} answer */
export function textOf(answer) {
    const direct = responseText(answer);
    if (direct) return direct;
    const out = /** @type {any} */ (answer);
    return String(out?.choices?.[0]?.message?.content ?? out?.choices?.[0]?.text ?? '').trim();
}

/**
 * Take a model's `why` as it may be written: one line, no longer than `at` characters.
 * @param {unknown} raw
 * @param {number} [at]
 */
export function cleanWhy(raw, at = 90) {
    if (typeof raw !== 'string') return '';
    const line = raw
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .replace(/[\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(?:gulliver\s*:\s*)/i, '')
        .replace(/^["'«“]+|["'»”]+$/g, '')
        .trim();
    if (!line || line.startsWith('{') || line.startsWith('[')) return '';
    return line.slice(0, at);
}

/**
 * The JSON in a model's answer, wherever it put it: fenced, wrapped in words,
 * or given as an array where an object was asked for. Null when nothing parses.
 * @param {string} raw
 * @returns {any}
 */
export function jsonIn(raw) {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    for (const candidate of [cleaned.match(/\{[\s\S]*\}/)?.[0], cleaned.match(/\[[\s\S]*\]/)?.[0], cleaned]) {
        if (!candidate) continue;
        try {
            return JSON.parse(candidate);
        } catch {
            // The next shape.
        }
    }
    const from = cleaned.search(/[{[]/);
    const to = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
    if (from >= 0 && to > from) {
        try {
            return JSON.parse(cleaned.slice(from, to + 1));
        } catch {
            // Nothing in it to read.
        }
    }
    return null;
}

/**
 * Gulliver's sheet out of his answer: a word for each line of the variant,
 * or null when there is nothing to read.
 * @param {string} raw
 * @param {string} [variant]
 * @returns {{ [category: string]: string } | null}
 */
export function parseSheet(raw, variant = 'classico') {
    const ids = linesOf(played(variant)).map((line) => line.id);
    const parsed = jsonIn(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    /** @type {{ [category: string]: string }} */
    const sheet = {};
    if (Array.isArray(parsed)) {
        parsed.slice(0, ids.length).forEach((one, i) => {
            if (typeof one === 'string' || typeof one === 'number') sheet[ids[i] ?? ''] = String(one);
        });
    } else {
        const source = [parsed, parsed.answers, parsed.sheet, parsed.v, parsed.results].find(
            (one) => one && typeof one === 'object' && !Array.isArray(one) && ids.some((id) => id in one)
        );
        if (!source) return null;
        for (const id of ids) {
            const one = /** @type {Record<string, unknown>} */ (source)[id];
            if (typeof one === 'string' || typeof one === 'number') sheet[id] = String(one);
            else if (one && typeof one === 'object' && typeof /** @type {Record<string, unknown>} */ (one).word === 'string') {
                sheet[id] = String(/** @type {Record<string, unknown>} */ (one).word);
            }
        }
    }
    return Object.values(sheet).some((word) => word.trim()) ? sheet : null;
}

/**
 * A verdict as a model may write it: a boolean, a number, a word, or an
 * object with `ok` and, when he saw it so, `lang` false for a word of
 * another language.
 * @param {unknown} one
 */
export function readVerdict(one) {
    if (one === true || one === 1) return { ok: true, why: '' };
    if (one === false || one === 0) return { ok: false, why: '' };
    if (typeof one === 'string') {
        const word = one.trim().toLowerCase().replace(/[.!]+$/g, '');
        if (['si', 'sí', 'yes', 'oui', 'ok', 'vale', 'true'].includes(word)) return { ok: true, why: '' };
        if (['no', 'non', 'false'].includes(word)) return { ok: false, why: '' };
        return null;
    }
    if (one && typeof one === 'object' && !Array.isArray(one)) {
        const item = /** @type {Record<string, unknown>} */ (one);
        const flag = [item.ok, item.valid, item.vale, item.accept, item.stands].find((value) => typeof value === 'boolean');
        if (flag === undefined) return null;
        // He judges the language apart; a word he calls foreign does not stand, whatever else he says of it.
        const ownLanguage = item.lang !== false && item.idioma !== false && item.langue !== false;
        return { ok: flag && ownLanguage, why: cleanWhy(item.why ?? item.reason ?? item.razon ?? item.note) };
    }
    return null;
}

/**
 * Gulliver's verdicts out of his answer, one for each of `count` answers and
 * in their order; a place left null where nothing could be read, and null
 * altogether when none could.
 * @param {string} raw
 * @param {number} count
 * @returns={({ ok: boolean, why: string } | null)[] | null}
 */
export function parseVerdicts(raw, count) {
    const parsed = jsonIn(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const list = Array.isArray(parsed)
        ? parsed
        : [parsed.v, parsed.verdicts, parsed.results, parsed.answers, parsed.sheet].find((one) => Array.isArray(one));
    if (!list) return null;
    const read = Array.from({ length: count }, (_, i) => readVerdict(list[i]));
    return read.some((one) => one !== null) ? read : null;
}

/**
 * The variants whose sheet Gulliver writes with the model that thinks: a
 * letter left out, or one that must come last.
 * @type {Set<string>}
 */
const THOUGHT = new Set(['end', 'noLetter']);

/**
 * Ask Gulliver to play the sheet of a letter in a variant. In Sin E and Al
 * revés he writes with the model that thinks first: the quick one, asked for
 * a word ending with a letter, makes one up («Aardvarka», «naranje»,
 * «Hérisse», in every language, at any temperature), and told to leave a
 * letter out, writes «César», «Londres», «Hyène»: it held the rule in 25
 * sheets of 73 where the other held it in 15 of 17 (11 December 2026).
 * @param {Engine} ai
 * @param {Lang} locale
 * @param {string} letter
 * @param {string} [variant]
 * @param {string} [forbidden] The letter the variant forbids that day, if any
 * @returns {Promise<{ [category: string]: string }>}
 */
export async function gulliverPlays(ai, locale, letter, variant = 'classico', forbidden = '') {
    const thinking = THOUGHT.has(namedVariant(variant)?.rule ?? 'start');
    const answer = await ai.run(thinking ? THINKING_MODEL : SAPPHO_MODEL, {
        messages: [{ role: 'system', content: playPrompt(locale, letter, variant, forbidden) }],
        // The literary lines take a few words more; a thinking model needs room for its thinking.
        max_tokens: thinking ? 2000 : namedVariant(variant)?.id === 'literario' ? 130 : 90,
        temperature: 0.6,
        // It reasons before it answers; the least it will do is enough for a sheet.
        ...(thinking ? { reasoning_effort: 'low' } : {})
    });
    const raw = textOf(answer);
    if (!raw) throw new Error('Gulliver gave no sheet');
    const sheet = parseSheet(raw, variant);
    if (!sheet) throw new Error('Gulliver’s sheet could not be read');
    return sheet;
}

/**
 * Ask Gulliver to referee `items`: the answers of a sheet that the code could
 * not settle, each with its line.
 * @param {Engine} ai
 * @param {Lang} locale
 * @param {string} letter
 * @param {{ id: string, word: string }[]} items
 * @param {string} [variant]
 * @returns {Promise<(({ ok: boolean, why: string } | null)[] | null)>}
 */
export async function refereeVerdicts(ai, locale, letter, items, variant = 'classico') {
    const script = refereePrompt(locale, variant);
    const answer = await ai.run(SAPPHO_MODEL, {
        messages: [
            { role: 'system', content: script.system },
            { role: 'user', content: script.user(letter, items) }
        ],
        // Five verdicts with their why, and a line or two of margin.
        max_tokens: 260,
        temperature: 0
    });
    const raw = textOf(answer);
    if (!raw) throw new Error('Gulliver gave no verdicts');
    return parseVerdicts(raw, items.length);
}
