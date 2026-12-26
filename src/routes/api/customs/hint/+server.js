// POST /api/customs/hint { n } — take a hint of the day's text of the Aduana:
// the first says what the text is and when, the second its title, the third
// who wrote it. Taken one at a time, in that order, and only of a text of the
// bank; the count is kept with the player's round, so the table and the line
// of sharing say honestly how many were taken. Works for signed-in members
// and anonymous guests. No model is asked.
import { json } from '@sveltejs/kit';
import { customsDay, takeCustomsHint } from '#lib/server/customs.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_hint' }, { status: 400 });

    const player = resolvePlayer(event);
    try {
        return json(
            await takeCustomsHint(event.locals.db, {
                userId: player.userId,
                locale: event.locals.locale,
                day: customsDay(),
                n: /** @type {Record<string, unknown>} */ (body).n
            })
        );
    } catch (error) {
        return fail(error, 'customs hint');
    }
}
