// POST /api/ruleta/room/state { code } — the room as it stands: its round,
// whose turn it is, the letters asked for and the points so far. A turn spent
// or lost is passed here, and a round of another day is over. Nothing is
// asked of a model. Works for members and guests in the room.
import { json } from '@sveltejs/kit';
import { ruletaDay } from '#lib/server/ruleta.js';
import { stateOf } from '#lib/server/ruleta-room.js';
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
        return json(await stateOf(locals.db, { userId, code, day: ruletaDay() }));
    } catch (error) {
        return fail(error, 'ruleta room state');
    }
}
