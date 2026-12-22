// What the third report (rules and dictionaries) said and the code holds: each falls without its fix.
//   node --test tests/audit-rules.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { decodeWordTable, encodeWordTable, foldWord, hashWord, loadWordTable, unknownWords, wordKnown } from '../src/lib/words.js';
import { SMUGGLE, checkSubmission, matchSmuggleWords, smuggleKeys, stripAccents } from '../src/lib/oulipo/smuggle-rules.js';
import { wordKey } from '../src/lib/oulipo/basta-rules.js';
import { checkSnowball } from '../src/lib/oulipo/snowball-rules.js';

/** A table of these words, as scripts/word-tables.mjs would keep it. @param {string[]} words */
const tableOf = (words) => {
    const hashes = words.map((one) => hashWord(foldWord(one))).sort((a, b) => a - b);
    return decodeWordTable(encodeWordTable(new Uint32Array(hashes)));
};
const WORDS = ['cat', 'chat', 'clock', 'amour', 'arbre', 'est', 'grand', 'importe', 'hui', 'porte', 'monnaie', 'año', 'ano', 'café', 'gato', 'rendez', 'vous'];

describe('a table of words', () => {
    it('is read as it was written, and nothing else is', () => {
        const table = /** @type {Uint32Array} */ (tableOf(WORDS));
        assert.equal(table.length, WORDS.length);
        for (const one of WORDS) assert.equal(wordKnown(table, one), true, one);
        // A step of six bytes is no step, nor a fifth that carries more than four bits.
        const header = (count) => [...[0x4f, 0x55, 0x57, 0x54, 1, 1, 0, 0], count & 0xff, (count >> 8) & 0xff, (count >> 16) & 0xff, (count >> 24) & 0xff];
        assert.equal(decodeWordTable(new Uint8Array([...header(1), 0x80, 0x80, 0x80, 0x80, 0x80, 0x00])), null);
        assert.equal(decodeWordTable(new Uint8Array([...header(1), 0x80, 0x80, 0x80, 0x80, 0x7f])), null);
        // A count the bytes cannot hold.
        assert.equal(decodeWordTable(new Uint8Array([...header(9), 0x01, 0x01, 0x01])), null);
        // A first step of five bytes, to a hash far from zero, is a table.
        const far = new Uint32Array([0xf0000000, 0xf0000001]);
        assert.deepEqual([.../** @type {Uint32Array} */ (decodeWordTable(encodeWordTable(far)))], [0xf0000000, 0xf0000001]);
    });

    it('is asked for again when it could not be had, and until then nothing is refused over a word', async () => {
        const original = globalThis.fetch;
        const now = Date.now;
        let asked = 0;
        /** @type {Uint8Array} */ let bytes = new Uint8Array();
        globalThis.fetch = async () => {
            asked++;
            return asked === 1 ? { ok: false, arrayBuffer: async () => new ArrayBuffer(0) } : { ok: true, arrayBuffer: async () => bytes.buffer.slice(0) };
        };
        try {
            assert.equal(await Promise.resolve(loadWordTable('xx')), null, 'not had');
            assert.equal(await Promise.resolve(loadWordTable('xx')), null, 'and not asked for again in the same breath');
            assert.equal(asked, 1);
            bytes = encodeWordTable(new Uint32Array(WORDS.map((one) => hashWord(foldWord(one))).sort((a, b) => a - b)));
            Date.now = () => now() + 20000;
            const table = await loadWordTable('xx');
            assert.equal(asked, 2, 'asked for again after a quarter of a minute');
            assert.deepEqual(unknownWords(table, 'chat zzzz'), ['zzzz']);
        } finally {
            Date.now = now;
            globalThis.fetch = original;
        }
    });
});

describe('a word as the dictionary reads it', () => {
    const table = /** @type {Uint32Array} */ (tableOf(WORDS));

    it('is judged as it reads: nothing that writes nothing splits it, and one accent is a letter', () => {
        // A zero-width mark between letters does not make a word unread.
        assert.deepEqual(unknownWords(table, 'z\u200bz\u200bz\u200bz'), ['zzzz']);
        assert.deepEqual(unknownWords(table, 'c\u200ba\u200bt'), []);
        // A decomposed accent is the accent.
        assert.deepEqual(unknownWords(table, 'cafe\u0301'), []);
        assert.deepEqual(unknownWords(table, 'cafe\u0301 zzzz'), ['zzzz']);
        // And a mark that belongs to no letter is still no word of the table.
        assert.deepEqual(unknownWords(table, 'zzzz\u0301'), ['zzzź']);
        // An apostrophe or a hyphen of print is an apostrophe or a hyphen.
        assert.deepEqual(unknownWords(table, 'porte\u2011monnaie'), []);
        assert.deepEqual(unknownWords(table, 'porte\u2011monnaie zzzz'), ['zzzz']);
    });

    it('is hyphenated only between two words', () => {
        assert.equal(wordKnown(table, 'porte-monnaie'), true);
        assert.equal(wordKnown(table, '-chat'), false);
        assert.equal(wordKnown(table, 'chat-'), false);
        assert.equal(wordKnown(table, 'chat--chat'), false);
        assert.equal(wordKnown(table, '-'), false);
    });

    it('takes after an apostrophe what the language elides: in French, and only that', () => {
        assert.equal(wordKnown(table, "l'amour", 'fr'), true);
        assert.equal(wordKnown(table, "qu'importe", 'fr'), true);
        assert.equal(wordKnown(table, "zzzz'chat", 'fr'), false);
        assert.equal(wordKnown(table, "z'chat", 'fr'), false);
        assert.equal(wordKnown(table, "chat's", 'fr'), true, 'the possessive stands as it has');
        // Where nothing is elided in writing, what stands before an apostrophe is not read — as it has been.
        assert.equal(wordKnown(table, "zzzz'chat"), true);
        assert.equal(wordKnown(table, "zzzz'chat", 'en'), true);
        assert.equal(wordKnown(table, "l'amour", 'es'), true);
        // Miroir's ●●● No letter in French says a word it did not say before.
        assert.deepEqual(unknownWords(table, "l'amour est zzzz'chat", { lang: 'fr' }), ["zzzz'chat"]);
        assert.deepEqual(unknownWords(table, "l'amour est grand", { lang: 'fr' }), []);
    });
});

