// POST /api/room/voice/ice { code } — the servers a page is to reach the
// voice through (STUN and TURN), for a page about to come into it. Only
// whoever is in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { readGuestId } from '#lib/server/guest.js';
import { voiceIce } from '#lib/server/voice.js';
import { rejectCrossOrigin } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    try {
        return json(await voiceIce(locals.db, env, { userId, code: body?.code }));
    } catch (error) {
        return fail(error, 'room voice');
    }
}
