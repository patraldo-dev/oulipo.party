// POST /api/siege/rewrite { code, date? } — produce (or return) Sappho's
// rewrite of her piece without a word any player sent. Works for members and
// guests in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { readGuestId } from '#lib/server/guest.js';
import { rewriteSiege } from '#lib/server/siege.js';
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
        const day = /** @type {Record<string, unknown>} */ (body)?.date;
        return json(
            await rewriteSiege(locals.db, ai, {
                userId,
                code,
                day: typeof day === 'string' && day ? day : undefined
            })
        );
    } catch (error) {
        return fail(error, 'siege rewrite', ai);
    }
}
