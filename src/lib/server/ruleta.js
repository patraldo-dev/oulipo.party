// src/lib/server/ruleta.js
// Server flow for Ruleta: a phrase Gulliver wrote under one secret
// restriction, once for a round of the day in a language (ruleta-gulliver.js),
// and the rounds played on it, kept in code alone (zero AI calls once the
// phrase is written). A round is opened for a player, the day's first and
// others after it; each turn is a spin of the wheel — a restriction on the
// letter asked for — and the letter, or a naming: the phrase or the secret.
// The page never sees the phrase, the kind or the parameter while the round
// is open: only the letters asked for, and the hint once the wheel gave one.
// While few people play, a player whose day's round is over may play another
// on another phrase of the day (replay 2 and on), kept and scoring nothing.
// Signed-in members and anonymous guests alike.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').RuletaRoundView} RuletaRoundView */
/** @typedef {import('#lib/oulipo/types.js').RuletaBoardRow} RuletaBoardRow */
/** @typedef {import('#lib/oulipo/ruleta-rules.js').Mark} Mark */
/** @typedef {import('./word-tables.js').Assets} Assets */

import { isLang } from '#lib/oulipo/engine.js';
import { DAYS_OWN, HARD_KINDS, RULETA, SLICES, drawSlice, isDayNumber, isKind, isLetter, isParam, judgeSecret, kindOf, letterAllowed, letterIn, masked, medalOf, phraseWords, ruletaSecret, saidPhrase } from '#lib/oulipo/ruleta-rules.js';
import { reservePhrase } from '#lib/oulipo/ruleta-reserves.js';
import { unknownWords } from '#lib/words.js';
import { getToday } from './day.js';
import { overAddressLimit } from './guest.js';
import { DuelError } from './oulipo-duel.js';
import { oneWrites } from './once.js';
import { writePhrase } from './ruleta-gulliver.js';
import { wordTableFor } from './word-tables.js';

export const ruletaDay = getToday;

/**
 * A column's JSON, as it was kept.
 * @template T
 * @param {unknown} raw
 * @param {T} fallback
 * @returns {T}
 */
const read = (raw, fallback) => {
    try {
        return /** @type {T} */ (JSON.parse(String(raw))) ?? fallback;
    } catch {
        return fallback;
    }
};

// ── The phrases of the day ────────────────────────────────────────────

/**
 * The phrase of a round's number of the day in a language, or null when it
 * is not written.
 * @param {Db} db
 * @param {string} day
 * @param {string} locale
 * @param {number} [no] The day's own by 1, and another by its number.
 * @returns {Promise<Row | null>}
 */
export const readRuletaDay = (db, day, locale, no = DAYS_OWN) => db.prepare('SELECT * FROM ruleta_days WHERE ruleta_date = ? AND locale = ? AND no = ?').bind(day, locale, no).first();

/**
 * Read the phrase of a round's number of the day, or have Gulliver write it
 * once. Whoever asks first writes it and anyone who arrives meanwhile waits
 * for that writing instead of ordering another (once.js); the unique index
 * would settle a collision all the same. A letter left out or a single vowel
 * takes the model that thinks a minute and may be asked three times, so the
 * wait for it is long. For the day's own phrase, when the quick model has
 * written nothing, the model that thinks is asked once before the reserve.
 * What none of his phrases may be, the reserve is — never a phrase the day
 * has already used in the language, while the reserve has another. A room's
 * phrase (ruleta-room.js) is written here too, under its own number of
 * ROOM_POOL, when a round needs one; it is asked of the quick model only.
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {string} day
 * @param {Lang} locale
 * @param {number} [no] The day's own by 1, another by its number, a room's by its own.
 * @param {Assets} [assets] The Worker's own assets, for the language's table of words.
 * @returns {Promise<Row>}
 */
