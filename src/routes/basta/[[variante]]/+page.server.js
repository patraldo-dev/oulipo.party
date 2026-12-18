// /basta and /basta/<variant>: one page for the classic and for each variant
// of the second wall. It loads the variant's letter (which comes from code,
// never from a model), the round this player closed today in that variant if
// any, what they closed today in the others (for the wall), that variant's
// board today, and the rooms the player is in (for the door in the header).
// Gulliver's sheet is not read here: it stays on the server until a round
// closes.
import { error } from '@sveltejs/kit';
import { dailyLetter, forbiddenLetter, namedVariant, secondsOf } from '#lib/oulipo/basta-rules.js';
import { readGuestId } from '#lib/server/guest.js';
import { bastaDay, bastaDayStatus, getBastaBoard, readBastaEntry } from '#lib/server/basta.js';
import { listRooms } from '#lib/server/basta-room.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies, params }) {
    // A variant still to come, or a name that is none: there is no page here.
    const one = namedVariant(params.variante);
    if (!one) error(404, 'Not found');

    const day = bastaDay();
    const locale = locals.locale;

    /** @type {import('#lib/oulipo/types.js').BastaEntryView | null} */
    let entry = null;
    /** @type {import('#lib/oulipo/types.js').BastaBoardRow[]} */
    let board = [];
    /** @type {{ [variant: string]: { score: number } }} */
    let played = {};
    /** @type {import('#lib/oulipo/types.js').BastaRoomRow[]} */
    let rooms = [];

    try {
        const activeId = locals.user ? locals.user.id : readGuestId(cookies);
        if (activeId) {
            entry = await readBastaEntry(locals.db, activeId, day, locale, one.id);
            played = await bastaDayStatus(locals.db, activeId, day, locale);
            // The way back to a room at a touch: the rooms this player is in.
            rooms = await listRooms(locals.db, activeId, day);
        }
        board = await getBastaBoard(locals.db, locale, day, { userId: locals.user?.id ?? null, variant: one.id });
    } catch (error) {
        console.error('[basta] load failed:', error instanceof Error ? error.message : error);
    }

    return {
        locale,
        today: day,
        signedIn: Boolean(locals.user),
        variant: one.id,
        letter: dailyLetter(day, locale, one.id),
        // The letter a round of this variant may not hold, or '' when it may hold any.
        forbidden: forbiddenLetter(day, locale, one.id),
        seconds: secondsOf(one),
        entry,
        board,
        played,
        rooms
    };
}
