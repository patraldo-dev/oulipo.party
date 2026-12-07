// The room game's server flow: node --test tests/sneak.test.js
// A room, its players, the five words dealt to each, a day's round read and
// scored, end to end on SQLite.
import test from 'node:test';
import assert from 'node:assert/strict';

import { SMUGGLE, pickFiveWords } from '../src/lib/oulipo/smuggle-rules.js';
import { SNEAK, dealWords, isCode, scoreSneak, sneakPool, sneakTable } from '../src/lib/oulipo/sneak-rules.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { guestLabel } from '../src/lib/server/guest.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import {
    createRoom,
    getSneakBoard,
    guessSneak,
    joinRoom,
    leaveRoom,
    listRooms,
    lockSneak,
    prepareSneak,
    readSneak,
    sitOut,
    sneakStatus,
    stateOf
} from '../src/lib/server/sneak.js';
import { SqliteD1, addUser, fakeAi } from './helpers.js';

// Days safely in the past, so that nothing here depends on the real clock.
const DAY = '2026-11-20';
const TOMORROW = '2026-11-21';
const PROMPT = 'You find an old map in a drawer, and one street on it is missing.';
/** Gulliver's hidden piece: rich enough to deal eight hands of five different words. */
const PIECE =
    'The lighthouse keeper poured lukewarm coffee into a chipped enamel mug and watched the fog swallow the harbor. ' +
    'Somewhere beneath the water, a sunken trawler held its rusted secrets, and the buoy moaned against the kelp. ' +
    'She opened a weathered logbook, its pages soft with salt, and read about a winter storm that shattered the lantern glass. ' +
    'A curlew wandered across the shingle, probing the wrack for crabs, indifferent to her melancholy. ' +
    'When twilight deepened, she climbed the spiral staircase, lit the wick, and listened to the machinery hum. ' +
    'The beam swept across the headland, touching a derelict cottage, a tangle of blackthorn, a deserted cove. ' +
    'Below, the tide deposited amber seaweed, driftwood, a porcelain handle. She thought of the absent sailor, the unsent letter, the unspoken apology.';
const GUEST_A = 'anon:11111111-1111-4111-8111-111111111111';
const GUEST_B = 'anon:22222222-2222-4222-8222-222222222222';

