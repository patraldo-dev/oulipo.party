// POST /api/ruleta/room/spin { code, roundId } — spin the wheel: a slice is
// given to the player whose turn it is and waits to be played. Nothing is
// scored until it is. Works for members and guests in the room. No model is
// asked.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { ruletaDay } from '#lib/server/ruleta.js';
import { spinWheel } from '#lib/server/ruleta-room.js';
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
        return json(await spinWheel(locals.db, { userId, code: body?.code, roundId: body?.roundId, day: ruletaDay(), wheel: String(env.RULETA_WHEEL ?? '') }));
    } catch (error) {
        return fail(error, 'ruleta room spin');
    }
}
