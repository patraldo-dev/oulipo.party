// POST /api/smuggle/prepare — ensure today's shared Smuggle puzzle exists for
// the visitor's language. Publicly callable and idempotent: at most one puzzle
// per language per day can ever be generated (enforced by unique index). Never
// returns Gulliver's hidden piece.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { ensureSmuggleDay, publicDayView, smuggleDay } from '#lib/server/smuggle.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals }) {
    const ai = gulliver(locals, env.AI, env);
    try {
        const row = await ensureSmuggleDay(locals.db, ai, smuggleDay(), locals.locale);
        return json(publicDayView(row));
    } catch (error) {
        return fail(error, 'smuggle prepare', ai);
    }
}
