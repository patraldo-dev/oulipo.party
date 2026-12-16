// POST /api/room/voice/hear { code, have } — come into the voice hearing,
// or hear who came in since: the SFU's offer comes back, with the mid each
// voice arrives under, or nothing when there is nothing new. `have` is the
// voices the page has. Only whoever is in the room.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { readGuestId } from '#lib/server/guest.js';
import { hearVoice } from '#lib/server/voice.js';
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
        return json(await hearVoice(locals.db, env, { userId, code: body?.code, have: body?.have }));
    } catch (error) {
        return fail(error, 'room voice');
    }
}
