// POST /api/miroir/room/join { code } — enter a room with its code. Whoever
// comes in while a round is under way is waited for from whatever the round
// is asking then. Works for signed-in members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { miroirDay } from '#lib/server/miroir.js';
import { joinRoom } from '#lib/server/miroir-room.js';
import { rejectCrossOrigin, resolvePlayer } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    const day = miroirDay();
    const player = resolvePlayer(event);
    try {
        const [missKey, joinLimitKey] = await Promise.all([player.addressKey(day, 'miroir-room-miss'), player.addressKey(day, 'miroir-room-join')]);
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
        return fail(error, 'miroir room join');
    }
}
