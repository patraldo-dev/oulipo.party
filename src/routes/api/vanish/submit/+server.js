// POST /api/vanish/submit { step, story, timed?, pass? } — validate and lock
// one Vanish step (1, 2, or 3) purely in code (zero AI calls). Works for
// signed-in members and anonymous visitors alike. `timed` says the step was
// under the clock (the server keeps the clock). `pass`, 2 or more, says the
// step is of a pass played again (/api/vanish/again), kept and scoring
// nothing; without it, the step is of the day's pass.
import { json } from '@sveltejs/kit';
import { getVanishBoard, submitVanish, submitVanishReplay, vanishDay } from '#lib/server/vanish.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'story_missing' }, { status: 400 });

    const day = vanishDay();
    const player = resolvePlayer(event);
    const sent = /** @type {Record<string, unknown>} */ (body);

    try {
        // A pass played again is told by its number; the day's pass by none.
        const pass = Number(sent.pass) || 0;
        const again = Number.isInteger(pass) && pass >= 2;
        const anonymousIpHash = again ? null : await player.addressKey(day, 'vanish');
        const { entry, entries } = again
            ? await submitVanishReplay(event.locals.db, {
                  userId: player.userId,
                  locale: event.locals.locale,
                  day,
                  pass,
                  step: sent.step,
                  story: sent.story,
                  timed: sent.timed === true
              })
            : await submitVanish(event.locals.db, {
                  userId: player.userId,
                  locale: event.locals.locale,
                  day,
                  step: sent.step,
                  story: sent.story,
                  anonymousIpHash,
                  timed: sent.timed === true
              });
        const board = await getVanishBoard(event.locals.db, event.locals.locale, day, {
            userId: event.locals.user?.id ?? null
        });
        return json({ entry, entries, board, anonymous: player.anonymous });
    } catch (error) {
        return fail(error, 'vanish submit');
    }
}
