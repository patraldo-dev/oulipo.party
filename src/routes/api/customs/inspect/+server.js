// POST /api/customs/inspect { marks } — inspect the day's text of the Aduana
// with five of its words marked, each named by its place (`the line:the word's
// number in it`). The five words that were changed are shown with what they
// said, and the count is kept with the hints taken before it; asked for twice,
// the inspection is the same. Where the text comes from comes with it, and a
// member the day's table as it stands now, their row in it. No model is asked.
import { json } from '@sveltejs/kit';
import { customsDay, customsHints, customsSourceView, getCustomsBoard, inspectCustoms } from '#lib/server/customs.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_marks' }, { status: 400 });

    const player = resolvePlayer(event);
    try {
        const day = customsDay();
        const round = await inspectCustoms(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day,
            marks: /** @type {Record<string, unknown>} */ (body).marks
        });
        // A guest's table is the one the page read: guests stand on no table.
        const board = player.anonymous ? null : await getCustomsBoard(event.locals.db, event.locals.locale, day, { userId: player.userId });
        return json({ round, board, source: customsSourceView(event.locals.locale, day), hintsTaken: customsHints(event.locals.locale, day, round.hints) });
    } catch (error) {
        return fail(error, 'customs inspect');
    }
}
