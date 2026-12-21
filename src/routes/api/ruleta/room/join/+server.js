// POST /api/ruleta/room/join { code } — enter a room with its code. Whoever
// comes in while a round is under way plays in it from their next turn, last
// in the room's order. Works for signed-in members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { ruletaDay } from '#lib/server/ruleta.js';
import { joinRoom } from '#lib/server/ruleta-room.js';
import { rejectCrossOrigin, resolvePlayer } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    const day = ruletaDay();
    const player = resolvePlayer(event);
    try {
        const [missKey, joinLimitKey] = await Promise.all([player.addressKey(day, 'ruleta-room-miss'), player.addressKey(day, 'ruleta-room-join')]);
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
        return fail(error, 'ruleta room join');
    }
}
