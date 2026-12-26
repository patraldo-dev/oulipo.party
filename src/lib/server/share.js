// src/lib/server/share.js
// A result — or, for a signed-in member, a piece — of today, shared to the
// site's Discord channel (discord.js).
//
// The page that asks sends a game's name, whether it is a result or a piece,
// and what tells which round — never a word of the card. The server reads the
// player's own round of today from D1 and builds the card itself. Result cards
// are open to everyone and carry no prose or words of the day; piece cards are
// for signed-in members only and carry the member's own cleaned prose, still
// never naming the secret words, other players' pieces or scores, or room codes.
//
// Each result and each piece is posted at most once, however many times its
// page is reloaded; an address may give a few cards in a day; the channel is
// given a bounded number in a day. When Discord does not take a card, none of
// that is spent.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').ShareCard} ShareCard */
/** A line of the site in the player's language, its holes filled. @typedef {(key: string, values?: Record<string, string | number>) => string} Say */

import { isLang } from '#lib/oulipo/engine.js';
import { VARIANTS, fullSheet } from '#lib/oulipo/basta-rules.js';
import { clockReadout } from '#lib/oulipo/clock-rules.js';
import { MIRRORS } from '#lib/oulipo/miroir-rules.js';
import { DAYS_OWN, trailGlyphs } from '#lib/oulipo/ruleta-rules.js';
import { FORMS, SNOWBALL } from '#lib/oulipo/snowball-rules.js';
import { SMUGGLE } from '#lib/oulipo/smuggle-rules.js';
import { VANISH } from '#lib/oulipo/vanish-rules.js';
import { readBastaEntry } from './basta.js';
import { readRoom } from './basta-room.js';
import { cleanName, cleanProse, postCard, SHARE } from './discord.js';
import { getToday } from './day.js';
import { DuelError, readDayDuel, readLatestLocked } from './oulipo-duel.js';
import { guestLabel, overAddressLimit } from './guest.js';
import { GAMES, memberRoom } from './rooms.js';
import { readSneak } from './sneak.js';
import { isPlayersRoom, readSiege, readSiegeStory } from './siege.js';
import { readSmuggleEntry } from './smuggle.js';
import { readMiroirEntries } from './miroir.js';
import { readRuletaRounds } from './ruleta.js';
import { readCustomsRound } from './customs.js';
import { readSnowballEntries } from './snowball.js';
import { readVanishEntries } from './vanish.js';

/** The games with a result to share, as a page names them: `sneak`, `siege` and `basta-room` are rooms. */
export const SHARED_GAMES = Object.freeze(['smuggle', 'vanish', 'duel', 'basta', 'sneak', 'siege', 'basta-room', 'snowball', 'miroir', 'ruleta', 'customs']);
/** The prose games whose pieces a signed-in member may post (Basta has category words, not prose). */
export const PIECE_GAMES = Object.freeze(['smuggle', 'vanish', 'duel', 'sneak', 'siege']);
/** What a button may ask to share: the score alone, or the member's piece. */
export const SHARE_KINDS = Object.freeze(['result', 'piece']);

/**
 * Each game: the stripe of its card, in the game's colour; the page its
 * title leads to; and the picture of that page the site keeps for links
 * (static/og/).
 */
const GAME = Object.freeze({
    smuggle: { stripe: 0xb5e0d5, page: '/smuggle', picture: 'smuggle' },
    vanish: { stripe: 0xf7da21, page: '/vanish', picture: 'vanish' },
    duel: { stripe: 0x9ec2ff, page: '/duel', picture: 'duel' },
    basta: { stripe: 0xb0661a, page: '/basta', picture: 'basta' },
    'basta-room': { stripe: 0xb0661a, page: '/basta', picture: 'basta' },
    sneak: { stripe: 0xcbb2e8, page: '/sneakle', picture: 'sneakle' },
    siege: { stripe: 0xf0a198, page: '/siege', picture: 'siege' },
    snowball: { stripe: 0xf2b5cf, page: '/snowball', picture: 'snowball' },
    miroir: { stripe: 0xa9c8e0, page: '/miroir', picture: 'miroir' },
    ruleta: { stripe: 0xc9e5b0, page: '/ruleta', picture: 'ruleta' },
    customs: { stripe: 0xf2d2a9, page: '/customs', picture: 'customs' }
});

