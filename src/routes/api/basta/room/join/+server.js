// POST /api/basta/room/join { code } — enter a room with its code. Whoever
// comes in while a round is under way has no sheet in it: the next one is
// theirs. Works for signed-in members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { bastaDay } from '#lib/server/basta.js';
import { joinRoom } from '#lib/server/basta-room.js';
import { rejectCrossOrigin, resolvePlayer } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    const day = bastaDay();
    const player = resolvePlayer(event);
    try {
        const [missKey, joinLimitKey] = await Promise.all([player.addressKey(day, 'basta-room-miss'), player.addressKey(day, 'basta-room-join')]);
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
        return fail(error, 'basta room join');
    }
}
