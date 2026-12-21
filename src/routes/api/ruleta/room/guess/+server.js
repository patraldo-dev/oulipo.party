// POST /api/ruleta/room/guess { code, roundId, phrase } or { code, roundId,
// kind, param } — say the phrase or name the secret restriction, on the
// player's own turn. The right one ends the round; a wrong one, or a lesser
// truth, passes the turn. The verdict comes back with the room. Works for
// members and guests in the room. No model is asked.
import { json } from '@sveltejs/kit';
import { ruletaDay } from '#lib/server/ruleta.js';
import { nameInRound } from '#lib/server/ruleta-room.js';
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
    if (!body || typeof body !== 'object') return json({ error: 'bad_guess' }, { status: 400 });
    const sent = /** @type {Record<string, unknown>} */ (body);
    try {
        const { view, verdict } = await nameInRound(locals.db, { userId, code: sent.code, roundId: sent.roundId, phrase: sent.phrase, kind: sent.kind, param: sent.param, day: ruletaDay() });
        // The room itself, as every way of the room answers, with the verdict beside it: the page reads both at the top.
        return json({ ...view, verdict });
    } catch (error) {
        return fail(error, 'ruleta room guess');
    }
}
