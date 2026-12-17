// POST /api/snowball/again { form } — open another ball in a form for a
// player whose day's ball there is sent. Answers with the ball's number in
// the day. Kept, and scoring nothing; nothing is written until a ball is, so
// asked for twice, the number is the same. Works for signed-in members and
// anonymous guests alike. No model is asked.
import { json } from '@sveltejs/kit';
import { prepareSnowballReplay, snowballDay } from '#lib/server/snowball.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_form' }, { status: 400 });

    const day = snowballDay();
    const player = resolvePlayer(event);
    try {
        const anonymousIpHash = await player.addressKey(day, 'snowball-again');
        return json(
            await prepareSnowballReplay(event.locals.db, {
                userId: player.userId,
                locale: event.locals.locale,
                day,
                form: /** @type {Record<string, unknown>} */ (body).form,
                anonymousIpHash
            })
        );
    } catch (error) {
        return fail(error, 'snowball again');
    }
}
