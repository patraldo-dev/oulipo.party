// POST /api/basta/room/leave { code } — leave a room for good. Always
// possible: nothing at the table waits for anybody. A sheet not closed goes
// with the player; one closed stays in its round. Works for members and
// guests in the room.
import { json } from '@sveltejs/kit';
import { bastaDay } from '#lib/server/basta.js';
import { leaveRoom } from '#lib/server/basta-room.js';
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
        await leaveRoom(locals.db, { userId, code, day: bastaDay() });
        return json({ ok: true });
    } catch (error) {
        return fail(error, 'basta room leave');
    }
}
