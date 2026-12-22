// POST /api/ruleta/finish — end a round by the player's hand: a round whose
// phrase was said, keeping the bronze — the naming of the secret may go on
// while the round has turns, and this is the way to stop there — or, with the
// turns spent, the last chance given up, to see the answer. No model is asked. Works for signed-in
// members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { finishRuletaRound, ruletaDay } from '#lib/server/ruleta.js';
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
        const round = await finishRuletaRound(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day: ruletaDay(),
            replay: /** @type {Record<string, unknown>} */ (body).replay
        });
        return json({ round });
    } catch (error) {
        return fail(error, 'ruleta finish');
    }
}