/** The day's Smuggle page for a language, written straight to the table, so no model is asked here. */
const addDay = (db, day = DAY, locale = 'en') =>
    db
        .prepare('INSERT INTO smuggle_days (id, locale, smuggle_date, prompt_text, gulliver_piece, words, model) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(`day-${locale}-${day}`, locale, day, PROMPT, PIECE, JSON.stringify(pickFiveWords(PIECE, PROMPT, locale)), 'test')
        .run();

/** A piece of the right length that holds the five words dealt to a player. */
const pieceFor = (words) =>
    (
        `We waited by the rain-slicked dock while the clerk stacked mugs behind the warm counter. ` +
        `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
        `near the quiet ticket window, where tickets had sold out. Someone folded a damp newspaper beside ` +
        `${words[2]} and tapped a brass compass on the bench, speaking of ${words[3]} before the ferry bell ` +
        `echoed across ${words[4]} and the dark water.`
    ).trim();

/** Words in every piece above that Gulliver's piece never holds: safe to pick as bait. */
const BAIT = ['compass', 'ferry', 'bell'];

/** A room with its players and the day's page. */
async function room(players = ['ana', 'bo', 'cleo']) {
    const db = new SqliteD1();
    for (const id of players) addUser(db, id, { name: id.toUpperCase() });
    await addDay(db);
    const started = await createRoom(db, { userId: players[0], locale: 'en', day: DAY });
    for (const id of players.slice(1)) await joinRoom(db, { userId: id, code: started.code, day: DAY });
    return { db, code: started.code };
}

/** Deal every player their words. @returns {Promise<Record<string, string[]>>} */
async function dealt(db, code, players) {
    /** @type {Record<string, string[]>} */
    const hands = {};
    for (const id of players) hands[id] = (await prepareSneak(db, fakeAi(), { userId: id, code, day: DAY })).words;
    return hands;
}

const prepare = (db, code, id) => prepareSneak(db, fakeAi(), { userId: id, code, day: DAY });
const lock = (db, id, code, words) => lockSneak(db, { userId: id, code, day: DAY, story: pieceFor(words) });
const look = (db, id, code, day = DAY) => stateOf(db, id, code, day);

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}

/** How many are in the room a code names. @param {SqliteD1} db @param {string} code */
const memberCount = async (db, code) =>
    Number(db.rows('SELECT COUNT(*) AS n FROM sneak_members m JOIN sneak_rooms r ON r.id = m.room_id WHERE r.code = ?', code)[0].n);

/** Move a player's last look at the room two hours and five minutes back. */
const awaySince = (db, id) => db.db.prepare("UPDATE sneak_entries SET updated_at = datetime('now', '-125 minutes') WHERE user_id = ?").run(id);

test('hands are dealt five at a time, as unlike one another as the piece allows, and never change once dealt', () => {
    const pool = sneakPool(PIECE, PROMPT, 'en', SNEAK.maxPlayers);
    assert.ok(pool.length >= SNEAK.wordsPerPlayer * SNEAK.maxPlayers, 'the piece has a word for every hand');
    const hands = dealWords(pool, SNEAK.maxPlayers, 'round-1');
    assert.equal(hands.length, SNEAK.maxPlayers);
    for (const hand of hands) {
        assert.equal(hand.length, SNEAK.wordsPerPlayer);
        assert.equal(new Set(hand).size, SNEAK.wordsPerPlayer, 'never the same word twice in one hand');
        assert.ok(hand.every((word) => pool.includes(word)));
    }
    const dealtWords = hands.flat();
    assert.equal(new Set(dealtWords).size, dealtWords.length, 'no word is dealt twice while the piece has enough');
    assert.deepEqual(dealWords(pool, SNEAK.maxPlayers, 'round-1'), hands, 'the same round deals the same hands');
    assert.notDeepEqual(dealWords(pool, SNEAK.maxPlayers, 'round-2'), hands, 'another round deals them differently');
    // A short piece: every hand holds what there is, and still no word twice.
    const short = dealWords(['ash', 'bay', 'cob', 'dam'], 3, 'round-3');
    assert.equal(short.length, 3);
    for (const hand of short) assert.deepEqual([...hand].sort(), ['ash', 'bay', 'cob', 'dam']);
});

test('a round is scored by what got past each reader, and by what each reader picked', () => {
    const ana = ['lantern', 'kelp', 'wrack', 'cove', 'amber'];
    const bo = ['fog', 'trawler', 'salt', 'wick', 'headland'];
    const scored = scoreSneak({
        entries: [
            { userId: 'ana', words: ana, story: pieceFor(ana) },
            { userId: 'bo', words: bo, story: pieceFor(bo) }
        ],
        guesses: [
            { entryUserId: 'ana', readerId: 'bo', words: [ana[0], ana[2], ...BAIT] },
            { entryUserId: 'bo', readerId: 'ana', words: [bo[1], ...BAIT, 'bench'] }
        ],
        lang: 'en'
    });
    // Ana kept three of hers from Bo, and lost more on bait than she won on his.
    assert.deepEqual(scored.players, [
        { userId: 'ana', words: ana, story: pieceFor(ana), smuggled: 3, caught: -3, score: 0 },
        { userId: 'bo', words: bo, story: pieceFor(bo), smuggled: 4, caught: -1, score: 3 }
    ]);
    const anaPiece = scored.pieces[0];
    assert.deepEqual(
        anaPiece.words.map((one) => [one.word, one.caughtBy]),
        [
            [ana[0], ['bo']],
            [ana[1], []],
            [ana[2], ['bo']],
            [ana[3], []],
            [ana[4], []]
        ]
    );
    assert.deepEqual(anaPiece.reads, [{ readerId: 'bo', hits: [ana[0], ana[2]], decoys: BAIT, points: -1 }]);

    // A piece nobody read gives its writer nothing, and costs nobody anything.
    const unread = scoreSneak({ entries: [{ userId: 'ana', words: ana, story: pieceFor(ana) }], guesses: [], lang: 'en' });
    assert.deepEqual(unread.players[0], { userId: 'ana', words: ana, story: pieceFor(ana), smuggled: 0, caught: 0, score: 0 });

    // The table: by score, then by what was smuggled; a tie shares a place.
    const names = [
        { userId: 'ana', name: 'ANA' },
        { userId: 'bo', name: 'BO' },
        { userId: 'cleo', name: 'CLEO' }
    ];
    const table = sneakTable({ players: [...scored.players, { userId: 'cleo', words: [], story: '', smuggled: 1, caught: 1, score: 2 }] }, names, 'bo');
    assert.deepEqual(
        table.map((row) => [row.name, row.rank, row.smuggled, row.caught, row.score, row.mine]),
        [
            ['BO', 1, 4, -1, 3, true],
            ['CLEO', 2, 1, 1, 2, false],
            ['ANA', 3, 3, -3, 0, false]
        ]
    );
    const tied = sneakTable(
        {
            players: [
                { userId: 'ana', words: [], story: '', smuggled: 2, caught: 0, score: 2 },
                { userId: 'bo', words: [], story: '', smuggled: 0, caught: 2, score: 2 },
                { userId: 'cleo', words: [], story: '', smuggled: 1, caught: 0, score: 1 }
            ]
        },
        names
    );
    assert.deepEqual(tied.map((row) => [row.name, row.rank]), [
        ['ANA', 1],
        ['BO', 1],
        ['CLEO', 3]
    ]);
});

test('a room starts with a code of its own, in the starter’s language, and counts them in', async () => {
    const db = new SqliteD1();
    addUser(db, 'ana');
    const view = await createRoom(db, { userId: 'ana', locale: 'es', day: DAY });
    assert.ok(isCode(view.code));
    assert.equal(view.locale, 'es');
    assert.equal(view.status, 'writing');
    assert.equal(view.you, 'writing');
    // Without a display name, the username stands in, as on the Duel's board.
    assert.deepEqual(view.players, [{ userId: 'ana', name: 'ana', locked: false, mine: true, guessed: false }]);
    assert.equal(view.present, 1);
    assert.equal(view.result, null, 'nothing to show yet');
    assert.deepEqual(view.earlier, []);
    await refuses(createRoom(db, { userId: 'ana', locale: 'xx', day: DAY }), 400, 'bad_language');
});

test('players enter with the code, as loosely as they may type it, and are counted in', async () => {
    const { db, code } = await room(['ana', 'bo']);
    const typed = ` ${code.toLowerCase().slice(0, 3)} ${code.toLowerCase().slice(3)} `;
    const again = await joinRoom(db, { userId: 'bo', code: typed, day: DAY });
    assert.equal(again.present, 2);
    assert.equal(again.locked, 0);
    assert.deepEqual(
        again.players.map((one) => [one.name, one.locked, one.mine]),
        [
            ['ANA', false, false],
            ['BO', false, true]
        ]
    );
    // A code that is nobody's is refused, and a word that is not a code changes nobody's count.
    await refuses(joinRoom(db, { userId: 'bo', code: 'zzzzz', day: DAY }), 404, 'no_room');
    assert.equal((await memberCount(db, code)), 2);
    assert.equal(await readSneak(db, 'bo', 'zzzzz', DAY), null);
});


test('a round from deal to table: each is dealt five words of their own, locks, reads, and the room is scored', async () => {
    const { db, code } = await room(['ana', 'bo']);
    const ana = await prepare(db, code, 'ana');
    const bo = await prepare(db, code, 'bo');
    assert.equal(ana.prompt.text, PROMPT);
    for (const hand of [ana.words, bo.words]) {
        assert.equal(hand.length, SNEAK.wordsPerPlayer);
        assert.ok(hand.every((word) => SMUGGLE.wordCount === 5 && word.length >= 4));
    }
    assert.ok(ana.words.every((word) => !bo.words.includes(word)), 'no word is dealt to two players');
    // A hand, once dealt, is the player's.
    assert.deepEqual((await prepare(db, code, 'ana')).words, ana.words);

    // Before the round opens, a view carries the player's own words and nobody else's.
    const seen = await look(db, 'ana', code);
    assert.deepEqual(seen.words, ana.words);
    assert.deepEqual(seen.pieces, []);

    // The lock is checked again on the server.
    await refuses(lockSneak(db, { userId: 'ana', code, day: DAY, story: 'Too short.' }), 400, 'story_too_short');
    await refuses(lockSneak(db, { userId: 'ana', code, day: DAY, story: pieceFor(bo.words) }), 400, 'words_missing');
    // Nobody has dealt a third player anything.
    await refuses(lockSneak(db, { userId: 'cleo', code, day: DAY, story: pieceFor(bo.words) }), 403, 'not_a_member');

    let view = await lock(db, 'ana', code, ana.words);
    assert.equal(view.status, 'writing', 'the round waits for Bo');
    assert.equal(view.you, 'guessing');
    assert.equal(view.locked, 1);
    assert.deepEqual(view.players.map((one) => [one.name, one.locked]), [
        ['ANA', true],
        ['BO', false]
    ]);
    await refuses(lockSneak(db, { userId: 'ana', code, day: DAY, story: pieceFor(ana.words) }), 409, 'already_locked');
    await refuses(guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [...BAIT, 'bench', 'ticket'] }), 409, 'not_yet');

    // The last piece locked opens the round for reading.
    view = await lock(db, 'bo', code, bo.words);
    assert.equal(view.status, 'guessing');
    assert.equal(view.you, 'guessing');
    assert.equal(view.locked, 2);
    assert.deepEqual(
        view.pieces.map((one) => [one.userId, one.guessed]),
        [['ana', false]]
    );
    assert.equal(view.pieces[0].story, pieceFor(ana.words));
    assert.deepEqual(view.words, bo.words, 'still only the player’s own words');
    assert.equal('words' in view.pieces[0], false, 'and never a dealt word with a piece');
    assert.equal(view.result, null);

    // What a reader sends is checked: five different words, each one written in that piece, and not their own.
    const valid = [...BAIT, 'bench', 'ticket'];
    await refuses(guessSneak(db, { userId: 'bo', code, day: DAY, target: 'bo', words: valid }), 400, 'own_piece');
    await refuses(guessSneak(db, { userId: 'bo', code, day: DAY, target: 'cleo', words: valid }), 404, 'no_piece');
    await refuses(guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: valid.slice(0, 4) }), 400, 'words_count');
    await refuses(guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [...BAIT, 'bench', 'nowhere'] }), 400, 'word_not_in_piece');
    await refuses(guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [...BAIT, 'ticket', 'tickets'] }), 400, 'word_twice');

    // Bo reads Ana: two of her words, and three words of her own that were never dealt.
    view = await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [ana.words[0], ana.words[2], ...BAIT] });
    assert.equal(view.you, 'guessed', 'he has read the only other piece');
    assert.equal(view.status, 'guessing', 'Ana has not read yet');
    assert.deepEqual(
        view.players.map((one) => [one.name, one.locked, one.guessed]),
        [
            ['ANA', true, false],
            ['BO', true, true]
        ]
    );
    await refuses(guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: valid }), 409, 'already_guessed');

    // Ana reads Bo: one of his words, and four of his own.
    view = await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [bo.words[1], ...BAIT, 'bench'] });
    assert.equal(view.status, 'resolved');
    assert.equal(view.you, 'done');
    assert.equal(view.result?.players, 2);
    assert.deepEqual(view.result?.mine, { smuggled: 3, caught: -3, score: 0 });
    assert.deepEqual(
        view.result?.table.map((row) => [row.name, row.rank, row.smuggled, row.caught, row.score, row.mine]),
        [
            ['BO', 1, 4, -1, 3, false],
            ['ANA', 2, 3, -3, 0, true]
        ]
    );
    // Every piece now shows its five words, who spotted which, and what each reader picked.
    const anaPiece = view.result?.pieces.find((one) => one.userId === 'ana');
    const boPiece = view.result?.pieces.find((one) => one.userId === 'bo');
    assert.deepEqual(anaPiece?.words, ana.words);
    assert.deepEqual(anaPiece?.smuggled, [ana.words[1], ana.words[3], ana.words[4]]);
    assert.deepEqual(anaPiece?.spotted, [ana.words[0], ana.words[2]]);
    assert.deepEqual(anaPiece?.caughtBy.find((one) => one.word === ana.words[0]), { word: ana.words[0], names: ['BO'] });
    assert.deepEqual(anaPiece?.reads, [{ readerId: 'bo', name: 'BO', mine: false, hits: [ana.words[0], ana.words[2]], decoys: BAIT, points: -1 }]);
    assert.deepEqual(boPiece?.words, bo.words);
    assert.deepEqual(boPiece?.reads[0].hits, [bo.words[1]]);
    assert.equal(boPiece?.reads[0].mine, true);

    // Reading again, or locking, changes nothing now.
    await refuses(guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: valid }), 409, 'already_resolved');
    await refuses(lockSneak(db, { userId: 'bo', code, day: DAY, story: pieceFor(bo.words) }), 409, 'already_resolved');
    // The result stays to be read, the same from every look.
    assert.deepEqual((await look(db, 'ana', code)).result, view.result);
    assert.equal((await look(db, 'bo', code)).result?.mine.score, 3);
    // The day's board holds the two of them, best first.
    assert.deepEqual(
        (await getSneakBoard(db, 'en', DAY, { userId: 'ana' })).map((row) => [row.name, row.rank, row.score, row.mine]),
        [
            ['BO', 1, 3, false],
            ['ANA', 2, 0, true]
        ]
    );
    assert.deepEqual((await getSneakBoard(db, 'es', DAY)).map((row) => row.name), [], 'a board is per language');
});

test('nobody is told another’s words before the round is scored, not even by a preview', async () => {
    const { db, code } = await room(['ana', 'bo']);
    const hands = await dealt(db, code, ['ana', 'bo']);
    // Someone outside the room learns the language, how many are in, and whether the day has begun.
    const outside = await readSneak(db, null, code, DAY, { missKey: 'preview-1' });
    assert.equal(outside?.view, null);
    assert.deepEqual(outside?.preview, { locale: 'en', members: 2, full: false, status: 'writing' });
    const text = JSON.stringify([await look(db, 'ana', code), outside]);
    for (const word of hands.bo) assert.equal(text.includes(word), false, `${word} is Bo’s alone`);
    // The stored hands are the players' own.
    const rows = db.rows('SELECT user_id, words FROM sneak_entries ORDER BY user_id');
    assert.deepEqual(
        rows.map((row) => [row.user_id, JSON.parse(row.words)]),
        [
            ['ana', hands.ana],
            ['bo', hands.bo]
        ]
    );
});

test('whoever the room waits for, and who stays away two hours, is left out', async () => {
    const { db, code } = await room();
    const hands = await dealt(db, code, ['ana', 'bo', 'cleo']);
    await lock(db, 'ana', code, hands.ana);
    await lock(db, 'bo', code, hands.bo);
    assert.equal((await look(db, 'ana', code)).status, 'writing', 'Cleo is still counted in');

    // She has not been near the room for two hours: it goes on without her.
    awaySince(db, 'cleo');
    let view = await look(db, 'ana', code);
    assert.equal(view.status, 'guessing');
    assert.deepEqual(
        view.players.map((one) => one.name),
        ['ANA', 'BO']
    );
    assert.equal(db.rows('SELECT present FROM sneak_entries WHERE user_id = ?', 'cleo')[0].present, 0, 'and she is no longer counted in');
    // Her next look counts her back in, too late to write: she waits for the result with the others.
    assert.equal((await look(db, 'cleo', code)).you, 'writing');
    await refuses(guessSneak(db, { userId: 'cleo', code, day: DAY, target: 'ana', words: [...BAIT, 'bench', 'ticket'] }), 409, 'not_in');
    await refuses(lockSneak(db, { userId: 'cleo', code, day: DAY, story: pieceFor(hands.cleo) }), 409, 'already_resolved');

    await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [hands.bo[1], ...BAIT, 'bench'] });
    await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [hands.ana[0], hands.ana[2], ...BAIT] });
    view = await look(db, 'ana', code);
    assert.equal(view.status, 'resolved');
    assert.equal(view.result?.players, 2);
    assert.deepEqual(
        view.result?.table.map((row) => row.name),
        ['BO', 'ANA']
    );
    // The result is there for Cleo too, as one who did not play.
    const cleo = await look(db, 'cleo', code);
    assert.equal(cleo.you, 'late');
    assert.equal(cleo.result?.mine, null);
    assert.equal(cleo.result?.pieces.length, 2);
});

test('a reader who stays away takes nothing from the round, and gives nobody anything', async () => {
    const { db, code } = await room();
    const hands = await dealt(db, code, ['ana', 'bo', 'cleo']);
    for (const id of ['ana', 'bo', 'cleo']) await lock(db, id, code, hands[id]);
    await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [hands.bo[1], ...BAIT, 'bench'] });
    await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'cleo', words: hands.cleo });
    assert.equal((await look(db, 'ana', code)).you, 'guessed');
    assert.equal((await look(db, 'ana', code)).status, 'guessing', 'the other two have not read');

    awaySince(db, 'bo');
    awaySince(db, 'cleo');
    const view = await look(db, 'ana', code);
    assert.equal(view.status, 'resolved');
    assert.equal(view.result?.players, 3);
    // Nobody read Ana's piece, so nothing of hers got past anybody; she earned only by reading.
    assert.deepEqual(
        view.result?.table.map((row) => [row.name, row.smuggled, row.caught, row.score]),
        [
            ['BO', 4, 0, 4],
            ['ANA', 0, 2, 2],
            ['CLEO', 0, 0, 0]
        ]
    );
    assert.equal(view.you, 'done');
});

test('a day that ends with fewer than two pieces lapses; the code is the same the next day', async () => {
    const { db, code } = await room(['ana', 'bo']);
    const hands = await dealt(db, code, ['ana', 'bo']);
    await lock(db, 'ana', code, hands.ana);
    await sitOut(db, { userId: 'bo', code, day: DAY });

    const view = await look(db, 'ana', code, TOMORROW);
    assert.equal(view.date, TOMORROW);
    assert.equal(view.status, 'writing', 'a new round for the new day');
    assert.equal(view.you, 'writing');
    assert.deepEqual(view.words, [], 'dealt anew');
    assert.deepEqual(view.earlier, [{ date: DAY, status: 'lapsed', score: null }]);
    // Nobody locked twice over, and yesterday never opens for reading.
    assert.equal(db.rows('SELECT status FROM sneak_rounds')[0].status, 'lapsed');
});

test('sitting out, coming back, and leaving', async () => {
    const { db, code } = await room(['ana', 'bo']);
    const hands = await dealt(db, code, ['ana', 'bo']);

    // While writing: out until they come back, and the words dealt before are still theirs.
    let view = await sitOut(db, { userId: 'bo', code, day: DAY });
    assert.equal(view.you, 'out');
    assert.deepEqual(
        view.players.map((one) => one.name),
        ['ANA']
    );
    view = await joinRoom(db, { userId: 'bo', code, day: DAY });
    assert.equal(view.you, 'writing');
    assert.deepEqual(view.words, hands.bo);

    // A locked piece cannot be taken back, and once another is locked it keeps its player in the day.
    await lock(db, 'bo', code, hands.bo);
    await refuses(sitOut(db, { userId: 'bo', code, day: DAY }), 409, 'already_locked');
    await lock(db, 'ana', code, hands.ana);
    await refuses(leaveRoom(db, { userId: 'bo', code, day: DAY }), 409, 'already_locked');
    assert.equal((await listRooms(db, 'bo', DAY))[0].canLeave, false);

    // While reading: sitting out gives up reading, for nothing. The locked piece is still part of
    // the day, so its writer stays in the room until it is scored; they may come back and read.
    view = await sitOut(db, { userId: 'bo', code, day: DAY });
    assert.equal(view.you, 'out');
    assert.equal((await listRooms(db, 'bo', DAY))[0].canLeave, false);
    await refuses(leaveRoom(db, { userId: 'bo', code, day: DAY }), 409, 'already_locked');
    view = await joinRoom(db, { userId: 'bo', code, day: DAY });
    assert.equal(view.you, 'guessing');
    assert.equal(view.pieces.length, 1);

    // Alone with a locked piece, a player may close their day and go, piece and all.
    addUser(db, 'cleo', { name: 'CLEO' });
    const solo = await createRoom(db, { userId: 'cleo', locale: 'en', day: DAY });
    const cleo = await prepare(db, solo.code, 'cleo');
    await lock(db, 'cleo', solo.code, cleo.words);
    assert.equal((await listRooms(db, 'cleo', DAY))[0].canLeave, true);
    await leaveRoom(db, { userId: 'cleo', code: solo.code, day: DAY });
    await refuses(look(db, 'cleo', solo.code), 403, 'not_a_member');
    assert.deepEqual((await listRooms(db, 'cleo', DAY)).map((one) => one.code), []);
    const soloRound = db.rows('SELECT id FROM sneak_rounds WHERE room_id = (SELECT id FROM sneak_rooms WHERE code = ?)', solo.code)[0].id;
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM sneak_entries WHERE round_id = ?', soloRound)[0].n, 0, 'their piece went with them');
});

test('a room keeps its players from day to day, and the door lists it with how today stands', async () => {
    const { db, code } = await room(['ana', 'bo']);
    const hands = await dealt(db, code, ['ana', 'bo']);
    await lock(db, 'ana', code, hands.ana);
    let rooms = await listRooms(db, 'bo', DAY);
    assert.deepEqual(
        rooms.map((one) => [one.code, one.locale, one.members, one.status, one.present, one.locked, one.youLocked, one.canLeave]),
        [[code, 'en', 2, 'writing', 2, 1, false, true]]
    );
    rooms = await listRooms(db, 'ana', DAY);
    assert.equal(rooms[0].youLocked, true);
    assert.equal(rooms[0].canLeave, true, 'alone with a locked piece');
    await lock(db, 'bo', code, hands.bo);
    rooms = await listRooms(db, 'bo', DAY);
    assert.deepEqual(
        [rooms[0].status, rooms[0].locked, rooms[0].youGuessed, rooms[0].canLeave],
        ['guessing', 2, false, false]
    );
});

test('for the front page: how many of the player’s rooms are under way, and how many wait for them', async () => {
    const { db, code } = await room(['ana', 'bo']);
    const hands = await dealt(db, code, ['ana', 'bo']);
    assert.deepEqual(await sneakStatus(db, 'ana', DAY), { open: 1, waiting: 0 }, 'nobody has locked yet');
    assert.deepEqual(await sneakStatus(db, 'cleo', DAY), { open: 0, waiting: 0 });
    await lock(db, 'ana', code, hands.ana);
    assert.deepEqual(await sneakStatus(db, 'bo', DAY), { open: 1, waiting: 1 });
    assert.deepEqual(await sneakStatus(db, 'ana', DAY), { open: 1, waiting: 0 });
    await lock(db, 'bo', code, hands.bo);
    assert.deepEqual(await sneakStatus(db, 'bo', DAY), { open: 1, waiting: 1 }, 'now it waits for him to read');
    await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [hands.ana[0], hands.ana[2], ...BAIT] });
    assert.deepEqual(await sneakStatus(db, 'bo', DAY), { open: 1, waiting: 0 });
    assert.deepEqual(await sneakStatus(db, 'ana', TOMORROW), { open: 0, waiting: 0 }, 'yesterday is over');
});

test('limits: five rooms started a day, eight in a room, twenty rooms, thirty wrong codes', async () => {
    const db = new SqliteD1();
    await addDay(db);
    addUser(db, 'ana');
    for (let i = 1; i <= SNEAK.startsPerDay; i++) await createRoom(db, { userId: 'ana', locale: 'en', day: DAY });
    await refuses(createRoom(db, { userId: 'ana', locale: 'en', day: DAY }), 429, 'too_many_starts');
    assert.equal((await createRoom(db, { userId: 'ana', locale: 'en', day: TOMORROW })).status, 'writing', 'the next day is another day');

    // A room holds eight.
    const full = await createRoom(db, { userId: 'bo', locale: 'en', day: DAY });
    for (let i = 1; i < SNEAK.maxPlayers; i++) {
        addUser(db, `p${i}`);
        await joinRoom(db, { userId: `p${i}`, code: full.code, day: DAY });
    }
    assert.equal((await readSneak(db, null, full.code, DAY))?.preview?.full, true);
    const ninth = `p${SNEAK.maxPlayers}`;
    addUser(db, ninth);
    await refuses(joinRoom(db, { userId: ninth, code: full.code, day: DAY }), 409, 'room_full');

    // Twenty rooms is the most a player may be in.
    const starter = (i) => `starter-${i}`;
    let i = 0;
    while ((await listRooms(db, 'ana', DAY)).length < SNEAK.roomsPerMember) {
        const made = await createRoom(db, { userId: starter(i++), locale: 'en', day: DAY });
        await joinRoom(db, { userId: 'ana', code: made.code, day: DAY });
    }
    assert.equal((await listRooms(db, 'ana', DAY)).length, SNEAK.roomsPerMember);
    const over = await createRoom(db, { userId: starter(i), locale: 'en', day: DAY });
    await refuses(joinRoom(db, { userId: 'ana', code: over.code, day: DAY }), 429, 'too_many_rooms');

    // A code cannot be searched for: after thirty misses the answer is only "enough".
    for (let miss = 1; miss <= SNEAK.joinMissesPerDay; miss++) await refuses(joinRoom(db, { userId: 'bo', code: 'zzzzz', day: DAY }), 404, 'no_room');
    // A room he is in still answers, and is not a miss.
    assert.equal((await joinRoom(db, { userId: 'bo', code: full.code, day: DAY })).code, full.code);
    await refuses(joinRoom(db, { userId: 'bo', code: 'zzzzz', day: DAY }), 429, 'too_many_attempts');
    // A look at a room he is not in counts the same way.
    await assert.rejects(readSneak(db, 'bo', over.code, DAY), (error) => error instanceof DuelError && error.code === 'too_many_attempts');
});

test('guests play under a label, are capped by address, stay off the board, and their rooms move to an account', async () => {
    const db = new SqliteD1();
    await addDay(db, DAY, 'es');
    const started = await createRoom(db, { userId: GUEST_A, locale: 'es', day: DAY, startLimitKey: 'sneak-start-1', joinLimitKey: 'sneak-join-1' });
    const code = started.code;
    assert.equal(started.players[0].name, guestLabel(GUEST_A, 'es'));
    assert.match(String(started.players[0].name), /^Invitado [A-Z2-9]{4}$/);

    const joined = await joinRoom(db, { userId: GUEST_B, code, day: DAY, missKey: 'sneak-miss-1', joinLimitKey: 'sneak-join-1' });
    assert.equal(joined.present, 2);
    assert.deepEqual(
        joined.players.map((one) => one.name),
        [guestLabel(GUEST_A, 'es'), guestLabel(GUEST_B, 'es')]
    );

    const a = await prepare(db, code, GUEST_A);
    const b = await prepare(db, code, GUEST_B);
    await lock(db, GUEST_A, code, a.words);
    await lock(db, GUEST_B, code, b.words);
    let view = await guessSneak(db, { userId: GUEST_A, code, day: DAY, target: GUEST_B, words: b.words });
    assert.equal(view.status, 'guessing');
    view = await guessSneak(db, { userId: GUEST_B, code, day: DAY, target: GUEST_A, words: [a.words[0], ...BAIT, 'bench'] });
    assert.equal(view.status, 'resolved');
    assert.deepEqual(
        view.result?.table.map((row) => [row.name, row.score]),
        [
            [guestLabel(GUEST_A, 'es'), 9],
            [guestLabel(GUEST_B, 'es'), -3]
        ]
    );
    // Guests stay off the day's board.
    assert.deepEqual(await getSneakBoard(db, 'es', DAY), []);

    // Five rooms a day from one address, whoever they say they are.
    for (let i = 2; i <= SNEAK.startsPerDay; i++) {
        await createRoom(db, { userId: `anon:${String(i + 50).padStart(8, '0')}-0000-4000-8000-000000000000`, locale: 'es', day: DAY, startLimitKey: 'sneak-start-1' });
    }
    await refuses(
        createRoom(db, { userId: 'anon:77777777-0000-4000-8000-000000000000', locale: 'es', day: DAY, startLimitKey: 'sneak-start-1' }),
        429,
        'too_many_starts'
    );

    // When Guest A signs up, the room and its result move onto the account, under the name they chose.
    addUser(db, 'member-sneak', { username: 'marta', name: 'Marta' });
    await claimAnonymousWork(db, GUEST_A, 'member-sneak');
    assert.deepEqual((await listRooms(db, 'member-sneak', DAY)).map((one) => one.code), [code]);
    assert.deepEqual((await listRooms(db, GUEST_A, DAY)).map((one) => one.code), [], 'the guest holds it no longer');
    const mine = await look(db, 'member-sneak', code);
    assert.equal(mine.you, 'done');
    assert.deepEqual(mine.result?.mine, { smuggled: 4, caught: 5, score: 9 });
    assert.equal(mine.result?.pieces.find((one) => one.userId === 'member-sneak')?.name, 'Marta');
    assert.deepEqual(
        (await getSneakBoard(db, 'es', DAY, { userId: 'member-sneak' })).map((row) => [row.name, row.score, row.mine]),
        [['Marta', 9, true]]
    );
});
