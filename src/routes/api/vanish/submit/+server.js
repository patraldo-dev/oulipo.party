// POST /api/vanish/submit { step, story, timed? } — validate and lock one
// Vanish step (1, 2, or 3) purely in code (zero AI calls). Works for
// signed-in members and anonymous visitors alike. `timed` says the step was
// under the clock (the server keeps the clock).
import { json } from '@sveltejs/kit';
import { getVanishBoard, submitVanish, vanishDay } from '#lib/server/vanish.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });

    const day = vanishDay();
    const player = resolvePlayer(event);
    const anonymousIpHash = await player.addressKey(day, 'vanish');

    try {
        const { entry, entries } = await submitVanish(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day,
            step: /** @type {Record<string, unknown>} */ (body).step,
            story: /** @type {Record<string, unknown>} */ (body).story,
            anonymousIpHash,
            timed: /** @type {Record<string, unknown>} */ (body).timed === true
        });
        const board = await getVanishBoard(event.locals.db, event.locals.locale, day, {
            userId: event.locals.user?.id ?? null
        });
        return json({ entry, entries, board, anonymous: player.anonymous });
    } catch (error) {
        return fail(error, 'vanish submit');
    }
}
