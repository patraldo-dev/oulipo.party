// POST /api/miroir/room/state { code } — the room as it stands: its round
// and its phase, who has done what it asks, and the day's points once a
// round is over. A phase everybody with the room open has done is closed
// here. Nothing is asked of a model. Works for members and guests in the
// room.
import { json } from '@sveltejs/kit';
import { miroirDay } from '#lib/server/miroir.js';
import { stateOf } from '#lib/server/miroir-room.js';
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
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    try {
        return json(await stateOf(locals.db, { userId, code, day: miroirDay() }));
    } catch (error) {
        return fail(error, 'miroir room state');
    }
}
