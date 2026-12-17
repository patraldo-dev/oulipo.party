// POST /api/basta/again { day, variant } — open another round of a variant
// for a player who closed the day's: another letter, drawn for them, and a
// sheet of Gulliver's written for it. Answers with the round's number, its
// letter and the letter it may not hold — never his sheet. Kept, and scoring
// nothing. Works for signed-in members and anonymous visitors alike; a round
// left open is returned as it stands, so nothing is written twice.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { bastaDay, prepareBastaReplay } from '#lib/server/basta.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_variant' }, { status: 400 });
    const sent = /** @type {Record<string, unknown>} */ (body);

    const day = bastaDay();
    const player = resolvePlayer(event);
    const ai = gulliver(event.locals, env.AI, env);
    try {
        // A round that crossed midnight belongs to a day that is over: said before anything is written or asked of the model.
        if (typeof sent.day === 'string' && sent.day !== day) return json({ error: 'day_ended' }, { status: 409 });

        const anonymousIpHash = await player.addressKey(day, 'basta-again');
        return json(
            await prepareBastaReplay(event.locals.db, ai, {
                userId: player.userId,
                locale: event.locals.locale,
                day,
                // As it came: a variant that is none is refused, not read as the classic.
                variant: /** @type {string | undefined} */ (sent.variant),
                anonymousIpHash
            })
        );
    } catch (error) {
        return fail(error, 'basta again', ai);
    }
}
