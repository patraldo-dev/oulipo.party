// src/lib/server/word-tables.js
// The server's copy of the language's table of words (src/lib/words.js), read
// once from the Worker's own assets and kept for as long as the Worker lives:
// four bytes a word, the largest (French) under ten megabytes. Read only for
// ●●● Una palabra, where a word has to be the language's. When the table
// cannot be had the ball is counted by its letters alone and never refused
// over a word: a game does not stand or fall by its dictionary.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */

import { decodeWordTable } from '#lib/words.js';

/** What reads the site's static files from inside the Worker: the ASSETS binding. */
/** @typedef {{ fetch: (request: string | URL | Request) => Promise<Response> } | null | undefined} Assets */

/** The tables held, by language: a promise each, while one is being read. */
/** @type {Record<string, Promise<Uint32Array | null> | undefined>} */
const held = {};

/**
 * The language's table, read from the assets once and kept. Null without
 * assets (a test, a page that has none) or when the table cannot be read.
 * @param {Lang} lang
 * @param {Assets} assets
 * @returns {Promise<Uint32Array | null>}
 */
export function wordTableFor(lang, assets) {
    if (!assets || typeof assets.fetch !== 'function') return Promise.resolve(null);
    if (!held[lang]) {
        // The host is nothing to the binding: it serves by the path alone.
        held[lang] = assets
            .fetch(`https://words.tables/dictionaries/${lang}.words.bin`)
            .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
            .then((bytes) => decodeWordTable(bytes))
            .catch((error) => {
                console.warn('[words] table not read:', error instanceof Error ? error.message : String(error));
                // Not kept: the next ball asks again.
                held[lang] = undefined;
                return null;
            });
    }
    return held[lang] ?? Promise.resolve(null);
}
