// POST /api/smuggle/submit { story, timed? } — score a piece against blind
// Gulliver and return the highlighted reveal, his piece, and today's board.
// `timed` says the round was under the clock (the server keeps the clock).
// `replay`, 2 or more, says the piece is for a page played again
// (/api/smuggle/again), which is kept and scores nothing; without it, the
// piece is for the day's page.
// Works for signed-in members AND anonymous visitors (keyed by an HttpOnly
// random guest cookie, capped per IP per day, excluded from the board until
// the visitor creates an account or signs in).
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { getSmuggleBoard, smuggleDay, submitReplay, submitSmuggle } from '#lib/server/smuggle.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });

    const day = smuggleDay();
    const player = resolvePlayer(event);
    const anonymousIpHash = await player.addressKey(day, 'smuggle');
    const ai = gulliver(event.locals, env.AI, env);

    try {
        // A page played again is told by its number; the day's page by none.
        const again = Number(/** @type {Record<string, unknown>} */ (body).replay) || 0;
        const story = /** @type {Record<string, unknown>} */ (body).story;
        const timed = /** @type {Record<string, unknown>} */ (body).timed === true;
        const entry =
            Number.isInteger(again) && again >= 2
                ? await submitReplay(event.locals.db, ai, { userId: player.userId, locale: event.locals.locale, day, replay: again, story, timed })
                : await submitSmuggle(event.locals.db, ai, { userId: player.userId, locale: event.locals.locale, day, story, anonymousIpHash, timed });
        const board = await getSmuggleBoard(event.locals.db, event.locals.locale, day, {
            userId: event.locals.user?.id ?? null
        });
        return json({ entry, board, anonymous: player.anonymous });
    } catch (error) {
        return fail(error, 'smuggle submit', ai);
    }
}
