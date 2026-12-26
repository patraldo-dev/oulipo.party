// The Aduana (Customs), a memory game: the rules (customs-rules.js), what a day takes from the
// bank (canon/deal.js) and the server's flow (customs.js): a known text with five words changed,
// dealt from the date alone — nothing written the night before, nothing asked of a model; hints
// one at a time; an inspection a day, judged in code and kept in customs_rounds; the day's table;
// a guest's inspection coming to their account; the cleaning; the card of a result; what the site
// says and how the page is built. Nothing here touches a Cloudflare account, a live database or
// the network.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { SqliteD1, addUser } from './helpers.js';
import { CUSTOMS, DAY_TIERS, countFound, daysBetween, fit, hashKey, judgeMarks, keysOf, printLines, roman, shuffled, squaresOf, steps, tokensOf } from '../src/lib/oulipo/customs-rules.js';
import { BANK, CYCLES, SINCE } from '../src/lib/oulipo/canon/index.js';
import { cycleOf, customsText, dealOf, hintOf, placed, placeOf, swapsOf } from '../src/lib/oulipo/canon/deal.js';
import { claimAnonymousCustoms, customsDayView, customsHints, customsSourceView, customsStatus, dayText, getCustomsBoard, inspectCustoms, readCustomsRound, takeCustomsHint } from '../src/lib/server/customs.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { countStale, prune } from '../src/lib/server/prune.js';
import { resultCard } from '../src/lib/server/share.js';

const DAY = '2026-12-25';
const LANGS = /** @type {const} */ (['es', 'en', 'fr']);
const GUEST = 'anon:11111111-1111-4111-8111-111111111111';
const OTHER_GUEST = 'anon:22222222-2222-4222-8222-222222222222';
/** The text each language opens on, the day its bank opened. */
const OPENED = { es: 'marti-hombre-sincero', en: 'dickens-carol', fr: 'descartes-bon-sens' };
/** What a refusal looks like. @param {string} code @param {number} status */
const refused =
    (code, status) =>
    (/** @type {{ code: string, status: number }} */ error) =>
        error.code === code && error.status === status;
/** How many rows a question finds. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
const count = (db, sql, ...args) => Number(db.rows(sql, ...args)[0]?.n ?? 0);
/** The civil date `n` days after `iso`. @param {string} iso @param {number} n */
const afterDays = (iso, n) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n)).toISOString().slice(0, 10);
/** How many of each tier. @param {{ tier: string }[]} swaps @returns {Record<string, number>} */
const tiersOf = (swaps) => swaps.reduce((out, one) => ({ ...out, [one.tier]: (out[one.tier] ?? 0) + 1 }), { jarring: 0, medium: 0, sneaky: 0 });

/**
 * The day's text in a language as the rules make it: every key a mark may name, and the five that were changed.
 * @param {string} locale
 * @param {string} [date]
 */
function day(locale, date = DAY) {
    const text = dayText(locale, date);
    const fakes = text.swaps.map((one) => one.k);
    const others = [...keysOf(printLines(text, { every: true }))].filter((k) => !fakes.includes(k));
    return { text, fakes, others };
}
/** Five marks of which the first `found` name changed words and the rest words the text says itself. @param {string} locale @param {number} found @param {string} [date] */
const marksOf = (locale, found, date = DAY) => {
    const one = day(locale, date);
    return [...one.fakes.slice(0, found), ...one.others.slice(0, CUSTOMS.wordCount - found)];
};
/** The first date from the day its bank opened on which a language reads a lead of the encyclopedia. @param {string} locale */
function leadDay(locale) {
    for (let at = 0; at < 200; at++) {
        const date = afterDays(SINCE[/** @type {'es' | 'en' | 'fr'} */ (locale)], at);
        if (dayText(locale, date).register === 'encyclopedia') return date;
    }
    throw new Error(`no lead of the encyclopedia in ${locale}`);
}
/** Ask for a hint. @param {ReturnType<typeof SqliteD1>} db @param {string} userId @param {unknown} n @param {string} [locale] @param {string} [date] */
const ask = (db, userId, n, locale = 'en', date = DAY) => takeCustomsHint(db, { userId, locale, day: date, n });
/** Inspect with `found` of the five. @param {ReturnType<typeof SqliteD1>} db @param {string} userId @param {number} found @param {string} [locale] @param {string} [date] */
const inspect = (db, userId, found, locale = 'en', date = DAY) => inspectCustoms(db, { userId, locale, day: date, marks: marksOf(locale, found, date) });

// ── The rules ───────────────────────────────────────────────────────────

/** A text with the marks the rules keep — an elision, an unbreakable space, a guillemet, an em dash, a gap between stanzas — and two of its words changed. */
const POEM = (() => {
    const lines = ['L’été brûle encore ; «La neige\u00a0d’antan ?', '', '— Oui, mil hiver, dit-il…'];
    const key = (line, word) => `${line}:${tokensOf(/** @type {string} */ (lines[line])).indexOf(word)}`;
    const swaps = [
        { line: 0, word: 'brûle', with: 'ronge', tier: /** @type {const} */ ('jarring'), k: key(0, 'brûle') },
        { line: 2, word: 'hiver', with: 'an', tier: /** @type {const} */ ('sneaky'), k: key(2, 'hiver') }
    ];
    return { lines, swaps };
})();
/** A printed line as it reads: its pieces in a row. @param {(string | { k: string, w: string })[]} pieces */
const read = (pieces) => pieces.map((piece) => (typeof piece === 'string' ? piece : piece.w)).join('');

