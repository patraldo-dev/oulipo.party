// POST /api/miroir/room/host { code, target? } — hand the room to another
// of its members, as whoever runs it may; or, with nobody named, take it
// from whoever ran it and whose page has been quiet. Works for members and
// guests in the room.
import { json } from '@sveltejs/kit';
import { miroirDay } from '#lib/server/miroir.js';
import { makeHost } from '#lib/server/miroir-room.js';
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
        return json(await makeHost(locals.db, { userId, code, target, day: miroirDay() }));
    } catch (error) {
        return fail(error, 'miroir room host');
    }
}
