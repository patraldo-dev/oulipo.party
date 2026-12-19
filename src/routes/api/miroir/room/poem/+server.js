// POST /api/miroir/room/poem { code, roundId, order } — send this player's
// poem: six places of the pool as it is shown, each taken once. Nobody's
// to change once sent. Works for members and guests in the room.
import { json } from '@sveltejs/kit';
import { miroirDay } from '#lib/server/miroir.js';
import { sendPoem } from '#lib/server/miroir-room.js';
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
    const sent = /** @type {Record<string, unknown>} */ (body);
    try {
        return json(await sendPoem(locals.db, { userId, code: sent.code, roundId: sent.roundId, order: sent.order, day: miroirDay() }));
    } catch (error) {
        return fail(error, 'miroir room poem');
    }
}
