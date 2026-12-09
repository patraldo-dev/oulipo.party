// POST /api/warm — Gulliver writes the new day's pages before anyone asks for
// them: the Smuggle page and the day's prompt, in each of the three languages.
// The Worker's schedule calls it a few minutes after midnight in Mexico City
// (scripts/with-scheduled.mjs). Anyone may call it; once the day is written
// it costs a few reads. It always answers 200, and says what it wrote.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { ensurePrompt } from '#lib/server/daily-prompt.js';
import { duelDay } from '#lib/server/oulipo-duel.js';
import { ensureSmuggleDay } from '#lib/server/smuggle.js';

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
            pages[locale] = 'ready';
        } catch (error) {
            pages[locale] = error instanceof Error ? error.message : String(error);
            console.error(`[warm] ${locale} was not written:`, pages[locale]);
        }
    }
    return json({ day, pages, written: ai.refused ? !ai.refused() : true });
}
