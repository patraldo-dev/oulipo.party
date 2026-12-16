// POST /api/room/chat { code, text, after } — say something in the chat of a
// room, and be given what was said since `after`, the new message with it.
// Only whoever is in the room; plain text only; not twice in a breath.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { sayInRoom } from '#lib/server/chat.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return json({ error: 'chat_empty' }, { status: 400 });
    try {
        return json(await sayInRoom(locals.db, { userId, code: body.code, text: body.text, after: body.after }));
    } catch (error) {
        return fail(error, 'room chat');
    }
}
