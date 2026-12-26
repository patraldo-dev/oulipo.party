// src/lib/oulipo/canon/deal.js
// What a day of the Aduana takes from the bank: the text the date deals in a
// language — every player of a language reads the same text — and the five
// words changed in it, two jarring, two medium and one sneaky, chosen by the
// date. A pure function of the language and the date: nothing is written the
// night before, nothing is asked of a model, and a bank that grows is dealt
// from the day a cycle begins. Read on the server and by the tests alone: the
// page never imports it, for the bank holds every answer.
/** @typedef {import('../types.js').Lang} Lang */
/** @typedef {import('./index.js').CanonText} CanonText */
/** @typedef {import('../customs-rules.js').PlacedSwap} PlacedSwap */
/** @typedef {import('../types.js').CustomsHint} CustomsHint */

import { BANK, CYCLES, SINCE } from './index.js';
import { DAY_TIERS, daysBetween, hashKey, steps, shuffled, tokensOf } from '../customs-rules.js';

/**
 * The bank of a language in the order one cycle deals it: shuffled by the
 * cycle, the articles of the encyclopedia spread evenly among the texts, each
 * text once.
 * @param {Lang} locale
 * @param {number} cycle
 * @returns {CanonText[]}
 */
export function cycleOf(locale, cycle) {
    const bank = BANK[locale] ?? [];
    const texts = bank.filter((one) => one.register === 'text');
    const articles = bank.filter((one) => one.register === 'encyclopedia');
    const books = shuffled(texts, hashKey(`${locale}:cycle:${cycle}`));
    const leads = shuffled(articles, hashKey(`${locale}:leads:${cycle}`));
    /** @type {CanonText[]} */
    const out = [];
    // The Nth article follows the text at `after`, so that they stand a like distance apart.
    const after = (/** @type {number} */ at) => Math.floor(((at + 1) * texts.length) / (articles.length + 1));
    books.forEach((book, at) => {
        out.push(book);
        leads.forEach((lead, place) => {
            if (after(place) === at) out.push(lead);
        });
    });
    // What the count did not place (a bank shorter than its articles) goes at the end.
    leads.forEach((lead, place) => {
        if (after(place) >= texts.length) out.push(lead);
    });
    return out;
}

/**
 * The order of a cycle as its days take it, one a day: `cycleOf`, with the
 * first two changed places when the cycle would open on the text the cycle
 * before closed on — never the same text two days running.
 * @param {Lang} locale
 * @param {number} cycle
 * @returns {CanonText[]}
 */
export function dealOf(locale, cycle) {
    const order = [...cycleOf(locale, cycle)];
    if (cycle > 0 && order.length > 1) {
        const before = cycleOf(locale, cycle - 1);
        if (order[0].id === before[before.length - 1].id) [order[0], order[1]] = [order[1], order[0]];
    }
    return order;
}

/**
 * A text's swaps with the place of each word — `the line:the word's number in
 * it` — which is what a mark names.
 * @param {CanonText} text
 * @returns {PlacedSwap[]}
 */
export function placed(text) {
    return text.swaps.map((swap) => {
        const tokens = tokensOf(text.lines[swap.line] ?? '');
        return { ...swap, k: `${swap.line}:${tokens.findIndex((one) => one === swap.word)}` };
    });
}

/** Where a placed swap stands, for an order. @param {PlacedSwap} one */
const where = (one) => {
    const [line, at] = one.k.split(':').map(Number);
    return [Number(line), Number(at)];
};

/**
 * The five changes of a day from a text's swaps: two jarring, two medium and
 * one sneaky, chosen by the key and named by where they stand in the text.
 * @param {CanonText} text
 * @param {string} key
 * @returns {PlacedSwap[]}
 */
export function swapsOf(text, key) {
    const next = steps(hashKey(key));
    const all = placed(text);
    const take = (/** @type {'jarring' | 'medium' | 'sneaky'} */ tier) =>
        shuffled(
            all.filter((one) => one.tier === tier),
            next()
        ).slice(0, DAY_TIERS[tier]);
    return [...take('jarring'), ...take('medium'), ...take('sneaky')].sort((one, other) => where(one)[0] - where(other)[0] || where(one)[1] - where(other)[1]);
}

/**
 * The cycle a date falls in, and its place in it. The cycles run from the day the
 * bank opened, each as long as the bank was when it began, the last length named
 * holding until another is named — so a bank that grows begins its new length at
 * a boundary of a cycle, never in the middle of one.
 * @param {Lang} locale
 * @param {string} date A civil date, `YYYY-MM-DD`.
 * @returns {{ cycle: number, slot: number, length: number }}
 */
export function placeOf(locale, date) {
    const lengths = CYCLES[locale] ?? [];
    let offset = Math.max(0, daysBetween(SINCE[locale], date));
    let cycle = 0;
    while (cycle < lengths.length - 1 && offset >= Number(lengths[cycle])) {
        offset -= Number(lengths[cycle]);
        cycle++;
    }
    const length = Number(lengths[Math.min(cycle, lengths.length - 1)]);
    // The last length named holds for every cycle after.
    return { cycle: cycle + (length > 0 ? Math.floor(offset / length) : 0), slot: length > 0 ? offset % length : 0, length };
}

/**
 * The day's text in a language: the text the date deals, with its five
 * changes. A day before the bank opened reads as its first.
 * @param {string} locale
 * @param {string} date A civil date, `YYYY-MM-DD`.
 * @returns {Omit<CanonText, 'swaps'> & { swaps: PlacedSwap[] }}
 */
export function customsText(locale, date) {
    const bank = BANK[/** @type {Lang} */ (locale)];
    if (!bank?.length) throw new Error(`no bank for ${locale}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`not a date: ${date}`);
    const place = placeOf(/** @type {Lang} */ (locale), date);
    const order = dealOf(/** @type {Lang} */ (locale), place.cycle);
    // A bank that lost a text since its cycles were named still has a text for every day.
    const text = order[place.slot] ?? order[order.length - 1];
    if (!text) throw new Error(`no text for ${locale} on ${date}`);
    return { ...text, swaps: swapsOf(text, `${locale}:${date}:customs`) };
}

/**
 * What a hint says of a text, by its number: first what it is and when, then
 * its title, then who wrote it. A lead of the encyclopedia has no hints: its
 * first sentence names its subject.
 * @param {CanonText} text
 * @param {number} n
 * @returns {CustomsHint | null}
 */
export function hintOf(text, n) {
    if (text.register !== 'text' || ![1, 2, 3].includes(n)) return null;
    if (n === 1) return { n, kind: text.kind, year: text.year, century: text.century };
    if (n === 2) return { n, title: text.title };
    return { n, author: text.author, anonymous: text.anonymous };
}
