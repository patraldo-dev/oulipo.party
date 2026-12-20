// / — the writing-first front door, powered by Smuggle.
// Fast pure-D1 load: reads today's cached Smuggle puzzle (never calls AI on
// GET — if today's row does not exist yet, the page warms it via POST
// /api/smuggle/prepare on mount), restores either a signed-in member's or an
// anonymous guest's completed entry, claims any anonymous entry onto a member
// account right after sign-in/sign-up, and loads today's board + compact
// Duel/Siege/Sneakle status summaries for the quiet secondary shelf below.
import { LIVE_VARIANTS } from '#lib/oulipo/basta-rules.js';
import { bastaDayStatus } from '#lib/server/basta.js';
import { readGuestId } from '#lib/server/guest.js';
import { miroirStatus } from '#lib/server/miroir.js';
import { ruletaStatus } from '#lib/server/ruleta.js';
import { duelDay, readDayDuel } from '#lib/server/oulipo-duel.js';
import { siegeStatus } from '#lib/server/siege.js';
import { sneakStatus } from '#lib/server/sneak.js';
import { snowballStatus } from '#lib/server/snowball.js';
import { vanishStatus } from '#lib/server/vanish.js';
import {
    getSmuggleBoard,
    publicDayView,
    readSmuggleDay,
    readSmuggleEntry
} from '#lib/server/smuggle.js';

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
    /** @type {import('#lib/oulipo/types.js').DayDuel | null} */
    let duel = null;
    /** @type {{ open: number, waiting: number } | null} */
    let siege = null;
    /** @type {{ open: number, waiting: number } | null} */
    let sneak = null;
    /** @type {{ cleared: number, total: number } | null} */
    let vanish = null;
    /** How many of Basta’s variants were closed today, of how many are played. @type {{ played: number, total: number } | null} */
    let basta = null;
    /** The medals the player's Snowballs of the day earned, of the nine a day holds. @type {{ medals: number, total: number } | null} */
    let snowball = null;
    /** The mirrors whose day's poem the player sent in Miroir, of the three a day holds. @type {{ played: number, total: number } | null} */
    let miroir = null;
    /** The medal the player's day's round of Ruleta earned. @type {{ medal: 0 | 1 | 2 | 3 } | null} */
    let ruleta = null;

    try {
        const guestId = readGuestId(cookies);
        const dayRow = await readSmuggleDay(locals.db, day, locals.locale);
        if (dayRow) smuggle = publicDayView(dayRow);

        const activeId = locals.user ? locals.user.id : guestId;
        if (activeId) {
            entry = await readSmuggleEntry(locals.db, activeId, day, locals.locale);
            const d = await readDayDuel(locals.db, activeId, day);
            duel = d.rounds ? d : null;
            siege = await siegeStatus(locals.db, activeId, day);
            sneak = await sneakStatus(locals.db, activeId, day);
            vanish = await vanishStatus(locals.db, activeId, day, locals.locale);
        }

        board = await getSmuggleBoard(locals.db, locals.locale, day, { userId: locals.user?.id ?? null });
    } catch (error) {
        console.error('[home] load failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest: the front door must open even if this game's table is not there yet.
    try {
        const bastaId = locals.user ? locals.user.id : readGuestId(cookies);
        if (bastaId) {
            const closed = await bastaDayStatus(locals.db, bastaId, day, locals.locale);
            const played = LIVE_VARIANTS.filter((one) => closed[one.id]).length;
            if (played > 0) basta = { played, total: LIVE_VARIANTS.length };
        }
    } catch (error) {
        console.error('[home] Basta status failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest too: the front door must open even if this game's table is not there yet.
    try {
        const snowId = locals.user ? locals.user.id : readGuestId(cookies);
        if (snowId) snowball = await snowballStatus(locals.db, snowId, day, locals.locale);
    } catch (error) {
        console.error('[home] Snowball status failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest too: the front door must open even if this game's table is not there yet.
    try {
        const mirrorId = locals.user ? locals.user.id : readGuestId(cookies);
        if (mirrorId) miroir = await miroirStatus(locals.db, mirrorId, day, locals.locale);
    } catch (error) {
        console.error('[home] Miroir status failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest too: the front door must open even if this game's table is not there yet.
    try {
        const wheelId = locals.user ? locals.user.id : readGuestId(cookies);
        if (wheelId) ruleta = await ruletaStatus(locals.db, wheelId, day, locals.locale);
    } catch (error) {
        console.error('[home] Ruleta status failed:', error instanceof Error ? error.message : error);
    }

    return { ...base, smuggle, entry, board, duel, siege, sneak, vanish, basta, snowball, miroir, ruleta };
}