export async function ensureRuletaDay(db, ai, day, locale, no = DAYS_OWN, assets = undefined) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    // The day's own by 1, a replay by its number, or a room's by its own (ROOM_POOL); anything else is the day's own.
    const number = isDayNumber(no) ? Number(no) : DAYS_OWN;
    const existing = await readRuletaDay(db, day, locale, number);
    if (existing) return existing;
    if (!ai) throw new DuelError(503, 'no_engine');

    const secret = ruletaSecret(day, locale, number);
    return oneWrites(db, `ruleta:${day}:${locale}:${number}`, {
        isDone: () => readRuletaDay(db, day, locale, number),
        ...(HARD_KINDS.includes(secret.kind) || number === DAYS_OWN ? { patienceMs: 200000 } : {}),
        write: async () => {
            const table = await wordTableFor(locale, assets);
            const unknownOf = table ? (/** @type {string} */ text) => unknownWords(table, text) : null;
            const written = await writePhrase(ai, locale, secret, unknownOf, number === DAYS_OWN);
            // What is kept: Gulliver's phrase under the secret drawn, or one of the reserve under the secret it was written for.
            // What the day has already used in the language is not given again while the reserve has another.
            const used = ((await db.prepare('SELECT phrase FROM ruleta_days WHERE ruleta_date = ? AND locale = ?').bind(day, locale).all()).results ?? []).map((one) => String(/** @type {Row} */ (one).phrase));
            const kept = written
                ? { kind: secret.kind, param: secret.param, phrase: written.phrase, model: written.model, reserved: 0 }
                : { ...reservePhrase(locale, secret.kind, `${day}:${number}`, used), model: '', reserved: 1 };
            if (!kept || !phraseWords(kept.phrase).length) throw new DuelError(503, 'day_failed');

            const id = crypto.randomUUID();
            try {
                await db
                    .prepare('INSERT INTO ruleta_days (id, locale, ruleta_date, no, kind, param, phrase, model, reserved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                    .bind(id, locale, day, number, kept.kind, kept.param, kept.phrase, kept.model, kept.reserved)
                    .run();
            } catch (error) {
                // Another writing got there first: the row that won is the day's phrase.
                const winner = await readRuletaDay(db, day, locale, number);
                if (winner) return winner;
                throw error;
            }
            const created = await readRuletaDay(db, day, locale, number);
            if (!created) throw new DuelError(500, 'server_error');
            return created;
        }
    });
}

// ── Rounds ────────────────────────────────────────────────────────────

/**
 * A player's round as a page may have it. While the round is open, the phrase
 * comes with its letters hidden and nothing tells the secret; once it is over,
 * phrase and whole with its secret once it is over. `gave` is the slice the
 * wheel gave with this very answer and took back at once, when it was the one
 * that loses the turn; '' in any other answer.
 * @param {Row} row
 * @param {string} [gave]
 * @returns {RuletaRoundView}
 */
function roundView(row, gave = '') {
    const asked = read(row.asked, /** @type {{ letter: string, found: boolean }[]} */ ([])).map((one) => ({ letter: String(one.letter), found: Boolean(one.found) }));
    const over = Number(row.over) === 1;
    const said = Number(row.phrase_said) === 1;
    const turns = Number(row.turns);
    return {
        id: String(row.id),
        date: String(row.ruleta_date),
        locale: /** @type {Lang} */ (row.locale),
        replay: Number(row.replay ?? DAYS_OWN),
        words: over || said ? phraseWords(row.phrase) : masked(row.phrase, asked.map((one) => one.letter)),
        asked,
        trail: read(row.trail, /** @type {Mark[]} */ ([])),
        turns,
        left: Math.max(0, RULETA.turns - turns),
        slice: String(row.slice ?? ''),
        gave,
        // The hint names the kind of the secret, and only once the wheel has given it.
        hint: Number(row.hints) > 0 ? kindOf(String(row.kind)).hint : '',
        phraseSaid: said,
        over,
        won: Number(row.won) === 1,
        medal: /** @type {0 | 1 | 2 | 3} */ (Number(row.medal)),
        how: /** @type {'' | 'rule' | 'phrase'} */ (row.how ?? ''),
        secret: over ? { kind: String(row.kind), param: String(row.param ?? ''), phrase: String(row.phrase) } : null,
        endedLeft: Number(row.ended_left ?? 0)
    };
}

