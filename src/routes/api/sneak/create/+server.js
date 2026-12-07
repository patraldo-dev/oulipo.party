// POST /api/sneak/create — start a room, in the player's language, and be
// counted in for today. Works for signed-in members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { duelDay } from '#lib/server/oulipo-duel.js';
import { createRoom } from '#lib/server/sneak.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const day = duelDay();
    const player = resolvePlayer(event);
    try {
        const [startLimitKey, joinLimitKey] = await Promise.all([
            player.addressKey(day, 'sneak-start'),
            player.addressKey(day, 'sneak-join')
        ]);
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
        return fail(error, 'sneak create');
    }
}