describe('the rules of the Aduana', () => {
    it('five words changed, three hints at most, ten on the table; a day takes two jarring, two medium and one sneaky', () => {
        assert.equal(CUSTOMS.wordCount, 5);
        assert.equal(CUSTOMS.hints, 3);
        assert.equal(CUSTOMS.boardSize, 10);
        assert.deepEqual({ ...DAY_TIERS }, { jarring: 2, medium: 2, sneaky: 1 });
    });

    it('a word as the rules count it: a run of letters and digits with apostrophes and hyphens within — a French elided word is one', () => {
        assert.deepEqual(tokensOf('L’été, dit-il, n’a que deux mois : 1515.'), ['L’été', 'dit-il', 'n’a', 'que', 'deux', 'mois', '1515']);
        assert.deepEqual(tokensOf('— «» … !'), []);
        assert.deepEqual(tokensOf(''), []);
    });

    it('a hash, a line of numbers and an order that come out the same every time from the same key — and spread over the whole pool', () => {
        assert.equal(hashKey(''), 0x811c9dc5);
        assert.equal(hashKey('a'), 0xe40c292c);
        const one = steps(42);
        const drawn = Array.from({ length: 200 }, () => one());
        const two = steps(42);
        assert.deepEqual(Array.from({ length: 200 }, () => two()), drawn);
        assert.ok(drawn.every((n) => Number.isInteger(n) && n >= 0 && n < 0x10000), 'the upper half of the generator, the half whose bits do not turn in short cycles');

        const pool = Array.from({ length: 40 }, (_, at) => at);
        const first = shuffled(pool, 12345);
        assert.deepEqual(shuffled(pool, 12345), first, 'the same seed, the same order');
        assert.deepEqual([...first].sort((a, b) => a - b), pool, 'a permutation, nothing lost');
        assert.notDeepEqual(shuffled(pool, 12346), first);
        assert.deepEqual(shuffled([], 7), []);
        assert.deepEqual(shuffled(['only'], 7), ['only']);
        // The first place, over many seeds: each of the forty stands there about as often.
        /** @type {Map<number, number>} */
        const firsts = new Map(pool.map((at) => [at, 0]));
        for (let seed = 0; seed < 8000; seed++) {
            const order = shuffled(pool, seed);
            firsts.set(order[0], /** @type {number} */ (firsts.get(order[0])) + 1);
        }
        for (const at of pool) assert.ok(/** @type {number} */ (firsts.get(at)) > 120, `${at} stood first ${firsts.get(at)} times`);
    });

    it('the days between two civil dates, whole days whatever the hour they are read at', () => {
        assert.equal(daysBetween('2026-12-25', '2026-12-26'), 1);
        assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
        assert.equal(daysBetween('2024-02-28', '2024-03-01'), 2, 'a leap year');
        assert.equal(daysBetween('2026-12-25', '2026-12-25'), 0);
        assert.equal(daysBetween('2026-12-26', '2026-12-25'), -1);
    });

    it('a replacement takes the case of the word it stands in for, and no more than its first letter', () => {
        assert.equal(fit('Neige', 'sève'), 'Sève');
        assert.equal(fit('Été', 'hiver'), 'Hiver');
        assert.equal(fit('ÉTÉ', 'hiver'), 'Hiver');
        assert.equal(fit('neige', 'sève'), 'sève');
        assert.equal(fit('D’exemple', 'de modèle'), 'De modèle');
    });

    it('the text as it stands is the text as written — its apostrophes, its unbreakable spaces, its dashes and quotes kept — with each word a piece where it stands', () => {
        const some = printLines(POEM);
        assert.deepEqual(some, [
            ['L’été ', { k: '0:1', w: 'ronge' }, ' encore ; «La neige\u00a0d’antan ?'],
            [],
            ['— Oui, mil ', { k: '2:2', w: 'an' }, ', dit-il…']
        ]);
        const every = printLines(POEM, { every: true });
        assert.deepEqual(every, [
            [{ k: '0:0', w: 'L’été' }, ' ', { k: '0:1', w: 'ronge' }, ' ', { k: '0:2', w: 'encore' }, ' ; «', { k: '0:3', w: 'La' }, ' ', { k: '0:4', w: 'neige' }, '\u00a0', { k: '0:5', w: 'd’antan' }, ' ?'],
            [],
            ['— ', { k: '2:0', w: 'Oui' }, ', ', { k: '2:1', w: 'mil' }, ' ', { k: '2:2', w: 'an' }, ', ', { k: '2:3', w: 'dit-il' }, '…']
        ]);
        // The lines read as the text, with its two words changed and nothing else moved.
        assert.deepEqual(every.map(read), ['L’été ronge encore ; «La neige\u00a0d’antan ?', '', '— Oui, mil an, dit-il…']);
        assert.deepEqual(some.map(read), every.map(read));
        // Every piece is of one shape, a changed word and a word the text says alike: nothing in the pieces says which five were changed.
        for (const piece of every.flat().filter((one) => typeof one === 'object')) assert.deepEqual(Object.keys(piece).sort(), ['k', 'w']);
        assert.deepEqual(every.map((line) => line.filter((piece) => typeof piece === 'object').length), [6, 0, 4]);
        assert.deepEqual([...keysOf(every)], ['0:0', '0:1', '0:2', '0:3', '0:4', '0:5', '2:0', '2:1', '2:2', '2:3']);
    });

    it('a word that begins with a capital shows its replacement with one too', () => {
        const text = { lines: ['La neige tombe'], swaps: [{ line: 0, word: 'La', with: 'sève', tier: /** @type {const} */ ('jarring'), k: '0:0' }] };
        assert.deepEqual(printLines(text)[0][0], { k: '0:0', w: 'Sève' });
    });

    it('five marks are judged: which changed words were caught, which slipped past, which marks fell on a word the text says itself', () => {
        const printed = printLines(POEM, { every: true });
        const judged = judgeMarks(['2:0', '0:1', '0:4', '2:2', '0:0'], printed, POEM.swaps);
        assert.deepEqual(judged?.chosen, ['2:0', '0:1', '0:4', '2:2', '0:0'], 'the five marks in the order they were made');
        assert.deepEqual(
            judged?.fakes,
            [
                { k: '0:1', word: 'brûle', with: 'ronge', found: true },
                { k: '2:2', word: 'hiver', with: 'an', found: true }
            ]
        );
        assert.deepEqual(judged?.wrong, ['2:0', '0:4', '0:0']);
        const partly = judgeMarks(['0:1', '2:0', '0:4', '2:1', '0:0'], printed, POEM.swaps);
        assert.equal(countFound(/** @type {{ found: boolean }[]} */ (partly?.fakes)), 1);
        assert.deepEqual(partly?.fakes.map((one) => one.found), [true, false]);
        assert.deepEqual(partly?.wrong, ['2:0', '0:4', '2:1', '0:0']);
    });

    it('marks that are not five different words of the text are no inspection', () => {
        const printed = printLines(POEM, { every: true });
        const some = ['0:0', '0:1', '0:2', '0:3', '0:4'];
        for (const marks of [undefined, null, 'words', {}, [], some.slice(0, 4), [...some, '0:5'], ['0:0', '0:0', '0:1', '0:2', '0:3'], [...some.slice(0, 4), '0:99'], [...some.slice(0, 4), 'x'], [...some.slice(0, 4), 5], [1, 2, 3, 4, 5]]) {
            assert.equal(judgeMarks(marks, printed, POEM.swaps), null, JSON.stringify(marks) ?? String(marks));
        }
    });

    it('the squares name nothing: a green one for a changed word caught and a white one for one that slipped past, in the order of the text', () => {
        assert.equal(squaresOf([{ found: true }, { found: false }, { found: true }, { found: true }, { found: false }]), '🟩⬜🟩🟩⬜');
        assert.equal(squaresOf([]), '');
    });

    it('a century as the Romans wrote it', () => {
        assert.equal(roman(1), 'I');
        assert.equal(roman(4), 'IV');
        assert.equal(roman(9), 'IX');
        assert.equal(roman(17), 'XVII');
        assert.equal(roman(19), 'XIX');
        assert.equal(roman(21.9), 'XXI');
        assert.equal(roman(0), 'I');
        assert.equal(roman(99), 'XXXIX');
    });
});

