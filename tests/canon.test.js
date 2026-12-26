// The bank of the Aduana (src/lib/oulipo/canon/): what every text and every lead must hold for a
// day to be dealt from it — read here without the network. The tools that write the banks
// (scripts/customs-canon.mjs and scripts/customs-wiki.mjs) compare each text with the page it was
// cut from; this test holds what stays true between those comparisons: the shape of a text, its
// swaps in place and tiered, an author a hundred years dead or a text anonymous, a lead pinned to
// its revision, and no swap that no day would ever choose.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BANK, CYCLES, SINCE } from '../src/lib/oulipo/canon/index.js';
import { placed, swapsOf } from '../src/lib/oulipo/canon/deal.js';
import { DAY_TIERS, tokensOf } from '../src/lib/oulipo/customs-rules.js';
import es from '../src/lib/oulipo/canon/es.js';
import en from '../src/lib/oulipo/canon/en.js';
import fr from '../src/lib/oulipo/canon/fr.js';

const LANGS = /** @type {const} */ (['es', 'en', 'fr']);
/** Where a text is read, by register. */
const HOST = {
    text: { es: 'es.wikisource.org', en: 'en.wikisource.org', fr: 'fr.wikisource.org' },
    encyclopedia: { es: 'es.wikipedia.org', en: 'en.wikipedia.org', fr: 'fr.wikipedia.org' }
};
/** The banks as their tools wrote them: the author's death is kept there and not in the bank a day deals. */
const WRITTEN = { es, en, fr };
const TIERS = /** @type {('jarring' | 'medium' | 'sneaky')[]} */ (Object.keys(DAY_TIERS));
/** A text of the bank short enough to be remembered, and long enough to hide five words. */
const WORDS_LEAST = 20;
const WORDS_MOST = 330;
/** The civil date `n` days after `iso`. @param {string} iso @param {number} n */
const afterDays = (iso, n) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n)).toISOString().slice(0, 10);
const WORDS = Object.fromEntries(LANGS.map((code) => [code, JSON.parse(readFileSync(new URL(`../src/lib/i18n/locales/${code}.json`, import.meta.url), 'utf8'))]));

/**
 * What is wrong with a text of the bank, as a day would trip on it: nothing, or the reasons.
 * @param {any} text
 * @param {string} lang
 * @returns {string[]}
 */
