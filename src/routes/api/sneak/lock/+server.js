// POST /api/sneak/lock { code, story } — lock the player's piece for the day.
// Works for members and guests in the room.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { lockSneak } from '#lib/server/sneak.js';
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
    try {
        return json(
            await lockSneak(locals.db, {
                userId,
                code: body.code,
                story: body.story
            })
        );
    } catch (error) {
        return fail(error, 'sneak lock');
    }
}
