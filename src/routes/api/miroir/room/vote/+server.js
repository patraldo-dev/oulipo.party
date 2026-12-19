// POST /api/miroir/room/vote { code, roundId, poem, line } — send this
// player's vote: the poem held best and the line held best, never one of
// their own. It may be changed while the voting lasts. Works for members and
// guests in the room.
import { json } from '@sveltejs/kit';
import { miroirDay } from '#lib/server/miroir.js';
import { sendVote } from '#lib/server/miroir-room.js';
import { readGuestId } from '#lib/server/guest.js';
import { rejectCrossOrigin } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    const { code, roundId, poem, line } = /** @type {Record<string, unknown>} */ (body);
    try {
        return json(await sendVote(locals.db, { userId, code, roundId, poem, line, day: miroirDay() }));
    } catch (error) {
        return fail(error, 'miroir room vote');
    }
}
