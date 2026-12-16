// POST /api/sneak/clock/stop { code, story } — stop the clock of the room
// with a whole piece: the piece is locked under the clock it stopped, the
// clock ends for every sheet at once, and the player has the bonus for it.
// The server keeps the clock, and checks the piece again, whatever the page
// sent: the five dealt words in it, and a piece's length.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { stopClock } from '#lib/server/sneak.js';
import { rejectCrossOrigin } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });
    try {
        return json(await stopClock(locals.db, { userId, code: body.code, story: body.story }));
    } catch (error) {
        return fail(error, 'sneak clock stop');
    }
}