// ── What a day takes from the bank ──────────────────────────────────────

describe('what a day takes from the bank', () => {
    it('a pure function of the language and the date: the same day the same text and the same five; a day before the bank opened reads as its first', () => {
        for (const lang of LANGS) {
            const first = customsText(lang, SINCE[lang]);
            assert.equal(first.id, OPENED[lang], `${lang} opens on ${OPENED[lang]}`);
            assert.equal(first.register, 'text', `${lang} opens on a text of literature, which gives hints`);
            assert.deepEqual(customsText(lang, SINCE[lang]), first);
            const before = customsText(lang, '2020-01-01');
            assert.equal(before.id, first.id, `${lang}: a day before the bank opened reads the first text`);
            assert.deepEqual(tiersOf(before.swaps), { jarring: 2, medium: 2, sneaky: 1 }, `${lang}: with five of its own, chosen by that day`);
            assert.notEqual(customsText(lang, afterDays(SINCE[lang], 1)).id, first.id);
        }
        assert.throws(() => customsText('en', '2026-12-25T00:00:00Z'), /not a date/);
        assert.throws(() => customsText('en', 'nope'), /not a date/);
        assert.throws(() => customsText('pt', SINCE.en), /no bank/);
    });

    it('over two whole cycles in each language: every text and every lead once a cycle, never the same two days running, always two jarring, two medium and one sneaky, each naming a word of the text', () => {
        for (const lang of LANGS) {
            const bank = BANK[lang];
            const kept = JSON.parse(JSON.stringify(bank));
            const days = Array.from({ length: bank.length * 2 }, (_, at) => customsText(lang, afterDays(SINCE[lang], at)));
            for (const cycle of [0, 1]) {
                assert.deepEqual(
                    days.slice(cycle * bank.length, (cycle + 1) * bank.length).map((one) => one.id).sort(),
                    bank.map((one) => one.id).sort(),
                    `${lang}, cycle ${cycle}: the whole bank, each once`
                );
            }
            for (let at = 1; at < days.length; at++) assert.notEqual(days[at].id, days[at - 1].id, `${lang}: ${afterDays(SINCE[lang], at)} follows ${days[at - 1].id}`);
            for (const dealt of days) {
                const named = `${lang} ${dealt.id}`;
                assert.deepEqual(tiersOf(dealt.swaps), { jarring: 2, medium: 2, sneaky: 1 }, `${named}: the tiers`);
                assert.equal(new Set(dealt.swaps.map((one) => one.k)).size, 5, `${named}: five different places`);
                for (const swap of dealt.swaps) assert.equal(tokensOf(dealt.lines[swap.line])[Number(swap.k.split(':')[1])], swap.word, `${named}: «${swap.word}» stands at ${swap.k}`);
                // The five come in the order of the text.
                const places = dealt.swaps.map((one) => one.k.split(':').map(Number));
                assert.deepEqual(places, [...places].sort((a, b) => a[0] - b[0] || a[1] - b[1]), `${named}: in the order of the text`);
            }
            assert.deepEqual(bank, kept, `${lang}: dealing changes nothing in the bank`);
        }
    });

    it('the five change from cycle to cycle, and from key to key', () => {
        for (const lang of LANGS) {
            const bank = BANK[lang];
            const richer = bank.filter((one) => one.swaps.length > CUSTOMS.wordCount);
            const n = bank.length;
            let same = 0;
            // What chance alone lets draw the same five twice: the two jarring alike, the two medium alike, the sneaky alike.
            const pairs = (/** @type {number} */ size) => (size * (size - 1)) / 2;
            let allowed = 0;
            for (const text of richer) {
                const pool = tiersOf(placed(text));
                allowed += (1 / pairs(pool.jarring)) * (1 / pairs(pool.medium)) * (1 / pool.sneaky);
            }
            for (const text of richer) {
                // The text's day in the first cycle, and in the second: another place, for the cycle is shuffled again.
                const one = customsText(lang, afterDays(SINCE[lang], dealOf(lang, 0).findIndex((other) => other.id === text.id)));
                const two = customsText(lang, afterDays(SINCE[lang], n + dealOf(lang, 1).findIndex((other) => other.id === text.id)));
                if (one.id === two.id && one.swaps.every((swap) => two.swaps.some((other) => other.k === swap.k))) same++;
            }
            // A text with two jarring words always changes those two; that every text drew the same five again would be a dealing that does not deal.
            assert.ok(same <= Math.ceil(allowed * 2 + 4), `${lang}: ${same} of ${richer.length} texts drew the same five in the second cycle, where their pools allow ${allowed.toFixed(1)}`);
            const text = richer[0];
            assert.deepEqual(swapsOf(text, 'key'), swapsOf(text, 'key'));
        }
    });

    it('the articles of the encyclopedia stand a like distance apart, never two days running', () => {
        for (const lang of LANGS) {
            for (let cycle = 0; cycle < 6; cycle++) {
                const order = dealOf(lang, cycle);
                const at = order.map((one, index) => (one.register === 'encyclopedia' ? index : -1)).filter((index) => index >= 0);
                const gaps = at.slice(1).map((place, index) => place - at[index]);
                assert.ok(gaps.length >= 10, `${lang}, cycle ${cycle}: ${gaps.length} leads`);
                assert.ok(Math.min(...gaps) >= 2, `${lang}, cycle ${cycle}: two leads on consecutive days`);
                assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 2, `${lang}, cycle ${cycle}: gaps of ${gaps.join(', ')}`);
                assert.deepEqual(
                    order.map((one) => one.id).sort(),
                    BANK[lang].map((one) => one.id).sort()
                );
            }
            assert.equal(dealOf(lang, 2).length, cycleOf(lang, 2).length, 'a cycle that needs no change is dealt as it is shuffled');
        }
    });

    it('the cycles keep their own length: each as long as the bank was when it began, the last length holding until another is named', () => {
        for (const lang of LANGS) {
            const lengths = CYCLES[lang];
            assert.equal(lengths.at(-1), BANK[lang].length, `${lang}: the last length named is the bank's`);
            // The first cycle, and the second that follows it with the same length.
            const n = Number(lengths[0]);
            assert.deepEqual(placeOf(lang, afterDays(SINCE[lang], 0)), { cycle: 0, slot: 0, length: n });
            assert.deepEqual(placeOf(lang, afterDays(SINCE[lang], n - 1)), { cycle: 0, slot: n - 1, length: n });
            assert.deepEqual(placeOf(lang, afterDays(SINCE[lang], n)), { cycle: 1, slot: 0, length: n }, `${lang}: the boundary of the first cycle`);
            assert.deepEqual(placeOf(lang, afterDays(SINCE[lang], 3 * n + 7)), { cycle: 3, slot: 7, length: n }, `${lang}: the last length holds`);
            assert.deepEqual(placeOf(lang, '2020-01-01'), { cycle: 0, slot: 0, length: n }, `${lang}: before the bank opened`);
        }
    });

    it('a text’s swaps know the place of each word, and a key always makes the same five', () => {
        for (const lang of LANGS) {
            for (const text of BANK[lang]) {
                for (const swap of placed(text)) assert.equal(tokensOf(text.lines[swap.line])[Number(swap.k.split(':')[1])], swap.word, `${lang} ${text.id}: ${swap.k}`);
            }
        }
    });

    it('what a hint says of a text, by its number: what it is and when, its title, who wrote it — and nothing of a lead, whose first sentence names its subject', () => {
        const text = customsText('es', SINCE.es);
        assert.deepEqual(hintOf(text, 1), { n: 1, kind: text.kind, year: text.year, century: text.century });
        assert.deepEqual(hintOf(text, 2), { n: 2, title: text.title });
        assert.deepEqual(hintOf(text, 3), { n: 3, author: text.author, anonymous: text.anonymous });
        for (const n of [0, 4, -1, NaN]) assert.equal(hintOf(text, n), null);
        // A text without a name says so, and not an author.
        const nameless = BANK.es.find((one) => one.anonymous);
        assert.ok(nameless);
        assert.equal(hintOf(nameless, 3)?.anonymous, true);
        for (const lang of LANGS) {
            const lead = customsText(lang, leadDay(lang));
            for (const n of [1, 2, 3]) assert.equal(hintOf(lead, n), null, `${lang}: a lead has no hints`);
        }
    });
});

