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
    const bytes = new TextEncoder().encode(folded);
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
    if (count > (data.length - HEAD) * 8) return null;
    const table = new Uint32Array(count);
    let at = HEAD;
    let word = 0;
    for (let i = 0; i < count; i++) {
        let step = 0;
        let shift = 0;
        for (;;) {
            if (at >= data.length) return null;
            const byte = data[at++];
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
 * French dictionary's, and so is the English possessive, cat's); and in parts
 * when it is hyphenated (porte-monnaie, rendez-vous), each part a word.
 * @param {WordTable | null} table
 * @param {string} token
 * @returns {boolean}
 */
export function wordKnown(table, token) {
    if (!table) return false;
    const parts = foldWord(token).split(HYPHENS);
    // Hyphens alone are no word.
    if (!parts.some(Boolean)) return false;
    return parts.every((part) => !part || chainKnown(table, part));
}

/**
 * @param {WordTable} table
 * @param {string} part
 * @returns {boolean}
 */
function chainKnown(table, part) {
    // As it stands, apostrophe and all: aujourd'hui.
    if (tableHas(table, hashWord(part))) return true;
    const pieces = part.split(APOSTROPHES).filter(Boolean);
    const last = pieces[pieces.length - 1] ?? '';
    // After an apostrophe: l'amour is of the dictionary's.
    if (last && tableHas(table, hashWord(last))) return true;
    // cat's: the word before the apostrophe, and s.
    return last === 's' && pieces.length > 1 && tableHas(table, hashWord(pieces.slice(0, -1).join("'")));
}

/**
 * The words of a text the language does not know, in the order they first
 * come, said the way the text says them. A word capitalized anywhere in the
 * text is a name, and is never among them (as the editor's check does). A
 * page that is still being written in (`writing`) leaves its last word out:
 * a word is not judged before it is done. Empty without a table.
 * @param {WordTable | null} table
 * @param {string} text
 * @param {{ writing?: boolean }} [how]
 * @returns {string[]}
 */
export function unknownWords(table, text, { writing = false } = {}) {
    if (!table) return [];
    const whole = String(text ?? '');
    // The word still being written: a text that does not end in a space loses its last word here.
    const settled = !writing || /\s$/u.test(whole) ? whole : whole.replace(/\S+$/u, '');
    /** @type {Map<string, { capitalized: boolean, first: string }>} */
    const seen = new Map();
    for (const token of settled.match(/[\p{L}][\p{L}'’\u2019-]*[\p{L}]/gu) ?? []) {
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
        if (!wordKnown(table, lower)) {
            found.push(entry.first);
            if (found.length >= 50) break;
        }
    }
    return found;
}

/** The tables a page has asked for, by language: one fetch each. */
/** @type {Record<string, Promise<WordTable | null> | undefined>} */
const asked = {};

/**
 * The language's table, fetched from the site's static files once and kept.
 * Null when it cannot be had — and then nothing is refused over a word.
 * @param {string} lang
 * @returns {Promise<WordTable | null>}
 */
export function loadWordTable(lang) {
    if (!asked[lang]) {
        asked[lang] = fetch(`/dictionaries/${lang}.words.bin`)
            .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
            .then((bytes) => decodeWordTable(bytes))
            .catch(() => null);
    }
    return asked[lang] ?? null;
}