/**
 * A player's round of the day by its number, or null when they have none.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @param {number} replay
 * @returns {Promise<Row | null>}
 */
export const readRoundRow = (db, userId, day, locale, replay) =>
    db.prepare('SELECT * FROM ruleta_rounds WHERE user_id = ? AND ruleta_date = ? AND locale = ? AND replay = ?').bind(userId, day, locale, replay).first();

/**
 * A player's rounds of the day in `locale`: the day's first, then those
 * played again in their order.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<RuletaRoundView[]>}
 */
export async function readRuletaRounds(db, userId, day, locale) {
    const res = await db.prepare('SELECT * FROM ruleta_rounds WHERE user_id = ? AND ruleta_date = ? AND locale = ?').bind(userId, day, locale).all();
    return (res.results ?? []).sort((a, b) => Number(a.replay) - Number(b.replay)).map((row) => roundView(row));
}

/**
 * Compact status for the front-page card: the medal the player's day's round
 * earned, once it is over.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<{ medal: 0 | 1 | 2 | 3 } | null>}
 */
export async function ruletaStatus(db, userId, day, locale) {
    const row = await db.prepare('SELECT over, medal FROM ruleta_rounds WHERE user_id = ? AND ruleta_date = ? AND locale = ? AND replay = ?').bind(userId, day, locale, DAYS_OWN).first();
    if (!row || Number(row.over) !== 1) return null;
    return { medal: /** @type {0 | 1 | 2 | 3} */ (Number(row.medal)) };
}

/**
 * The round to act on: the player's by its number, and open.
 * @param {Db} db
 * @param {{ userId: string, locale: string, day: string, replay: unknown }} round
 * @param {boolean} [afterSlice] The wheel has given a slice and it is to be played.
 * @returns {Promise<Row>}
 */
async function openRound(db, { userId, locale, day, replay }, afterSlice = false) {
    const no = Number(replay) || DAYS_OWN;
    const row = await readRoundRow(db, userId, day, locale, no);
    if (!row) throw new DuelError(409, 'no_round');
    if (Number(row.over) === 1) throw new DuelError(409, 'round_over');
    if (afterSlice ? !row.slice : Boolean(row.slice)) throw new DuelError(409, afterSlice ? 'no_slice' : 'slice_pending');
    return row;
}

/**
 * Open a round for a player on the day's phrase of its number: the day's own,
 * or another told by its number. Asked for twice, the round is the same.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, replay: number, dayRow: Row, anonymousIpHash?: string | null }} round
 * @returns {Promise<RuletaRoundView>}
 */
export async function openRuletaRound(db, { userId, locale, day, replay, dayRow, anonymousIpHash = null }) {
    const existing = await readRoundRow(db, userId, day, locale, replay);
    if (existing) return roundView(existing);
    // A guest's address may keep so many rounds a day; only what is stored counts, for a refusal costs nothing.
    if (replay === DAYS_OWN && anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, RULETA.anonDailyIpLimit))) {
        throw new DuelError(429, 'ruleta_limit');
    }

    const id = crypto.randomUUID();
    try {
        await db
            .prepare('INSERT INTO ruleta_rounds (id, user_id, locale, ruleta_date, replay, day_id, kind, param, phrase) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .bind(id, userId, locale, day, replay, String(dayRow.id), String(dayRow.kind), String(dayRow.param ?? ''), String(dayRow.phrase))
            .run();
    } catch (error) {
        // Two openings at once: the one that got there first is the round.
        const mine = await readRoundRow(db, userId, day, locale, replay);
        if (mine) return roundView(mine);
        throw error;
    }
    const saved = await readRoundRow(db, userId, day, locale, replay);
    if (!saved) throw new DuelError(500, 'server_error');
    return roundView(saved);
}