// ── The day's page ──────────────────────────────────────────────────────

describe('the day’s page', () => {
    it('what the page may see before an inspection: the text with every word a piece of one shape and three hints to give — never which five, nor the title, nor who wrote it', () => {
        for (const lang of LANGS) {
            const text = customsText(lang, SINCE[lang]);
            const view = customsDayView(lang, SINCE[lang]);
            assert.deepEqual(Object.keys(view).sort(), ['credit', 'date', 'flow', 'hints', 'lines', 'locale', 'register']);
            assert.equal(view.date, SINCE[lang]);
            assert.equal(view.locale, lang);
            assert.equal(view.register, 'text');
            assert.equal(view.flow, 'lines');
            assert.equal(view.hints, CUSTOMS.hints);
            assert.equal(view.credit, null, `${lang}: a text of literature says where it comes from only once inspected`);
            const pieces = view.lines.flat();
            const words = pieces.filter((piece) => typeof piece === 'object');
            assert.ok(words.every((piece) => Object.keys(piece).sort().join() === 'k,w'), `${lang}: every word a piece of one shape`);
            assert.equal(words.length, text.lines.flatMap((line) => tokensOf(line)).length, `${lang}: every word a piece`);
            // What stands between the words is spacing and marks alone: no word hides in a string.
            assert.ok(pieces.filter((piece) => typeof piece === 'string').every((piece) => !/[\p{L}\p{N}]/u.test(/** @type {string} */ (piece))), `${lang}: no word outside a piece`);
            /** @type {Map<string, string>} */
            const shown = new Map(pieces.map((piece) => [/** @type {{ k: string }} */ (piece).k, /** @type {{ w: string }} */ (piece).w]));
            for (const swap of text.swaps) assert.equal(shown.get(swap.k), fit(swap.word, swap.with), `${lang}: ${swap.k} shows the replacement`);
            assert.doesNotMatch(JSON.stringify(view), /"(?:tier|word|with|swaps|author|anonymous|title|year)":/, `${lang}: nothing in the view names a tier, a word changed or where the text comes from`);
        }
    });

    it('a lead of the encyclopedia: its credit from the start, as its license asks, and no hints', () => {
        for (const lang of LANGS) {
            const date = leadDay(lang);
            const text = customsText(lang, date);
            const view = customsDayView(lang, date);
            assert.equal(view.register, 'encyclopedia');
            assert.equal(view.flow, 'sentences');
            assert.deepEqual(view.credit, { title: text.title, link: text.link });
            assert.match(String(view.credit?.link), /oldid=\d+/);
            assert.equal(view.hints, 0);
            assert.equal(view.credit?.title, text.title);
        }
    });

    it('where the text comes from is said once the inspection is made', () => {
        for (const lang of LANGS) {
            const text = customsText(lang, SINCE[lang]);
            assert.deepEqual(customsSourceView(lang, SINCE[lang]), { register: text.register, kind: text.kind, title: text.title, author: text.author, anonymous: text.anonymous, year: text.year, century: text.century, link: text.link });
        }
    });

    it('a language the site does not speak is refused', () => {
        assert.throws(() => customsDayView('pt', SINCE.en), refused('bad_locale', 400));
        assert.throws(() => customsSourceView('pt', SINCE.en), refused('bad_locale', 400));
        assert.throws(() => customsHints('pt', SINCE.en, 1), refused('bad_locale', 400));
    });

    it('the hints of a day, by how many were taken: none, one, two or three — and never a fourth', () => {
        const text = customsText('fr', SINCE.fr);
        assert.deepEqual(customsHints('fr', SINCE.fr, 0), []);
        assert.deepEqual(customsHints('fr', SINCE.fr, 1), [hintOf(text, 1)]);
        assert.deepEqual(customsHints('fr', SINCE.fr, 2), [hintOf(text, 1), hintOf(text, 2)]);
        assert.deepEqual(customsHints('fr', SINCE.fr, 3), [hintOf(text, 1), hintOf(text, 2), hintOf(text, 3)]);
        assert.equal(customsHints('fr', SINCE.fr, 99).length, CUSTOMS.hints);
        assert.deepEqual(customsHints('fr', leadDay('fr'), 3), [], 'a lead has no hints');
    });
});

