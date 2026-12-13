// POST /api/basta/room/state { code } — the room as it stands: the round,
// whose sheet is closed, and the table once there is one. A round that is
// past its clock is carried to its table here, which may have Gulliver read
// the sheets. Works for members and guests in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { bastaDay } from '#lib/server/basta.js';
import { stateOf } from '#lib/server/basta-room.js';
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
    const ai = gulliver(locals, env.AI, env);
    try {
        return json(await stateOf(locals.db, ai, { userId, code, day: bastaDay() }));
    } catch (error) {
        return fail(error, 'basta room state', ai);
    }
}
