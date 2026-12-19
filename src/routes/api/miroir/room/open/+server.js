// POST /api/miroir/room/open { code } — open the room's next round, in the
// next of the day's three mirrors. Anybody in the room may, by two with the
// room open at least. Gulliver's three lines of the day's pool are brought
// behind the answer, so that nobody waits for them. Works for members and
// guests in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { miroirDay } from '#lib/server/miroir.js';
import { openRound } from '#lib/server/miroir-room.js';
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
    const ai = gulliver(event.locals, env.AI, env);
    // The Worker keeps the bringing when the answer has gone out.
    const context = event.platform?.context;
    try {
        return json(
            await openRound(event.locals.db, ai, {
                userId,
                code,
                day: miroirDay(),
                assets: env.ASSETS,
                inBackground: context ? (work) => void context.waitUntil(work) : null
            })
        );
    } catch (error) {
        return fail(error, 'miroir room open', ai);
    }
}
