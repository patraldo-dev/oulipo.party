// /smuggle — Smuggle's own page (the site's front door until 2026-12-23, when
// the games became cards on a page of their own).
// Fast pure-D1 load: reads today's cached Smuggle puzzle (never calls AI on
// GET — if today's row does not exist yet, the page warms it via POST
// /api/smuggle/prepare on mount), restores either a signed-in member's or an
// anonymous guest's completed entry, and loads today's board.
import { readGuestId } from '#lib/server/guest.js';
import { duelDay } from '#lib/server/oulipo-duel.js';
import { getSmuggleBoard, publicDayView, readSmuggleDay, readSmuggleEntry } from '#lib/server/smuggle.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const day = duelDay();
    const base = {
        locale: locals.locale,
        signedIn: Boolean(locals.user),
        today: day
    };

    /** @type {import('#lib/oulipo/types.js').SmuggleDayView | null} */
    let smuggle = null;
    /** @type {import('#lib/oulipo/types.js').SmuggleEntryView | null} */
    let entry = null;
    /** @type {import('#lib/oulipo/types.js').SmuggleBoardRow[]} */
    let board = [];

    try {
        const guestId = readGuestId(cookies);
        const dayRow = await readSmuggleDay(locals.db, day, locals.locale);
        if (dayRow) smuggle = publicDayView(dayRow);

        const activeId = locals.user ? locals.user.id : guestId;
        if (activeId) entry = await readSmuggleEntry(locals.db, activeId, day, locals.locale);

        board = await getSmuggleBoard(locals.db, locals.locale, day, { userId: locals.user?.id ?? null });
    } catch (error) {
        console.error('[smuggle] load failed:', error instanceof Error ? error.message : error);
    }

    return { ...base, smuggle, entry, board };
}
