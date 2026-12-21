// POST /api/ruleta/room/close { code } — close the round, as whoever runs
// the room may, whatever is done: nobody takes it, and the secret is told.
// Works for members and guests in the room.
import { json } from '@sveltejs/kit';
import { ruletaDay } from '#lib/server/ruleta.js';
import { closeRound } from '#lib/server/ruleta-room.js';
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
        return json(await closeRound(locals.db, { userId, code: body?.code, day: ruletaDay() }));
    } catch (error) {
        return fail(error, 'ruleta room close');
    }
}
