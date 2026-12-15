// POST /api/sneak/clock/drop { code } — put out the clock of the round under
// way before its sheet opens. Only whoever lit it, or whoever runs the room,
// may; the server says so.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { dropClock } from '#lib/server/sneak.js';
import { rejectCrossOrigin } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    const code = /** @type {Record<string, unknown>} */ (body)?.code;
    try {
        return json(await dropClock(locals.db, { userId, code }));
    } catch (error) {
        return fail(error, 'sneak clock');
    }
}
