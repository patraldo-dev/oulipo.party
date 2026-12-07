// POST /api/sneak/state { code } — the room as it stands: who is in, who has
// locked, the pieces to read once it opens, and the result once there is one.
// Asking counts the player in, and carries the round as far as it will go.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { stateOf } from '#lib/server/sneak.js';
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
        return json(await stateOf(locals.db, userId, code));
    } catch (error) {
        return fail(error, 'sneak state');
    }
}