function troubleOf(text, lang) {
    /** @type {string[]} */
    const trouble = [];
    const say = (/** @type {string} */ what) => trouble.push(what);
    if (typeof text.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text.id)) say(`the id is «${String(text.id)}»`);
    if (text.register !== 'text' && text.register !== 'encyclopedia') say(`no register («${String(text.register)}»)`);
    if (text.register === 'text' && text.flow !== 'lines') say('a text does not read in lines');
    if (text.register === 'encyclopedia' && text.flow !== 'sentences') say('a lead does not read in sentences');
    if (typeof text.title !== 'string' || !text.title.trim() || text.title !== text.title.trim()) say(`the title is «${String(text.title)}»`);
    if (typeof text.author !== 'string' || !text.author.trim()) say(`the author is «${String(text.author)}»`);
    if (typeof text.anonymous !== 'boolean') say('anonymous is not said');
    for (const name of ['year', 'century']) if (text[name] !== null && !(typeof text[name] === 'number' && Number.isInteger(text[name]))) say(`${name} is «${String(text[name])}»`);
    if (text.register === 'text' && text.year === null && text.century === null) say('a text says neither its year nor its century: the first hint would say only what it is');
    if (text.register === 'encyclopedia' && text.kind !== 'article') say('a lead is an article');

    const lines = text.lines;
    if (!Array.isArray(lines) || !lines.some((/** @type {unknown} */ one) => typeof one === 'string' && one.length)) say('no lines');
    else {
        if (!lines.every((/** @type {unknown} */ one) => typeof one === 'string')) say('a line is not a string');
        if (lines.some((/** @type {string} */ one) => one.length && !one.trim())) say('a line of spaces alone: a gap is an empty line');
        if (lines.some((/** @type {string} */ one) => /[<>]|&[a-z]+;|\[\[|\]\]|\{\{|\}\}|'''/i.test(one))) say('a line keeps a mark of its page: a tag, an entity, a wiki mark');
        // A letter split from its accent, or a character the page cannot show, would cut a word in two under the player's finger.
        if (lines.some((/** @type {string} */ one) => /[\u0300-\u036f\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(one))) say('a line holds a combining mark or a control character');
        if (lines.some((/** @type {string} */ one) => one !== one.normalize('NFC'))) say('a line is not in its composed form');
        if (lines.some((/** @type {string} */ one, /** @type {number} */ at) => at > 0 && !one && !lines[at - 1])) say('two gaps in a row');
        if (lines[0] === '' || lines[lines.length - 1] === '') say('a gap opens or closes the text');
        const words = lines.filter(Boolean).join(' ').split(/\s+/).length;
        if (words < WORDS_LEAST || words > WORDS_MOST) say(`${words} words: between ${WORDS_LEAST} and ${WORDS_MOST}`);
    }

    if (typeof text.link !== 'string') say('no link');
    else {
        let at = '';
        try {
            at = new URL(text.link).host;
        } catch {
            say(`the link is not one («${text.link}»`);
        }
        if (at && at !== HOST[/** @type {'text' | 'encyclopedia'} */ (text.register)]?.[/** @type {'es' | 'en' | 'fr'} */ (lang)]) say(`the link is read on ${at}`);
        if (text.register === 'encyclopedia' && !/[?&]oldid=\d+/.test(text.link)) say('a lead is not pinned to its revision');
    }

    const swaps = text.swaps;
    if (!Array.isArray(swaps)) say('no swaps');
    else {
        const count = { jarring: 0, medium: 0, sneaky: 0 };
        const words = new Set((Array.isArray(lines) ? lines : []).flatMap((/** @type {string} */ one) => tokensOf(one).map((/** @type {string} */ it) => it.toLowerCase())));
        /** @type {Set<string>} */
        const withs = new Set();
        swaps.forEach((/** @type {any} */ swap, /** @type {number} */ at) => {
            const named = `swap ${at + 1} («${String(swap?.word)}» → «${String(swap?.with)}»)`;
            const line = Array.isArray(lines) ? lines[swap.line] : undefined;
            if (!Number.isInteger(swap.line) || typeof line !== 'string' || !line) {
                say(`${named}: no such line`);
                return;
            }
            const tokens = tokensOf(line);
            const hits = tokens.map((one, index) => (one.toLowerCase() === String(swap.word).toLowerCase() ? index : -1)).filter((index) => index >= 0);
            if (hits.length !== 1 || tokens[hits[0]] !== swap.word) say(`${named}: the word stands ${hits.length} times in its line, or not as kept`);
            if (typeof swap.with !== 'string' || !swap.with.trim() || swap.with !== swap.with.trim()) say(`${named}: the replacement is «${String(swap.with)}»`);
            else {
                // One word, or two in the place of an elided one (`d’exemple` → `de modèle`).
                const parts = swap.with.split(' ');
                if (parts.length > 2 || parts.some((part) => (tokensOf(part).length !== 1 || tokensOf(part)[0] !== part))) say(`${named}: the replacement is not a word or two`);
                if (parts.length === 2 && !/['’]/.test(String(swap.word))) say(`${named}: two words in the place of one that is not elided`);
                if (swap.with.toLowerCase() === String(swap.word).toLowerCase()) say(`${named}: the word replaces itself`);
                if (words.has(swap.with.toLowerCase())) say(`${named}: the replacement is a word of the text`);
                if (withs.has(swap.with.toLowerCase())) say(`${named}: the replacement is used twice`);
                withs.add(swap.with.toLowerCase());
            }
            if (!TIERS.includes(swap.tier)) say(`${named}: no tier`);
            else count[swap.tier]++;
        });
        if (text.register === 'encyclopedia') {
            if (swaps.length !== 5) say(`${swaps.length} swaps: a lead holds the five a day changes`);
            if (count.jarring !== 2 || count.medium !== 2 || count.sneaky !== 1) say(`a lead's tiers are ${count.jarring}, ${count.medium} and ${count.sneaky}`);
        } else {
            if (swaps.length < 5) say(`${swaps.length} swaps: fewer than a day changes`);
            for (const tier of TIERS) if (count[tier] < DAY_TIERS[tier]) say(`${count.jarring} jarring, ${count.medium} medium, ${count.sneaky} sneaky: a day needs ${DAY_TIERS.jarring}, ${DAY_TIERS.medium} and ${DAY_TIERS.sneaky}`);
        }
    }
    return trouble;
}

for (const lang of LANGS) {
    describe(`the bank in ${lang}`, () => {
        const bank = BANK[lang];
        const texts = bank.filter((one) => one.register === 'text');
        const leads = bank.filter((one) => one.register === 'encyclopedia');

        it('holds texts and leads enough to deal from, each under its own name', () => {
            assert.ok(texts.length >= 20, `${texts.length} texts`);
            assert.ok(leads.length >= 10, `${leads.length} leads`);
            assert.equal(new Set(bank.map((one) => one.id)).size, bank.length, 'no two hold the same id');
            assert.match(SINCE[lang], /^\d{4}-\d{2}-\d{2}$/, 'the day the bank opened');
            assert.deepEqual(
                CYCLES[lang].filter((length) => !(Number.isInteger(length) && length >= 1)),
                [],
                'every cycle is at least a day long'
            );
            assert.equal(CYCLES[lang].at(-1), bank.length, 'the last length named is the bank’s: when the bank grows, its new length is named here for the cycle after the one in progress');
        });

        it('every text and every lead is whole: its shape, its lines, its swaps in place and tiered, where it was read', () => {
            const bad = bank.map((one) => /** @type {[string, string[]]} */ ([one.id, troubleOf(one, lang)])).filter(([, trouble]) => trouble.length);
            assert.deepEqual(bad, []);
        });

        it('every author has been dead a hundred years — Mexico’s life and a hundred — or the text is anonymous', () => {
            const year = new Date().getUTCFullYear();
            const bad = WRITTEN[lang].filter((one) => !one.anonymous && !(typeof one.died === 'number' && one.died <= year - 100)).map((one) => `${one.id}: ${one.author || 'anonymous'}, died ${String(one.died)}`);
            assert.deepEqual(bad, []);
            // What is anonymous is said so in the bank a day deals, and the rest is not.
            for (const text of texts) assert.equal(text.anonymous, Boolean(WRITTEN[lang].find((one) => one.id === text.id)?.anonymous), text.id);
        });

        it('every kind is said in the three languages, for the first hint', () => {
            for (const text of texts) {
                for (const code of LANGS) assert.ok(typeof WORDS[code][`customs.kind.${text.kind}`] === 'string' && WORDS[code][`customs.kind.${text.kind}`].trim(), `${code}: customs.kind.${text.kind} (${text.id})`);
            }
            for (const lead of leads) assert.equal(lead.kind, 'article');
        });

        it('a text of literature does not say where it comes from before the inspection: the page learns it from the day’s text alone', () => {
            // The bank a day deals holds what a day needs; the author's death and the page's name stay in the banks the tools wrote.
            for (const text of bank) {
                assert.equal('died' in text, false, text.id);
                assert.equal('page' in text, false, text.id);
                assert.equal('oldid' in text, false, text.id);
            }
        });

        it('is data alone: handing it over changes nothing', () => {
            assert.deepEqual(JSON.parse(JSON.stringify(bank)), bank);
        });

        it('no swap is dead: over a hundred and fifty days’ keys every word a text may change is chosen by some day', () => {
            /** @type {Map<string, Set<string>>} */
            const taken = new Map(bank.map((one) => [one.id, new Set()]));
            // A day's key is its language, its date and the game. A text meets one key a cycle, and the sneaky
            // tier picks one of as many as eleven, a hundred and fifty keys leave one never chosen once in a million runs.
            for (let at = 0; at < 150; at++) {
                const key = `${lang}:${afterDays(SINCE[lang], at * 7)}:customs`;
                for (const one of bank) for (const swap of swapsOf(one, key)) taken.get(one.id)?.add(swap.k);
            }
            const dead = bank.flatMap((one) => placed(one).filter((swap) => !taken.get(one.id)?.has(swap.k)).map((swap) => `${one.id}: ${swap.word} → ${swap.with} (${swap.tier})`));
            assert.deepEqual(dead, []);
        });
    });
}
