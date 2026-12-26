// /customs — the Aduana: a load of D1 reads alone (no model is asked, and the
// day's text is worked out from the date in code, so there is nothing to
// write): the day's text as the page may see it before an inspection (never
// which five words were changed), the player's hints and inspection of the day
// (member or anonymous guest), where the text comes from once the inspection
// is made, and the day's table.
import { readGuestId } from '#lib/server/guest.js';
import { customsDay, customsDayView, customsHints, customsSourceView, getCustomsBoard, readCustomsRound } from '#lib/server/customs.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const day = customsDay();
    const locale = locals.locale;

    /** @type {import('#lib/oulipo/types.js').CustomsMine} */
    let mine = { hints: 0, round: null };
    /** @type {import('#lib/oulipo/types.js').CustomsBoardRow[]} */
    let board = [];

    try {
        const activeId = locals.user ? locals.user.id : readGuestId(cookies);
        if (activeId) mine = await readCustomsRound(locals.db, activeId, day, locale);
    } catch (error) {
        console.error('[customs] round failed:', error instanceof Error ? error.message : error);
    }
    try {
        board = await getCustomsBoard(locals.db, locale, day, { userId: locals.user?.id ?? null });
    } catch (error) {
        console.error('[customs] board failed:', error instanceof Error ? error.message : error);
    }

    return {
        locale,
        today: day,
        signedIn: Boolean(locals.user),
        day: customsDayView(locale, day),
        hintsTaken: customsHints(locale, day, mine.hints),
        round: mine.round,
        // Where the text comes from is said only to whoever has inspected it.
        source: mine.round ? customsSourceView(locale, day) : null,
        board
    };
}
