// /vanish — pure-D1 load for Vanish (zero AI calls). Reads today's three
// deterministic banned letters, optional spark, the player's cleared steps
// (member or anonymous guest), and today's board for the current language.
import { dailyLetters, dailySpark } from '#lib/oulipo/vanish-rules.js';
import { readGuestId } from '#lib/server/guest.js';
import { getVanishBoard, readVanishEntries, vanishDay } from '#lib/server/vanish.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const day = vanishDay();
    const locale = locals.locale;
    const letters = dailyLetters(day, locale);
    const spark = dailySpark(day, locale);

    /** @type {import('#lib/oulipo/types.js').VanishEntryView[]} */
    let entries = [];
    /** @type {import('#lib/oulipo/types.js').VanishBoardRow[]} */
    let board = [];

    try {
        const activeId = locals.user ? locals.user.id : readGuestId(cookies);
        if (activeId) {
            entries = await readVanishEntries(locals.db, activeId, day, locale);
        }
        board = await getVanishBoard(locals.db, locale, day, { userId: locals.user?.id ?? null });
    } catch (error) {
        console.error('[vanish] load failed:', error instanceof Error ? error.message : error);
    }

    return {
        locale,
        today: day,
        signedIn: Boolean(locals.user),
        letters,
        spark,
        entries,
        board
    };
}
