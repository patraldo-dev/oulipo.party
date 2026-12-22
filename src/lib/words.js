// src/lib/words.js
// The language's words in a table small enough for a page and for the Worker:
// every form the spelling dictionary knows (static/dictionaries/<lang>.*),
// folded and reduced to a 32-bit hash, sorted. scripts/word-tables.mjs makes
// a table from the same dictionary the editor's check reads, so the two agree;
// the dictionary itself is too heavy to hold — unfolding the French one takes
// the library ten seconds and more than 400 MB (measured 2026-12-17). A table
// is two bytes a word on the wire and four in memory. The page fetches it from
// the site's static files and the server reads it from its own assets, so a
// word the page counts is a word the server counts.
// Zero model calls.

/** A table as it is held: the sorted hashes of the language's words. */
/** @typedef {Uint32Array} WordTable */

/** What every table starts with: O-U-W-T, the format, the hash, and nothing yet. */
const MAGIC = [0x4f, 0x55, 0x57, 0x54, 1, 1, 0, 0];
/** The header: eight bytes, then the count. */
const HEAD = 12;

/** The apostrophes a telephone writes, the ligatures of print, the long s, and the two letters æ and œ stand for: folded as every keyboard spells them. */
const FOLD = /[\u2019\u02bc]|[\ufb00-\ufb06]|\u017f|[\u00e6\u0153]/gu;
const FOLDED = /** @type {Record<string, string>} */ ({
    '\u2019': "'",
    '\u02bc': "'",
    '\ufb00': 'ff',
    '\ufb01': 'fi',
    '\ufb02': 'fl',
    '\ufb03': 'ffi',
    '\ufb04': 'ffl',
    '\ufb05': 'st',
    '\ufb06': 'st',
    '\u017f': 's',
    '\u00e6': 'ae',
    '\u0153': 'oe'
});
/** What writes nothing: zero-width characters, a soft hyphen, a byte-order mark. */
const NOTHING = /\p{Cf}/gu;
/** The hyphens a line of text may hold. */
const HYPHENS = /[-\u2010\u2011\u2012\u2013\u2014\u2015]/u;
const APOSTROPHES = /'+/u;
/**
 * What an apostrophe may elide in a language, before what it elides: in
 * French l'amour, qu'importe, aujourd'hui, quelqu'un. In the other languages
 * nothing is elided in writing, and what stands before an apostrophe is not
 * read — as it has been.
 * @type {Record<string, readonly string[]>}
 */
const ELISIONS = Object.freeze({
    fr: Object.freeze(['l', 'd', 'j', 'm', 'n', 's', 't', 'c', 'qu', 'jusqu', 'lorsqu', 'puisqu', 'quelqu', 'aujourd', 'presqu', 'entr', 'grand'])
});
/** One encoder for every word hashed, made once. */
const ENCODER = new TextEncoder();

/**
 * A word as every table knows it: one accent to a letter (a decomposed é is é),
 * the typographic apostrophe straight, print's ligatures spelled out, æ as ae
 * and œ as oe, nothing zero-width, and small — so that Chat, chat and CHAT
 * are one word.
 * @param {unknown} word
 * @returns {string}
 */
export function foldWord(word) {
    return String(word ?? '')
        .normalize('NFC')
        .replace(FOLD, (one) => FOLDED[one] ?? one)
        .replace(NOTHING, '')
        .toLowerCase()
        .normalize('NFC');
}

/**
 * A word's place in its table: FNV-1a over its folded form in UTF-8.
 * @param {string} folded
 * @returns {number}
 */