describe('Smuggle: a word by its word', () => {
    it('gives l’amour the key of amour, never of l', () => {
        const keys = smuggleKeys("l'amour", 'fr');
        assert.equal(keys.has('l'), false);
        assert.equal(keys.has('amour'), true);
        assert.deepEqual(matchSmuggleWords("l'arbre est grand", ["l'amour"], 'fr'), [{ word: "l'amour", found: false, matchedForm: null }]);
        assert.deepEqual(matchSmuggleWords("l'amour est grand", ["l'amour"], 'fr'), [{ word: "l'amour", found: true, matchedForm: 'amour' }]);
        assert.deepEqual(matchSmuggleWords("l'amour est grand", ['amour'], 'fr'), [{ word: 'amour', found: true, matchedForm: 'amour' }]);
        // The apostrophe of a telephone is the apostrophe of a keyboard.
        assert.deepEqual(matchSmuggleWords("l’amour est grand", ["l'amour"], 'fr'), [{ word: "l'amour", found: true, matchedForm: 'amour' }]);
        // A possessive still goes by its word.
        assert.equal(smuggleKeys("cat's", 'en').has('cat'), true);
        assert.deepEqual(matchSmuggleWords("the cat's bowl", ["cat's"], 'en'), [{ word: "cat's", found: true, matchedForm: 'cat' }]);
    });

    it('spells the ligatures and the apostrophes one way', () => {
        assert.equal(stripAccents('cœur'), 'coeur');
        assert.equal(stripAccents('CŒUR'), 'coeur');
        assert.equal(stripAccents('l’amour'), "l'amour");
        assert.equal(stripAccents('ÉTÉ'), 'ete');
    });

    it('says on the page that a piece is too long in characters, as the server says', () => {
        const long = Array.from({ length: SMUGGLE.minWords }, () => 'x'.repeat(38)).join(' ');
        const short = Array.from({ length: SMUGGLE.minWords }, () => 'a').join(' ');
        assert.ok(long.length > SMUGGLE.maxChars);
        const verdict = checkSubmission(long, ['a', 'b', 'c', 'd', 'e'], 'en');
        assert.ok(verdict.wordCount >= SMUGGLE.minWords && verdict.wordCount <= SMUGGLE.maxWords);
        assert.equal(verdict.fits, false);
        assert.equal(verdict.ready, false);
        assert.equal(checkSubmission(short, ['a', 'b', 'c', 'd', 'e'], 'en').fits, true, 'the length in words is not changed');
    });
});

describe('Basta: what two answers must share to be the same word', () => {
    it('keeps the eñe apart, spells the ligatures out, and leaves the s of a stressed last letter', () => {
        assert.equal(wordKey('año'), 'año');
        assert.equal(wordKey('AÑO'), 'año');
        assert.equal(wordKey('ano'), 'ano');
        assert.notEqual(wordKey('año'), wordKey('ano'));
        assert.equal(wordKey('cœur'), wordKey('coeur'));
        assert.equal(wordKey('gatos'), wordKey('gato'));
        assert.equal(wordKey('parís'), 'paris');
    });
});

describe('Snowball: the word of a line', () => {
    const table = /** @type {Uint32Array} */ (tableOf(WORDS));

    it('is read without the marks that hug it', () => {
        assert.equal(checkSnowball('«año»', 'single', table).lines[0].unknown, false);
        assert.equal(checkSnowball('cat.', 'single', table).lines[0].unknown, false);
        assert.equal(checkSnowball('(chat)', 'single', table).lines[0].unknown, false);
        assert.equal(checkSnowball('¿zzzz?', 'single', table).lines[0].unknown, true);
        // A mark alone is no line of a word.
        assert.equal(checkSnowball('—', 'single', table).lines.length, 0);
    });
});
