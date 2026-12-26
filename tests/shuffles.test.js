// The four shuffles that drew from the low bits of the generator until
// 2026-12-25 — Tramposo's hands, Basta's letters, Espejo's orders and, through
// them, Ruleta's reserve — draw from the upper half since that day, as
// Contrabando's deal does: the first place of a long list is no longer kept
// to the front of the list, a short list comes in every order, and what is
// dealt by its seat in a cycle (the day's letter of Basta, the place of a day
// in Espejo) keeps the order it was given in the cycle that had begun by that
// day. Each measure is taken once more with the draw as it was, so that every
// band held here is one the old draw fails.
// node --test tests/shuffles.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { SNEAK, dealWords } from '../src/lib/oulipo/sneak-rules.js';
import { VARIANTS, alphabetOf, dailyLetter, replayLetter } from '../src/lib/oulipo/basta-rules.js';
import { FIRSTS, FORBIDDEN, SUBJECTS, miroirSubject, miroirTerms, seededOrder } from '../src/lib/oulipo/miroir-rules.js';
import { reservePhrase, reservePhrases } from '../src/lib/oulipo/ruleta-reserves.js';

/** The day the shuffles were mended. */
const MENDED = '2026-12-25';
const MENDED_DAY = Math.floor(Date.parse(`${MENDED}T12:00:00Z`) / 86400000);

/** The date of a day counted from the epoch. @param {number} number */
const dayOf = (number) => new Date(number * 86400000).toISOString().slice(0, 10);

/** The day counted from the epoch. @param {string} day */
const numberOf = (day) => Math.floor(Date.parse(`${day}T12:00:00Z`) / 86400000);

/**
 * Every date of the run of `length` days that holds `day`, or of the run
 * after it. @param {number} length @param {string} day @param {number} [after]
 */
const daysOfRun = (length, day, after = 0) => {
    const first = Math.floor(numberOf(day) / length) * length + after * length;
    return Array.from({ length }, (_, step) => dayOf(first + step));
};

/** FNV-1a, as each rules file keeps it (it is private there). @param {string} seed */
const fnv1a = (seed) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
};

/** The shuffle as every one of them drew before the mending: from the low bits of the generator. @param {number} count @param {string} seed */
const oldOrder = (count, seed) => {
    const out = Array.from({ length: count }, (_, index) => index);
    let state = fnv1a(seed) || 1;
    for (let index = out.length - 1; index > 0; index--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const other = state % (index + 1);
        [out[index], out[other]] = [out[other], out[index]];
    }
    return out;
};

/** @template T @param {readonly T[]} items @param {string} seed */
const oldShuffle = (items, seed) => oldOrder(items.length, seed).map((at) => items[at]);

/** How often each item comes first over `n` seeds, against an even share. @param {number} count @param {number} n @param {(count: number, seed: string) => number[]} draw */
const firstShares = (count, n, draw) => {
    const tally = Array.from({ length: count }, () => 0);
    for (let k = 0; k < n; k++) tally[draw(count, `probe:${k}`)[0]]++;
    return tally.map((one) => (one / n) * count);
};

/** @param {number[]} shares Each against an even share @param {number} low @param {number} high */
const within = (shares, low, high) => shares.every((one) => one >= low && one <= high);

describe('the draw of the shuffles', () => {
    it('gives the first place of a long list to each place about as often', () => {
        assert.ok(within(firstShares(10, 40000, seededOrder), 0.8, 1.2), 'ten places');
        assert.ok(within(firstShares(49, 60000, seededOrder), 0.75, 1.3), 'forty-nine places');
    });

    it('lets a short list come in every one of its orders', () => {
        for (const [count, n, orders] of [[4, 3000, 24], [5, 6000, 120]]) {
            const seen = new Set();
            for (let k = 0; k < n; k++) seen.add(seededOrder(count, `probe:${k}`).join(','));
            assert.equal(seen.size, orders, `${count} places`);
        }
    });

    it('keeps the draw as it was for a run that began by the mending', () => {
        for (const count of [3, 4, 6, 10, 28, 49]) {
            for (let k = 0; k < 30; k++) {
                const seed = `kept:${k}`;
                assert.deepEqual(seededOrder(count, seed, true), oldOrder(count, seed), `${count} places, ${seed}`);
            }
        }
    });

    it('is an order of every place, once, whatever it draws from', () => {
        for (const count of [0, 1, 2, 3, 10, 49]) {
            for (let k = 0; k < 20; k++) {
                for (const legacy of [false, true]) {
                    assert.deepEqual([...seededOrder(count, `every:${k}`, legacy)].sort((a, b) => a - b), Array.from({ length: count }, (_, at) => at));
                }
            }
        }
    });

    it('was not fair before, and the bands above are ones the old draw fails', () => {
        assert.ok(!within(firstShares(10, 40000, oldOrder), 0.8, 1.2), 'ten places: the first ones won');
        const seen = new Set();
        for (let k = 0; k < 3000; k++) seen.add(oldOrder(4, `probe:${k}`).join(','));
        assert.ok(seen.size < 24, `four places: ${seen.size} orders of 24`);
    });
});