/** What one game makes of a result or piece before it is a card. @typedef {{ key: string, title: string, lines: string[], fields: { name: string, value: string }[], withFriends?: true, noImage?: true, gap?: '\n' | '\n\n' }} Made */
/** @typedef {{ userId: string, day: string, locale: Lang, variant: string, code: string, step: number, say: Say }} Read */

/** A number with its sign, the way the games show one. @param {number} n */
const signed = (n) => (n > 0 ? `+${n}` : String(n));
/** An opening line or header in italics, cleaned so Discord renders nothing but plain italics. @param {string} text @param {boolean} [ellipsis] */
const lead = (text, ellipsis = false) => {
    const trimmed = String(text ?? '').trim();
    const cleaned = cleanProse(ellipsis ? trimmed.replace(/\.\s*$/, '') : trimmed);
    return cleaned ? `_${cleaned}${ellipsis ? '…' : ''}_` : '';
};

/**
 * A room's card, or null for a player who is not in the room the code names
 * (and for a code that names no room): reading a room counts a look against
 * whoever is not in it, so that is asked first and never for them.
 * @template T
 * @param {() => Promise<T>} make
 * @returns {Promise<T | null>}
 */
async function inRoom(make) {
    try {
        return await make();
    } catch (error) {
        if (error instanceof DuelError) return null;
        throw error;
    }
}

/** A small line of a card: a number under its name, signed or plain as the page shows it. @param {Say} say @param {string} label @param {number} n @param {boolean} [withSign] */
const field = (say, label, n, withSign = true) => ({ name: say(label), value: withSign ? signed(n) : String(n) });

/**
 * The line a card gives a round that was written under the clock — «With
 * the clock: 2 min · 1:43» — and nothing for a round that was not.
 * @param {Say} say
 * @param {{ timedMinutes?: number | null, clockSeconds?: number | null } | null | undefined} marks
 * @param {string} [key] The line to say: the clock's own, or a reading's
 * @returns {string}
 */
const clockLine = (say, marks, key = 'clock.line') =>
    marks?.timedMinutes == null ? '' : say(key, { n: marks.timedMinutes, time: clockReadout(marks.clockSeconds ?? 0) });

/**
 * The member's exchanges of the day that were written under the clock, in
 * the order they were locked and only those the day counts: which exchange,
 * how long it was given, and how much of it went by.
 * @param {Db} db @param {string} userId @param {string} day @param {number} counted
 * @returns {Promise<{ exchange: number, timedMinutes: number, clockSeconds: number }[]>}
 */
async function duelClocks(db, userId, day, counted) {
    const { results } = await db
        .prepare(
            "SELECT timed_minutes, clock_seconds FROM oulipo_duel_rounds WHERE user_id = ? AND duel_date = ? AND status = 'locked' AND duel_no = 1 ORDER BY locked_at ASC, rowid ASC"
        )
        .bind(userId, day)
        .all();
    /** @type {{ exchange: number, timedMinutes: number, clockSeconds: number }[]} */
    const clocks = [];
    (results ?? []).slice(0, counted).forEach((row, i) => {
        if (row.timed_minutes != null) clocks.push({ exchange: i + 1, timedMinutes: Number(row.timed_minutes), clockSeconds: Number(row.clock_seconds ?? 0) });
    });
    return clocks;
}

