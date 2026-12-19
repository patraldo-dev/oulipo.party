// POST /api/miroir/room/start — start a room of Miroir, in the player's
// language. It has no round until somebody opens one. Works for signed-in
// members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { miroirDay } from '#lib/server/miroir.js';
import { createRoom } from '#lib/server/miroir-room.js';
import { rejectCrossOrigin, resolvePlayer } from '../../../_player.js';
import { fail } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const day = miroirDay();
    const player = resolvePlayer(event);
    try {
        const [startLimitKey, joinLimitKey] = await Promise.all([player.addressKey(day, 'miroir-room-start'), player.addressKey(day, 'miroir-room-join')]);
        return json(
            await createRoom(event.locals.db, {
                userId: player.userId,
                locale: event.locals.locale,
                day,
                startLimitKey,
                joinLimitKey
            })
        );
    } catch (error) {
        return fail(error, 'miroir room start');
    }
}