/**
 * May a player play another round today, after the day's? The number of the
 * next round in the day; nothing is written until the round is. A round
 * played again that is still open is given again, never another beside it.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, anonymousIpHash?: string | null }} input
 * @returns {Promise<{ replay: number }>}
 */
export async function prepareRuletaReplay(db, { userId, locale, day, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    // Another round comes after the day's is over.
    const own = await readRoundRow(db, userId, day, locale, DAYS_OWN);
    if (!own || Number(own.over) !== 1) throw new DuelError(409, 'first_round_first');
    const mine = await readRuletaRounds(db, userId, day, locale);
    const open = mine.find((one) => one.replay > DAYS_OWN && !one.over);
    if (open) return { replay: open.replay };
    const replay = Math.max(DAYS_OWN, ...mine.map((one) => one.replay)) + 1;
    if (replay > RULETA.replaysPerDay + 1) throw new DuelError(429, 'again_limit');
    // A player's day is nine rounds; an address's is far more, for players behind one address are many.
    if (anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, RULETA.replaysPerAddress))) {
        throw new DuelError(429, 'again_limit');
    }
    return { replay };
}

/**
 * Write a round as it stands after a turn. A round ends only where it is
 * said to: a naming ends it, or the giving up of the last chance; a letter or
 * the hint that spends the last turn leaves it open for that chance.
 * @param {Db} db
 * @param {Row} row
 * @param {{ asked?: { letter: string, found: boolean }[], trail?: Mark[], hints?: number, turns: number, refunded?: number, slice?: string, gave?: string, phrase_said?: number, over?: number, won?: number, medal?: number, how?: string, ended_left?: number }} stood
 * @returns {Promise<RuletaRoundView>}
 */
async function keepTurn(db, row, stood) {
    const turns = stood.turns;
    const said = Number(stood.phrase_said ?? row.phrase_said) === 1;
    const over = stood.over ?? 0;
    const won = stood.won ?? (over === 1 && said ? 1 : 0);
    const how = stood.how ?? (over === 1 && said ? 'phrase' : '');
    const medal = stood.medal ?? (over === 1 && said ? 1 : 0);
    // Written only over the turn as it was read: two asks on one turn that arrive together keep one, and the other is told the round changed under it.
    const kept = await db
        .prepare(
            'UPDATE ruleta_rounds SET asked = ?, trail = ?, hints = ?, slice = ?, turns = ?, refunded = ?, phrase_said = ?, over = ?, won = ?, medal = ?, how = ?, ended_left = ?, finished_at = ? WHERE id = ? AND over = 0 AND turns = ? AND slice = ?'
        )
        .bind(
            JSON.stringify(stood.asked ?? read(row.asked, [])),
            JSON.stringify(stood.trail ?? read(row.trail, [])),
            stood.hints ?? Number(row.hints),
            stood.slice ?? '',
            turns,
            stood.refunded ?? Number(row.refunded),
            Number(stood.phrase_said ?? row.phrase_said),
            over,
            won,
            medal,
            how,
            stood.ended_left ?? (over === 1 ? Math.max(0, RULETA.turns - turns) : 0),
            over === 1 ? new Date().toISOString() : null,
            String(row.id),
            Number(row.turns),
            String(row.slice ?? '')
        )
        .run();
    if (Number(kept?.meta?.changes) !== 1) throw new DuelError(409, 'turn_conflict');
    const saved = await db.prepare('SELECT * FROM ruleta_rounds WHERE id = ?').bind(String(row.id)).first();
    if (!saved) throw new DuelError(500, 'server_error');
    return roundView(saved, stood.gave ?? '');
}

