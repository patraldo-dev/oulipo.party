// POST /api/miroir/keep { mirror, replay?, choice } — keep one of the two
// poems of a mirror as the player's choice: their own ('mine') or Gulliver's
// ('gulliver'). Only a poem the player sent can be chosen among, and the
// choice may be changed until the day is over. No model is asked.
import { json } from '@sveltejs/kit';
import { keepMiroir, miroirDay } from '#lib/server/miroir.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_choice' }, { status: 400 });

    const player = resolvePlayer(event);
    const sent = /** @type {Record<string, unknown>} */ (body);
    try {
        const entry = await keepMiroir(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day: miroirDay(),
            mirror: sent.mirror,
            replay: sent.replay,
            choice: sent.choice
        });
        return json({ entry });
    } catch (error) {
        return fail(error, 'miroir keep');
    }
}
