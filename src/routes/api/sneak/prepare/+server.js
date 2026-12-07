// POST /api/sneak/prepare { code } — deal the player their five words, and
// make sure the day's stimulus is there to write from.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { readGuestId } from '#lib/server/guest.js';
import { prepareSneak } from '#lib/server/sneak.js';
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
        return json(await prepareSneak(locals.db, env.AI, { userId, code }));
    } catch (error) {
        return fail(error, 'sneak prepare');
    }
}