// ── The hints ───────────────────────────────────────────────────────────

describe('the hints', () => {
    it('taken one at a time, in their order: what it is and when, its title, who wrote it; three at most; the count kept in the player’s row', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        const text = customsText('en', DAY);
        for (const n of [2, 3, 0, -1, null]) await assert.rejects(() => ask(db, 'ana', n), refused('bad_hint', 400), `${String(n)} before the first`);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 0, 'a refused hint keeps nothing');
        for (const n of [1, 2, 3]) {
            const taken = await ask(db, 'ana', n);
            assert.equal(taken.hints, n);
            assert.deepEqual(taken.hint, hintOf(text, n));
            assert.equal(taken.round, null, 'no inspection yet');
        }
        await assert.rejects(() => ask(db, 'ana', 4), refused('bad_hint', 400), 'a fourth');
        assert.deepEqual(
            db.rows('SELECT hints, inspected, text_id, words, marks, found, locale, customs_date FROM customs_rounds').map((row) => [row.hints, row.inspected, row.text_id, row.words, row.marks, row.found, row.locale, row.customs_date]),
            [[3, 0, text.id, '[]', '[]', 0, 'en', DAY]]
        );
        assert.deepEqual(await readCustomsRound(db, 'ana', DAY, 'en'), { hints: 3, round: null });
        assert.equal(await customsStatus(db, 'ana', DAY, 'en'), null, 'nothing to say of the day before an inspection');
    });

    it('a lead of the encyclopedia gives no hint: asked, it is refused and nothing is kept', async () => {
        for (const lang of LANGS) {
            const db = new SqliteD1();
            addUser(db, 'ana');
            const date = leadDay(lang);
            for (const n of [1, 2, 3]) await assert.rejects(() => ask(db, 'ana', n, lang, date), refused('bad_hint', 400), `${lang}: hint ${n}`);
            assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 0, lang);
        }
    });

    it('once the inspection is made no hint is given: the inspection comes back instead, and nothing changes', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        const first = await inspect(db, 'ana', 5);
        const again = await ask(db, 'ana', 1);
        assert.equal(again.hint, null);
        assert.equal(again.hints, 0);
        assert.deepEqual(again.round, first);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 1);
    });

    it('two hints asked at once are one: one row, and one hint given', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        const [one, two] = await Promise.all([ask(db, 'ana', 1), ask(db, 'ana', 1)]);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 1);
        assert.equal(one.hints, 1);
        assert.equal(two.hints, 1);
        assert.equal([one, two].filter((answer) => answer.hint).length, 1);
    });
});

// ── The inspection ──────────────────────────────────────────────────────

describe('the inspection', () => {
    it('five marks are judged in code alone and kept: which changed words were caught, which slipped past, which marks fell on the text’s own words — with the hints taken before', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        await ask(db, 'ana', 1);
        const text = customsText('en', DAY);
        const round = await inspect(db, 'ana', 3);
        assert.equal(round.count, 3);
        assert.deepEqual(round.fakes, text.swaps.map((one, at) => ({ k: one.k, word: one.word, with: one.with, found: at < 3 })));
        assert.deepEqual(round.marks, marksOf('en', 3));
        assert.deepEqual(round.wrong, marksOf('en', 3).slice(3));
        assert.equal(round.squares, '🟩🟩🟩⬜⬜');
        assert.equal(round.hints, 1);
        assert.equal(round.date, DAY);
        assert.equal(round.locale, 'en');
        assert.ok(round.id);
        assert.deepEqual(await customsStatus(db, 'ana', DAY, 'en'), { found: 3 });
        assert.deepEqual(await readCustomsRound(db, 'ana', DAY, 'en'), { hints: 1, round });
        const row = db.rows('SELECT text_id, hints, found, inspected, words, marks FROM customs_rounds');
        assert.equal(row.length, 1);
        assert.equal(row[0].text_id, text.id);
        assert.equal(row[0].hints, 1);
        assert.equal(row[0].found, 3);
        assert.equal(row[0].inspected, 1);
        assert.deepEqual(JSON.parse(String(row[0].words)), text.swaps.map((one) => ({ k: one.k, word: one.word, with: one.with })));
        assert.deepEqual(JSON.parse(String(row[0].marks)), marksOf('en', 3));
    });

    it('none found and all five found, in the three languages', async () => {
        for (const lang of LANGS) {
            const db = new SqliteD1();
            addUser(db, 'ana');
            const none = await inspect(db, 'ana', 0, lang);
            assert.equal(none.count, 0);
            assert.equal(none.squares, '⬜⬜⬜⬜⬜');
            assert.deepEqual(none.fakes.map((one) => one.found), [false, false, false, false, false]);
            assert.deepEqual(none.wrong, marksOf(lang, 0));
            addUser(db, 'bea');
            const all = await inspect(db, 'bea', 5, lang);
            assert.equal(all.count, 5);
            assert.equal(all.squares, '🟩🟩🟩🟩🟩');
            assert.deepEqual(all.wrong, []);
        }
    });

    it('one inspection a day: asked for again, with other marks, the inspection made is given again — another day, and another language, are another inspection', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        const first = await inspect(db, 'ana', 3);
        const again = await inspect(db, 'ana', 5);
        assert.equal(again.id, first.id);
        assert.equal(again.count, 3);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 1);
        assert.deepEqual(await readCustomsRound(db, 'ana', afterDays(DAY, 1), 'en'), { hints: 0, round: null }, 'another day');
        assert.equal((await inspect(db, 'ana', 5, 'en', afterDays(DAY, 1))).count, 5);
        assert.equal((await inspect(db, 'ana', 1, 'es', DAY)).count, 1, 'another language');
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 3);
    });

    it('two inspections that arrive together leave one', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        const [one, two] = await Promise.all([inspect(db, 'ana', 5), inspect(db, 'ana', 2)]);
        assert.equal(one.id, two.id);
        assert.equal(one.count, two.count);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 1);
    });

    it('marks that are not five different words of the text are refused, and nothing is kept', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        const { fakes, others } = day('en');
        for (const marks of [undefined, null, 'words', [], fakes.slice(0, 4), [...fakes, others[0]], [fakes[0], fakes[0], fakes[1], fakes[2], fakes[3]], [...fakes.slice(0, 4), '0:999'], [...fakes.slice(0, 4), 'nope'], [...fakes.slice(0, 4), 7]]) {
            await assert.rejects(() => inspectCustoms(db, { userId: 'ana', locale: 'en', day: DAY, marks }), refused('bad_marks', 400), JSON.stringify(marks) ?? String(marks));
        }
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 0);
    });

    it('a guest inspects the same way, and their marks are kept by their label', async () => {
        const db = new SqliteD1();
        const round = await inspect(db, GUEST, 2);
        assert.equal(round.count, 2);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds WHERE user_id = ?', GUEST), 1);
        assert.deepEqual((await ask(db, OTHER_GUEST, 1)).hint, hintOf(customsText('en', DAY), 1), 'a guest may take a hint too');
    });

    it('nothing is written the night before: a fresh database reads the day and judges at once', async () => {
        const db = new SqliteD1();
        assert.equal((await inspect(db, GUEST, 4)).count, 4);
    });

    it('a language the site does not speak is refused', async () => {
        const db = new SqliteD1();
        await assert.rejects(() => inspectCustoms(db, { userId: GUEST, locale: 'pt', day: DAY, marks: ['0:0', '0:1', '0:2', '0:3', '0:4'] }), refused('bad_locale', 400));
        await assert.rejects(() => ask(db, GUEST, 1, 'pt'), refused('bad_locale', 400));
    });
});

