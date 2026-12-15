// POST /api/sneak/guess { code, target, words: [w…], timed? } — lock a
// reader's five picks in one other player's piece. `timed` says the reading
// is under the clock (the server keeps the clock): once it has run out, the
// picks there are go as they stand.
import { readGuestId } from '#lib/server/guest.js';
import { json } from '@sveltejs/kit';
import { guessSneak } from '#lib/server/sneak.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'not_a_member' }, { status: 403 });
    const body = await readJson(request);
    if (!body || typeof body !== 'object') return json({ error: 'words_missing' }, { status: 400 });
    try {
        return json(
            await guessSneak(locals.db, {
                userId,
                code: body.code,
                target: body.target,
                words: body.words,
                timed: body.timed === true
            })
        );
    } catch (error) {
        return fail(error, 'sneak guess');
    }
}
