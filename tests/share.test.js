// "Share to Discord", end to end on SQLite: node --test tests/share.test.js
// The card each game makes of a player's own result of today, and what it
// may never carry — a piece, the day's words, another player's name, a room's
// code; a result posted once; the day's limits; how Discord's answers are
// taken; and the webhook address and the name a card may show.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import { analyze } from '../src/lib/oulipo/engine.js';
import { CATEGORIES, dailyLetter } from '../src/lib/oulipo/basta-rules.js';
import { pickFiveWords } from '../src/lib/oulipo/smuggle-rules.js';
import { dailyLetters, findSlips } from '../src/lib/oulipo/vanish-rules.js';
import { CLOCK, clockReadout } from '../src/lib/oulipo/clock-rules.js';
import { submitBasta } from '../src/lib/server/basta.js';
import { closeSheet, createRoom as openBastaRoom, joinRoom as joinBastaRoom, openRound, stateOf as bastaState } from '../src/lib/server/basta-room.js';
import { SHARE, cardMessage, cleanName, cleanProse, webhookAddress } from '../src/lib/server/discord.js';
import { openClock } from '../src/lib/server/clock.js';
import { getBoard, lockDuel, prepareDuel } from '../src/lib/server/oulipo-duel.js';
import { createRoom, getSneakBoard, guessSneak, joinRoom, lockSneak, openClock as lightSneakClock, prepareSneak, sneakReadClockKey, stateOf as sneakState } from '../src/lib/server/sneak.js';
import { PIECE_GAMES, SHARED_GAMES, resultCard, shareResult } from '../src/lib/server/share.js';
import { createRoom as openSiegeRoom, joinRoom as joinSiegeRoom, lockSiege, openClock as lightSiegeClock, prepareSiege, stateOf as siegeState } from '../src/lib/server/siege.js';
import { getSmuggleBoard, smuggleClockKey, submitSmuggle } from '../src/lib/server/smuggle.js';
import { getVanishBoard, submitVanish } from '../src/lib/server/vanish.js';
import { SCENES, SqliteD1, addPrompt, addUser, fakeAi } from './helpers.js';

// A day safely in the past: the cards are told the day, as the games are.
const DAY = '2026-11-20';
const TOMORROW = '2026-11-21';
const ORIGIN = 'https://oulipo.party';
const WEBHOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
const GUEST = 'anon:11111111-1111-4111-8111-111111111111';

// ── What the site says ──────────────────────────────────────────────────

const WORDS = Object.fromEntries(['en', 'es', 'fr'].map((code) => [code, JSON.parse(readFileSync(new URL(`../src/lib/i18n/locales/${code}.json`, import.meta.url), 'utf8'))]));
/** A line of the site in a language, its holes filled, as the server's own `say` says it. @param {string} locale */
const speaker =
    (locale) =>
    /** @param {string} key @param {Record<string, string | number>} [values] */
    (key, values = {}) =>
        Object.entries(values).reduce((out, [name, value]) => out.split(`{${name}}`).join(String(value)), WORDS[locale]?.[key] ?? WORDS.en[key] ?? key);

// ── What the models answer, and what the players write ──────────────────

const PROMPT = 'You find an old map in a drawer, and one street on it is missing.';
/** Gulliver's hidden piece: rich enough to deal hands of five different words. */
const PIECE =
    'The lighthouse keeper poured lukewarm coffee into a chipped enamel mug and watched the fog swallow the harbor. ' +
    'Somewhere beneath the water, a sunken trawler held its rusted secrets, and the buoy moaned against the kelp. ' +
    'She opened a weathered logbook, its pages soft with salt, and read about a winter storm that shattered the lantern glass. ' +
    'A curlew wandered across the shingle, probing the wrack for crabs, indifferent to her melancholy. ' +
    'When twilight deepened, she climbed the spiral staircase, lit the wick, and listened to the machinery hum. ' +
    'The beam swept across the headland, touching a derelict cottage, a tangle of blackthorn, a deserted cove. ' +
    'Below, the tide deposited amber seaweed, driftwood, a porcelain handle. She thought of the absent sailor, the unsent letter, the unspoken apology.';
/** Words in every piece below that Gulliver's piece never holds: safe to pick as bait. */
const BAIT = ['compass', 'ferry', 'bell'];