// ── The table, the account, the cleaning ────────────────────────────────

describe('the table of the day', () => {
    it('members who allow it: the most found first, and among those who found alike whoever took fewer hints; those who came out alike share a place; the player’s own row marked', async () => {
        const db = new SqliteD1();
        addUser(db, 'eli', { name: 'Eli' });
        addUser(db, 'gil');
        addUser(db, 'ana', { name: 'Ana' });
        addUser(db, 'bea');
        addUser(db, 'dee', { name: 'Dee' });
        addUser(db, 'cio', { onBoard: 0 });
        await inspect(db, 'eli', 5);
        await ask(db, 'gil', 1);
        await ask(db, 'gil', 2);
        await inspect(db, 'gil', 5);
        await inspect(db, 'ana', 3);
        await ask(db, 'bea', 1);
        await inspect(db, 'bea', 3);
        await ask(db, 'dee', 1);
        await inspect(db, 'dee', 3);
        await inspect(db, 'cio', 5);
        await inspect(db, GUEST, 5);
        const board = await getCustomsBoard(db, 'en', DAY, { userId: 'bea' });
        assert.deepEqual(
            board.map((row) => [row.name, row.found, row.hints, row.place, row.mine, row.id]),
            [
                ['Eli', 5, 0, 1, false, 'eli'],
                ['gil', 5, 2, 2, false, 'gil'],
                ['Ana', 3, 0, 3, false, 'ana'],
                ['bea', 3, 1, 4, true, 'bea'],
                ['Dee', 3, 1, 4, false, 'dee']
            ]
        );
        assert.deepEqual(await getCustomsBoard(db, 'en', afterDays(DAY, 1)), [], 'another day has no table yet');
        assert.deepEqual(await getCustomsBoard(db, 'es', DAY), [], 'another language is another table');
    });

    it('ten rows at most — and never one of a tie at the edge without the rest of it', async () => {
        const tied = new SqliteD1();
        for (let at = 1; at <= 11; at++) {
            addUser(tied, `m${at}`);
            await inspect(tied, `m${at}`, 5);
        }
        const board = await getCustomsBoard(tied, 'en', DAY);
        assert.equal(board.length, 11, 'ten, and the eleventh tied with the tenth');
        assert.ok(board.every((row) => row.place === 1));

        const cut = new SqliteD1();
        for (let at = 1; at <= 11; at++) {
            addUser(cut, `m${at}`);
            await inspect(cut, `m${at}`, at <= 10 ? 5 : 3);
        }
        assert.equal((await getCustomsBoard(cut, 'en', DAY)).length, 10, 'the eleventh found less: it is off the table');

        const edge = new SqliteD1();
        for (let at = 1; at <= 11; at++) {
            addUser(edge, `m${at}`);
            await inspect(edge, `m${at}`, at <= 9 ? 5 : 3);
        }
        const kept = await getCustomsBoard(edge, 'en', DAY);
        assert.equal(kept.length, 11, 'the tenth and the eleventh found alike: both or neither');
        assert.deepEqual(kept.slice(9).map((row) => row.place), [10, 10]);
    });
});

describe('a guest’s inspections come to their account', () => {
    it('through the way every game’s guest work is claimed, and the round is the account’s own', async () => {
        const db = new SqliteD1();
        const mine = await inspect(db, GUEST, 5);
        addUser(db, 'ana');
        await claimAnonymousWork(db, GUEST, 'ana');
        assert.equal((await readCustomsRound(db, 'ana', DAY, 'en'))?.round?.id, mine.id);
        assert.deepEqual(await readCustomsRound(db, GUEST, DAY, 'en'), { hints: 0, round: null });
        // The guest's hint alone came too: the account now holds the first hint of the day.
        assert.equal((await readCustomsRound(db, 'ana', DAY, 'en')).hints, 0, 'the inspection’s row is the account’s own, with its hints');
    });

    it('a hint alone — a row the guest opened and never inspected — comes to the account too', async () => {
        const db = new SqliteD1();
        await ask(db, GUEST, 1);
        await ask(db, GUEST, 2);
        addUser(db, 'ana');
        await claimAnonymousWork(db, GUEST, 'ana');
        assert.deepEqual(await readCustomsRound(db, 'ana', DAY, 'en'), { hints: 2, round: null });
        assert.deepEqual(await readCustomsRound(db, GUEST, DAY, 'en'), { hints: 0, round: null });
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 1);
    });

    it('an inspection the account has already stays the account’s, and the guest’s goes', async () => {
        const db = new SqliteD1();
        await inspect(db, GUEST, 5);
        await inspect(db, 'ana', 3);
        assert.equal(await claimAnonymousCustoms(db, GUEST, 'ana'), 0);
        assert.equal((await readCustomsRound(db, 'ana', DAY, 'en'))?.round?.count, 3);
        assert.deepEqual(await readCustomsRound(db, GUEST, DAY, 'en'), { hints: 0, round: null });
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM customs_rounds'), 1);
    });

    it('nothing moves between an account and itself, nor without two names', async () => {
        const db = new SqliteD1();
        assert.equal(await claimAnonymousCustoms(db, 'ana', 'ana'), 0);
        assert.equal(await claimAnonymousCustoms(db, '', 'ana'), 0);
        assert.equal(await claimAnonymousCustoms(db, 'anon:x', ''), 0);
    });
});

