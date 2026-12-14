// POST /api/duel/lock { story, ropes: [key…], timed? } — lock the player's
// duel for the day and reveal the hidden draft with every sent word marked.
// Works for signed-in members and anonymous guests alike. `timed` says the
// writing was under the clock (the server keeps the clock).
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { duelDay, lockDuel } from '#lib/server/oulipo-duel.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });
    const day = duelDay();
    const player = resolvePlayer(event);
    const ai = gulliver(event.locals, env.AI, env);
    try {
        const addressKey = await player.addressKey(day, 'duel');
        const view = await lockDuel(event.locals.db, ai, {
            userId: player.userId,
            locale: event.locals.locale,
            day,
            story: /** @type {Record<string, unknown>} */ (body).story,
            ropes: /** @type {Record<string, unknown>} */ (body).ropes,
            addressKey,
            timed: /** @type {Record<string, unknown>} */ (body).timed === true
        });
        return json(view);
    } catch (error) {
        return fail(error, 'duel lock', ai);
    }
}