/** A piece of the right length that holds the five words dealt to a player. @param {string[]} words */
const pieceFor = (words) =>
    (
        `We waited by the rain-slicked dock while the clerk stacked mugs behind the warm counter. ` +
        `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
        `near the quiet ticket window, where tickets had sold out. Someone folded a damp newspaper beside ` +
        `${words[2]} and tapped a brass compass on the bench, speaking of ${words[3]} before the ferry bell ` +
        `echoed across ${words[4]} and the dark water.`
    ).trim();

/** The day's Smuggle page for a language, written straight to the table (once, for however many players). @param {ReturnType<typeof SqliteD1>} db @param {string} [locale] */
const addSmuggleDay = (db, locale = 'en') =>
    db
        .prepare('INSERT OR IGNORE INTO smuggle_days (id, locale, smuggle_date, prompt_text, gulliver_piece, words, model) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(`day-${locale}-${DAY}`, locale, DAY, PROMPT, PIECE, JSON.stringify(pickFiveWords(PIECE, PROMPT, locale)), 'test')
        .run();

/** A sheet of `count` answers that all stand, as Gulliver's verdicts come. @param {number} count */
const allStand = (count) => JSON.stringify({ v: Array.from({ length: count }, () => ({ ok: true })) });
/** Gulliver's sheet for `letter`: a word a category, all beginning with it. @param {string} letter */
const sheetWords = (letter) => Object.fromEntries(CATEGORIES.map(({ id }, i) => [id, `${letter}${['ame', 'imal', 'ruit', 'lace', 'hing'][i]}`]));
/** The day's row of Basta for `(DAY, en, variant)`, written as Gulliver's sheet would have it. @param {ReturnType<typeof SqliteD1>} db @param {string} variant */
const addBastaDay = (db, variant = 'classico') => {
    const letter = dailyLetter(DAY, 'en', variant);
    db.prepare('INSERT INTO basta_days (id, locale, basta_date, letter, answers, model, variant) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(`day-en-${variant}`, 'en', DAY, letter, JSON.stringify(sheetWords(letter)), 'test', variant)
        .run();
    return letter;
};

/** Short words of the sea; enough of them lack any one letter to make a piece without it. */
const SEA = 'a an and at as by calm dawn dusk fog gull hut in mast mist net of old on our pier rope sand salt sea ship shell tide to upon wave we wet wind'.split(' ');
/** A piece of `count` words without the letter, as Vanish asks. @param {string} letter @param {number} [count] */
const without = (letter, count = 45) => {
    const fit = SEA.filter((word) => findSlips(word, letter).count === 0);
    return Array.from({ length: count }, (_, i) => fit[i % fit.length]).join(' ') + '.';
};

// ── A room, played to its end ───────────────────────────────────────────

/** A room of Sneakle with two players, its round resolved. @returns {Promise<{ db: ReturnType<typeof SqliteD1>, code: string, hands: Record<string, string[]> }>} */
async function sneakRoom() {
    const db = new SqliteD1();
    for (const id of ['ana', 'bo']) addUser(db, id, { name: id.toUpperCase() });
    await addSmuggleDay(db);
    const { code } = await createRoom(db, { userId: 'ana', locale: 'en', day: DAY });
    await joinRoom(db, { userId: 'bo', code, day: DAY });
    /** @type {Record<string, string[]>} */
    const hands = {};
    for (const id of ['ana', 'bo']) {
        hands[id] = (await prepareSneak(db, fakeAi(), { userId: id, code, day: DAY })).words;
        await lockSneak(db, { userId: id, code, day: DAY, story: pieceFor(hands[id]) });
    }
    await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [hands.ana[0], hands.ana[2], ...BAIT] });
    await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [hands.bo[1], ...BAIT, 'bench'] });
    return { db, code, hands };
}

/** A room of Siege with two players, its round resolved. @returns {Promise<{ db: ReturnType<typeof SqliteD1>, code: string }>} */
async function siegeRoom() {
    const db = new SqliteD1();
    for (const id of ['ana', 'bo']) addUser(db, id, { name: id.toUpperCase() });
    addPrompt(db, DAY, 'en', PROMPT);
    const { code } = await openSiegeRoom(db, { userId: 'ana', locale: 'en', day: DAY });
    await joinSiegeRoom(db, { userId: 'bo', code, day: DAY });
    await prepareSiege(db, fakeAi([SCENES.en.draft]), { userId: 'ana', code, day: DAY });
    for (const id of ['ana', 'bo']) await lockSiege(db, fakeAi(), { userId: id, code, day: DAY, story: SCENES.en.story, ropes: SCENES.en.ropes });
    assert.equal((await siegeState(db, 'ana', code, DAY)).status, 'resolved');
    return { db, code };
}

/** The three sheets of a scene of Basta in a room. @param {string} letter */
const scene = (letter) => {
    const word = (tail) => `${letter}${tail}`;
    return [
        { name: word('na'), animal: word('rmadillo'), fruit: word('pple'), place: 'Zebra', thing: word('x') },
        { name: word('na'), animal: word('rmadillo'), fruit: word('melon'), place: word('frica'), thing: word('x') },
        { name: word('ilo'), animal: word('rmadillo'), fruit: word('ruit'), place: word('frica'), thing: '' }
    ];
};

/** A room of Basta with three players, its first round scored. @returns {Promise<{ db: ReturnType<typeof SqliteD1>, code: string }>} */
async function bastaRoom() {
    const db = new SqliteD1();
    const players = ['ana', 'bo', 'cleo'];
    for (const id of players) addUser(db, id, { name: id.toUpperCase() });
    const { code } = await openBastaRoom(db, { userId: 'ana', locale: 'en', day: DAY });
    for (const id of players.slice(1)) await joinBastaRoom(db, { userId: id, code, day: DAY });
    await openRound(db, fakeAi(), { userId: 'ana', code, variant: 'classico', day: DAY });
    const round = db.rows('SELECT r.* FROM basta_room_rounds r JOIN sneak_rooms rm ON rm.id = r.room_id WHERE rm.code = ?', code)[0];
    // The clock has just begun.
    const now = Date.now();
    db.db.prepare('UPDATE basta_room_rounds SET starts_at = ?, ends_at = ? WHERE id = ?').run(new Date(now - 1000).toISOString(), new Date(now + 59000).toISOString(), round.id);
    for (const [i, id] of players.entries()) await closeSheet(db, fakeAi(), { userId: id, code, roundId: round.id, answers: scene(String(round.letter))[i], seconds: 20, day: DAY });
    // The clock stopped a moment ago: the round is carried to its table.
    db.db.prepare('UPDATE basta_room_rounds SET starts_at = ?, ends_at = ? WHERE id = ?').run(new Date(now - 62000).toISOString(), new Date(now - 2000).toISOString(), round.id);
    // His sheet, the reading of it, and the three sheets, in the order they are asked for: Ana's thing Gulliver will not let stand, and Cleo's blank line is settled by code.
    const letter = String(round.letter);
    const notAThing = JSON.stringify({ v: [{ ok: true }, { ok: true }, { ok: true }, { ok: false, why: 'is not a thing' }] });
    const ai = fakeAi([JSON.stringify(sheetWords(letter)), allStand(5), notAThing, allStand(5), allStand(4)]);
    assert.equal((await bastaState(db, ai, { userId: 'ana', code, day: DAY })).status, 'scored');
    return { db, code };
}

// ── Discord, as a stand-in answers it ───────────────────────────────────

/**
 * A stand-in for Discord: it keeps what it is asked to post, and answers as
 * told — a status, a function of how many posts have come, or `0` for no
 * answer at all.
 * @param {number | ((posted: number) => number)} [answer]
 */
function discord(answer = 204) {
    /** @type {{ url: string, init: RequestInit }[]} */
    const posted = [];
    return {
        posted,
        /** @param {string | URL | Request} url @param {RequestInit} [init] */
        post: async (url, init) => {
            posted.push({ url: String(url), init: init ?? {} });
            const status = typeof answer === 'function' ? answer(posted.length) : answer;
            if (status === 0) throw new Error('no answer from Discord');
            return new Response(status === 200 ? JSON.stringify({ id: '1', embeds: [] }) : null, { status });
        }
    };
}

/** What the stand-in was asked to post, as Discord would read it. @param {ReturnType<typeof discord>} standIn @param {number} [at] */
const message = (standIn, at = 0) => JSON.parse(String(standIn.posted[at]?.init.body));

/** Ask to share, as the route asks: the game, the day and the address named. */
const share = (
    /** @type {ReturnType<typeof SqliteD1>} */ db,
    /** @type {Partial<Parameters<typeof shareResult>[1]>} */ input,
    /** @type {Partial<Parameters<typeof shareResult>[2]>} */ options = {}
) =>
    shareResult(
        db,
        { day: DAY, locale: 'en', origin: ORIGIN, say: speaker('en'), addressKey: 'address-of-ana', name: 'Ana', ...input },
        { webhook: WEBHOOK, quiet: { until: 0 }, ...options }
    );

/** Everything a message says, as one text: to look in it for what must not be there. @param {ReturnType<typeof discord>} standIn */
const said = (standIn) => JSON.stringify(message(standIn));

/** A smuggled round of `player` in `locale`, five words past Gulliver. @param {ReturnType<typeof SqliteD1>} db @param {string} [player] @param {string} [locale] */
async function smuggled(db, player = 'ana', locale = 'en') {
    await addSmuggleDay(db, locale);
    const words = JSON.parse(db.rows('SELECT words FROM smuggle_days WHERE smuggle_date = ? AND locale = ?', DAY, locale)[0].words);
    await submitSmuggle(db, fakeAi([JSON.stringify({ guesses: ['nowhere', 'nothing', 'nobody', 'none', 'nope'] }), 'A note of his.']), { userId: player, locale, day: DAY, story: pieceFor(words) });
    return { words, story: pieceFor(words) };
}

// ── The webhook and the name ────────────────────────────────────────────

describe('what a Worker may post with, and what a card may call a player', () => {
    it('takes the webhook address Discord gives, or one on the developer’s own machine, and nothing else', () => {
        assert.equal(webhookAddress(WEBHOOK), WEBHOOK);
        assert.equal(webhookAddress(`  ${WEBHOOK}  `), WEBHOOK, 'the air around it is nothing');
        assert.equal(webhookAddress('http://127.0.0.1:8799/api/webhooks/1/local'), 'http://127.0.0.1:8799/api/webhooks/1/local');
        assert.equal(webhookAddress('http://localhost:8799/hook'), 'http://localhost:8799/hook');
        for (const value of [undefined, null, '', '  ', 'https://example.com/webhook', 'https://discord.com/api/webhooks/123', 'https://discord.com/api/webhooks/123/token?x=1', 'http://discord.com/api/webhooks/123/token', 'https://discord.com.example.com/api/webhooks/1/x', 42, {}]) {
            assert.equal(webhookAddress(value), '', String(value));
        }
    });

    it('shows a name plain: nothing by which it could ping, link or style, and no more of it than a card has room for', () => {
        assert.equal(cleanName('Ana'), 'Ana');
        assert.equal(cleanName('Ana  López '), 'Ana López');
        assert.equal(cleanName('Ana\u200b López'), 'Ana López', 'a mark that cannot be seen goes');
        assert.equal(cleanName('@everyone'), 'everyone');
        assert.equal(cleanName('**Ada** _lovelace_'), 'Ada lovelace');
        assert.equal(cleanName('[a](https://evil.example) `x`'), 'ahttps://evil.example x', 'the marks go, and what they held stays as plain words');
        assert.equal(cleanName('x'.repeat(80)).length, 32);
        for (const value of [undefined, null, '', '   ', '@#*_~`']) assert.equal(cleanName(value), '', String(value));
    });
});

