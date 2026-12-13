// POST /api/basta/room/kick { code, target } — take a player out of the
// room, as whoever runs it may, at any moment. The clock decides when a
// round ends, so it goes on without them. Works for members and guests in
// the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { bastaDay } from '#lib/server/basta.js';
import { kickPlayer } from '#lib/server/basta-room.js';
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
    const ai = gulliver(locals, env.AI, env);
    try {
        return json(await kickPlayer(locals.db, ai, { userId, code, target, day: bastaDay() }));
    } catch (error) {
        return fail(error, 'basta room kick', ai);
    }
}
