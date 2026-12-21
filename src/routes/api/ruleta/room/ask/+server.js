// POST /api/ruleta/room/ask { code, roundId, letter } — play the slice the
// wheel gave: a letter asked for under its restriction, or under the slice
// that gives a hint, the hint. Works for members and guests in the room. No
// model is asked.
import { json } from '@sveltejs/kit';
import { ruletaDay } from '#lib/server/ruleta.js';
import { askLetter } from '#lib/server/ruleta-room.js';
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
        return json(await askLetter(locals.db, { userId, code: body?.code, roundId: body?.roundId, letter: body?.letter, day: ruletaDay() }));
    } catch (error) {
        return fail(error, 'ruleta room ask');
    }
}
