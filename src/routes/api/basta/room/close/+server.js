// POST /api/basta/room/close { code, roundId, answers, seconds } — close
// this player's sheet: what they wrote when the clock stopped, or when they
// pressed «¡Basta!» before. Only their own: the others keep their whole
// minute. Works for members and guests with a sheet in the round.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { bastaDay } from '#lib/server/basta.js';
import { closeSheet } from '#lib/server/basta-room.js';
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
    const sent = /** @type {Record<string, unknown>} */ (body);
    const ai = gulliver(locals, env.AI, env);
    try {
        return json(
            await closeSheet(locals.db, ai, {
                userId,
                code: sent.code,
                roundId: sent.roundId,
                answers: sent.answers,
                seconds: sent.seconds,
                day: bastaDay()
            })
        );
    } catch (error) {
        return fail(error, 'basta room close', ai);
    }
}