// ── The card of each game ───────────────────────────────────────────────

describe('the card of a result', () => {
    it('names the eleven games that have a result, and the route that shares it is the only one there', () => {
        assert.deepEqual([...SHARED_GAMES], ['smuggle', 'vanish', 'duel', 'basta', 'sneak', 'siege', 'basta-room', 'snowball', 'miroir', 'ruleta', 'customs']);
        assert.deepEqual(readdirSync(new URL('../src/routes/api/share', import.meta.url)), ['discord']);
    });

    it('makes nothing of a game that has no result, and says nothing for a game it does not know', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        for (const game of ['smuggle', 'vanish', 'duel', 'basta', 'sneak', 'siege', 'basta-room', 'snowball', 'miroir', 'ruleta', 'customs', 'chess', '']) {
            assert.equal(await resultCard(db, { userId: 'ana', locale: 'en', game, origin: ORIGIN, say: speaker('en'), day: DAY }), null, game || '(no game)');
        }
        assert.equal(await resultCard(db, { userId: 'ana', locale: 'en', game: 'smuggle', origin: ORIGIN, day: DAY }), null, 'nobody to say the lines');
    });

    it('Smuggle: how many got past Gulliver and how long the piece was — never which words, never the piece', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        const { words, story } = await smuggled(db);
        const card = await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'smuggle', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(card);
        assert.equal(card.author, 'Ana');
        assert.equal(card.title, 'Smuggle');
        assert.equal(card.description, `5/5 smuggled past Gulliver\n${story.split(' ').length} words`);
        assert.deepEqual(card.fields, []);
        assert.equal(card.color, 0xb5e0d5);
        assert.equal(card.url, `${ORIGIN}/smuggle`);
        assert.equal(card.image, `${ORIGIN}/og/smuggle-en.png`);
        assert.equal(card.footer, 'Play today on oulipo.party');
        const text = JSON.stringify(cardMessage(card));
        for (const word of words) assert.equal(text.includes(word), false, `the day’s word "${word}" is in the card`);
        assert.equal(text.includes(story.slice(0, 30)), false, 'the piece is in the card');
    });

    it('Vanish: the steps cleared today and their words', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        for (const [i, letter] of dailyLetters(DAY, 'en').entries()) {
            await submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: i + 1, story: without(letter) });
        }
        const card = await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'vanish', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(card);
        assert.equal(card.title, 'Vanish');
        assert.equal(card.description, '3 / 3 vanished today\n3/3 vanished · 135 words');
        assert.equal(card.url, `${ORIGIN}/vanish`);
        assert.equal(card.image, `${ORIGIN}/og/vanish-en.png`);
        assert.equal(card.color, 0xf7da21);
        const text = JSON.stringify(cardMessage(card));
        assert.equal(text.includes(without('E').slice(0, 20)), false, 'a piece is in the card');
    });

    it('Duel: how the day’s duel stands, in its own words', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        addPrompt(db, DAY, 'en', 'The prompt of the day');
        await prepareDuel(db, fakeAi(['Write about a door left open on the last night of winter, and what walks in.', SCENES.en.draft]), 'ana', 'en', DAY);
        assert.equal(await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'duel', origin: ORIGIN, say: speaker('en'), day: DAY }), null, 'nothing locked yet');
        const { story } = SCENES.en;
        await lockDuel(db, fakeAi(), { userId: 'ana', locale: 'en', day: DAY, story, ropes: analyze(story, 'en').types.map((type) => type.key) });
        const card = await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'duel', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(card);
        assert.equal(card.title, 'Duel');
        assert.match(card.description, /^Today’s duel: \d–\d so far$/);
        assert.equal(card.url, `${ORIGIN}/duel`);
        assert.equal(card.color, 0x9ec2ff);
        assert.equal(JSON.stringify(card).includes(story.slice(0, 30)), false, 'the piece is in the card');
    });

    it('Basta: the letter and the points, in the variant played', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        const letter = addBastaDay(db);
        const answers = { name: `${letter}aría`, animal: `${letter}ono`, fruit: `${letter}angos`, place: `${letter}esa`, thing: 'Zebra' };
        const entry = await submitBasta(db, fakeAi([allStand(5)]), { userId: 'ana', locale: 'en', day: DAY, answers, seconds: 23.6 });
        const card = await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'basta', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(card);
        assert.equal(card.title, 'Basta');
        assert.equal(card.description, `Letter ${letter} · ${entry.score}/50`);
        assert.equal(card.url, `${ORIGIN}/basta`);
        assert.equal(card.color, 0xb0661a);
        assert.equal(JSON.stringify(card).includes('Zebra'), false, 'an answer is in the card');
        // Another variant of the day: its own title, and nothing when it was not played.
        assert.equal(await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'basta', variant: 'relampago', origin: ORIGIN, say: speaker('en'), day: DAY }), null);
        assert.equal(await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'basta', variant: 'cadena', origin: ORIGIN, say: speaker('en'), day: DAY }), null, 'a variant nobody can play');
    });

    it('Sneakle: the sharer’s own line of the round and their place — not another player, not the code, not a dealt word', async () => {
        const { db, code, hands } = await sneakRoom();
        const card = await resultCard(db, { userId: 'ana', name: 'ANA', locale: 'en', game: 'sneak', code, origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(card);
        assert.equal(card.author, 'ANA');
        assert.equal(card.title, 'Sneakle · Round 1');
        assert.equal(card.description, 'Round resolved, 2 players.\nYour place in the room: 2 of 2.');
        assert.deepEqual(card.fields, [
            { name: 'Score', value: '0' },
            { name: 'Smuggled', value: '+3' },
            { name: 'Spotted', value: '-3' }
        ]);
        assert.equal(card.url, `${ORIGIN}/sneakle`);
        assert.equal(card.image, `${ORIGIN}/og/sneakle-en.png`);
        assert.equal(card.footer, 'Play with friends on oulipo.party');
        const text = JSON.stringify(cardMessage(card));
        assert.equal(text.includes('BO'), false, 'another player is named');
        assert.equal(text.includes(code), false, 'the code is in the card');
        for (const word of [...hands.ana, ...hands.bo]) assert.equal(text.includes(word), false, `a dealt word, "${word}", is in the card`);
    });

    it('Siege: the sharer’s own numbers and their place', async () => {
        const { db, code } = await siegeRoom();
        const card = await resultCard(db, { userId: 'ana', name: 'ANA', locale: 'en', game: 'siege', code, origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(card);
        assert.equal(card.title, 'Siege');
        assert.deepEqual(card.fields.map((one) => one.name), ['Score', 'Hits', 'Misses', 'Bonus']);
        // Hits and misses are counts (no + sign), matching SiegeResult.svelte; score and bonus keep their sign.
        assert.match(card.fields[1].value, /^\d+$/);
        assert.match(card.fields[2].value, /^\d+$/);
        assert.match(card.description, /Your place: [12] of 2\.$/);
        assert.equal(card.url, `${ORIGIN}/siege`);
        assert.equal(card.footer, 'Play with friends on oulipo.party');
        const text = JSON.stringify(cardMessage(card));
        assert.equal(text.includes('BO'), false, 'another player is named');
        assert.equal(text.includes(code), false, 'the code is in the card');
        for (const word of SCENES.en.ropes) assert.equal(text.includes(word), false, `a word sent, "${word}", is in the card`);
    });

    it('Basta in a room: the sharer’s own points of the round and their place', async () => {
        const { db, code } = await bastaRoom();
        const card = await resultCard(db, { userId: 'bo', name: 'BO', locale: 'en', game: 'basta-room', code, origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(card);
        // As the room shows a round: the variant always named, and the variant's name never translated.
        assert.equal(card.title, 'Basta · Clásico · Round 1');
        assert.match(card.description, /^Letter [A-Z] · 30\/50\nYour place: 2 of 4\.$/);
        assert.equal(card.url, `${ORIGIN}/basta`);
        const text = JSON.stringify(cardMessage(card));
        for (const other of ['ANA', 'CLEO', 'Gulliver']) assert.equal(text.includes(other), false, `${other} is named`);
        assert.equal(text.includes(code), false, 'the code is in the card');
    });

    it('calls a guest by the label a room gives them, and a member by a name made plain', async () => {
        const db = new SqliteD1();
        await smuggled(db, GUEST);
        const guest = await resultCard(db, { userId: GUEST, locale: 'en', game: 'smuggle', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.match(guest?.author ?? '', /^Guest [A-Z2-9]{4}$/);
        addUser(db, 'ada', { name: '@everyone **Ada**' });
        await smuggled(db, 'ada');
        const member = await resultCard(db, { userId: 'ada', name: '@everyone **Ada**', locale: 'en', game: 'smuggle', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.equal(member?.author, 'everyone Ada');
    });

    it('speaks the language the player played in, the game’s title in that language', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        addUser(db, 'bo', { name: 'Bo' });
        await smuggled(db, 'ana', 'es');
        await smuggled(db, 'bo', 'fr');
        for (const [player, locale, title, line, play] of [
            ['ana', 'es', 'Contrabando', '5/5 infiltradas ante Gulliver', 'Juega hoy en oulipo.party'],
            ['bo', 'fr', 'Contrebande', '5/5 passés devant Gulliver', 'Joue aujourd’hui sur oulipo.party']
        ]) {
            const card = await resultCard(db, { userId: player, name: player === 'ana' ? 'Ana' : 'Bo', locale, game: 'smuggle', origin: ORIGIN, say: speaker(locale), day: DAY });
            assert.equal(card?.title, title);
            assert.equal(card?.description?.split('\n')[0], line);
            assert.equal(card?.image, `${ORIGIN}/og/smuggle-${locale}.png`);
            assert.equal(card?.footer, play);
        }
        // A round played in English is read in English: asked for in another language, there is none.
        assert.equal(await resultCard(db, { userId: 'bo', locale: 'es', game: 'smuggle', origin: ORIGIN, say: speaker('es'), day: DAY }), null);
    });
});

// ── Nothing to share ────────────────────────────────────────────────────

describe('what is not there to share', () => {
    it('another player’s result, a round still under way, a room the player is not in', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        addUser(db, 'bo');
        await smuggled(db);
        assert.deepEqual(await share(db, { userId: 'bo', game: 'smuggle' }), { ok: false, error: 'nothing', status: 400 });

        const siege = await siegeRoom(db);
        assert.deepEqual(await share(db, { userId: 'stranger', game: 'siege', code: siege.code }), { ok: false, error: 'nothing', status: 400 });

        const sneak = await sneakRoom();
        const underWay = await createRoom(db, { userId: 'ana', locale: 'en', day: TOMORROW });
        assert.equal(await resultCard(db, { userId: 'ana', name: 'ANA', locale: 'en', game: 'sneak', code: underWay.code, origin: ORIGIN, say: speaker('en'), day: TOMORROW }), null, 'a round nobody has played');
        assert.equal(await resultCard(db, { userId: 'bo', name: 'BO', locale: 'en', game: 'sneak', code: sneak.code, origin: ORIGIN, say: speaker('en'), day: TOMORROW }), null, 'yesterday’s round is not today’s result');
    });

    it('counts no look against a player who asks for a room they are not in', async () => {
        const { db, code } = await sneakRoom();
        addUser(db, 'stranger');
        assert.deepEqual(await share(db, { userId: 'stranger', game: 'sneak', code }), { ok: false, error: 'nothing', status: 400 });
        assert.deepEqual(await share(db, { userId: 'stranger', game: 'basta-room', code }), { ok: false, error: 'nothing', status: 400 }, 'a code of Sneakle is no room of Basta');
        // (Bo's own look before he entered the room is the room's count, and was there already.)
        assert.deepEqual(db.rows("SELECT * FROM siege_join_misses WHERE user_id = 'stranger'"), []);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM discord_shares')[0].n, 0);
    });
});

// ── Posting ─────────────────────────────────────────────────────────────

describe('posting a result', () => {
    it('sends Discord one card, under the site’s name, that can ping nobody, and waits to be told it was saved', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        await smuggled(db);
        const standIn = discord(204);
        const answer = await share(db, { userId: 'ana', game: 'smuggle' }, { fetch: standIn.post });
        assert.equal(answer.ok, true);
        assert.equal(standIn.posted.length, 1);
        assert.equal(standIn.posted[0].url, `${WEBHOOK}?wait=true`);
        assert.equal(standIn.posted[0].init.method, 'POST');
        assert.deepEqual(standIn.posted[0].init.headers, { 'content-type': 'application/json' });
        const sent = message(standIn);
        assert.equal(sent.username, 'oulipo.party');
        assert.deepEqual(sent.allowed_mentions, { parse: [] });
        assert.equal('content' in sent, false, 'a card goes as an embed, and nothing beside it');
        assert.equal(sent.embeds.length, 1);
        const [embed] = sent.embeds;
        assert.deepEqual(Object.keys(embed).sort(), ['author', 'color', 'description', 'footer', 'image', 'title', 'url']);
        assert.equal(embed.author.name, 'Ana');
        assert.equal(embed.url, `${ORIGIN}/smuggle`);
        assert.equal(embed.image.url, `${ORIGIN}/og/smuggle-en.png`);
        // Within what Discord takes for each line.
        assert.ok(embed.author.name.length <= 256 && embed.title.length <= 256 && embed.description.length <= 4096 && embed.footer.text.length <= 2048);
        const room = await sneakRoom();
        const withFields = discord();
        assert.equal((await share(room.db, { userId: 'ana', game: 'sneak', code: room.code }, { fetch: withFields.post })).ok, true);
        for (const one of message(withFields).embeds[0].fields ?? []) assert.ok(one.inline === true && one.name.length <= 256 && one.value.length <= 1024);
    });

    it('posts a result once, however many times it is asked for', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        await smuggled(db);
        const standIn = discord(200);
        assert.deepEqual(await share(db, { userId: 'ana', game: 'smuggle' }, { fetch: standIn.post }), { ok: true, card: await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'smuggle', origin: ORIGIN, say: speaker('en'), day: DAY }) });
        assert.deepEqual(await share(db, { userId: 'ana', game: 'smuggle' }, { fetch: standIn.post }), { ok: false, error: 'shared', status: 409 });
        // Two asks at once: one card.
        addUser(db, 'bo');
        await smuggled(db, 'bo');
        const race = discord();
        const answers = await Promise.all([share(db, { userId: 'bo', game: 'smuggle' }, { fetch: race.post }), share(db, { userId: 'bo', game: 'smuggle' }, { fetch: race.post })]);
        assert.deepEqual(answers.map((one) => one.ok).sort(), [false, true]);
        assert.equal(race.posted.length, 1);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM discord_shares')[0].n, 2);
    });

    it('lets an address give the channel a few cards in a day, and counts only the ones Discord took', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        await smuggled(db);
        const count = () => Number(db.rows("SELECT hits FROM smuggle_guest_limits WHERE ip_hash = 'address-of-ana' AND limit_date = ?", DAY)[0]?.hits ?? 0);
        const refused = discord(429);
        assert.deepEqual(await share(db, { userId: 'ana', game: 'smuggle' }, { fetch: refused.post }), { ok: false, error: 'busy', status: 503 });
        assert.equal(count(), 0, 'a card Discord did not take is not counted');
        assert.equal((await share(db, { userId: 'ana', game: 'smuggle' }, { fetch: discord().post })).ok, true, 'and the result can be shared again');
        assert.equal(count(), 1);
        // The day's count is spent: nothing is posted, and nothing is set down.
        db.prepare('INSERT INTO smuggle_guest_limits (ip_hash, limit_date, hits) VALUES (?, ?, ?) ON CONFLICT(ip_hash, limit_date) DO UPDATE SET hits = ?').bind('address-of-bo', DAY, SHARE.perAddress, SHARE.perAddress).run();
        addUser(db, 'bo');
        await smuggled(db, 'bo');
        const spent = discord();
        assert.deepEqual(await share(db, { userId: 'bo', addressKey: 'address-of-bo', game: 'smuggle' }, { fetch: spent.post }), { ok: false, error: 'limit', status: 429 });
        assert.equal(spent.posted.length, 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM discord_shares WHERE user_id = ?', 'bo')[0].n, 0);
    });

    it('lets an address send no more than it may, however many of its asks arrive together', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        addUser(db, 'bo');
        await smuggled(db);
        await smuggled(db, 'bo');
        db.prepare('INSERT INTO smuggle_guest_limits (ip_hash, limit_date, hits) VALUES (?, ?, ?)').bind('one-address', DAY, SHARE.perAddress - 1).run();
        const standIn = discord();
        const answers = await Promise.all(['ana', 'bo'].map((userId) => share(db, { userId, addressKey: 'one-address', game: 'smuggle' }, { fetch: standIn.post })));
        assert.deepEqual(
            answers.map((one) => one.ok).sort(),
            [false, true],
            'the address had one card to give'
        );
        assert.deepEqual(answers.find((one) => !one.ok), { ok: false, error: 'limit', status: 429 });
        assert.equal(standIn.posted.length, 1);
    });

    it('gives the channel no more than a day’s worth, from everywhere', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        await smuggled(db);
        for (let i = 0; i < SHARE.perDay; i++) db.prepare('INSERT INTO discord_shares (id, user_id, game, round_key, day, locale) VALUES (?, ?, ?, ?, ?, ?)').bind(`s${i}`, `u${i}`, 'vanish', `k${i}`, DAY, 'en').run();
        const standIn = discord();
        assert.deepEqual(await share(db, { userId: 'ana', game: 'smuggle' }, { fetch: standIn.post }), { ok: false, error: 'limit', status: 429 });
        assert.equal(standIn.posted.length, 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM discord_shares')[0].n, SHARE.perDay);
    });

    it('takes Discord’s answers as they come: no answer or a refusal to wait is for trying again; a webhook that is gone is left alone for a while', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        addUser(db, 'bo');
        await smuggled(db);
        await smuggled(db, 'bo');
        const silent = discord(0);
        assert.deepEqual(await share(db, { userId: 'ana', game: 'smuggle' }, { fetch: silent.post }), { ok: false, error: 'busy', status: 503 });
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM discord_shares')[0].n, 0, 'nothing is set down for a card that did not go');
        const now = 1_800_000_000_000;
        const quiet = { until: 0 };
        const gone = discord(404);
        assert.deepEqual(await share(db, { userId: 'ana', game: 'smuggle' }, { fetch: gone.post, quiet, now }), { ok: false, error: 'unavailable', status: 503 });
        assert.equal(quiet.until, now + SHARE.quietMs);
        // While the Worker keeps off that webhook, it is not asked.
        assert.deepEqual(await share(db, { userId: 'bo', game: 'smuggle' }, { fetch: gone.post, quiet, now: now + 1000 }), { ok: false, error: 'unavailable', status: 503 });
        assert.equal(gone.posted.length, 1);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM discord_shares')[0].n, 0);
        // The while over, it is asked again.
        await share(db, { userId: 'bo', game: 'smuggle' }, { fetch: gone.post, quiet, now: now + SHARE.quietMs + 1 });
        assert.equal(gone.posted.length, 2);
    });
});

