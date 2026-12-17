// POST /api/vanish/again — open another pass of Vanish for a player whose
// day is done for: the consonant and the vowel after the day's, and E again.
// Answers with the pass's number, its three letters and the steps it
// already holds — never a step not written. Kept, and scoring nothing. Works
// for signed-in members and anonymous visitors alike; a pass under way is
// returned as it stands, so nothing is drawn twice. No model is asked.
import { json } from '@sveltejs/kit';
import { prepareVanishReplay, vanishDay } from '#lib/server/vanish.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_step' }, { status: 400 });

    const day = vanishDay();
    const player = resolvePlayer(event);
    try {
        const anonymousIpHash = await player.addressKey(day, 'vanish-again');
        return json(
            await prepareVanishReplay(event.locals.db, {
                userId: player.userId,
                locale: event.locals.locale,
                day,
                anonymousIpHash
            })
        );
    } catch (error) {
        return fail(error, 'vanish again');
    }
}
