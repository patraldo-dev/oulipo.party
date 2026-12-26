// src/lib/server/warm.js
// The night's warming of the day, and who may ask for it. The Worker's clock
// asks (scripts/with-scheduled.mjs), a few minutes after midnight in Mexico
// City: Gulliver writes the new day's pages before anyone asks for them — the
// Smuggle page, the prose of the Aduana, the day's prompt and his Basta sheet
// of every variant that is played, in each of the three languages; the nine pools of Miroir, all at
// once; the phrases of Ruleta — and then the cleaning runs
// (src/lib/server/prune.js): old clocks, old day counters, the solo prose
// guests never brought to an account, and the chat and the voice of the rooms
// gone quiet.
//
// Nobody else may ask for it. It asks Gulliver for whatever page is not
// written, so whoever called it from outside could spend the day's ceiling
// before the players are up. A request that came in from the world is
// answered as if there were no road here, and nothing runs.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('./word-tables.js').Assets} Assets */

import { LIVE_VARIANTS } from '#lib/oulipo/basta-rules.js';
import { MIRRORS } from '#lib/oulipo/miroir-rules.js';
import { DAYS_OWN } from '#lib/oulipo/ruleta-rules.js';
import { ensureBastaDay } from './basta.js';
import { clearChats } from './chat.js';
import { ensurePrompt } from './daily-prompt.js';
import { duelDay } from './oulipo-duel.js';
import { ensureMiroirPool } from './miroir.js';
import { ensureRuletaDay } from './ruleta.js';
import { ensureSmuggleDay } from './smuggle.js';
import { prune } from './prune.js';
import { clearVoice } from './voice.js';

/** @type {readonly ('en' | 'es' | 'fr')[]} */
const LANGUAGES = ['en', 'es', 'fr'];

/**
 * Headers Cloudflare sets itself on every request it carries in from the
 * world. Whoever sends the request cannot take them off, nor keep Cloudflare
 * from setting them; the clock's own Request has none of them.
 */
const OF_THE_EDGE = Object.freeze(['cf-connecting-ip', 'cf-ray', 'cf-visitor', 'cf-worker', 'cf-ipcountry', 'cf-ew-via', 'cdn-loop', 'x-forwarded-for', 'x-real-ip', 'true-client-ip', 'cf-pseudo-ipv4']);

/**
 * Whether two texts are the same, read whole whatever they are: the time
 * this takes does not tell how much of the given one was right.
 * @param {string | null} given
 * @param {string} want
 * @returns {boolean}
 */
function sameText(given, want) {
    const a = new TextEncoder().encode(given ?? '');
    const b = new TextEncoder().encode(want);
    let apart = a.length ^ b.length;
    for (let at = 0; at < Math.max(a.length, b.length); at++) apart |= (a[at] ?? 0) ^ (b[at] ?? 0);
    return apart === 0;
}

/**
 * Whether a call of the warming came from the clock, and not in from the
 * world. The clock asks in-process, and what it makes is a bare Request: no
 * `cf` object, and none of the headers the edge sets on everything it
 * carries. When a WARM_SECRET is set on the Worker the call must carry it
 * too.
 * @param {Request} request
 * @param {unknown} cf
 * @param {{ WARM_SECRET?: string } | null | undefined} env
 * @returns {boolean}
 */
export function fromTheClock(request, cf, env) {
    if (cf !== undefined && cf !== null) return false;
    if (OF_THE_EDGE.some((one) => request.headers.has(one))) return false;
    const want = env?.WARM_SECRET;
    return !want || sameText(request.headers.get('x-warm-secret'), want);
}

/**
 * What the road answers a call: the night's work, or nothing at all when the
 * call came in from the world.
 * @param {{ request: Request, db: Db, ai: Engine | null | undefined, assets: Assets, env?: { WARM_SECRET?: string } | null, now?: number }} call
 * @returns {Promise<{ status: 200 | 404, body: Record<string, unknown> }>}
 */
export async function answerTheNight({ request, db, ai, assets, env = null, now = Date.now() }) {
    if (!fromTheClock(request, /** @type {{ cf?: unknown }} */ (request).cf, env)) return { status: 404, body: { error: 'not_found' } };
    return { status: 200, body: await warmTheDay(db, ai, assets, now) };
}