describe('posting a member’s piece to Discord', () => {
    it('cleanProse renders ordinary prose cleanly and disarms Discord links, spoilers, headings and mentions', () => {
        assert.equal(cleanProse('  Café en «Guadalajara» — sin prisa.\r\n\r\n\r\nOtra línea.  '), 'Café en «Guadalajara» — sin prisa.\n\nOtra línea.');
        const tricky = cleanProse('# Titulo\n[click](https://evil.example) <@12345> ||secret|| **bold** `code`\u202e\x00');
        assert.equal(tricky.includes('https://'), false, 'raw URL protocol broken');
        assert.equal(tricky.includes('https: //evil.example'), true);
        assert.equal(tricky.includes('\\[click\\]'), true, 'masked link escaped');
        assert.equal(tricky.includes('\\<@12345\\>'), true, 'mention tag escaped');
        assert.equal(tricky.includes('\\|\\|secret\\|\\|'), true, 'spoiler escaped');
        assert.equal(tricky.startsWith('\\# Titulo'), true, 'heading escaped');
        assert.equal(/[\u0000\u202e]/.test(tricky), false, 'control and bidi chars stripped');
        assert.equal(cleanProse('a'.repeat(3000)).length, 2000);
    });

    it('only the five prose games offer pieces (not Basta)', async () => {
        assert.deepEqual([...PIECE_GAMES], ['smuggle', 'vanish', 'duel', 'sneak', 'siege']);
        const db = new SqliteD1();
        addUser(db, 'ana');
        const letter = addBastaDay(db);
        const answers = Object.fromEntries(CATEGORIES.map((one) => [one.id, `${letter}albatross`]));
        await submitBasta(db, fakeAi([allStand(5)]), { userId: 'ana', locale: 'en', day: DAY, answers, seconds: 12 });
        assert.equal(await resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'basta', kind: 'piece', variant: 'classico', origin: ORIGIN, say: speaker('en'), day: DAY }), null);
        const room = await bastaRoom();
        assert.equal(await resultCard(room.db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'basta-room', kind: 'piece', code: room.code, origin: ORIGIN, say: speaker('en'), day: DAY }), null);
    });

    it('guests cannot post pieces (401 sign_in_required), while their results still share fine', async () => {
        const db = new SqliteD1();
        await smuggled(db, GUEST);
        const standIn = discord();
        const refused = await share(db, { userId: GUEST, game: 'smuggle', kind: 'piece', signedIn: false }, { fetch: standIn.post });
        assert.deepEqual(refused, { ok: false, error: 'sign_in_required', status: 401 });
        assert.equal(standIn.posted.length, 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM discord_shares')[0].n, 0);
        // The same guest can still share their result.
        const allowed = await share(db, { userId: GUEST, game: 'smuggle', kind: 'result', signedIn: false }, { fetch: standIn.post });
        assert.equal(allowed.ok, true);
        assert.equal(standIn.posted.length, 1);
    });

    it('Smuggle piece: includes opening line, story and score, omits OG image, and shares independently of the result', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        await smuggled(db, 'ana');
        const standIn = discord();
        const resCard = await share(db, { userId: 'ana', name: 'Ana', game: 'smuggle', kind: 'result', signedIn: true }, { fetch: standIn.post });
        const pieceCard = await share(db, { userId: 'ana', name: 'Ana', game: 'smuggle', kind: 'piece', signedIn: true }, { fetch: standIn.post });
        assert.equal(resCard.ok, true);
        assert.equal(pieceCard.ok, true);
        assert.equal(standIn.posted.length, 2);
        const embed = message(standIn, 1).embeds[0];
        assert.equal(embed.title, 'Smuggle');
        assert.equal(embed.author.name, 'Ana');
        assert.equal(embed.image, undefined, 'piece cards focus on the writing, no OG screenshot');
        assert.match(embed.description, /window/);
        assert.match(embed.description, /5\/5 smuggled past Gulliver/);
        // Asking for the same piece again is 409 shared.
        assert.deepEqual(await share(db, { userId: 'ana', name: 'Ana', game: 'smuggle', kind: 'piece', signedIn: true }, { fetch: standIn.post }), { ok: false, error: 'shared', status: 409 });
    });

    it('Vanish piece: posts each cleared step once and independently', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        const [first, second] = dailyLetters(DAY, 'en');
        const s1 = without(first, 44);
        const s2 = without(second, 46);
        await submitVanish(db, { userId: 'ana', locale: 'en', step: 1, story: s1, day: DAY });
        await submitVanish(db, { userId: 'ana', locale: 'en', step: 2, story: s2, day: DAY });
        const standIn = discord();
        const p1 = await share(db, { userId: 'ana', name: 'Ana', game: 'vanish', kind: 'piece', step: 1, signedIn: true }, { fetch: standIn.post });
        const p2 = await share(db, { userId: 'ana', name: 'Ana', game: 'vanish', kind: 'piece', step: 2, signedIn: true }, { fetch: standIn.post });
        assert.equal(p1.ok, true);
        assert.equal(p2.ok, true);
        assert.equal(standIn.posted.length, 2);
        assert.match(message(standIn, 0).embeds[0].description, new RegExp(`Step 1 — no ${first}`));
        assert.equal(message(standIn, 0).embeds[0].description.includes(s1.slice(0, 30)), true);
        assert.match(message(standIn, 1).embeds[0].description, new RegExp(`Step 2 — no ${second}`));
        assert.equal(message(standIn, 1).embeds[0].description.includes(s2.slice(0, 30)), true);
        assert.deepEqual(await share(db, { userId: 'ana', name: 'Ana', game: 'vanish', kind: 'piece', step: 1, signedIn: true }, { fetch: standIn.post }), { ok: false, error: 'shared', status: 409 });
    });

    it('Duel, Sneakle and Siege pieces carry only the member’s own prose and never another player’s piece or room code', async () => {
        // Duel
        const duelDb = new SqliteD1();
        addUser(duelDb, 'ana', { name: 'Ana' });
        addPrompt(duelDb, DAY, 'en', 'The prompt of the day');
        await prepareDuel(duelDb, fakeAi(['Write about a door left open on the last night of winter.', SCENES.en.draft]), 'ana', 'en', DAY);
        await lockDuel(duelDb, fakeAi(), { userId: 'ana', locale: 'en', day: DAY, story: SCENES.en.story, ropes: analyze(SCENES.en.story, 'en').types.map((type) => type.key) });
        const dCard = await resultCard(duelDb, { userId: 'ana', name: 'Ana', locale: 'en', game: 'duel', kind: 'piece', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(dCard);
        assert.equal(dCard.image, '');
        assert.equal(dCard.description.includes(SCENES.en.story.slice(0, 40)), true);
        assert.equal(dCard.description.includes(SCENES.en.draft.slice(0, 30)), false, 'Gulliver draft must not appear');

        // Sneakle
        const sneak = await sneakRoom();
        const snCard = await resultCard(sneak.db, { userId: 'ana', name: 'ANA', locale: 'en', game: 'sneak', kind: 'piece', code: sneak.code, origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(snCard);
        assert.equal(snCard.image, '');
        assert.equal(snCard.fields.length, 3);
        const snJson = JSON.stringify(cardMessage(snCard));
        assert.equal(snJson.includes(sneak.code), false);
        assert.equal(snJson.includes('BO'), false);
        assert.match(snCard.description, /Your place in the room: [12] of 2\.$/);

        // Siege
        const siege = await siegeRoom();
        const sgCard = await resultCard(siege.db, { userId: 'ana', name: 'ANA', locale: 'en', game: 'siege', kind: 'piece', code: siege.code, origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(sgCard);
        assert.equal(sgCard.image, '');
        assert.equal(sgCard.description.includes(SCENES.en.story.slice(0, 40)), true);
        assert.equal(sgCard.fields.map((f) => f.name).join(), 'Score,Hits,Misses,Bonus');
        const sgJson = JSON.stringify(cardMessage(sgCard));
        assert.equal(sgJson.includes(siege.code), false);
        assert.equal(sgJson.includes('BO'), false);
        assert.equal(sgJson.includes(SCENES.en.draft.slice(0, 30)), false, 'Gulliver draft must not appear');
    });
});

// ── The clock: its time on the cards, and on the tables ─────────────────

/** A card's lines, as its description lays them. @param {Awaited<ReturnType<typeof resultCard>>} made */
const linesOf = (made) => made?.description.split('\n') ?? [];
/** A piece's parts: its lines are two line breaks apart, for a piece holds prose. @param {Awaited<ReturnType<typeof resultCard>>} made */
const partsOf = (made) => made?.description.split('\n\n') ?? [];

/** A room of Sneakle with two players, its round resolved: written under the room's clock, to its end, and read by Ana under a clock of her own. @returns {Promise<{ db: ReturnType<typeof SqliteD1>, code: string, hands: Record<string, string[]> }>} */
async function sneakRoomUnderTheClocks() {
    const db = new SqliteD1();
    for (const id of ['ana', 'bo']) addUser(db, id, { name: id.toUpperCase() });
    await addSmuggleDay(db);
    const { code } = await createRoom(db, { userId: 'ana', locale: 'en', day: DAY });
    await joinRoom(db, { userId: 'bo', code, day: DAY });
    /** @type {Record<string, string[]>} */
    const hands = {};
    for (const id of ['ana', 'bo']) {
        hands[id] = (await prepareSneak(db, fakeAi(), { userId: id, code, day: DAY })).words;
        await sneakState(db, id, code, DAY);
    }
    // Bo lights the room's clock, two minutes; it is carried to its end before a piece is locked.
    assert.ok((await lightSneakClock(db, { userId: 'bo', code, day: DAY, minutes: 2 })).clock);
    const now = Date.now();
    db.db
        .prepare('UPDATE sneak_rounds SET clock_starts_at = ?, clock_ends_at = ? WHERE clock_minutes IS NOT NULL')
        .run(new Date(now - CLOCK.countSeconds * 1000 - 2 * 60_000).toISOString(), new Date(now - 2000).toISOString());
    for (const id of ['ana', 'bo']) await lockSneak(db, { userId: id, code, day: DAY, story: pieceFor(hands[id]) });
    const roundId = String((await sneakState(db, 'ana', code, DAY)).roundId);
    // Ana read under a clock of three minutes, to its end; Bo read as ever.
    assert.ok(await openClock(db, { userId: 'ana', game: 'sneak-read', roundKey: sneakReadClockKey(roundId), minutes: 3, now: Date.now() - CLOCK.countSeconds * 1000 - 3 * 60_000 - 1000 }));
    await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [hands.ana[0], hands.ana[2], ...BAIT] });
    assert.equal((await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [hands.bo[1], ...BAIT, 'bench'], timed: true })).status, 'resolved');
    return { db, code, hands };
}

