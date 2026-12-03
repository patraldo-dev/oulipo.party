// POST /api/smuggle/prepare — ensure today's shared Smuggle puzzle exists for
// the visitor's language. Publicly callable and idempotent: at most one puzzle
// per language per day can ever be generated (enforced by unique index). Never
// returns Gulliver's hidden piece.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { ensureSmuggleDay, publicDayView, smuggleDay } from '#lib/server/smuggle.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals }) {
    try {
        const row = await ensureSmuggleDay(locals.db, env.AI, smuggleDay(), locals.locale);
        return json(publicDayView(row));
    } catch (error) {
        return fail(error, 'smuggle prepare');
    }
}