/** Smuggle: how many of the five got past Gulliver, and how long the piece was. Never which. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function smuggleCard(db, { userId, day, locale, say }) {
    const entry = await readSmuggleEntry(db, userId, day, locale);
    if (!entry) return null;
    return {
        key: `${day}:${locale}`,
        title: say('smuggle.title'),
        lines: [say('smuggle.share_score', { n: entry.smuggled, total: SMUGGLE.wordCount }), say('duel.words', { n: entry.wordCount }), clockLine(say, entry)].filter(Boolean),
        fields: []
    };
}

/** Vanish: the steps cleared today and the words they took. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function vanishCard(db, { userId, day, locale, say }) {
    // Only the steps cleared are a result: one the clock ran out on is not.
    const entries = (await readVanishEntries(db, userId, day, locale)).filter((one) => one.cleared);
    if (entries.length === 0) return null;
    const words = entries.reduce((sum, one) => sum + one.wordCount, 0);
    const all = entries.length >= VANISH.steps;
    return {
        key: `${day}:${locale}`,
        title: say('hub.vanish_title'),
        lines: [
            ...(all ? [say('vanish.all_cleared_title', { n: entries.length, total: VANISH.steps })] : []),
            say('vanish.share_score', { n: entries.length, total: VANISH.steps, words }),
            // The time each cleared step took, for the steps written under the clock.
            ...entries
                .filter((one) => one.timedMinutes != null)
                .map((one) => say('clock.card_step', { step: one.step, n: one.timedMinutes ?? 0, time: clockReadout(one.clockSeconds ?? 0) }))
        ],
        fields: []
    };
}

/** Duel: how the day's duel stands — the first, never one played again — as its own share line tells it. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function duelCard(db, { userId, day, say }) {
    const duel = await readDayDuel(db, userId, day);
    if (duel.rounds === 0) return null;
    const won = duel.decided && duel.winner === 'you';
    const lost = duel.decided && duel.winner === 'him';
    return {
        key: day,
        title: say('duel.title'),
        lines: [
            say(won ? 'duel.verdict_you' : lost ? 'duel.verdict_him' : 'hub.duel_ongoing', { mine: duel.mine, his: duel.his }),
            // The time each exchange took, for the exchanges written under the clock.
            ...(await duelClocks(db, userId, day, duel.rounds)).map((one) => say('clock.card_exchange', { no: one.exchange, n: one.timedMinutes, time: clockReadout(one.clockSeconds) }))
        ],
        fields: []
    };
}

/** Basta: the letter of the sheet and its points, in the variant played. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function bastaCard(db, { userId, day, locale, variant, say }) {
    const one = VARIANTS.find((it) => it.id === variant) ?? VARIANTS[0];
    if (!one?.path) return null;
    const entry = await readBastaEntry(db, userId, day, locale, one.id);
    if (!entry) return null;
    const name = say('hub.basta_title');
    return {
        key: `${day}:${locale}:${one.id}`,
        title: one.id === VARIANTS[0].id ? name : `${name} · ${say(one.name)}`,
        lines: [say('basta.share_score', { letter: entry.letter, score: entry.score, total: fullSheet(one) })],
        fields: []
    };
}

/** Snowball: the day's balls in the forms played, each with its medals and how far it rolled — never one rolled again. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function snowballCard(db, { userId, day, locale, say }) {
    const days = await readSnowballEntries(db, userId, day, locale);
    if (days.length === 0) return null;
    const medals = days.reduce((sum, one) => sum + one.medals, 0);
    return {
        key: `${day}:${locale}`,
        title: say('hub.snowball_title'),
        lines: [
            say('snowball.share_score', { n: medals, total: SNOWBALL.medals.length * FORMS.length }),
            ...days.map((one) => {
                const form = FORMS.find((it) => it.id === one.form);
                const marks = '●'.repeat(one.medals) + '○'.repeat(Math.max(0, SNOWBALL.medals.length - one.medals));
                return [say('snowball.card_form', { form: say(form?.name ?? 'snowball.form_words'), marks, n: one.reached }), clockLine(say, one)].filter(Boolean).join(' · ');
            })
        ],
        fields: []
    };
}

/** Miroir: the day's poems in the mirrors played, each with the order of its six lines and which of the two poems was kept — never a line of the pool, and never one made again. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function miroirCard(db, { userId, day, locale, say }) {
    const days = await readMiroirEntries(db, userId, day, locale);
    if (days.length === 0) return null;
    return {
        key: `${day}:${locale}`,
        title: say('hub.miroir_title'),
        lines: days.map((one) => {
            const at = MIRRORS.findIndex((it) => it.id === one.mirror);
            const mirror = MIRRORS[at] ?? MIRRORS[0];
            const kept = one.choice === 'mine' || one.choice === 'gulliver' ? ` · ${say(one.choice === 'mine' ? 'miroir.share_mine' : 'miroir.share_gulliver')}` : '';
            return say('miroir.card_mirror', { mirror: say(mirror.name), pips: '●'.repeat(Math.max(0, at) + 1), order: one.order.join('·'), kept });
        }),
        fields: []
    };
}

/** Ruleta: the day's round — its medal, and the trail of its turns a glyph a turn — never a letter of the phrase and never the secret, and never a round played again. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function ruletaCard(db, { userId, day, locale, say }) {
    const own = (await readRuletaRounds(db, userId, day, locale)).find((one) => one.replay === DAYS_OWN && one.over);
    if (!own) return null;
    return {
        key: `${day}:${locale}`,
        title: say('hub.ruleta_title'),
        lines: [
            say(own.medal >= 3 ? 'ruleta.share_gold' : own.medal === 2 ? 'ruleta.share_silver' : own.medal === 1 ? 'ruleta.share_bronze' : 'ruleta.share_none', { n: own.turns, left: own.endedLeft }),
            trailGlyphs(own.trail)
        ],
        fields: []
    };
}

/** The Aduana: the day's inspection — how many of the five changed words were found, with the hints taken, and the five squares, which name nothing of the text. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function customsCard(db, { userId, day, locale, say }) {
    const own = (await readCustomsRound(db, userId, day, locale)).round;
    if (!own) return null;
    const lines = [say(own.hints === 1 ? 'customs.share_found_hint' : own.hints ? 'customs.share_found_hints' : 'customs.share_found', { n: own.count, hints: own.hints })];
    lines.push(own.squares);
    return {
        key: `${day}:${locale}`,
        title: say('hub.customs_title'),
        lines,
        fields: []
    };
}

/** Sneakle: the sharer's own line of the room's latest round, and their place. Nobody else's. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function sneakCard(db, { userId, day, code, say }) {
    await memberRoom(db, userId, code, GAMES.sneak);
    const view = (await readSneak(db, userId, code, day))?.view;
    const result = view?.status === 'resolved' ? view.result : null;
    const mine = result?.mine ?? null;
    if (!view || !result || !mine || view.roundDate !== day) return null;
    const rank = result.table.find((row) => row.mine)?.rank ?? 0;
    return {
        key: view.roundId,
        title: `${say('hub.sneak_title')} · ${say('sneak.round', { no: view.roundNo })}`,
        lines: [
            say('sneak.resolved', { n: result.players }),
            say('sneak.your_place', { rank, total: result.players }),
            clockLine(say, mine),
            clockLine(say, { timedMinutes: mine.readTimedMinutes, clockSeconds: mine.readClockSeconds }, 'clock.read_line'),
            mine.bonus ? say('sneak.bonus_line', { n: mine.bonus }) : ''
        ].filter(Boolean),
        fields: [field(say, 'duel.score', mine.score), field(say, 'sneak.result_smuggled', mine.smuggled), field(say, 'sneak.result_caught', mine.caught)],
        withFriends: true
    };
}

/** Siege: the sharer's own numbers of today's round in the room, and their place. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function siegeCard(db, { userId, day, code, say }) {
    if (!(await isPlayersRoom(db, userId, code))) return null;
    const view = (await readSiege(db, userId, code, day))?.view;
    const result = view?.status === 'resolved' ? view.result : null;
    const mine = result?.mine ?? null;
    if (!view || !result || !mine) return null;
    const rank = result.table.find((row) => row.mine)?.rank ?? 0;
    return {
        key: `${view.code}:${day}`,
        title: say('hub.siege_title'),
        lines: [say('siege.resolved', { union: result.unionSize }), say('siege.your_place', { rank, total: result.players }), clockLine(say, mine)].filter(Boolean),
        fields: [field(say, 'duel.score', mine.score), field(say, 'duel.hits', mine.hits, false), field(say, 'duel.misses', mine.misses, false), field(say, 'siege.bonus', mine.bonus)],
        withFriends: true
    };
}

/** Basta in a room: the sharer's own points of the round just scored, and their place. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function bastaRoomCard(db, { userId, day, code, say }) {
    await memberRoom(db, userId, code, GAMES.basta);
    const view = (await readRoom(db, userId, code, day))?.view;
    const round = view?.status === 'scored' ? view.round : null;
    const table = round?.table ?? null;
    const mine = round?.mine ?? null;
    if (!round || !table || !mine || round.day !== day) return null;
    const one = VARIANTS.find((it) => it.id === round.variant) ?? null;
    const place = table.standings.findIndex((row) => row.mine) + 1;
    return {
        key: round.id,
        title: `${say('hub.basta_title')}${one ? ` · ${say(one.name)}` : ''} · ${say('sneak.round', { no: round.no })}`,
        lines: [
            say('basta.share_score', { letter: round.letter, score: mine.score, total: one ? fullSheet(one) : 0 }),
            say('siege.your_place', { rank: place, total: table.standings.length })
        ],
        fields: [],
        withFriends: true
    };
}

/** Smuggle piece: the opening line, the member's story, and their score — never which five words were dealt. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function smugglePiece(db, { userId, day, locale, say }) {
    const entry = await readSmuggleEntry(db, userId, day, locale);
    const story = entry ? cleanProse(entry.story) : '';
    if (!entry || !story) return null;
    const score = [say('smuggle.share_score', { n: entry.smuggled, total: SMUGGLE.wordCount }), say('duel.words', { n: entry.wordCount }), clockLine(say, entry)].filter(Boolean).join(' · ');
    return {
        key: `piece:${day}:${locale}`,
        title: say('smuggle.title'),
        lines: [lead(entry.prompt, true), story, score].filter(Boolean),
        fields: [],
        noImage: true,
        gap: '\n\n'
    };
}

/** Vanish piece: one cleared step of today, with its letter and word count. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function vanishPiece(db, { userId, day, locale, step, say }) {
    const entries = await readVanishEntries(db, userId, day, locale);
    if (entries.length === 0) return null;
    const entry = step >= 1 && step <= VANISH.steps ? entries.find((item) => item.step === step) : entries.at(-1);
    const story = entry ? cleanProse(entry.story) : '';
    if (!entry || !story) return null;
    const head = lead(
        say(entry.cleared ? 'vanish.share_piece_head' : 'vanish.share_missed_head', { step: entry.step, letter: entry.letter, words: entry.wordCount })
    );
    return {
        key: `piece:${day}:${locale}:${entry.step}`,
        title: say('hub.vanish_title'),
        lines: [head, story, clockLine(say, entry)].filter(Boolean),
        fields: [],
        noImage: true,
        gap: '\n\n'
    };
}

/** Duel piece: the member's latest locked exchange of today, never Gulliver's draft or the ropes. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function duelPiece(db, { userId, day, say }) {
    const locked = await readLatestLocked(db, userId, day);
    const story = locked ? cleanProse(locked.story) : '';
    if (!locked || !story) return null;
    // The piece carries the standing of its own duel; one played again says its number.
    const no = Number(locked.duel_no ?? 1);
    const duel = await readDayDuel(db, userId, day, no);
    if (duel.rounds === 0) return null;
    const draft = locked.draft_id
        ? await db.prepare('SELECT prompt_text FROM oulipo_duel_drafts WHERE id = ?').bind(String(locked.draft_id)).first()
        : null;
    const won = duel.decided && duel.winner === 'you';
    const lost = duel.decided && duel.winner === 'him';
    const said = say(won ? 'duel.verdict_you' : lost ? 'duel.verdict_him' : 'hub.duel_ongoing', { mine: duel.mine, his: duel.his });
    const standing = no === 1 ? said : say('duel.replay_card', { n: no, standing: said });
    return {
        key: `piece:${String(locked.id)}`,
        title: say('duel.title'),
        lines: [lead(String(draft?.prompt_text ?? '')), story, [standing, clockLine(say, { timedMinutes: locked.timed_minutes, clockSeconds: locked.clock_seconds })].filter(Boolean).join(' · ')].filter(Boolean),
        fields: [],
        noImage: true,
        gap: '\n\n'
    };
}

/** Sneakle piece: the member's own story of today's resolved round, and their own numbers. Never anyone else's. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function sneakPiece(db, { userId, day, code, say }) {
    await memberRoom(db, userId, code, GAMES.sneak);
    const view = (await readSneak(db, userId, code, day))?.view;
    const result = view?.status === 'resolved' ? view.result : null;
    const mine = result?.mine ?? null;
    if (!view || !result || !mine || view.roundDate !== day) return null;
    const raw = result.pieces.find((one) => one.userId === userId)?.story ?? '';
    const story = cleanProse(raw);
    if (!story) return null;
    const rank = result.table.find((row) => row.mine)?.rank ?? 0;
    return {
        key: `piece:${view.roundId}`,
        title: `${say('hub.sneak_title')} · ${say('sneak.round', { no: view.roundNo })}`,
        lines: [
            lead(view.prompt, true),
            story,
            say('sneak.your_place', { rank, total: result.players }),
            clockLine(say, mine),
            clockLine(say, { timedMinutes: mine.readTimedMinutes, clockSeconds: mine.readClockSeconds }, 'clock.read_line'),
            mine.bonus ? say('sneak.bonus_line', { n: mine.bonus }) : ''
        ].filter(Boolean),
        fields: [field(say, 'duel.score', mine.score), field(say, 'sneak.result_smuggled', mine.smuggled), field(say, 'sneak.result_caught', mine.caught)],
        withFriends: true,
        noImage: true,
        gap: '\n\n'
    };
}

/** Siege piece: the member's own story of today's resolved round, and their own numbers. Never ropes or other players. @param {Db} db @param {Read} one @returns {Promise<Made | null>} */
async function siegePiece(db, { userId, day, code, say }) {
    if (!(await isPlayersRoom(db, userId, code))) return null;
    const view = (await readSiege(db, userId, code, day))?.view;
    const result = view?.status === 'resolved' ? view.result : null;
    const mine = result?.mine ?? null;
    if (!view || !result || !mine) return null;
    const raw = await readSiegeStory(db, userId, code, day);
    const story = cleanProse(raw);
    if (!story) return null;
    const rank = result.table.find((row) => row.mine)?.rank ?? 0;
    return {
        key: `piece:${view.code}:${day}`,
        title: say('hub.siege_title'),
        lines: [lead(view.prompt), story, say('siege.your_place', { rank, total: result.players }), clockLine(say, mine)].filter(Boolean),
        fields: [field(say, 'duel.score', mine.score), field(say, 'duel.hits', mine.hits, false), field(say, 'duel.misses', mine.misses, false), field(say, 'siege.bonus', mine.bonus)],
        withFriends: true,
        noImage: true,
        gap: '\n\n'
    };
}

