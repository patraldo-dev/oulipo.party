// POST /api/smuggle/submit { story } — score the member's piece against blind
// Gulliver and return the highlighted reveal, his piece, and today's board.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { getSmuggleBoard, smuggleDay, submitSmuggle } from '#lib/server/smuggle.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, request }) {
    if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });
    const day = smuggleDay();
    try {
        const entry = await submitSmuggle(locals.db, env.AI, {
            userId: locals.user.id,
            locale: locals.locale,
            day,
            story: /** @type {Record<string, unknown>} */ (body).story
        });
        const board = await getSmuggleBoard(locals.db, locals.locale, day, { userId: locals.user.id });
        return json({ entry, board });
    } catch (error) {
        return fail(error, 'smuggle submit');
    }
}
