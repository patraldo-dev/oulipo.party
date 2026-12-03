// POST /api/smuggle/submit { story } — score a piece against blind Gulliver
// and return the highlighted reveal, his piece, and today's board.
// Works for signed-in members AND anonymous visitors (keyed by an HttpOnly
// random guest cookie, capped per IP per day, excluded from the board until
// the visitor creates an account or signs in).
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { clientIp, dailyIpHash, ensureGuestId } from '#lib/server/guest.js';
import { getSmuggleBoard, smuggleDay, submitSmuggle } from '#lib/server/smuggle.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, request, cookies, url }) {
    // Same-origin check for anonymous POSTs so third-party pages cannot trigger AI calls.
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) {
        return json({ error: 'forbidden' }, { status: 403 });
    }

    const body = await readJson(request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });

    const day = smuggleDay();
    const anonymous = !locals.user;
    const userId = locals.user ? locals.user.id : ensureGuestId(cookies, url.protocol === 'https:');
    const anonymousIpHash = anonymous ? await dailyIpHash(clientIp(request), day) : null;

    try {
        const entry = await submitSmuggle(locals.db, env.AI, {
            userId,
            locale: locals.locale,
            day,
            story: /** @type {Record<string, unknown>} */ (body).story,
            anonymousIpHash
        });
        const board = await getSmuggleBoard(locals.db, locals.locale, day, {
            userId: locals.user?.id ?? null
        });
        return json({ entry, board, anonymous });
    } catch (error) {
        return fail(error, 'smuggle submit');
    }
}
