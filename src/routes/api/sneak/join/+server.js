// POST /api/sneak/join { code } — enter a room with its code, and be counted
// in for today. Works for signed-in members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { duelDay } from '#lib/server/oulipo-duel.js';
import { joinRoom } from '#lib/server/sneak.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    const day = duelDay();
    const player = resolvePlayer(event);
    try {
        const [missKey, joinLimitKey] = await Promise.all([
            player.addressKey(day, 'sneak-miss'),
            player.addressKey(day, 'sneak-join')
        ]);
        return json(
            await joinRoom(event.locals.db, {
                userId: player.userId,
                code,
                day,
                missKey,
                joinLimitKey
            })
        );
    } catch (error) {
        return fail(error, 'sneak join');
    }
}
