// POST /api/ruleta/room/leave { code } — leave a room for good. Always
// possible: a turn of theirs passes by itself, and what was earned stays on
// the round's table. Works for members and guests in the room.
import { json } from '@sveltejs/kit';
import { ruletaDay } from '#lib/server/ruleta.js';
import { leaveRoom } from '#lib/server/ruleta-room.js';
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
    try {
        await leaveRoom(locals.db, { userId, code: body?.code, day: ruletaDay() });
        return json({ ok: true });
    } catch (error) {
        return fail(error, 'ruleta room leave');
    }
}