/**
 * Spin the wheel for a round's next turn: a slice is given and waits to be
 * played. Drawn among the slices that may be given now, each as likely as
 * another (ruleta-rules.js: drawSlice): never one whose every letter was asked
 * for already, nor the hint once it was taken, nor one with no letter of the
 * phrase left to find. The slice that loses the turn is taken back as it is
 * given: nothing waits to be played, the turn is spent here, and the view says
 * which slice it was (`gave`). With the turns spent there is the last chance,
 * and the wheel is done. No model is asked. `wheel` is a variable of the Worker's
 * own for the walks (drawSlice); '' is the game.
 * @param {Db} db
 * @param {{ userId: string, locale: string, day: string, replay: unknown }} round
 * @param {string} [wheel]
 * @returns {Promise<RuletaRoundView>}
 */
export async function spinRuleta(db, round, wheel = '') {
    const row = await openRound(db, round);
    if (Number(row.phrase_said) === 1) throw new DuelError(409, 'only_name');
    if (Number(row.turns) >= RULETA.turns) throw new DuelError(409, 'no_turns_left');
    const asked = read(row.asked, /** @type {{ letter: string, found: boolean }[]} */ ([])).map((one) => String(one.letter));
    const locale = /** @type {Lang} */ (round.locale);
    const hinted = Number(row.hints) > 0;
    const drawn = drawSlice(crypto.getRandomValues(new Uint8Array(1))[0], asked, locale, row.phrase, hinted, wheel);
    if (drawn === 'lose') {
        // The wheel takes the turn itself: nothing waits to be played. The turn is spent here, and the view says which slice it was.
        const trail = read(row.trail, /** @type {Mark[]} */ ([]));
        trail.push({ type: 'lose' });
        return keepTurn(db, row, { trail, turns: Number(row.turns) + 1, slice: '', gave: 'lose' });
    }
    return keepTurn(db, row, { turns: Number(row.turns), slice: drawn });
}

/**
 * Play the slice the wheel gave: a letter asked for under its restriction,
 * every place of it in the phrase coming to light — or, under the slice that
 * gives a hint, the hint and no letter. The turn is spent, unless the slice
 * was double or nothing and the letter is in the phrase. The last turn spent
 * here leaves the round open for the last chance: the letter or the hint
 * came, and there is a naming to make of it. No model is asked.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, replay: unknown, letter: unknown }} round
 * @returns {Promise<RuletaRoundView>}
 */
export async function askRuleta(db, { letter, ...round }) {
    const row = await openRound(db, round, true);
    const asked = read(row.asked, /** @type {{ letter: string, found: boolean }[]} */ ([]));
    const trail = read(row.trail, /** @type {Mark[]} */ ([]));
    const slice = String(row.slice);
    let turns = Number(row.turns);
    let hints = Number(row.hints);
    let refunded = Number(row.refunded);
    if (slice === 'hint') {
        hints++;
        trail.push({ type: 'hint' });
        turns++;
    } else {
        const one = String(letter ?? '').toLowerCase();
        if (!letterAllowed(slice, one, round.locale)) throw new DuelError(400, isLetter(one) ? 'letter_not_allowed' : 'bad_letter');
        if (asked.some((it) => String(it.letter) === one)) throw new DuelError(400, 'letter_again');
        const found = letterIn(row.phrase, one);
        asked.push({ letter: one, found });
        const free = slice === 'double' && found;
        if (free) refunded++;
        else turns++;
        trail.push({ type: 'letter', letter: one, found, refunded: free });
    }
    return keepTurn(db, row, { asked, trail, hints, turns, refunded, slice: '' });
}

/**
 * Name the phrase or the secret, each for a turn. The phrase said, the round
 * goes on while it has turns — the secret may still be named — and is at
 * least the bronze. The secret named ends the round with its medal; another
 * secret of the lists the phrase keeps as well is a lesser truth, and counts
 * for nothing. A wrong naming spends the turn, and on the last turn ends the
 * round. The last chance — the turns spent on a letter or on the hint — is
 * one naming more, for no turn: it ends the round either way, with the
 * silver for the secret named and the bronze for the phrase said. No model
 * is asked.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, replay: unknown, phrase?: unknown, kind?: unknown, param?: unknown }} round
 * @returns {Promise<{ round: RuletaRoundView, verdict: 'right' | 'weaker' | 'wrong' }>}
 */
