// POST /api/ruleta/room/open { code } — open the room's next round. Anybody
// in the room may, by two with the room open at least. The round takes a
// phrase of the day's own for the rooms: written by Gulliver now when none is
// waiting, by the quick model only. Works for members and guests in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { ruletaDay } from '#lib/server/ruleta.js';
import { openRound } from '#lib/server/ruleta-room.js';
import { readGuestId } from '#lib/server/guest.js';
import { rejectCrossOrigin } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const { locals, cookies, request, url } = event;
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    const ai = gulliver(locals, env.AI, env);
    try {
        return json(await openRound(locals.db, ai, { userId, code, day: ruletaDay(), assets: env.ASSETS }));
    } catch (error) {
        return fail(error, 'ruleta room open', ai);
    }
}