/** @typedef {Record<string, (db: Db, one: Read) => Promise<Made | null>>} Readers */
const READERS = /** @type {Readers} */ ({ smuggle: smuggleCard, vanish: vanishCard, duel: duelCard, basta: bastaCard, sneak: sneakCard, siege: siegeCard, 'basta-room': bastaRoomCard, snowball: snowballCard, miroir: miroirCard, ruleta: ruletaCard, customs: customsCard });
const PIECE_READERS = /** @type {Readers} */ ({ smuggle: smugglePiece, vanish: vanishPiece, duel: duelPiece, sneak: sneakPiece, siege: siegePiece });

/**
 * The card a player's own result (or, for a signed-in member, piece) of today
 * makes, or null when they have none finished to share.
 * @param {Db} db
 * @param {{ userId: string, name?: string, locale: string, game: string, kind?: 'result' | 'piece', variant?: string, code?: string, step?: number, origin: string, say: Say, day?: string }} input
 * @returns {Promise<ShareCard | null>}
 */
export async function resultCard(db, { userId, name = '', locale, game, kind = 'result', variant = '', code = '', step = 0, origin, say, day = getToday() }) {
    const one = /** @type {Record<string, { stripe: number, page: string, picture: string }>} */ (GAME)[game];
    const read = kind === 'piece' ? PIECE_READERS[game] : READERS[game];
    if (!one || !read || typeof say !== 'function') return null;
    const lang = /** @type {Lang} */ (isLang(locale) ? locale : 'en');
    const made = await inRoom(() => read(db, { userId, day, locale: lang, variant, code, step, say }));
    if (!made) return null;
    return {
        game: /** @type {ShareCard['game']} */ (game),
        day,
        locale: lang,
        roundKey: made.key,
        // A member goes by the name they chose, a guest by the label a room gives them; neither is anything typed here.
        author: cleanName(name) || guestLabel(userId, lang) || '',
        title: made.title,
        description: made.lines.join(made.gap ?? '\n'),
        fields: made.fields,
        color: one.stripe,
        url: `${origin}${one.page}`,
        image: made.noImage ? '' : `${origin}/og/${one.picture}-${lang}.png`,
        footer: say(made.withFriends ? 'share.card_with_friends' : 'share.card_play')
    };
}

