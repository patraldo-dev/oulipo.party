// The day's cleaning (src/lib/server/prune.js): what the warming of each day
// throws away — clocks two days over; the day's counters, and a guest's solo
// play nobody brought to an account, thirty days over — and what it never
// touches: a member's play, and the rooms with their history.
// node --test tests/prune.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CATEGORIES, dailyLetter, replayLetter } from '../src/lib/oulipo/basta-rules.js';
import { analyze } from '../src/lib/oulipo/engine.js';
import { shownOrder } from '../src/lib/oulipo/miroir-rules.js';
import { pickFiveWords } from '../src/lib/oulipo/smuggle-rules.js';
import { dailyLetters, findSlips } from '../src/lib/oulipo/vanish-rules.js';
import { prepareBastaReplay, submitBasta, submitBastaReplay } from '../src/lib/server/basta.js';
import { openClock } from '../src/lib/server/clock.js';
import { lockDuel, prepareDuel } from '../src/lib/server/oulipo-duel.js';
import { PRUNE, countStale, prune } from '../src/lib/server/prune.js';
import { readPurse } from '../src/lib/server/purse.js';
import { createRoom, joinRoom, lockSneak, prepareSneak } from '../src/lib/server/sneak.js';
import { prepareReplay, submitReplay, submitSmuggle } from '../src/lib/server/smuggle.js';
import { prepareMiroirReplay, submitMiroir, submitMiroirReplay } from '../src/lib/server/miroir.js';
import { prepareSnowballReplay, submitSnowball, submitSnowballReplay } from '../src/lib/server/snowball.js';
import { prepareVanishReplay, submitVanish, submitVanishReplay } from '../src/lib/server/vanish.js';
import { SCENES, SqliteD1, addPrompt, addUser, fakeAi } from './helpers.js';

// Two days a month apart, and the moment the cleaning runs: the afternoon after the later one.
const OLD = '2026-11-20';
const LATE = '2026-12-20';
const NOW = Date.parse('2026-12-21T12:00:00Z');
const DAY_MS = 86_400_000;
const GUEST = 'anon:11111111-1111-4111-8111-111111111111';
/** A snowball of five lines in ● Words: one word, then one more each line. */
const BALL = 'snow\nsnow ball\nsnow ball rolls\nsnow ball rolls down\nsnow ball rolls down hill';
const LATE_GUEST = 'anon:22222222-2222-4222-8222-222222222222';
/** A pool of Miroir for ● Six words: ten lines in six words each. */
const POOL = [
    'The kettle hums its little tune',
    'Rain taps softly on the skylight',
    'The cat claims the warm chair',
    'A train sighs somewhere far off',
    'The bread is still warm inside',
    'The moon rides over the rooftops',
    'Fog slowly erases the far shore',
    'The river keeps its own pace',
    'Someone upstairs is playing a violin',
    'The lamp outlasts another long storm'
];

// ── What the models answer, and what the players write ──────────────────

const PROMPT = 'You find an old map in a drawer, and one street on it is missing.';
/** Gulliver's hidden piece: enough to deal a hand of five. */
const PIECE =
    'The lighthouse keeper poured lukewarm coffee into a chipped enamel mug and watched the fog swallow the harbor. ' +
    'Somewhere beneath the water, a sunken trawler held its rusted secrets, and the buoy moaned against the kelp. ' +
    'She opened a weathered logbook, its pages soft with salt, and read about a winter storm that shattered the lantern glass. ' +
    'A curlew wandered across the shingle, probing the wrack for crabs, indifferent to her melancholy.';