describe("the letters of Basta", () => {
    const LOCALES = /** @type {const} */ (['es', 'en', 'fr']);

    it('the letter of a round played again falls to each letter about as often', () => {
        for (const locale of LOCALES) {
            const alphabet = alphabetOf(VARIANTS[0], locale);
            const tally = new Map(alphabet.map((one) => [one, 0]));
            const n = 60000;
            for (let k = 0; k < n; k++) {
                const letter = replayLetter(MENDED, locale, `probe:${k}`, [], 'classico');
                tally.set(letter, (tally.get(letter) ?? 0) + 1);
            }
            assert.equal([...tally.keys()].length, alphabet.length, `${locale}: every letter comes`);
            assert.ok(within([...tally.values()].map((one) => (one / n) * alphabet.length), 0.8, 1.2), `${locale}: ${[...tally.entries()].map(([one, times]) => `${one} ${((times / n) * 100).toFixed(1)}%`).join(', ')}`);
        }
    });

    it('did not fall evenly before', () => {
        const alphabet = alphabetOf(VARIANTS[0], 'es');
        const n = 60000;
        const tally = new Map(alphabet.map((one) => [one, 0]));
        for (let k = 0; k < n; k++) {
            const letter = oldShuffle(alphabet, `basta:classico:es:${MENDED}:probe:${k}`)[0];
            tally.set(letter, (tally.get(letter) ?? 0) + 1);
        }
        assert.ok(!within([...tally.values()].map((one) => (one / n) * alphabet.length), 0.8, 1.2));
    });

    it("the cycle of letters that had begun when the shuffle was mended keeps the order it was given", () => {
        for (const locale of LOCALES) {
            for (const variant of VARIANTS) {
                const alphabet = alphabetOf(variant, locale);
                const cycle = Math.floor(MENDED_DAY / alphabet.length);
                const seed = variant.id === 'classico' ? `basta:${locale}:${cycle}` : `basta:${variant.id}:${locale}:${cycle}`;
                const before = oldShuffle(alphabet, seed);
                for (const day of daysOfRun(alphabet.length, MENDED)) {
                    const seat = ((numberOf(day) % alphabet.length) + alphabet.length) % alphabet.length;
                    assert.equal(dailyLetter(day, locale, variant.id), before[seat], `${locale} · ${variant.id} · ${day}`);
                }
            }
        }
    });

    it('every cycle from the next on has each letter once, in an order drawn anew', () => {
        let drawnAnew = 0;
        let orders = 0;
        for (const locale of LOCALES) {
            for (const variant of VARIANTS) {
                const alphabet = alphabetOf(variant, locale);
                for (const after of [1, 2, 3]) {
                    const days = daysOfRun(alphabet.length, MENDED, after);
                    const cycle = Math.floor(numberOf(days[0]) / alphabet.length);
                    const seed = variant.id === 'classico' ? `basta:${locale}:${cycle}` : `basta:${variant.id}:${locale}:${cycle}`;
                    const letters = days.map((day) => dailyLetter(day, locale, variant.id));
                    assert.equal(new Set(letters).size, alphabet.length, `${locale} · ${variant.id}: each letter once`);
                    orders++;
                    if (letters.some((letter, at) => letter !== oldShuffle(alphabet, seed)[at])) drawnAnew++;
                }
            }
        }
        assert.ok(drawnAnew >= orders - 2, `${drawnAnew} of ${orders} cycles differ from the old order`);
    });
});

