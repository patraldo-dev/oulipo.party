// POST /api/basta/room/start — start a room of Basta, in the player's
// language. It has no round until somebody opens one. Works for signed-in
// members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { bastaDay } from '#lib/server/basta.js';
import { createRoom } from '#lib/server/basta-room.js';
import { rejectCrossOrigin, resolvePlayer } from '../../../_player.js';
import { fail } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const day = bastaDay();
    const player = resolvePlayer(event);
    try {
        const [startLimitKey, joinLimitKey] = await Promise.all([player.addressKey(day, 'basta-room-start'), player.addressKey(day, 'basta-room-join')]);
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
        return fail(error, 'basta room start');
    }
}
