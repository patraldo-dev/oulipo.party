// POST /api/room/voice/answer { code, sdp } — the page's answer to the
// SFU's offer, which finishes the asking to hear. Only whoever is in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { readGuestId } from '#lib/server/guest.js';
import { answerVoice } from '#lib/server/voice.js';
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
        return json(await answerVoice(locals.db, env, { userId, code: body?.code, sdp: body?.sdp }));
    } catch (error) {
        return fail(error, 'room voice');
    }
}