describe('the clock on the cards', () => {
    it('Smuggle: a round written under the clock says how long it was given and how much of it went by — on the card and on the piece; a round without the clock says nothing of one', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        addUser(db, 'bo', { name: 'Bo' });
        const { words, story } = await smuggled(db, 'bo');
        // Ana's sheet opened thirty-seven seconds ago, under a clock of three minutes.
        const round = { userId: 'ana', game: 'smuggle', roundKey: smuggleClockKey(DAY, 'en') };
        assert.ok(await openClock(db, { ...round, minutes: 3, now: Date.now() - CLOCK.countSeconds * 1000 - 37_000 }));
        await submitSmuggle(db, fakeAi([JSON.stringify({ guesses: ['nowhere', 'nothing', 'nobody', 'none', 'nope'] }), 'A note of his.']), { userId: 'ana', locale: 'en', day: DAY, story, timed: true });

        const card = (/** @type {string} */ userId, /** @type {'result' | 'piece'} */ kind) =>
            resultCard(db, { userId, name: userId === 'ana' ? 'Ana' : 'Bo', locale: 'en', game: 'smuggle', kind, origin: ORIGIN, say: speaker('en'), day: DAY });
        const [ana, anaPiece, bo, boPiece] = await Promise.all([card('ana', 'result'), card('ana', 'piece'), card('bo', 'result'), card('bo', 'piece')]);
        const score = `5/5 smuggled past Gulliver · ${story.split(' ').length} words`;
        assert.deepEqual([linesOf(ana).length, linesOf(bo).length], [3, 2], 'a line for the clock, and only for the round that had one');
        assert.match(linesOf(ana).at(-1) ?? '', /^With the clock: 3 min · 0:3[78]$/);
        assert.equal(linesOf(anaPiece).at(-1), `${score} · ${linesOf(ana).at(-1)}`);
        assert.equal(linesOf(boPiece).at(-1), score);
        // The time is on the day's board too, and on no row that did not have a clock.
        const board = await getSmuggleBoard(db, 'en', DAY);
        const anaRow = board.find((row) => row.name === 'Ana');
        const boRow = board.find((row) => row.name === 'Bo');
        assert.equal(anaRow?.timedMinutes, 3);
        assert.ok(anaRow && anaRow.clockSeconds !== null && anaRow.clockSeconds >= 37 && anaRow.clockSeconds <= 39, `Ana's seconds: ${anaRow?.clockSeconds}`);
        assert.deepEqual(boRow && [boRow.timedMinutes, boRow.clockSeconds], [null, null]);
        // Nothing of the day's words reaches a card of a result. (A piece holds the prose, and so the words.)
        const text = JSON.stringify([ana, bo]);
        for (const word of words) assert.equal(text.includes(word), false, `the day’s word "${word}" is in a card`);
    });

    it('Vanish: the card gives the time of each step written under the clock, and nothing for a step written without one; a piece gives that of its own step', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        for (const [i, letter] of dailyLetters(DAY, 'en').entries()) await submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: i + 1, story: without(letter) });
        // The first step went under a clock of five minutes, the third under one of two; the second had none.
        db.db.prepare('UPDATE vanish_entries SET timed_minutes = 5, clock_seconds = 64 WHERE step = 1').run();
        db.db.prepare('UPDATE vanish_entries SET timed_minutes = 2, clock_seconds = 150 WHERE step = 3').run();
        const card = (/** @type {'result' | 'piece'} */ kind, /** @type {number} */ step = 0) =>
            resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'vanish', kind, step, origin: ORIGIN, say: speaker('en'), day: DAY });
        const result = await card('result');
        assert.ok(result);
        assert.deepEqual(linesOf(result).slice(2), ['Step 1 with the clock: 5 min · 1:04', 'Step 3 with the clock: 2 min · 2:30']);
        assert.equal(linesOf(await card('piece', 3)).at(-1), 'With the clock: 2 min · 2:30');
        assert.equal((await card('piece', 2))?.description.includes('With the clock'), false, 'a step without the clock says nothing of one');
        assert.deepEqual(
            (await getVanishBoard(db, 'en', DAY)).map((row) => [row.name, row.steps, row.clocks]),
            [
                [
                    'Ana',
                    3,
                    [
                        { step: 1, timedMinutes: 5, clockSeconds: 64 },
                        { step: 3, timedMinutes: 2, clockSeconds: 150 }
                    ]
                ]
            ]
        );
    });

    it('Duel: the card gives the time of each exchange written under the clock, numbered as the day counts them; a piece gives that of its own exchange', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        addPrompt(db, DAY, 'en', 'The prompt of the day');
        const { story } = SCENES.en;
        const ropes = analyze(story, 'en').types.map((type) => type.key);
        for (let exchange = 0; exchange < 2; exchange++) {
            await prepareDuel(db, fakeAi(['Write about a door left open on the last night of winter, and what walks in.', SCENES.en.draft]), 'ana', 'en', DAY);
            await lockDuel(db, fakeAi(), { userId: 'ana', locale: 'en', day: DAY, story, ropes });
        }
        const rounds = db.rows("SELECT id FROM oulipo_duel_rounds WHERE user_id = 'ana' ORDER BY locked_at ASC, rowid ASC");
        assert.equal(rounds.length, 2, 'two exchanges today');
        // The second was written under a clock of three minutes; the first had none.
        db.db.prepare('UPDATE oulipo_duel_rounds SET timed_minutes = 3, clock_seconds = 19 WHERE id = ?').run(rounds[1].id);
        const card = (/** @type {'result' | 'piece'} */ kind) => resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'duel', kind, origin: ORIGIN, say: speaker('en'), day: DAY });
        const result = await card('result');
        assert.ok(result);
        assert.deepEqual(linesOf(result).slice(1), ['Exchange 2 with the clock: 3 min · 0:19']);
        assert.equal(linesOf(await card('piece')).at(-1), `${linesOf(result)[0]} · With the clock: 3 min · 0:19`);
        assert.deepEqual(
            (await getBoard(db, 'en', DAY)).map((row) => [row.name, row.rounds, row.clocks]),
            [['Ana', 2, [{ exchange: 2, timedMinutes: 3, clockSeconds: 19 }]]],
            'the mark is named by its exchange in the day, not by its place among those that had a clock'
        );
    });

    it('Duel played again: the card stays the day’s duel, the board counts it alone, and a piece of the other duel says which it is of', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        addPrompt(db, DAY, 'en', 'The prompt of the day');
        const { story } = SCENES.en;
        const ropes = analyze(story, 'en').types.map((type) => type.key);
        // Two exchanges taken decide the day's duel; the third is another duel's.
        for (let exchange = 0; exchange < 3; exchange++) {
            await prepareDuel(db, fakeAi(['Write about a door left open on the last night of winter, and what walks in.', SCENES.en.draft]), 'ana', 'en', DAY);
            await lockDuel(db, fakeAi(), { userId: 'ana', locale: 'en', day: DAY, story, ropes });
        }
        assert.deepEqual(
            db.rows("SELECT duel_no FROM oulipo_duel_rounds WHERE user_id = 'ana' ORDER BY locked_at ASC, rowid ASC").map((row) => row.duel_no),
            [1, 1, 2]
        );
        const card = (/** @type {'result' | 'piece'} */ kind) => resultCard(db, { userId: 'ana', name: 'Ana', locale: 'en', game: 'duel', kind, origin: ORIGIN, say: speaker('en'), day: DAY });
        const result = await card('result');
        assert.ok(result);
        assert.equal(linesOf(result)[0], 'You pinned him 2–0.', 'the card is the day’s duel');
        const piece = await card('piece');
        assert.ok(piece);
        assert.equal(linesOf(piece).at(-1), 'Duel 2 of today · Today’s duel: 1–0 so far', 'and a piece of the other duel says so');
        assert.deepEqual(
            (await getBoard(db, 'en', DAY)).map((row) => [row.taken, row.lost]),
            [[2, 0]],
            'the board counts the first alone'
        );
    });

    it('Sneakle: the card and the piece give the room’s clock of the round, and the clock of the sharer’s own reading when it had one — in the sharer’s language', async () => {
        const { db, code } = await sneakRoomUnderTheClocks();
        const card = (/** @type {string} */ userId, /** @type {'result' | 'piece'} */ kind, /** @type {'en' | 'es'} */ locale = 'en') =>
            resultCard(db, { userId, name: userId.toUpperCase(), locale, game: 'sneak', kind, code, origin: ORIGIN, say: speaker(locale), day: DAY });
        const ana = await card('ana', 'result');
        const bo = await card('bo', 'result');
        assert.ok(ana && bo);
        assert.deepEqual(linesOf(ana).slice(-2), ['With the clock: 2 min · 2:00', 'Reading with the clock: 3 min · 3:00']);
        assert.deepEqual(linesOf(bo).slice(-1), ['With the clock: 2 min · 2:00'], 'Bo read without a clock: nothing is said of one');
        assert.deepEqual(partsOf(await card('ana', 'piece')).slice(-2), linesOf(ana).slice(-2));
        assert.deepEqual(partsOf(await card('bo', 'piece')).slice(-1), ['With the clock: 2 min · 2:00']);
        assert.deepEqual(linesOf(await card('bo', 'result', 'es')).slice(-1), ['Con reloj: 2 min · 2:00']);
    });

    it('Siege: the card and the piece give the room’s clock of the round, and the room’s table says it of each player', async () => {
        const db = new SqliteD1();
        for (const id of ['ana', 'bo']) addUser(db, id, { name: id.toUpperCase() });
        addPrompt(db, DAY, 'en', PROMPT);
        const { code } = await openSiegeRoom(db, { userId: 'ana', locale: 'en', day: DAY });
        await joinSiegeRoom(db, { userId: 'bo', code, day: DAY });
        await prepareSiege(db, fakeAi([SCENES.en.draft]), { userId: 'ana', code, day: DAY });
        for (const id of ['ana', 'bo']) await siegeState(db, id, code, DAY);
        // Ana lights the room's clock, two minutes; it is carried to its end before a box is locked.
        assert.ok((await lightSiegeClock(db, { userId: 'ana', code, day: DAY, minutes: 2 })).clock);
        const now = Date.now();
        db.db
            .prepare('UPDATE siege_rounds SET clock_starts_at = ?, clock_ends_at = ? WHERE clock_minutes IS NOT NULL')
            .run(new Date(now - CLOCK.countSeconds * 1000 - 2 * 60_000).toISOString(), new Date(now - 2000).toISOString());
        for (const id of ['ana', 'bo']) await lockSiege(db, fakeAi(), { userId: id, code, day: DAY, story: SCENES.en.story, ropes: SCENES.en.ropes });
        const table = (await siegeState(db, 'ana', code, DAY)).result?.table ?? [];
        assert.equal(table.length, 2, 'the round is scored');
        assert.deepEqual(
            table.map((row) => [row.name, row.timedMinutes, row.clockSeconds]).sort(),
            [
                ['ANA', 2, 120],
                ['BO', 2, 120]
            ]
        );
        const card = (/** @type {'result' | 'piece'} */ kind) => resultCard(db, { userId: 'ana', name: 'ANA', locale: 'en', game: 'siege', kind, code, origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.match((await card('result'))?.description ?? '', /\nWith the clock: 2 min · 2:00$/);
        assert.match((await card('piece'))?.description ?? '', /\nWith the clock: 2 min · 2:00$/);
    });
});

describe('the clock on the tables', () => {
    it('Sneakle: a row says how many of the day’s rounds the member wrote under the clock, and a room that played without one counts none', async () => {
        const { db } = await sneakRoomUnderTheClocks();
        assert.deepEqual(
            (await getSneakBoard(db, 'en', DAY)).map((row) => [row.name, row.timed]).sort(),
            [
                ['ANA', 1],
                ['BO', 1]
            ]
        );
        const plain = await sneakRoom();
        assert.ok((await getSneakBoard(plain.db, 'en', DAY)).every((row) => row.timed === 0));
    });
});
