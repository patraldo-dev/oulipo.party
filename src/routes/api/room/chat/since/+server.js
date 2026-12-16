// POST /api/room/chat/since { code, after } — what was said in the chat of a
// room after `after`, oldest first. A page asks every few seconds while it is
// open. Only whoever is in the room.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { chatSince } from '#lib/server/chat.js';
import { rejectCrossOrigin } from '../../../_player.js';
import { fail, readJson } from '../../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return json({ error: 'no_room' }, { status: 400 });
    try {
        return json(await chatSince(locals.db, { userId, code: body.code, after: body.after }));
    } catch (error) {
        return fail(error, 'room chat since');
    }
}
