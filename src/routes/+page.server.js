// / — the writing-first front door, powered by Smuggle.
// Fast pure-D1 load: reads today's cached Smuggle puzzle (never calls AI on
// GET — if today's row does not exist yet, the page warms it via POST
// /api/smuggle/prepare on mount), the signed-in member's finished entry if
// already submitted, today's board, and compact Duel/Siege status summaries
// for the quiet secondary shelf below the canvas.
import { duelDay, readDayDuel } from '#lib/server/oulipo-duel.js';
import { siegeStatus } from '#lib/server/siege.js';
import { getSmuggleBoard, publicDayView, readSmuggleDay, readSmuggleEntry } from '#lib/server/smuggle.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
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
    /** @type {import('#lib/oulipo/types.js').DayDuel | null} */
    let duel = null;
    /** @type {{ open: number, waiting: number } | null} */
    let siege = null;

    try {
        const dayRow = await readSmuggleDay(locals.db, day, locals.locale);
        if (dayRow) smuggle = publicDayView(dayRow);
        board = await getSmuggleBoard(locals.db, locals.locale, day, { userId: locals.user?.id ?? null });
        if (locals.user) {
            entry = await readSmuggleEntry(locals.db, locals.user.id, day, locals.locale);
            const d = await readDayDuel(locals.db, locals.user.id, day);
            duel = d.rounds ? d : null;
            siege = await siegeStatus(locals.db, locals.user.id, day);
        }
    } catch (error) {
        console.error('[home] load failed:', error instanceof Error ? error.message : error);
    }

    return { ...base, smuggle, entry, board, duel, siege };
}