describe('the day’s cleaning', () => {
    it('an old guest’s inspection goes with the month; a member’s and a later guest’s stay', async () => {
        const NOW = Date.parse('2026-12-26T12:00:00Z');
        const OLD = '2026-11-20';
        const LATE = '2026-12-25';
        const db = new SqliteD1();
        addUser(db, 'ana');
        for (const [who, date, found] of [
            ['ana', OLD, 5],
            [GUEST, OLD, 1],
            [GUEST, LATE, 4],
            ['anon:late', LATE, 2]
        ]) {
            db.prepare('INSERT INTO customs_rounds (id, user_id, locale, customs_date, text_id, hints, words, marks, found, inspected) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .bind(`r:${who}:${date}`, who, 'en', date, 'some-text', 0, '[]', '[]', found, 1)
                .run();
        }
        const stale = await countStale(db, NOW);
        assert.equal(stale.tables.customs_rounds, 1, 'the old guest’s alone');
        const swept = await prune(db, NOW);
        assert.equal(swept.tables.customs_rounds, 1);
        assert.equal(stale.tables.customs_days, undefined, 'nothing is written the night before, so there is no table of days to sweep');
        assert.deepEqual(
            db.rows('SELECT user_id, customs_date FROM customs_rounds ORDER BY customs_date, user_id').map((row) => [row.user_id, row.customs_date]),
            [
                ['ana', OLD],
                [GUEST, LATE],
                ['anon:late', LATE]
            ],
            'the member’s old inspection stays; the old guest’s went, and the later ones stay'
        );
    });
});

// ── The card of a result ────────────────────────────────────────────────

const WORDS = Object.fromEntries(LANGS.map((code) => [code, JSON.parse(readFileSync(new URL(`../src/lib/i18n/locales/${code}.json`, import.meta.url), 'utf8'))]));
/** A line of the site in a language, its holes filled, as the server's own `say` says it. @param {string} locale */
const speaker =
    (locale) =>
    /** @param {string} key @param {Record<string, string | number>} [values] */
    (key, values = {}) =>
        Object.entries(values).reduce((out, [name, value]) => out.split(`{${name}}`).join(String(value)), WORDS[locale]?.[key] ?? WORDS.en[key] ?? key);

describe('the card of a result', () => {
    it('says how many of the five were found and with how many hints, and shows the five squares, which name nothing — and makes nothing before an inspection or on a hint alone', async () => {
        for (const lang of LANGS) {
            const db = new SqliteD1();
            addUser(db, 'ana', { name: 'Ana' });
            const askCard = () => resultCard(db, { userId: 'ana', name: 'Ana', locale: lang, game: 'customs', origin: 'https://oulipo.party', say: speaker(lang), day: DAY });
            assert.equal(await askCard(), null, `${lang}: before an inspection`);
            await ask(db, 'ana', 1, lang);
            assert.equal(await askCard(), null, `${lang}: a hint alone is no result`);
            const text = customsText(lang, DAY);
            const round = await inspect(db, 'ana', 3, lang);
            const card = await askCard();
            assert.ok(card);
            assert.equal(card.title, WORDS[lang]['hub.customs_title']);
            assert.equal(card.description, `${speaker(lang)('customs.share_found_hint', { n: 3, hints: 1 })}\n🟩🟩🟩⬜⬜`);
            assert.equal([...card.description.split('\n')[1]].length, 5, 'five squares');
            assert.equal(card.url, 'https://oulipo.party/customs');
            assert.equal(card.image, `https://oulipo.party/og/customs-${lang}.png`);
            assert.deepEqual(card.fields, []);
            assert.equal(round.hints, 1);
            // Nothing of the text: neither the words changed nor where it comes from.
            for (const swap of text.swaps) assert.equal(card.description.includes(swap.word) && swap.word.length > 3, false, `${lang}: «${swap.word}» is not named`);
            assert.equal(card.description.includes(text.title), false, `${lang}: the title is not named`);
        }
    });

    it('no hints, and several', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        await inspect(db, 'ana', 5);
        const none = await resultCard(db, { userId: 'ana', locale: 'en', game: 'customs', origin: 'https://oulipo.party', say: speaker('en'), day: DAY });
        assert.equal(none?.description, `${speaker('en')('customs.share_found', { n: 5 })}\n🟩🟩🟩🟩🟩`);
        addUser(db, 'bea');
        for (const n of [1, 2, 3]) await ask(db, 'bea', n);
        await inspect(db, 'bea', 1);
        const three = await resultCard(db, { userId: 'bea', locale: 'en', game: 'customs', origin: 'https://oulipo.party', say: speaker('en'), day: DAY });
        assert.equal(three?.description, `${speaker('en')('customs.share_found_hints', { n: 1, hints: 3 })}\n🟩⬜⬜⬜⬜`);
    });
});

// ── What the site says, and how the page is built ───────────────────────

const file = (/** @type {string} */ path) => readFileSync(new URL(path, import.meta.url), 'utf8');
/** Every module and page under a folder of the source. @param {string} root */
const filesUnder = (root) =>
    readdirSync(new URL(root, import.meta.url), { recursive: true })
        .map(String)
        .filter((name) => /\.(?:js|svelte|ts)$/.test(name))
        .map((name) => root + name);

