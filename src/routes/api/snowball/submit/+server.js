// POST /api/snowball/submit { form, story, replay? } — check and keep one
// ball of Snowball, purely in code (zero AI calls): the day's ball of a form,
// or, told by its number, one rolled again after it. Works for signed-in
// members and anonymous guests alike. Whether a ball was under the clock is
// the server's to say: it reads the clock it keeps, and asks no page.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { getSnowballBoards, snowballDay, submitSnowball, submitSnowballReplay } from '#lib/server/snowball.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });

    const day = snowballDay();
    const player = resolvePlayer(event);
    const sent = /** @type {Record<string, unknown>} */ (body);

    try {
        // A ball rolled again is told by its number; the day's ball by none.
        const replay = Number(sent.replay) || 0;
        const again = Number.isInteger(replay) && replay >= 2;
        const anonymousIpHash = again ? null : await player.addressKey(day, 'snowball');
        const { entry, days } = again
            ? await submitSnowballReplay(event.locals.db, {
                  userId: player.userId,
                  locale: event.locals.locale,
                  day,
                  form: sent.form,
                  replay,
                  story: sent.story,
                  // The Worker's own assets hold the language's table of words.
                  assets: env.ASSETS
              })
            : await submitSnowball(event.locals.db, {
                  userId: player.userId,
                  locale: event.locals.locale,
                  day,
                  form: sent.form,
                  story: sent.story,
                  assets: env.ASSETS,
                  anonymousIpHash
              });
        // The three boards come back together, so the page can change form without asking again.
        const boards = await getSnowballBoards(event.locals.db, event.locals.locale, day, {
            userId: event.locals.user?.id ?? null
        });
        return json({ entry, days, boards, day, anonymous: player.anonymous });
    } catch (error) {
        return fail(error, 'snowball submit');
    }
}