export async function guessRuleta(db, { phrase, kind, param, ...round }) {
    const row = await openRound(db, round);
    const trail = read(row.trail, /** @type {Mark[]} */ ([]));
    const said = Number(row.phrase_said) === 1;
    let turns = Number(row.turns);
    // The last chance stands while the turns are spent and the round is open: one naming more, for no turn.
    const last = turns >= RULETA.turns;
    const ofLast = last ? { last: true } : {};

    if (typeof phrase === 'string') {
        if (phraseWords(phrase).length === 0) throw new DuelError(400, 'bad_guess');
        if (saidPhrase(phrase) !== saidPhrase(row.phrase)) {
            trail.push({ type: 'guess', right: false, phrase: true, ...ofLast });
            // A wrong saying spends the turn, and on the last turn — or the last chance — ends the round.
            return { round: await keepTurn(db, row, { trail, turns: last ? turns : turns + 1, over: last || turns + 1 >= RULETA.turns ? 1 : 0 }), verdict: 'wrong' };
        }
        if (said) throw new DuelError(409, 'already_said');
        trail.push({ type: 'guess', right: true, phrase: true, ...ofLast });
        if (!last) turns++;
        // Said, and the round goes on while there are turns: the bronze is had, and the secret may still be named. Said with the last turn, or on the last chance, it is the end.
        return {
            round: await keepTurn(db, row, { trail, turns, phrase_said: 1, medal: 1, how: 'phrase', won: turns >= RULETA.turns ? 1 : 0, over: turns >= RULETA.turns ? 1 : 0 }),
            verdict: 'right'
        };
    }

    const one = String(kind ?? '');
    if (!isKind(one) || !isParam(one, String(param ?? ''), round.locale)) throw new DuelError(400, 'bad_guess');
    const verdict = judgeSecret(phraseWords(row.phrase), { kind: String(row.kind), param: String(row.param ?? '') }, round.locale, one, String(param).toLowerCase());
    // What was named stays on the trail, so the page may set it aside as tried.
    trail.push({ type: 'guess', right: verdict === 'right', weaker: verdict === 'weaker', kind: one, param: String(param).toLowerCase(), ...ofLast });
    // The last chance is one naming: the silver for the secret, and the end of the round either way.
    if (last) {
        if (verdict === 'right') return { round: await keepTurn(db, row, { trail, turns, over: 1, won: 1, medal: medalOf('rule', 0), how: 'rule', ended_left: 0 }), verdict };
        return { round: await keepTurn(db, row, { trail, turns, over: 1 }), verdict };
    }
    turns++;
    if (verdict === 'right') {
        const left = Math.max(0, RULETA.turns - turns);
        return { round: await keepTurn(db, row, { trail, turns, over: 1, won: 1, medal: medalOf('rule', left), how: 'rule', ended_left: left }), verdict };
    }
    return { round: await keepTurn(db, row, { trail, turns, over: turns >= RULETA.turns ? 1 : 0 }), verdict };
}

/**
 * End a round by the player's hand. While it has turns, only a round whose
 * phrase was said may be ended — said, the round goes on so that the secret
 * may still be named, and this is the way to stop there with the bronze.
 * With the turns spent there is the last chance, and it may be given up: the
 * round is over and the secret is told, with nothing won unless the phrase
 * was said. No model is asked.
 * @param {Db} db
 * @param {{ userId: string, locale: string, day: string, replay: unknown }} round
 * @returns {Promise<RuletaRoundView>}
 */
export async function finishRuletaRound(db, round) {
    const row = await openRound(db, round);
    const said = Number(row.phrase_said) === 1;
    const turns = Number(row.turns);
    if (!said && turns < RULETA.turns) throw new DuelError(409, 'phrase_first');
    return keepTurn(db, row, { turns, over: 1, won: said ? 1 : 0, medal: said ? 1 : 0, how: said ? 'phrase' : '', ended_left: Math.max(0, RULETA.turns - turns) });
}