/** Cards the channel has been given, or promised, on a day. @param {Db} db @param {string} day */
const cardsOfTheDay = async (db, day) =>
    Number((await db.prepare('SELECT COUNT(*) AS n FROM discord_shares WHERE day = ?').bind(day).first())?.n ?? 0);

/**
 * One player shares one result — or a signed-in member posts one piece: it is
 * set down as shared, the day's limits are kept, and the card is posted. When
 * Discord does not take it, nothing is spent and it may be asked for again.
 * @param {Db} db
 * @param {Parameters<typeof resultCard>[1] & { addressKey?: string | null, signedIn?: boolean }} input
 * @param {{ webhook: string, quiet?: { until: number }, fetch?: typeof globalThis.fetch, now?: number }} options
 * @returns {Promise<{ ok: true, card: ShareCard } | { ok: false, error: 'sign_in_required' | 'nothing' | 'shared' | 'limit' | 'busy' | 'unavailable', status: number }>}
 */
export async function shareResult(db, input, { webhook, quiet = { until: 0 }, fetch, now = Date.now() }) {
    if (input.kind === 'piece' && !input.signedIn) return { ok: false, error: 'sign_in_required', status: 401 };
    const card = await resultCard(db, input);
    if (!card) return { ok: false, error: 'nothing', status: 400 };
    const mine = () => db.prepare('SELECT 1 AS yes FROM discord_shares WHERE user_id = ? AND game = ? AND round_key = ?').bind(input.userId, card.game, card.roundKey).first();

    // Set down first that this result is being shared: whoever asks for it again finds it there.
    try {
        await db
            .prepare('INSERT INTO discord_shares (id, user_id, game, round_key, day, locale) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), input.userId, card.game, card.roundKey, card.day, card.locale)
            .run();
    } catch (error) {
        // Another ask got there first — a page that asked twice, or was reloaded — when the row is there; anything else is a real fault.
        if (await mine()) return { ok: false, error: 'shared', status: 409 };
        throw error;
    }
    const unsay = () => db.prepare('DELETE FROM discord_shares WHERE user_id = ? AND game = ? AND round_key = ?').bind(input.userId, card.game, card.roundKey).run();

    // The address's count is made where it stands, before anything is sent: asks that arrive
    // together send no more than the address may. A card that is not sent gives its count back.
    const counted = input.addressKey ? await overAddressLimit(db, input.addressKey, card.day, SHARE.perAddress) : false;
    const giveBack = () => (input.addressKey ? db.prepare('UPDATE smuggle_guest_limits SET hits = MAX(0, hits - 1) WHERE ip_hash = ? AND limit_date = ?').bind(input.addressKey, card.day).run() : Promise.resolve());
    if ((await cardsOfTheDay(db, card.day)) > SHARE.perDay || counted) {
        await unsay();
        await giveBack();
        return { ok: false, error: 'limit', status: 429 };
    }
    if (quiet.until > now) {
        await unsay();
        await giveBack();
        return { ok: false, error: 'unavailable', status: 503 };
    }

    const sent = await postCard(card, { webhook, fetch });
    if (!sent.ok) {
        await unsay();
        await giveBack();
        if (sent.gone) {
            quiet.until = now + SHARE.quietMs;
            console.error('[share] Discord would not take a card with this webhook: nothing more will be sent to it for ten minutes.');
        }
        return { ok: false, error: sent.gone ? 'unavailable' : 'busy', status: 503 };
    }
    return { ok: true, card };
}
