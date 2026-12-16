// POST /api/room/voice/leave { code, hear? } — leave the voice of a room;
// with `hear`, only the hearing. Whoever was taken out of the room may still
// leave its voice, so this one asks for nobody's membership.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { readGuestId } from '#lib/server/guest.js';
import { leaveVoice } from '#lib/server/voice.js';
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
        return json(await leaveVoice(locals.db, env, { userId, code: body?.code, hear: body?.hear === true }));
    } catch (error) {
        return fail(error, 'room voice');
    }
}