/**
 * Today's board for `locale`, honoring `user.show_in_scoreboard`, from the
 * day's rounds alone. Guests (`anon:*`) have no row in `"user"` and stay off
 * the board until sign-in. The medal first, then the turns to spare; those
 * who came out alike share a place, and no time divides them.
 * @param {Db} db
 * @param {Lang} locale
 * @param {string} day
 * @param {{ userId?: string | null }} [opts]
 * @returns {Promise<RuletaBoardRow[]>}
 */
export async function getRuletaBoard(db, locale, day, { userId = null } = {}) {
    const res = await db
        .prepare(
            'SELECT r.user_id, u.username, u.name, r.medal, r.ended_left, r.how FROM ruleta_rounds r ' +
                'JOIN "user" u ON u.id = r.user_id ' +
                'WHERE r.ruleta_date = ? AND r.locale = ? AND r.replay = ? AND r.over = ? AND u.show_in_scoreboard = 1'
        )
        .bind(day, locale, DAYS_OWN, 1)
        .all();
    /** @type {(Omit<RuletaBoardRow, 'place'> & { place: number })[]} */
    const rows = (res.results ?? []).map((row) => ({
        id: String(row.user_id),
        mine: Boolean(userId && String(row.user_id) === userId),
        name: String(row.name || row.username || 'writer'),
        medal: Number(row.medal),
        left: Number(row.ended_left),
        how: /** @type {'' | 'rule' | 'phrase'} */ (row.how ?? ''),
        place: 0
    }));
    rows.sort((a, b) => b.medal - a.medal || b.left - a.left || a.name.localeCompare(b.name, locale));
    rows.forEach((row, i) => {
        const before = rows[i - 1];
        row.place = i === 0 || row.medal < before.medal || row.left < before.left ? i + 1 : before.place;
    });
    // As many as the board holds — and never one of a tie without the rest of it.
    const kept = rows.slice(0, RULETA.boardSize);
    const edge = kept[kept.length - 1];
    if (edge) {
        for (const row of rows.slice(RULETA.boardSize)) {
            if (row.medal !== edge.medal || row.left !== edge.left) break;
            kept.push(row);
        }
    }
    return kept;
}

/**
 * Move the rounds a guest played onto their account once they sign up or
 * sign in on the same browser. A round the account already has — the same
 * day, language and number — stays the account's, and the guest's goes.
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousRuleta(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    // What the account holds already, read before anything moves: a round moved a moment ago is not the account's own.
    const { results: mine } = await db.prepare('SELECT DISTINCT ruleta_date, locale, replay FROM ruleta_rounds WHERE user_id = ?').bind(memberUserId).all();
    const held = new Set((mine ?? []).map((row) => `${row.ruleta_date}|${row.locale}|${Number(row.replay ?? DAYS_OWN)}`));
    const res = await db.prepare('SELECT id, ruleta_date, locale, replay FROM ruleta_rounds WHERE user_id = ?').bind(guestUserId).all();
    let claimed = 0;
    for (const row of res.results ?? []) {
        const date = String(row.ruleta_date);
        const language = String(row.locale);
        const replay = Number(row.replay ?? DAYS_OWN);
        if (held.has(`${date}|${language}|${replay}`)) {
            await db.prepare('DELETE FROM ruleta_rounds WHERE user_id = ? AND ruleta_date = ? AND locale = ? AND replay = ?').bind(guestUserId, date, language, replay).run();
            continue;
        }
        const updated = await db.prepare('UPDATE ruleta_rounds SET user_id = ? WHERE id = ? AND user_id = ?').bind(memberUserId, String(row.id), guestUserId).run();
        if (updated.meta?.changes === 1) claimed++;
    }
    return claimed;
}