/** A piece of the right length that holds the five words dealt to a player. @param {string[]} words */
const pieceFor = (words) =>
    (
        `We waited by the rain-slicked dock while the clerk stacked mugs behind the warm counter. ` +
        `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
        `near the quiet ticket window, where tickets had sold out. Someone folded a damp newspaper beside ` +
        `${words[2]} and tapped a brass compass on the bench, speaking of ${words[3]} before the ferry bell ` +
        `echoed across ${words[4]} and the dark water.`
    ).trim();
/** Gulliver's blind guess for a piece: his picks, then his remark. */
const blind = () => fakeAi([JSON.stringify({ guesses: ['nowhere', 'nothing', 'nobody', 'none', 'nope'] }), 'A note of his.']);
/** The day's Smuggle page in English, written straight to the table. @param {ReturnType<typeof SqliteD1>} db @param {string} day */
const addSmuggleDay = (db, day) =>
    db
        .prepare('INSERT OR IGNORE INTO smuggle_days (id, locale, smuggle_date, prompt_text, gulliver_piece, words, model) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(`day-en-${day}`, 'en', day, PROMPT, PIECE, JSON.stringify(pickFiveWords(PIECE, PROMPT, 'en')), 'test')
        .run();
/** Short words of the sea; enough of them lack any one letter to make a piece without it. */
const SEA = 'a an and at as by calm dawn dusk fog gull hut in mast mist net of old on our pier rope sand salt sea ship shell tide to upon wave we wet wind'.split(' ');
/** A piece of `count` words without the letter, as Vanish asks. @param {string} letter @param {number} [count] */
const without = (letter, count = 45) => {
    const fit = SEA.filter((word) => findSlips(word, letter).count === 0);
    return Array.from({ length: count }, (_, i) => fit[i % fit.length]).join(' ') + '.';
};
/** A sheet of `count` answers that all stand, as Gulliver's verdicts come. @param {number} count */
const allStand = (count) => JSON.stringify({ v: Array.from({ length: count }, () => ({ ok: true })) });
/** Gulliver's sheet for `letter`: a word a category, all beginning with it. @param {string} letter */
const sheetWords = (letter) => Object.fromEntries(CATEGORIES.map(({ id }, i) => [id, `${letter}${['ame', 'imal', 'ruit', 'lace', 'hing'][i]}`]));
/** The day's row of Basta for `(day, en, Clásico)`. @param {ReturnType<typeof SqliteD1>} db @param {string} day */
const addBastaDay = async (db, day) => {
    const letter = dailyLetter(day, 'en', 'classico');
    await db
        .prepare('INSERT OR IGNORE INTO basta_days (id, locale, basta_date, letter, answers, model, variant) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(`day-en-classico-${day}`, 'en', day, letter, JSON.stringify(sheetWords(letter)), 'test', 'classico')
        .run();
    return letter;
};

/** The day's pool of Miroir for `(day, en, ● Six words)`, written straight to the table. @param {ReturnType<typeof SqliteD1>} db @param {string} day */
const addMiroirPool = (db, day) =>
    db
        .prepare('INSERT OR IGNORE INTO miroir_pools (id, locale, miroir_date, mirror, terms, subject, lines, shown, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(
            `pool-en-count-${day}`,
            'en',
            day,
            'count',
            JSON.stringify({ first: 'Today', forbidden: 'e' }),
            'the kitchen at night',
            JSON.stringify(POOL),
            JSON.stringify(shownOrder(day, 'en', 'count')),
            'test'
        )
        .run();

// ── What a day leaves behind ────────────────────────────────────────────

/** `player` plays every solo game on `day`. @param {ReturnType<typeof SqliteD1>} db @param {string} player @param {string} day */
async function played(db, player, day) {
    await addSmuggleDay(db, day);
    const words = JSON.parse(db.rows('SELECT words FROM smuggle_days WHERE smuggle_date = ? AND locale = ?', day, 'en')[0].words);
    await submitSmuggle(db, blind(), { userId: player, locale: 'en', day, story: pieceFor(words) });
    // A page played again: another opening line and piece of the fixture's, read blind as the day's was.
    const again = await prepareReplay(db, fakeAi([PROMPT, PIECE]), { userId: player, locale: 'en', day });
    await submitReplay(db, blind(), { userId: player, locale: 'en', day, replay: again.replay, story: pieceFor(again.words) });
    await submitVanish(db, { userId: player, locale: 'en', day, step: 1, story: without(dailyLetters(day, 'en')[0]) });
    await submitVanish(db, { userId: player, locale: 'en', day, step: 2, story: without(dailyLetters(day, 'en')[1]) });
    await submitVanish(db, { userId: player, locale: 'en', day, step: 3, story: without('E') });
    // A pass played again: the consonant and the vowel after the day's, E again; its first step.
    const opened = await prepareVanishReplay(db, { userId: player, locale: 'en', day });
    await submitVanishReplay(db, { userId: player, locale: 'en', day, pass: opened.pass, step: 1, story: without(opened.letters[0]) });
    // Snowball: the day's ball in ● Words, and one rolled again after it.
    await submitSnowball(db, { userId: player, locale: 'en', day, form: 'words', story: BALL });
    const rolled = await prepareSnowballReplay(db, { userId: player, locale: 'en', day, form: 'words' });
    await submitSnowballReplay(db, { userId: player, locale: 'en', day, form: 'words', replay: rolled.replay, story: BALL });
    // Miroir: the day's poem of ● Six words, and one made again after it.
    await addMiroirPool(db, day);
    await submitMiroir(db, { userId: player, locale: 'en', day, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
    const mirror = await prepareMiroirReplay(db, { userId: player, locale: 'en', day, mirror: 'count' });
    await submitMiroirReplay(db, { userId: player, locale: 'en', day, mirror: 'count', replay: mirror.replay, order: [9, 8, 7, 6, 5, 4] });
    const letter = await addBastaDay(db, day);
    await submitBasta(db, fakeAi([allStand(5)]), { userId: player, locale: 'en', day, answers: { name: `${letter}aría`, animal: `${letter}ono`, fruit: `${letter}angos`, place: `${letter}esa`, thing: 'Zebra' }, seconds: 20 });
    // A round of Basta played again: another letter and a sheet of Gulliver's for it, kept apart from the day's round.
    const other = replayLetter(day, 'en', `${player}:2`, [letter]);
    const another = await prepareBastaReplay(db, fakeAi([JSON.stringify(sheetWords(other))]), { userId: player, locale: 'en', day });
    await submitBastaReplay(db, fakeAi([]), { userId: player, locale: 'en', day, replay: another.replay, answers: {} });
    await prepareDuel(db, fakeAi(['Write about a door left open on the last night of winter, and what walks in.', SCENES.en.draft]), player, 'en', day);
    await lockDuel(db, fakeAi(), { userId: player, locale: 'en', day, story: SCENES.en.story, ropes: analyze(SCENES.en.story, 'en').types.map((type) => type.key) });
    await readPurse(db, player);
}

/** A room of Sneakle `host` opened on `day`, its first round locked by the two. @param {ReturnType<typeof SqliteD1>} db @returns {Promise<string>} */
async function sneakRoom(db, host, other, day) {
    await addSmuggleDay(db, day);
    const { code } = await createRoom(db, { userId: host, locale: 'en', day });
    await joinRoom(db, { userId: other, code, day });
    for (const id of [host, other]) {
        const { words } = await prepareSneak(db, fakeAi(), { userId: id, code, day });
        await lockSneak(db, { userId: id, code, day, story: pieceFor(words) });
    }
    return code;
}

/** How many rows a question finds. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
const n = (db, sql, ...args) => Number(db.rows(sql, ...args)[0]?.n ?? 0);

/** A month of play: a member and a guest on the old day, another guest on the later one; the old guest's Sneakle room; day counters and clocks, old and late. @returns {Promise<{ db: ReturnType<typeof SqliteD1>, oldMisses: number }>} */
async function aMonth() {
    const db = new SqliteD1();
    addUser(db, 'ana', { name: 'Ana' });
    await addPrompt(db, OLD, 'en', PROMPT);
    await addPrompt(db, LATE, 'en', PROMPT);
    await played(db, 'ana', OLD);
    await played(db, GUEST, OLD);
    await played(db, LATE_GUEST, LATE);
    await sneakRoom(db, GUEST, 'ana', OLD);
    // A wager of the old guest's, on the round they locked; and purses that were last touched on the day each played.
    const round = db.rows('SELECT id FROM oulipo_duel_rounds WHERE user_id = ? ORDER BY rowid DESC LIMIT 1', GUEST)[0];
    db.db.prepare("INSERT INTO duel_wagers (id, round_id, user_id, locale, duel_date, word_key, word_form, side, stake, odds) VALUES ('wager-of-the-old-day', ?, ?, 'en', ?, 'x', 'x', 'uses', 5, 2)").run(round.id, GUEST, OLD);
    db.db.prepare("UPDATE duel_purse SET updated_at = '2026-11-20 10:00:00' WHERE user_id IN (?, 'ana')").run(GUEST);
    // Day counters, of each kind: one old, one late.
    await db.prepare("INSERT INTO smuggle_guest_limits (ip_hash, limit_date, hits) VALUES ('old', ?, 2), ('late', ?, 1)").bind(OLD, LATE).run();
    await db.prepare("INSERT INTO vanish_guest_limits (ip_hash, limit_date, hits) VALUES ('old', ?, 2), ('late', ?, 1)").bind(OLD, LATE).run();
    await db.prepare("INSERT INTO siege_join_misses (user_id, miss_date, misses) VALUES ('counter', ?, 2), ('counter', ?, 1)").bind(OLD, LATE).run();
    // Clocks: one three days over, one a day old.
    await openClock(db, { userId: GUEST, game: 'smuggle', roundKey: `${OLD}:en`, minutes: 2, now: NOW - 3 * DAY_MS });
    await openClock(db, { userId: LATE_GUEST, game: 'vanish', roundKey: 'a-recent-clock', minutes: 3, now: NOW - DAY_MS });
    // Asking after a room one is not in counts a wrong code, on that day: the room above left its own rows of the old day.
    return { db, oldMisses: n(db, 'SELECT COUNT(*) AS n FROM siege_join_misses WHERE miss_date = ?', OLD) };
}

describe('the day’s cleaning', () => {
    it('keeps clocks two days past their end, and counters and a guest’s unclaimed play thirty days past their day', () => {
        assert.deepEqual({ ...PRUNE }, { clockDays: 2, guestDays: 30 });
    });

    it('counts what would go, table by table, and touches nothing', async () => {
        const { db, oldMisses } = await aMonth();
        const before = db.rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((row) => [
            row.name,
            n(db, `SELECT COUNT(*) AS n FROM "${row.name}"`)
        ]);
        const ledger = n(db, 'SELECT COUNT(*) AS n FROM duel_ledger WHERE user_id = ?', GUEST);
        const stale = await countStale(db, NOW);
        assert.equal(stale.clocks, 1);
        assert.equal(stale.counters, 3 + oldMisses, 'the old counters of each kind, whoever’s it was, and the old pools of Miroir');
        assert.equal(stale.guests, 15 + ledger, 'the old guest’s Smuggle, its page played again, Vanish’s three steps and its pass played again, Basta and its round played again, Snowball and its ball rolled again, Miroir and its poem made again, Duel round, wager, purse — and ledger');
        assert.deepEqual(
            { ...stale.tables },
            {
                writing_clocks: 1,
                smuggle_guest_limits: 1,
                vanish_guest_limits: 1,
                siege_join_misses: oldMisses,
                smuggle_entries: 1,
                smuggle_replays: 1,
                vanish_entries: 3,
                vanish_replays: 1,
                basta_entries: 1,
                basta_replays: 1,
                snowball_entries: 2,
                miroir_entries: 2,
                miroir_pools: 1,
                ruleta_days: 0,
                ruleta_rounds: 0,
                customs_rounds: 0,
                duel_ledger: ledger,
                duel_wagers: 1,
                oulipo_duel_rounds: 1,
                duel_purse: 1
            }
        );
        assert.equal(stale.tables.sneak_entries, undefined, 'a room is never swept');
        assert.deepEqual(
            db.rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((row) => [row.name, n(db, `SELECT COUNT(*) AS n FROM "${row.name}"`)]),
            before,
            'nothing was touched'
        );
    });

    it('throws away exactly that: the old guest’s solo play, the old counters, the old clock — and nothing of a member’s, of the later guest’s, or of any room', async () => {
        const { db, oldMisses } = await aMonth();
        const ledger = n(db, 'SELECT COUNT(*) AS n FROM duel_ledger WHERE user_id = ?', GUEST);
        const swept = await prune(db, NOW);
        assert.equal(swept.clocks, 1);
        assert.equal(swept.counters, 3 + oldMisses);
        assert.equal(swept.guests, 15 + ledger);
        assert.equal(swept.tables.duel_ledger, ledger);

        // The old guest's solo play is gone; the member's and the later guest's stay.
        for (const table of ['smuggle_entries', 'smuggle_replays', 'vanish_entries', 'vanish_replays', 'basta_entries', 'basta_replays', 'snowball_entries', 'miroir_entries', 'duel_ledger', 'oulipo_duel_rounds', 'duel_purse']) {
            assert.equal(n(db, `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, GUEST), 0, `${table}: the old guest's row is gone`);
            assert.ok(n(db, `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, 'ana') > 0, `${table}: the member's play stays`);
            assert.ok(n(db, `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, LATE_GUEST) > 0, `${table}: the later guest's play stays`);
        }
        // The old guest's wager went with the rest; a member's purse, old too, stays.
        assert.equal(n(db, 'SELECT COUNT(*) AS n FROM duel_wagers'), 0);
        assert.equal(n(db, 'SELECT COUNT(*) AS n FROM duel_purse WHERE user_id = ?', 'ana'), 1);
        // The room the old guest opened is whole.
        assert.ok(n(db, 'SELECT COUNT(*) AS n FROM sneak_entries WHERE user_id = ?', GUEST) > 0, 'the room’s pieces stay');
        assert.ok(n(db, 'SELECT COUNT(*) AS n FROM sneak_members WHERE user_id = ?', GUEST) > 0, 'and its members');
        // The day's counters: the late ones stay.
        assert.deepEqual(db.rows('SELECT limit_date FROM smuggle_guest_limits ORDER BY limit_date').map((row) => row.limit_date), [LATE]);
        assert.deepEqual(db.rows('SELECT miss_date FROM siege_join_misses ORDER BY miss_date').map((row) => row.miss_date), [LATE], 'the old day’s wrong codes went, with the member’s among them: a counter is nobody’s play');
        // The clock a day old stays.
        assert.equal(n(db, 'SELECT COUNT(*) AS n FROM writing_clocks'), 1);
        // A second cleaning finds nothing more.
        assert.deepEqual({ ...(await prune(db, NOW)).tables }, Object.fromEntries(Object.keys(swept.tables).map((name) => [name, 0])));
    });

    it('counts the thirty days on Mexico City’s calendar: a day is stale only once thirty whole days have passed it there', async () => {
        const { db, oldMisses } = await aMonth();
        // Four in the morning UTC is still the evening before in Mexico City: only twenty-nine days have passed the old day there.
        const evening = Date.parse('2026-12-21T04:00:00Z');
        const stale = await countStale(db, evening);
        assert.equal(stale.counters, 0);
        assert.deepEqual(
            { ...stale.tables },
            { ...stale.tables, smuggle_entries: 0, smuggle_replays: 0, vanish_entries: 0, vanish_replays: 0, basta_entries: 0, basta_replays: 0, snowball_entries: 0, miroir_entries: 0, miroir_pools: 0, duel_ledger: 0, duel_wagers: 0, oulipo_duel_rounds: 0 },
            'no play of the old day goes yet'
        );
        // A purse has no day of its own: it is as old as the moment it was last touched, and that was more than thirty days before.
        assert.equal(stale.guests, 1);
        assert.equal(stale.tables.duel_purse, 1);
        assert.equal(stale.clocks, 1, 'and the clock three days over has gone stale by then; the day-old one has not');
    });

    it('goes on past a table it cannot ask: that one is left for another day, and the others are swept', async () => {
        const { db, oldMisses } = await aMonth();
        db.db.prepare('DROP TABLE vanish_guest_limits').run();
        const said = [];
        const warn = console.warn;
        console.warn = (/** @type {unknown[]} */ ...parts) => said.push(parts.join(' '));
        try {
            const swept = await prune(db, NOW);
            assert.equal(swept.tables.vanish_guest_limits, 0);
            assert.equal(swept.counters, 2 + oldMisses, 'the counters that could be asked went, and the old pools of Miroir');
            assert.ok(swept.guests > 0);
            assert.equal((await countStale(db, NOW)).tables.smuggle_entries, 0);
        } finally {
            console.warn = warn;
        }
        assert.equal(said.length, 2);
        assert.match(said[0], /vanish_guest_limits was not swept/);
    });
});
