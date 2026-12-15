// POST /api/siege/clock { code, minutes } — light the clock of today's round
// for every sheet in the room. Works for members and guests in the room. The
// server keeps the clock, on the round itself.
import { json } from '@sveltejs/kit';
import { readGuestId } from '#lib/server/guest.js';
import { openClock } from '#lib/server/siege.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    const input = /** @type {Record<string, unknown>} */ (body);
    try {
        return json(await openClock(locals.db, { userId, code: input?.code, minutes: input?.minutes }));
    } catch (error) {
        return fail(error, 'siege clock');
    }
}