/**
 * The night's work, in order: the pages, each writing tried apart so that one
 * that does not come does not keep the others; and then what the day no
 * longer keeps. Says what was written and what was thrown away.
 * @param {Db} db
 * @param {(Engine & { refused?: () => boolean }) | null | undefined} ai
 * @param {Assets} assets
 * @param {number} now
 * @returns {Promise<Record<string, unknown>>}
 */
export async function warmTheDay(db, ai, assets, now = Date.now()) {
    const day = duelDay();
    /** @type {Record<string, string>} */
    const pages = {};
    for (const locale of LANGUAGES) {
        try {
            await ensureSmuggleDay(db, ai, day, locale);
            await ensurePrompt(db, ai, locale, day);
            // His sheet of each variant, each tried apart: one that does not come
            // does not keep the others from being written.
            /** @type {string[]} */
            const missing = [];
            for (const { id } of LIVE_VARIANTS) {
                try {
                    await ensureBastaDay(db, ai, day, locale, id);
                } catch (error) {
                    missing.push(id);
                    console.error(`[warm] ${locale} ${id} was not written:`, error instanceof Error ? error.message : error);
                }
            }
            pages[locale] = missing.length ? `ready, without ${missing.join(', ')}` : 'ready';
        } catch (error) {
            pages[locale] = error instanceof Error ? error.message : String(error);
            console.error(`[warm] ${locale} was not written:`, pages[locale]);
        }
    }
    // The nine pools of Miroir, all at once: a letter left out takes the model that
    // thinks a minute or three, and the night is short. Each is tried apart, and
    // one that does not come is asked for once more before the night is over —
    // for whoever asks first by day waits for its writing, and may find it missing.
    /** @type {string[]} */
    const unwritten = [];
    /** @param {Lang} locale @param {string} id */
    const writePool = (locale, id) =>
        ensureMiroirPool(db, ai, day, locale, id, assets).then(
            () => true,
            (error) => {
                console.error(`[warm] the pool of Miroir ${locale} ${id} was not written:`, error instanceof Error ? error.message : error);
                return false;
            }
        );
    const pools = LANGUAGES.flatMap((locale) => MIRRORS.map(({ id }) => ({ locale, id })));
    const written = await Promise.all(pools.map(({ locale, id }) => writePool(locale, id)));
    const again = pools.filter((_, at) => !written[at]);
    const rewritten = await Promise.all(again.map(({ locale, id }) => writePool(locale, id)));
    again.forEach(({ locale, id }, at) => {
        if (!rewritten[at]) unwritten.push(`${locale} ${id}`);
    });
    // The phrases of Ruleta, one a language, each tried apart and once more before
    // the night is over: a letter left out takes the model that thinks here too.
    /** @type {string[]} */
    const unphrased = [];
    /** @param {Lang} locale */
    const writePhrase = (locale) =>
        ensureRuletaDay(db, ai, day, locale, DAYS_OWN, assets).then(
            () => true,
            (error) => {
                console.error(`[warm] the phrase of Ruleta ${locale} was not written:`, error instanceof Error ? error.message : error);
                return false;
            }
        );
    const phrased = await Promise.all(LANGUAGES.map((locale) => writePhrase(locale)));
    const phraseAgain = LANGUAGES.filter((_, at) => !phrased[at]);
    const phrasedAgain = await Promise.all(phraseAgain.map((locale) => writePhrase(locale)));
    phraseAgain.forEach((locale, at) => {
        if (!phrasedAgain[at]) unphrased.push(locale);
    });
    // After the pages: what the day no longer keeps.
    const swept = await prune(db, now);
    // And the chat of the rooms gone quiet, which goes with the rooms.
    let chats = 0;
    try {
        chats = await clearChats(db, now);
    } catch (error) {
        console.error('[warm] the chat of the rooms was not cleared:', error instanceof Error ? error.message : error);
    }
    // And the voice of the rooms gone quiet, which holds nobody in the morning whatever a page left behind.
    let voices = 0;
    try {
        voices = await clearVoice(db, now);
    } catch (error) {
        console.error('[warm] the voice of the rooms was not cleared:', error instanceof Error ? error.message : error);
    }
    return { day, pages, miroir: unwritten.length ? `without ${unwritten.join(', ')}` : 'ready', ruleta: unphrased.length ? `without ${unphrased.join(', ')}` : 'ready', written: ai?.refused ? !ai.refused() : true, pruned: { clocks: swept.clocks, counters: swept.counters, guests: swept.guests, chats, voices } };
}