describe('what the site says of the Aduana, and how its page is built', () => {
    const holes = (/** @type {string} */ text) => (text.match(/\{[a-z]+\}/g) ?? []).sort();

    it('every word its page, its card, its menu and its help say is in the three languages, with the same holes', () => {
        const keys = Object.keys(WORDS.en).filter((key) => key.startsWith('customs.') || key.startsWith('hub.customs_'));
        assert.ok(keys.length >= 70, `${keys.length} keys`);
        for (const key of keys) {
            for (const lang of LANGS) {
                assert.ok(typeof WORDS[lang][key] === 'string' && WORDS[lang][key].trim().length > 0, `${lang}: ${key}`);
                assert.deepEqual(holes(WORDS[lang][key]), holes(WORDS.en[key]), `${lang}: ${key}`);
            }
        }
    });

    it('the page asks its roads by POST, each with a body: the helper sends a GET to a road called without one, and these roads write', () => {
        const page = file('../src/routes/customs/+page.svelte');
        const calls = [...page.matchAll(/post\('(\/api\/customs\/[a-z]+)'(,?)\s*(\{[^;]*?)?\);/g)];
        assert.deepEqual(
            calls.map((call) => call[1]).sort(),
            ['/api/customs/hint', '/api/customs/inspect']
        );
        for (const call of calls) assert.equal(call[2], ',', `${call[1]} is called with a body`);
        const helper = file('../src/lib/api.js');
        assert.match(helper, /method: hasBody \? 'POST' : 'GET'/, 'the helper still sends a GET without a body — a page must never call a road that way');
    });

    it('two roads, each answering POST alone and refusing another origin; the road that asked a model for the prose is gone', () => {
        assert.deepEqual(readdirSync(new URL('../src/routes/api/customs', import.meta.url)).sort(), ['hint', 'inspect']);
        for (const road of ['hint', 'inspect']) {
            const source = file(`../src/routes/api/customs/${road}/+server.js`);
            assert.match(source, /export async function POST\(/);
            assert.doesNotMatch(source, /export (?:async )?function (?:GET|PUT|DELETE|PATCH)\(/);
            assert.match(source, /rejectCrossOrigin\(event\.request, event\.url\)/);
        }
        assert.equal(existsSync(new URL('../src/routes/api/customs/prepare', import.meta.url)), false);
        assert.equal(existsSync(new URL('../src/lib/server/customs-gulliver.js', import.meta.url)), false);
        assert.doesNotMatch(file('../src/lib/server/warm.js'), /customs/i, 'the night writes nothing for the Aduana');
    });

    it('the page never holds the bank: it reads the rules alone, the rules import nothing, and the bank is read on the server only', () => {
        const page = file('../src/routes/customs/+page.svelte');
        assert.deepEqual(
            [...page.matchAll(/from '(#lib\/oulipo\/[^']+)'/g)].map((one) => one[1]),
            ['#lib/oulipo/customs-rules.js']
        );
        assert.doesNotMatch(file('../src/lib/oulipo/customs-rules.js'), /^\s*import\b/m, 'the rules import nothing, and so no bank');
        const outside = filesUnder('../src/').filter((path) => !/\/src\/lib\/(?:server\/|oulipo\/canon\/)/.test(path));
        assert.deepEqual(outside.filter((path) => /from '[^']*canon\//.test(file(path))), []);
    });

    it('the migration keeps the inspections alone: no table of days, for nothing is written the night before', () => {
        const sql = file('../migrations/0033_customs.sql');
        assert.match(sql, /CREATE TABLE IF NOT EXISTS customs_rounds/);
        assert.match(sql, /DROP TABLE IF EXISTS customs_days/);
        assert.doesNotMatch(sql, /CREATE TABLE[^;]*customs_days/);
        const db = new SqliteD1();
        assert.deepEqual(
            db.rows('PRAGMA table_info(customs_rounds)').map((row) => row.name),
            ['id', 'user_id', 'locale', 'customs_date', 'text_id', 'hints', 'words', 'marks', 'found', 'inspected', 'created_at']
        );
        assert.equal(db.rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'customs_days'").length, 0);
    });

    it('the table rises at the inspection, the pressed word keeps its ground under the pointer, and the counts are written exactly where they stand', () => {
        const page = file('../src/routes/customs/+page.svelte');
        assert.match(page, /if \(Array\.isArray\(payload\?\.board\)\) board = /, 'the table is read again from the inspection’s answer');
        assert.match(page, /\.w\.on,\s*\.w\.on:hover:not\(:disabled\)\s*\{/, 'a word pressed and the pointer on it look alike');
        assert.match(page, /<p class="customs-score"><b>\{round\.count\}<\/b> \{\$t\('customs\.of_five'\)\}/, 'the result says the count');
        assert.match(page, /<b>\{row\.found\} \{\$t\('customs\.of_five'\)\}<\/b>/, 'the table says the count');
        // In the line of sharing the count stands in JavaScript, where the braces are the interpolation itself.
        assert.match(page, /\$\{round\?\.count \?\? 0\} \$\{\$t\('customs\.of_five'\)\}/, 'the line of sharing says the count');
        // The result shows each changed word as it stood and as the text has it.
        assert.match(page, /<s>\{one\.with\}<\/s>/);
        assert.match(page, /<b>\{one\.word\}<\/b>/);
        assert.match(page, /class="customs-standing"/);
    });

    it('«of 5» has no hole, and there is a line for every count, from none to five', () => {
        for (const lang of LANGS) {
            assert.equal(/\{[a-z]+\}/.test(WORDS[lang]['customs.of_five']), false, `${lang}: ${WORDS[lang]['customs.of_five']}`);
            for (let n = 0; n <= 5; n++) assert.ok(WORDS[lang][`customs.said_${n}`], `${lang}: said_${n}`);
            assert.ok(WORDS[lang]['customs.share_found'] && WORDS[lang]['customs.share_found_hint'] && WORDS[lang]['customs.share_found_hints'], `${lang}: the card's three lines`);
        }
    });

    it('the help says how many words are changed and how many hints may be taken, from the rules', () => {
        const help = file('../src/lib/components/HelpPopover.svelte');
        assert.match(help, /import \{ CUSTOMS \} from '#lib\/oulipo\/customs-rules\.js'/);
        assert.match(help, /fill\(\$t\('customs\.rule_2'\), \{ n: CUSTOMS\.wordCount, hints: CUSTOMS\.hints \}\)/);
        assert.match(help, /fill\(\$t\('customs\.rule_1'\), \{ n: CUSTOMS\.wordCount \}\)/);
    });

    it('the card is titled in each language, the site counts ten games, and the terms name it', () => {
        assert.equal(WORDS.es['hub.customs_title'], 'Aduana');
        assert.equal(WORDS.en['hub.customs_title'], 'Customs');
        assert.equal(WORDS.fr['hub.customs_title'], 'Douane');
        assert.match(WORDS.es['site.description'], /^Diez juegos/);
        assert.match(WORDS.en['site.description'], /^Ten games/);
        assert.match(WORDS.fr['site.description'], /^Dix jeux/);
        for (const lang of LANGS) assert.ok(WORDS[lang]['legal.terms.li2z'].includes(WORDS[lang]['hub.customs_title']), `${lang}: the terms name it`);
        assert.ok(WORDS.es['legal.terms.li2z'].includes('CC BY-SA') && WORDS.en['legal.terms.li2z'].includes('CC BY-SA') && WORDS.fr['legal.terms.li2z'].includes('CC BY-SA'), 'the terms name the license of the encyclopedia');
    });

    it('the tenth card stands in the middle of the last row on a desk, and takes its own place on a telephone', () => {
        const list = file('../src/lib/components/GameList.svelte');
        assert.match(list, /\.games:not\(\.compact\) ul > li:last-child:nth-child\(3n \+ 1\) \{\s*grid-column: 2;/);
        assert.match(list, /@media \(max-width: 980px\)[\s\S]*?\.games:not\(\.compact\) ul > li:last-child:nth-child\(3n \+ 1\) \{\s*grid-column: auto;/);
    });
});
