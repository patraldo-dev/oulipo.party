// POST /api/basta/room/open { code, variant } — open the room's next round
// in a variant of the wall: a letter of its own, which the answer holds back
// until the clock is about to start, and one clock for the whole table.
// Gulliver's sheet is written behind the answer, so that nobody waits for the
// model. Works for members and guests in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { bastaDay } from '#lib/server/basta.js';
import { openRound } from '#lib/server/basta-room.js';
import { readGuestId } from '#lib/server/guest.js';
import { rejectCrossOrigin } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const userId = event.locals.user?.id ?? readGuestId(event.cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(event.request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    const variant = /** @type {Record<string, unknown>} */ (body)?.variant;
    const ai = gulliver(event.locals, env.AI, env);
    // The Worker keeps the writing when the answer has gone out.
    const context = event.platform?.context;
    try {
        return json(
            await openRound(event.locals.db, ai, {
                userId,
                code,
                variant,
                day: bastaDay(),
                inBackground: context ? (work) => void context.waitUntil(work) : null
            })
        );
    } catch (error) {
        return fail(error, 'basta room open', ai);
    }
}
