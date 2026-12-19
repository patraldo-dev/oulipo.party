// POST /api/miroir/room/write { code, roundId, lines } — send this player's
// three lines of the round. Each is held to the round's mirror by the code
// again, with the dictionary for the letter left out; one that does not hold
// it is refused with why. They are nobody's to change once sent. Works for
// members and guests in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { miroirDay } from '#lib/server/miroir.js';
import { lockLines } from '#lib/server/miroir-room.js';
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
    try {
        return json(
            await lockLines(locals.db, {
                userId,
                code: sent.code,
                roundId: sent.roundId,
                lines: sent.lines,
                day: miroirDay(),
                assets: env.ASSETS
            })
        );
    } catch (error) {
        return fail(error, 'miroir room write');
    }
}
