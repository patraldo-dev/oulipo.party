// src/lib/oulipo/canon/index.js
// The bank of the Aduana, in the three languages of the site: the texts cut from their Wikisource
// pages (fables, poems, the openings of novels, speeches, songs, documents — public domain, or old
// and anonymous) and, beside them, the leads of articles of Wikipedia, pinned to the revision that
// was read. The banks are modules, written by scripts/customs-canon.mjs and scripts/customs-wiki.mjs
// from the pages they name; nothing here is changed by hand. Each text carries its lines and its
// swaps — the words a day may change, each with its tier — and canon/deal.js makes a day of them.
import es from './es.js';
import en from './en.js';
import fr from './fr.js';
import wikiEs from './wiki-es.js';
import wikiEn from './wiki-en.js';
import wikiFr from './wiki-fr.js';

/** @typedef {import('../types.js').Lang} Lang */
/** @typedef {{ jarring: string, medium: string, sneaky: string }} Tier */
/**
 * A text as a day takes it.
 * @typedef {Object} CanonText
 * @property {string} id
 * @property {'text' | 'encyclopedia'} register `text`: a text of literature, history or song; `encyclopedia`: the lead of an article.
 * @property {'lines' | 'sentences'} flow `lines`: a verse or a paragraph on each line; `sentences`: the sentences of a lead, run on with a space between them.
 * @property {string} kind What it is, for the first hint (`poem`, `fable`, `speech`…); `article` for a lead.
 * @property {string} title
 * @property {string} author
 * @property {boolean} anonymous
 * @property {number | null} year
 * @property {number | null} century
 * @property {string[]} lines With `''` between stanzas and paragraphs.
 * @property {{ line: number, word: string, with: string, tier: 'jarring' | 'medium' | 'sneaky' }[]} swaps The words a day may change.
 * @property {string} link Where it was read: its Wikisource page, or the revision of its article.
 */

/** The day the bank opened in a language: the first cycle begins there. */
export const SINCE = Object.freeze(/** @type {Record<Lang, string>} */ ({ es: '2026-12-25', en: '2026-12-25', fr: '2026-12-25' }));

/**
 * How many days each cycle of a language ran — the bank's length when the cycle began — from the
 * first cycle on; the last length named holds until another is named. When a bank grows, its new
 * length is named here for the cycle after the one in progress (the entries between, if any, repeat
 * the length before): a growth never deals a text twice running, nor skips one. The test of the
 * bank holds the last entry equal to the bank's length.
 */
export const CYCLES = Object.freeze(/** @type {Record<Lang, readonly number[]>} */ ({ es: [52], en: [90], fr: [70] }));

/** What each article is called on the page: Wikipedia titles some by their scientific name. */
const NAME = Object.freeze(
    /** @type {Record<Lang, Record<string, string>>} */
    ({
        es: { 'chichen-itza': 'Chichén Itzá', luna: 'la Luna', agua: 'el agua', chocolate: 'el chocolate', futbol: 'el fútbol', 'egipto-antiguo': 'el Antiguo Egipto', gioconda: 'la Gioconda', beethoven: 'Ludwig van Beethoven', 'segunda-guerra-mundial': 'la Segunda Guerra Mundial', 'gran-muralla': 'la Gran Muralla china', ajolote: 'el ajolote', tequila: 'el tequila', jirafa: 'la jirafa', titanic: 'el Titanic', pizza: 'la pizza' },
        en: { moon: 'the Moon', sun: 'the Sun', water: 'Water', 'eiffel-tower': 'the Eiffel Tower', 'great-wall': 'the Great Wall of China', 'ancient-egypt': 'Ancient Egypt', 'mona-lisa': 'the Mona Lisa', beethoven: 'Ludwig van Beethoven', 'world-war-ii': 'World War II', football: 'Football', chocolate: 'Chocolate', titanic: 'the Titanic', elephant: 'Elephants', pizza: 'Pizza', 'olympic-games': 'the Olympic Games' },
        fr: { lune: 'la Lune', 'tour-eiffel': 'la tour Eiffel', 'egypte-antique': "l'Égypte antique", joconde: 'La Joconde', beethoven: 'Ludwig van Beethoven', 'seconde-guerre-mondiale': 'la Seconde Guerre mondiale', football: 'le football', chocolat: 'le chocolat', titanic: 'le Titanic', elephant: 'les éléphants', pizza: 'la pizza', quebec: 'le Québec', baleine: 'la baleine', 'jeux-olympiques': 'les Jeux olympiques', 'mont-saint-michel': 'le mont Saint-Michel' }
    })
);

const HOST = Object.freeze(/** @type {Record<Lang, string>} */ ({ es: 'es.wikisource.org', en: 'en.wikisource.org', fr: 'fr.wikisource.org' }));

/**
 * A text of Wikisource as a day takes it.
 * @param {Omit<CanonText, 'register' | 'flow' | 'link'> & { page?: string }} text
 * @param {Lang} lang
 * @returns {CanonText}
 */
const cut = (text, lang) => ({
    id: text.id,
    register: 'text',
    flow: 'lines',
    kind: text.kind,
    title: text.title,
    author: text.author,
    anonymous: Boolean(text.anonymous),
    year: text.year ?? null,
    century: text.century ?? null,
    lines: text.lines,
    swaps: text.swaps,
    link: `https://${HOST[lang]}/wiki/${encodeURIComponent(text.page ?? '').replace(/%20/g, '_')}`
});

/**
 * The lead of an article as a day takes it.
 * @param {{ id: string, title: string, url: string, oldid?: number | string, lines: string[], swaps: CanonText['swaps'] }} one
 * @param {Lang} lang
 * @returns {CanonText}
 */
const lead = (one, lang) => ({
    id: one.id,
    register: 'encyclopedia',
    flow: 'sentences',
    kind: 'article',
    title: NAME[lang]?.[one.id] ?? one.title,
    author: 'Wikipedia',
    anonymous: false,
    year: null,
    century: null,
    lines: one.lines,
    swaps: one.swaps,
    link: one.url
});

/** The bank of each language: its texts, then the leads of its articles. */
export const BANK = Object.freeze(
    /** @type {Record<Lang, CanonText[]>} */
    ({
        es: [...es.map((one) => cut(/** @type {any} */ (one), 'es')), ...wikiEs.map((one) => lead(/** @type {any} */ (one), 'es'))],
        en: [...en.map((one) => cut(/** @type {any} */ (one), 'en')), ...wikiEn.map((one) => lead(/** @type {any} */ (one), 'en'))],
        fr: [...fr.map((one) => cut(/** @type {any} */ (one), 'fr')), ...wikiFr.map((one) => lead(/** @type {any} */ (one), 'fr'))]
    })
);

export const LANGS = Object.freeze(/** @type {Lang[]} */ (['es', 'en', 'fr']));