describe('the places of Espejo', () => {
    const LANGS = /** @type {const} */ (['es', 'en', 'fr']);

    /** The place a day took before the mending, as `placeOf` gave it. @param {number} length @param {string} prefix @param {string} day @param {string} locale */
    const oldPlace = (length, prefix, day, locale) => {
        const today = numberOf(day);
        const run = Math.floor(today / length);
        const drawn = (/** @type {number} */ which) => oldOrder(length, `${prefix}:${locale}:${which}`);
        const order = drawn(run);
        if (length > 2 && order[0] === drawn(run - 1)[length - 1]) [order[0], order[1]] = [order[1], order[0]];
        return order[((today % length) + length) % length] ?? 0;
    };

    /** What a day asks of its pools, as the rules give it: the first word, the forbidden letter and the subject of ● ● ●. @param {string} day @param {string} lang */
    const asked = (day, lang) => [miroirTerms(day, lang).first, miroirTerms(day, lang).forbidden, miroirSubject(day, lang, 'count')];

    /** The same from an order of the places. @param {string[]} places Three: first, forbidden, subject @param {string} lang */
    const from = (places, lang) => [FIRSTS[lang][places[0]], FORBIDDEN[lang][places[1]], SUBJECTS[lang][places[2]]];

    /** The three places of a day as they were drawn before the mending. @param {string} day @param {string} lang */
    const oldPlaces = (day, lang) => [oldPlace(FIRSTS[lang].length, 'miroir:first', day, lang), oldPlace(FORBIDDEN[lang].length, 'miroir:letter', day, lang), oldPlace(SUBJECTS[lang].length, 'miroir:subject', day, lang)];

    /** The length of the list `at` in a language. @param {string} lang @param {number} at */
    const lengthOf = (lang, at) => [FIRSTS[lang], FORBIDDEN[lang], SUBJECTS[lang]][at].length;

    it("the run of days that had begun when the shuffle was mended keeps the order it was given", () => {
        for (const lang of LANGS) {
            for (const at of [0, 1, 2]) {
                for (const day of daysOfRun(lengthOf(lang, at), MENDED)) {
                    assert.equal(asked(day, lang)[at], from(oldPlaces(day, lang), lang)[at], `${lang} · the list ${at} · ${day}`);
                }
            }
        }
    });

    it('the run after is drawn anew', () => {
        for (const lang of LANGS) {
            for (const at of [0, 1, 2]) {
                const days = daysOfRun(lengthOf(lang, at), MENDED, 1);
                assert.ok(days.some((day) => asked(day, lang)[at] !== from(oldPlaces(day, lang), lang)[at]), `${lang} · the list ${at}`);
            }
        }
    });
});

describe("the hands of Tramposo and the reserve of Ruleta", () => {
    // Rich enough for eight hands of five different words.
    const POOL = 'bramplet quivonade torbiscul mandrivel oscultrix pellucida voragene stellune corvident luminesce arabesque ephemera silvanous ondulade prismatique veloutine cascabela miravelle serevian opalince furevole galaxade threnodiel vivacée nubilose armonelle solstize crepunde floramel verdance alisenne luminade pendrille sonaver tiranell quassina'.split(' ');

    /** How often each word of the pool is dealt to the first hand over `n` rounds, against an even share. @param {number} n @param {(key: string) => string[][]} deal */
    const dealtToFirst = (n, deal) => {
        const tally = new Map(POOL.map((one) => [one, 0]));
        for (let k = 0; k < n; k++) {
            for (const word of deal(`round-${k}`)[0]) tally.set(word, (tally.get(word) ?? 0) + 1);
        }
        return [...tally.values()].map((one) => (one / n) * (POOL.length / SNEAK.wordsPerPlayer));
    };

    /** The hands as they were dealt before the mending. @param {string} key */
    const oldDeal = (key) => {
        const order = oldOrder(POOL.length, key);
        return Array.from({ length: SNEAK.maxPlayers }, (_, p) => {
            const hand = [];
            for (let k = 0; k < order.length && hand.length < SNEAK.wordsPerPlayer; k++) {
                const word = POOL[order[(p * SNEAK.wordsPerPlayer + k) % order.length]];
                if (!hand.includes(word)) hand.push(word);
            }
            return hand;
        });
    };

    it('a word reaches the first hand as often as any other', () => {
        assert.ok(within(dealtToFirst(6000, (key) => dealWords(POOL, SNEAK.maxPlayers, key)), 0.8, 1.2));
        assert.ok(!within(dealtToFirst(6000, oldDeal), 0.8, 1.2), 'and did not before');
    });

    it('a phrase of the reserve is drawn as often as the others of its kind', () => {
        for (const [locale, kind] of /** @type {const} */ ([
            ['fr', 'acrostic'],
            ['es', 'tautogram'],
            ['es', 'onevowel']
        ])) {
            const list = reservePhrases(locale, kind);
            const n = 6000;
            const tally = list.map(() => 0);
            for (let k = 0; k < n; k++) {
                const drawn = reservePhrase(locale, kind, `seed-${k}`);
                if (drawn) tally[list.findIndex((one) => one.phrase === drawn.phrase)]++;
            }
            assert.ok(tally.every((one) => one > 0), `${locale} · ${kind}: every phrase comes`);
            assert.ok(within(tally.map((one) => (one / n) * list.length), 0.7, 1.3), `${locale} · ${kind}: ${tally.join(', ')}`);
        }
    });
});
