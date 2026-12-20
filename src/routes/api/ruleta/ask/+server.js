// POST /api/ruleta/ask { replay, letter } — play the slice the wheel gave: a
// letter asked for under its restriction, every place of it in the phrase
// coming to light, or the hint where the slice gives one. The turn is spent,
// unless the slice was double or nothing and the letter is in the phrase. No
// model is asked.
import { json } from '@sveltejs/kit';
import { askRuleta, ruletaDay } from '#lib/server/ruleta.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_letter' }, { status: 400 });

    const player = resolvePlayer(event);
    const sent = /** @type {Record<string, unknown>} */ (body);
    try {
        const round = await askRuleta(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day: ruletaDay(),
            replay: sent.replay,
            letter: sent.letter
        });
        return json({ round });
    } catch (error) {
        return fail(error, 'ruleta ask');
    }
}
