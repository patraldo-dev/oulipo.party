// POST /api/duel/lock { story, ropes: [key…] } — lock the player's duel for
// the day and reveal the hidden draft with every sent word marked. Works for
// signed-in members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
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
    try {
        const addressKey = await player.addressKey(day, 'duel');
        const view = await lockDuel(event.locals.db, env.AI, {
            userId: player.userId,
            locale: event.locals.locale,
            day,
            story: /** @type {Record<string, unknown>} */ (body).story,
            ropes: /** @type {Record<string, unknown>} */ (body).ropes,
            addressKey
        });
        return json(view);
    } catch (error) {
        return fail(error, 'duel lock');
    }
}
