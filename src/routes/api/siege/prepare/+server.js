// POST /api/siege/prepare { code } — make sure the day's prompt and the room's
// own hidden piece exist. Works for members and guests in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { readGuestId } from '#lib/server/guest.js';
import { prepareSiege } from '#lib/server/siege.js';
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
    const ai = gulliver(locals, env.AI, env);
    try {
        return json(await prepareSiege(locals.db, ai, { userId, code }));
    } catch (error) {
        return fail(error, 'siege prepare', ai);
    }
}
