// POST /api/miroir/submit { mirror, order, replay? } — keep one poem of
// Miroir, purely in code (zero AI calls): six places of the day's pool as it
// is shown, in the order chosen — the day's poem of a mirror, or, told by its
// number, one made again after it. Gulliver's poem comes back with it, for
// it is not seen before. Works for signed-in members and anonymous guests
// alike.
import { json } from '@sveltejs/kit';
import { miroirDay, submitMiroir, submitMiroirReplay } from '#lib/server/miroir.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_order' }, { status: 400 });

    const day = miroirDay();
    const player = resolvePlayer(event);
    const sent = /** @type {Record<string, unknown>} */ (body);

    try {
        // A poem made again is told by its number; the day's poem by none.
        const replay = Number(sent.replay) || 0;
        const again = Number.isInteger(replay) && replay >= 2;
        const anonymousIpHash = again ? null : await player.addressKey(day, 'miroir');
        const { entry, gulliver, days } = again
            ? await submitMiroirReplay(event.locals.db, {
                  userId: player.userId,
                  locale: event.locals.locale,
                  day,
                  mirror: sent.mirror,
                  replay,
                  order: sent.order
              })
            : await submitMiroir(event.locals.db, {
                  userId: player.userId,
                  locale: event.locals.locale,
                  day,
                  mirror: sent.mirror,
                  order: sent.order,
                  anonymousIpHash
              });
        return json({ entry, gulliver, days, day, anonymous: player.anonymous });
    } catch (error) {
        return fail(error, 'miroir submit');
    }
}
