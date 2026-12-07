// POST /api/sneak/leave { code } — leave a room for good. Works for members
// and guests in the room.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { leaveRoom } from '#lib/server/sneak.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    try {
        await leaveRoom(locals.db, { userId, code });
        return json({ ok: true });
    } catch (error) {
        return fail(error, 'sneak leave');
    }
}
