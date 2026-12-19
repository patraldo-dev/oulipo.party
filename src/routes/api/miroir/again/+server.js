// POST /api/miroir/again { mirror } — open another poem in a mirror for a
// player whose day's poem there is sent. Answers with the poem's number in
// the day. Kept, and counting nothing; nothing is written until a poem is, so
// asked for twice, the number is the same. Works for signed-in members and
// anonymous guests alike. No model is asked.
import { json } from '@sveltejs/kit';
import { miroirDay, prepareMiroirReplay } from '#lib/server/miroir.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_mirror' }, { status: 400 });

    const day = miroirDay();
    const player = resolvePlayer(event);
    try {
        const anonymousIpHash = await player.addressKey(day, 'miroir-again');
        return json(
            await prepareMiroirReplay(event.locals.db, {
                userId: player.userId,
                locale: event.locals.locale,
                day,
                mirror: /** @type {Record<string, unknown>} */ (body).mirror,
                anonymousIpHash
            })
        );
    } catch (error) {
        return fail(error, 'miroir again');
    }
}
