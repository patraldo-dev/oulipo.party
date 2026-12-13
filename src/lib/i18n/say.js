// src/lib/i18n/say.js
// A line of the site in a given language, for the server: the cards sent to
// Discord are made there, where no page is. The dictionaries are the ones the
// pages read (locales/*.json), and the holes are filled as `fill` fills them.
import { fill } from './index.js';
import en from './locales/en.json';
import es from './locales/es.json';
import fr from './locales/fr.json';

/** @type {Record<'en' | 'es' | 'fr', Record<string, string>>} */
const WORDS = { en, es, fr };

/**
 * @param {string} locale The language to say it in; a language the site does
 * not speak is answered in English.
 * @param {string} key
 * @param {Record<string, string | number>} [values]
 * @returns {string}
 */
export function say(locale, key, values = {}) {
    const line = WORDS[/** @type {'en' | 'es' | 'fr'} */ (locale)]?.[key] || WORDS.en[key] || key;
    return fill(line, values);
}

/** The same, bound to one language: `say(key, values)`. @param {string} locale */
export const speaker = (locale) =>
    /** @param {string} key @param {Record<string, string | number>} [values] @returns {string} */
    (key, values) => say(locale, key, values);
