// POST /api/sneak/challenge { code, target } — bring another player's piece
// to Gulliver: the reader holds that it does not answer the stimulus of the
// round. He rules on that alone, and at once. The answer is the room as it
// stands, with his line on the piece.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { readGuestId } from '#lib/server/guest.js';
import { challengeSneak } from '#lib/server/sneak.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    const target = /** @type {Record<string, unknown>} */ (body)?.target;
    if (typeof target !== 'string' || !target) return json({ error: 'no_piece' }, { status: 400 });
    const ai = gulliver(locals, env.AI, env);
    try {
        return json(await challengeSneak(locals.db, ai, { userId, code: /** @type {Record<string, unknown>} */ (body)?.code, target }));
    } catch (error) {
        return fail(error, 'sneak challenge', ai);
    }
}
