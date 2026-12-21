// POST /api/ruleta/room/host { code, target } — hand the room to another of
// its members, as whoever runs it may; or, with no target, take it from
// whoever ran it and has not been seen for a while. Works for members and
// guests in the room.
import { json } from '@sveltejs/kit';
import { ruletaDay } from '#lib/server/ruleta.js';
import { makeHost } from '#lib/server/ruleta-room.js';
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
    const { code, target } = /** @type {Record<string, unknown>} */ (body);
    try {
        return json(await makeHost(locals.db, { userId, code, target, day: ruletaDay() }));
    } catch (error) {
        return fail(error, 'ruleta room host');
    }
}
