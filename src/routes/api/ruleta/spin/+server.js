// POST /api/ruleta/spin { replay } — spin the wheel for a round's next turn:
// the slice it gives is a restriction on the letter that may be asked for,
// drawn by the server and kept on the round until it is played. Nothing is
// spent until it is. No model is asked.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { ruletaDay, spinRuleta } from '#lib/server/ruleta.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'no_round' }, { status: 400 });

    const player = resolvePlayer(event);
    try {
        const round = await spinRuleta(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day: ruletaDay(),
            replay: /** @type {Record<string, unknown>} */ (body).replay
        }, String(env.RULETA_WHEEL ?? ''));
        return json({ round });
    } catch (error) {
        return fail(error, 'ruleta spin');
    }
}