export function hashWord(folded) {
    const bytes = ENCODER.encode(folded);
    let hash = 0x811c9dc5;
    for (const byte of bytes) {
        hash ^= byte;
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
}

/**
 * Write a table: the header, then the hashes in their order, each as the step
 * from the one before, in as few bytes as the step takes.
 * @param {Uint32Array} sorted
 * @returns {Uint8Array}
 */
export function encodeWordTable(sorted) {
    let size = HEAD;
    for (let i = 0; i < sorted.length; i++) {
        const step = sorted[i] - (i ? sorted[i - 1] : 0);
        size += step < 0x80 ? 1 : step < 0x4000 ? 2 : step < 0x200000 ? 3 : step < 0x10000000 ? 4 : 5;
    }
    const out = new Uint8Array(size);
    const view = new DataView(out.buffer);
    MAGIC.forEach((byte, at) => (out[at] = byte));
    view.setUint32(8, sorted.length, true);
    let at = HEAD;
    for (let i = 0; i < sorted.length; i++) {
        let step = sorted[i] - (i ? sorted[i - 1] : 0);
        while (step >= 0x80) {
            out[at++] = (step & 0x7f) | 0x80;
            step >>>= 7;
        }
        out[at++] = step;
    }
    return out;
}

/**
 * Read a table. Null when this is not one.
 * @param {ArrayBuffer | Uint8Array} bytes
 * @returns {WordTable | null}
 */
export function decodeWordTable(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (data.length < HEAD || !MAGIC.every((byte, at) => data[at] === byte)) return null;
    const count = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(8, true);
    // Every word takes at least one byte: a count the bytes cannot hold is not a table.
    if (count > data.length - HEAD) return null;
    const table = new Uint32Array(count);
    let at = HEAD;
    let word = 0;
    for (let i = 0; i < count; i++) {
        let step = 0;
        let shift = 0;
        for (;;) {
            if (at >= data.length) return null;
            const byte = data[at++];
            // Five bytes hold thirty-two bits: a sixth, or a fifth that carries more than four, is not a step.
            if (shift > 28 || (shift === 28 && byte > 0x0f)) return null;
            step |= (byte & 0x7f) << shift;
            if (!(byte & 0x80)) break;
            shift += 7;
        }
        word = (word + step) >>> 0;
        table[i] = word;
    }
    return table;
}

/**
 * Is this hash in the table?
 * @param {WordTable} table
 * @param {number} hash
 * @returns {boolean}
 */
export function tableHas(table, hash) {
    let low = 0;
    let high = table.length - 1;
    while (low <= high) {
        const mid = (low + high) >>> 1;
        const there = table[mid];
        if (there === hash) return true;
        if (there < hash) low = mid + 1;
        else high = mid - 1;
    }
    return false;
}

/**
 * Does the language know this word? As it stands, apostrophe and all
 * (aujourd'hui); failing that, after its apostrophes (l'amour is of the
 * French dictionary's — in French only where what stands before the
 * apostrophe is what French elides — and so is the English possessive,
 * cat's); and in parts when it is hyphenated (porte-monnaie, rendez-vous),
 * each part a word. A hyphen stands only between two words: -chat- and
 * chat--chien are no word.
 * @param {WordTable | null} table
 * @param {string} token
 * @param {string} [lang] The language, for what its apostrophes elide
 * @returns {boolean}
 */
export function wordKnown(table, token, lang = undefined) {
    if (!table) return false;
    const parts = foldWord(token).split(HYPHENS);
    // Hyphens alone are no word, and neither is a word with a hyphen hanging from it.
    if (parts.some((part) => !part)) return false;
    return parts.every((part) => chainKnown(table, part, lang));
}

/**
 * @param {WordTable} table
 * @param {string} part
 * @param {string} [lang]
 * @returns {boolean}
 */
function chainKnown(table, part, lang = undefined) {
    // As it stands, apostrophe and all: aujourd'hui.
    if (tableHas(table, hashWord(part))) return true;
    const pieces = part.split(APOSTROPHES).filter(Boolean);
    const last = pieces[pieces.length - 1] ?? '';
    const before = pieces.slice(0, -1);
    const elided = ELISIONS[lang ?? ''];
    // After an apostrophe: l'amour is of the dictionary's.
    if (last && tableHas(table, hashWord(last)) && (!elided || before.every((one) => elided.includes(one)))) return true;
    // cat's: the word before the apostrophe, and s.
    return last === 's' && before.length > 0 && tableHas(table, hashWord(before.join("'")));
}

/**
 * The words of a text the language does not know, in the order they first
 * come, said the way the text says them. A word capitalized anywhere in the
 * text is a name, and is never among them (as the editor's check does). A
 * page that is still being written in (`writing`) leaves its last word out:
 * a word is not judged before it is done. Empty without a table.
 * @param {WordTable | null} table
 * @param {string} text
 * @param {{ writing?: boolean, lang?: string }} [how]
 * @returns {string[]}
 */
export function unknownWords(table, text, { writing = false, lang = undefined } = {}) {
    if (!table) return [];
    const whole = String(text ?? '');
    // The word still being written: a text that does not end in a space loses its last word here.
    const settled = !writing || /\s$/u.test(whole) ? whole : whole.replace(/\S+$/u, '');
    // One accent to a letter, and nothing that writes nothing: a zero-width mark between two letters does not make a word unread.
    const clean = settled.normalize('NFC').replace(NOTHING, '');
    /** @type {Map<string, { capitalized: boolean, first: string }>} */
    const seen = new Map();
    for (const token of clean.match(/[\p{L}\p{M}][\p{L}\p{M}'’ʼ\-\u2010-\u2015]*[\p{L}\p{M}]/gu) ?? []) {
        const lower = token.toLowerCase();
        if (lower.length < 2) continue;
        const entry = seen.get(lower);
        if (entry) {
            if (/^\p{Lu}/u.test(token)) entry.capitalized = true;
        } else seen.set(lower, { capitalized: /^\p{Lu}/u.test(token), first: token });
    }
    const found = [];
    for (const [lower, entry] of seen) {
        if (entry.capitalized) continue;
        if (!wordKnown(table, lower, lang)) {
            found.push(entry.first);
            if (found.length >= 50) break;
        }
    }
    return found;
}

/** The tables a page has asked for, by language: one fetch each. */
/** @type {Record<string, Promise<WordTable | null> | undefined>} */
const asked = {};
/** When a table that could not be had was last asked for, by language. */
/** @type {Record<string, number>} */
const missed = {};
/** How long a page waits before it asks again for a table that could not be had. */
const ASK_AGAIN_MS = 15000;

/**
 * The language's table, fetched from the site's static files and kept. Null
 * when it cannot be had — and then nothing is refused over a word, and the
 * next ask after a quarter of a minute asks for it again: a table that is
 * not had is not a word that is known.
 * @param {string} lang
 * @returns {Promise<WordTable | null>}
 */
export function loadWordTable(lang) {
    if (!asked[lang]) {
        if (Date.now() - (missed[lang] ?? 0) < ASK_AGAIN_MS) return Promise.resolve(null);
        asked[lang] = fetch(`/dictionaries/${lang}.words.bin`)
            .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
            .then((bytes) => decodeWordTable(bytes))
            .then((table) => {
                if (!table) throw new Error('not a table');
                return table;
            })
            .catch(() => {
                // Not kept: a page that could not have the table does not go on counting every word as known.
                missed[lang] = Date.now();
                asked[lang] = undefined;
                return null;
            });
    }
    return asked[lang] ?? null;
}
