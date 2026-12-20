// POST /api/ruleta/guess { replay, phrase } or { replay, kind, param } — name
// the phrase or the secret, each for a turn. The phrase said, the round goes
// on while it has turns and is at least the bronze; the secret named ends it
// with its medal. The verdict comes back with the round: right, a lesser
// truth of the phrase, or wrong. No model is asked.
import { json } from '@sveltejs/kit';
import { guessRuleta, ruletaDay } from '#lib/server/ruleta.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_guess' }, { status: 400 });

    const player = resolvePlayer(event);
    const sent = /** @type {Record<string, unknown>} */ (body);
    try {
        const { round, verdict } = await guessRuleta(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day: ruletaDay(),
            replay: sent.replay,
            phrase: sent.phrase,
            kind: sent.kind,
            param: sent.param
        });
        return json({ round, verdict });
    } catch (error) {
        return fail(error, 'ruleta guess');
    }
}
