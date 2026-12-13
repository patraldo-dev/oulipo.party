// POST /api/sneak/next { code } — open the room's next round, on a page of
// its own. Works for members and guests in the room.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { nextRound } from '#lib/server/sneak.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    try {
        return json(await nextRound(locals.db, { userId, code }));
    } catch (error) {
        return fail(error, 'sneak next');
    }
}
