// POST /api/siege/lock { code, story, ropes: [key…], timed? } — lock the
// player's words for the day. Works for members and guests in the room.
// `timed` says the writing was under the clock (the server keeps the clock).
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { readGuestId } from '#lib/server/guest.js';
import { lockSiege } from '#lib/server/siege.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });
    const ai = gulliver(locals, env.AI, env);
    try {
        return json(
            await lockSiege(locals.db, ai, {
                userId,
                code: body.code,
                story: body.story,
                ropes: body.ropes,
                timed: body.timed === true
            })
        );
    } catch (error) {
        return fail(error, 'siege lock', ai);
    }
}
