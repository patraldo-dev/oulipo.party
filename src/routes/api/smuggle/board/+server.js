// GET /api/smuggle/board — today's Smuggle board for the current language.
import { json } from '@sveltejs/kit';
import { getSmuggleBoard, smuggleDay } from '#lib/server/smuggle.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ locals }) {
    const board = await getSmuggleBoard(locals.db, locals.locale, smuggleDay(), {
        userId: locals.user?.id ?? null
    });
    return json({ board });
}
