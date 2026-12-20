// POST /api/warm — Gulliver writes the new day's pages before anyone asks for
// them: the Smuggle page, the day's prompt and his Basta sheet of every
// variant that is played, in each of the three languages; the nine pools of
// Miroir, all at once; the phrases of Ruleta; and then the
// day's cleaning runs (src/lib/server/prune.js): old clocks, old day counters, and
// the solo prose guests never brought to an account. The Worker's schedule calls it a few minutes after midnight
// in Mexico City (scripts/with-scheduled.mjs). Anyone may call it; once the
// day is written it costs a few reads. It always answers 200, and says what it
// wrote and what it threw away.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { LIVE_VARIANTS } from '#lib/oulipo/basta-rules.js';
import { MIRRORS } from '#lib/oulipo/miroir-rules.js';
import { DAYS_OWN } from '#lib/oulipo/ruleta-rules.js';
import { ensureBastaDay } from '#lib/server/basta.js';
import { clearChats } from '#lib/server/chat.js';
import { ensurePrompt } from '#lib/server/daily-prompt.js';
import { duelDay } from '#lib/server/oulipo-duel.js';
import { ensureMiroirPool } from '#lib/server/miroir.js';
import { ensureRuletaDay } from '#lib/server/ruleta.js';
import { ensureSmuggleDay } from '#lib/server/smuggle.js';
import { prune } from '#lib/server/prune.js';
import { clearVoice } from '#lib/server/voice.js';

/** @type {readonly ('en' | 'es' | 'fr')[]} */
const LANGUAGES = ['en', 'es', 'fr'];

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals }) {
    const day = duelDay();
    const ai = gulliver(locals, env.AI, env);
    /** @type {Record<string, string>} */
    const pages = {};
    for (const locale of LANGUAGES) {
        try {
            await ensureSmuggleDay(locals.db, ai, day, locale);
            await ensurePrompt(locals.db, ai, locale, day);
            // His sheet of each variant, each tried apart: one that does not come
            // does not keep the others from being written.
            /** @type {string[]} */
            const missing = [];
            for (const { id } of LIVE_VARIANTS) {
                try {
                    await ensureBastaDay(locals.db, ai, day, locale, id);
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
    /** @param {import('#lib/oulipo/types.js').Lang} locale @param {string} id */
    const writePool = (locale, id) =>
        ensureMiroirPool(locals.db, ai, day, locale, id, env.ASSETS).then(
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
    /** @param {import('#lib/oulipo/types.js').Lang} locale */
    const writePhrase = (locale) =>
        ensureRuletaDay(locals.db, ai, day, locale, DAYS_OWN, env.ASSETS).then(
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
    const swept = await prune(locals.db, Date.now());
    // And the chat of the rooms, which goes with the rooms: whatever was left when the night came.
    let chats = 0;
    try {
        chats = await clearChats(locals.db);
    } catch (error) {
        console.error('[warm] the chat of the rooms was not cleared:', error instanceof Error ? error.message : error);
    }
    // And the voice of the rooms, which holds nobody in the morning whatever a page left behind.
    let voices = 0;
    try {
        voices = await clearVoice(locals.db);
    } catch (error) {
        console.error('[warm] the voice of the rooms was not cleared:', error instanceof Error ? error.message : error);
    }
    return json({ day, pages, miroir: unwritten.length ? `without ${unwritten.join(', ')}` : 'ready', ruleta: unphrased.length ? `without ${unphrased.join(', ')}` : 'ready', written: ai.refused ? !ai.refused() : true, pruned: { clocks: swept.clocks, counters: swept.counters, guests: swept.guests, chats, voices } });
}
