// POST /api/basta/submit { answers, seconds, day, variant } — close a round of
// Basta, in the variant asked for (none is the classic): Gulliver referees the
// sheet, it is scored against the table of that variant, and the result comes
// back with that variant's board today. Works for signed-in members and
// anonymous visitors alike.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { bastaDay, getBastaBoard, submitBasta } from '#lib/server/basta.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'answers_missing' }, { status: 400 });
    const sent = /** @type {Record<string, unknown>} */ (body);

    const day = bastaDay();
    const player = resolvePlayer(event);
    const ai = gulliver(event.locals, env.AI, env);

    try {
        // A round that crossed midnight belongs to a day that is over: said before anything is written or asked of the model.
        if (typeof sent.day === 'string' && sent.day !== day) return json({ error: 'day_ended' }, { status: 409 });

        const anonymousIpHash = await player.addressKey(day, 'basta');
        const entry = await submitBasta(event.locals.db, ai, {
            userId: player.userId,
            locale: event.locals.locale,
            day,
            // As it came: a variant that is none is refused by the round, not read as the classic.
            variant: /** @type {string | undefined} */ (sent.variant),
            answers: sent.answers,
            seconds: sent.seconds,
            anonymousIpHash
        });
        const board = await getBastaBoard(event.locals.db, event.locals.locale, day, {
            userId: event.locals.user?.id ?? null,
            variant: entry.variant
        });
        return json({ entry, board, anonymous: player.anonymous });
    } catch (error) {
        return fail(error, 'basta submit', ai);
    }
}
