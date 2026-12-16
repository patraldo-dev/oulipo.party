// /duel — the solitaire duel, in exchanges. Open to signed-in members and
// anonymous guests alike (guests stay off the board until they sign up, and
// carry their rounds, purse, and streak straight into an account if they do).
import { readGuestId } from '#lib/server/guest.js';
import {
    duelDay,
    getBoard,
    readCurrentDuel,
    readDayDuel,
    readOpenRound,
    readLatestLocked,
    readPrompt,
    readStreak,
    readTally,
    roundView
} from '#lib/server/oulipo-duel.js';
import { readPurse } from '#lib/server/purse.js';

/** No duel has started: nothing locked today. */
const NO_DUEL = Object.freeze({ mine: 0, his: 0, rounds: 0, decided: false, winner: null, exchanges: [] });
/** The duel being played when none has: the day's, unplayed. */
const NO_CURRENT = Object.freeze({ no: 1, ...NO_DUEL });

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user) };
    const empty = {
        ...base,
        unavailable: false,
        round: null,
        openRoundId: null,
        prompt: null,
        draftReady: false,
        duel: /** @type {import('#lib/oulipo/types.js').CurrentDuel} */ (NO_CURRENT),
        day: /** @type {import('#lib/oulipo/types.js').DayDuel} */ (NO_DUEL),
        purse: null,
        streak: 0,
        tally: { rounds: 0, points: 0 },
        board: /** @type {import('#lib/oulipo/types.js').BoardRow[]} */ ([])
    };

    const db = locals.db;
    const day = duelDay();
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);

    try {
        if (!activeId) {
            return {
                ...empty,
                board: await getBoard(db, base.locale, day, { userId: null })
            };
        }

        const open = await readOpenRound(db, activeId, day);
        const locked = await readLatestLocked(db, activeId, day);
        let round = /** @type {import('#lib/oulipo/types.js').RoundView | null} */ (null);
        if (locked) {
            const draft = locked.draft_id
                ? await db.prepare('SELECT * FROM oulipo_duel_drafts WHERE id = ?').bind(String(locked.draft_id)).first()
                : null;
            if (draft) round = await roundView(db, locked, draft);
        }
        const purse = await readPurse(db, activeId);
        const streak = await readStreak(db, activeId, day);
        const promptRow = open
            ? await db.prepare('SELECT id, prompt_text FROM oulipo_duel_drafts WHERE round_id = ?').bind(String(open.id)).first()
            : await readPrompt(db, day, base.locale);
        return {
            ...base,
            unavailable: false,
            round,
            openRoundId: open ? String(open.id) : null,
            prompt: promptRow ? { id: String(promptRow.id), text: String(promptRow.prompt_text) } : null,
            draftReady: Boolean(open),
            // The duel being played, and the day's: the first, whatever is being played now.
            duel: await readCurrentDuel(db, activeId, day),
            day: await readDayDuel(db, activeId, day),
            purse,
            streak,
            tally: await readTally(db, activeId),
            board: await getBoard(db, base.locale, day, { userId: locals.user?.id ?? null })
        };
    } catch (error) {
        // Until the tables exist the page simply says the duel is not open.
        console.error('[duel] load failed:', error instanceof Error ? error.message : error);
        return { ...empty, unavailable: true };
    }
}
