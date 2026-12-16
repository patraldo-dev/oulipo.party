// POST /api/room/voice/who { code } — who is in the voice of a room, and
// whether this page is; a page's asking is what keeps it counted as there.
// Only whoever is in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { readGuestId } from '#lib/server/guest.js';
import { voiceWho } from '#lib/server/voice.js';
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
        return json(await voiceWho(locals.db, env, { userId, code: body?.code }));
    } catch (error) {
        return fail(error, 'room voice');
    }
}
