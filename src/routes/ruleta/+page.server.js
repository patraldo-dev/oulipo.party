// /ruleta — pure-D1 load for Ruleta (zero AI calls): the player's rounds of
// the day (member or anonymous guest) and the day's table. The phrase of the
// day is not read here: the page asks for it (POST /api/ruleta/prepare), and
// whoever asks first has it written if the night's warming did not. The
// rooms of Ruleta the player is in are read too, for the door in the header.
import { readGuestId } from '#lib/server/guest.js';
import { getRuletaBoard, readRuletaRounds, ruletaDay } from '#lib/server/ruleta.js';
import { listRooms } from '#lib/server/ruleta-room.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const day = ruletaDay();
    const locale = locals.locale;

    /** @type {import('#lib/oulipo/types.js').RuletaRoundView[]} */
    let rounds = [];
    /** @type {import('#lib/oulipo/types.js').RuletaBoardRow[]} */
    let board = [];

    try {
        const activeId = locals.user ? locals.user.id : readGuestId(cookies);
        if (activeId) rounds = await readRuletaRounds(locals.db, activeId, day, locale);
    } catch (error) {
        console.error('[ruleta] rounds failed:', error instanceof Error ? error.message : error);
    }
    /** @type {import('#lib/oulipo/types.js').RuletaRoomRow[]} */
    let rooms = [];
    try {
        // The way back to a room at a touch: the rooms this player is in.
        const activeId = locals.user ? locals.user.id : readGuestId(cookies);
        if (activeId) rooms = await listRooms(locals.db, activeId, day);
    } catch (error) {
        console.error('[ruleta] rooms failed:', error instanceof Error ? error.message : error);
    }
    try {
        board = await getRuletaBoard(locals.db, locale, day, { userId: locals.user?.id ?? null });
    } catch (error) {
        console.error('[ruleta] board failed:', error instanceof Error ? error.message : error);
    }

    return {
        locale,
        today: day,
        signedIn: Boolean(locals.user),
        rounds,
        board,
        rooms
    };
}
