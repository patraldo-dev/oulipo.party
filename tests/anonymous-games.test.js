// Tests for anonymous play across Duel, Siege, and full-site guest claim:
// guest labels, per-address Duel cap (the day's longest day: 30 opened
// rounds a day), rewrite
// ownership check, anonymous Siege hosting/joining/scoring, per-address Siege
// caps, 2-hour no-show resolution, and claimAnonymousWork across all games.
import test from 'node:test';
import assert from 'node:assert/strict';

import { analyze } from '../src/lib/oulipo/engine.js';
import { DUEL, SIDE_BET } from '../src/lib/oulipo/duel-rules.js';
import { SIEGE } from '../src/lib/oulipo/siege-rules.js';
import { guestLabel } from '../src/lib/server/guest.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import {
    DuelError,
    getBoard,
    lockDuel,
    prepareDuel,
    readCurrentDuel,
    readDayDuel,
    readOpenRound,
    rewriteDuel
} from '../src/lib/server/oulipo-duel.js';
import { addPurse, placeWager, readPurse } from '../src/lib/server/purse.js';
import {
    createRoom,
    joinRoom,
    listMemberRooms,
    lockSiege,
    prepareSiege,
    readSiege,
    stateOf
} from '../src/lib/server/siege.js';
import { ensureSmuggleDay, getSmuggleBoard, submitSmuggle } from '../src/lib/server/smuggle.js';
import { SCENES, SqliteD1, addPrompt, addUser, fakeAi } from './helpers.js';

const DAY = '2026-12-03';
const PROMPT_EN = 'Write about an unlocked boathouse at dawn and the oars left leaning by the door.';
const GUEST_A = 'anon:11111111-1111-4111-8111-111111111111';
const GUEST_B = 'anon:22222222-2222-4222-8222-222222222222';
const GUEST_C = 'anon:33333333-3333-4333-8333-333333333333';

test('guestLabel produces deterministic localized labels and returns null for members', () => {
    const en = guestLabel(GUEST_A, 'en');
    const es = guestLabel(GUEST_A, 'es');
    const fr = guestLabel(GUEST_A, 'fr');
    assert.match(en ?? '', new RegExp(`^Guest [${SIEGE.codeAlphabet}]{4}$`));
    assert.match(es ?? '', new RegExp(`^Invitado [${SIEGE.codeAlphabet}]{4}$`));
    assert.match(fr ?? '', new RegExp(`^Invité [${SIEGE.codeAlphabet}]{4}$`));
    assert.equal(en?.slice(-4), es?.slice(-4));
    assert.equal(en?.slice(-4), fr?.slice(-4));
    assert.equal(guestLabel(GUEST_A, 'en'), en);
    assert.notEqual(guestLabel(GUEST_A, 'en'), guestLabel(GUEST_B, 'en'));
    assert.equal(guestLabel('member-id-123', 'en'), null);
});

test('anonymous Duel: plays off the board, enforces round ownership on rewrite, caps the day’s exchanges per address, and claims cleanly', async () => {
    const db = new SqliteD1();
    const addr = 'duel-addr-hash-1';

    // Guest A opens a round (reusing an open round must NOT burn another slot).
    const prep1 = await prepareDuel(db, fakeAi([PROMPT_EN, SCENES.en.draft]), GUEST_A, 'en', DAY, { addressKey: addr });
    const prepAgain = await prepareDuel(db, fakeAi(), GUEST_A, 'en', DAY, { addressKey: addr });
    assert.equal(prepAgain.roundId, prep1.roundId);

    // Lock and rewrite work with zero row in "user"; guest stays off the board.
    const locked = await lockDuel(db, fakeAi(['vivid']), {
        userId: GUEST_A,
        locale: 'en',
        day: DAY,
        story: SCENES.en.story,
        ropes: SCENES.en.ropes,
        addressKey: addr
    });
    assert.equal(locked.hits, 3);
    assert.deepEqual(await getBoard(db, 'en', DAY), []);

    // Another player cannot call rewriteDuel on Guest A's roundId.
    await assert.rejects(
        () => rewriteDuel(db, fakeAi([SCENES.en.rewrite]), { userId: GUEST_B, day: DAY, roundId: locked.id }),
        (err) => err instanceof DuelError && err.status === 404 && err.code === 'no_round'
    );

    const rewritten = await rewriteDuel(db, fakeAi([SCENES.en.rewrite]), { userId: GUEST_A, day: DAY, roundId: locked.id });
    assert.equal(rewritten.rewrite.status, 'clean');

    // Address cap: 1 round already used on `addr`; fresh cookies open the rest of the day's longest day; the next is refused.
    const cap = DUEL.roundsPerDay;
    for (let i = 2; i <= cap; i++) {
        const g = `anon:${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
        await prepareDuel(db, fakeAi([`${PROMPT_EN} (${i})`, SCENES.en.draft]), g, 'en', DAY, { addressKey: addr });
    }
    await assert.rejects(
        () =>
            prepareDuel(
                db,
                fakeAi([PROMPT_EN, SCENES.en.draft]),
                'anon:99999999-0000-4000-8000-000000000000',
                'en',
                DAY,
                { addressKey: addr }
            ),
        (err) => err instanceof DuelError && err.status === 429 && err.code === 'round_limit'
    );

    // Guest A signs up as a brand-new member -> rounds, purse, and board standing transfer cleanly.
    await addUser(db, 'member-a', { username: 'alice', name: 'Alice', onBoard: 1 });
    const guestPurseBefore = await readPurse(db, GUEST_A);
    await claimAnonymousWork(db, GUEST_A, 'member-a');
    assert.equal((await readDayDuel(db, 'member-a', DAY)).rounds, 1);
    assert.equal(await readPurse(db, 'member-a'), guestPurseBefore);
    const board = await getBoard(db, 'en', DAY, { userId: 'member-a' });
    assert.equal(board.length, 1);
    assert.equal(board[0].name, 'Alice');
    assert.equal(board[0].mine, true);
});

test('claiming a guest Duel onto an existing member merges net purse delta without duplicating seed and drops conflicting open round', async () => {
    const db = new SqliteD1();
    await addUser(db, 'existing', { username: 'eli', name: 'Eli' });
    await addPurse(db, 'existing', 15); // 10 seed + 15 = 25

    // Existing member already has an open round today.
    const memberOpen = await prepareDuel(db, fakeAi([PROMPT_EN, SCENES.en.draft]), 'existing', 'en', DAY);

    // Guest B opens a round and stakes 4 points (purse 10 -> 6), then earns 5 (-> 11).
    // Claiming drops that open round and gives the 4 back first (-> 15), so what is
    // carried over is the 5 above the free starting purse.
    const guestOpen = await prepareDuel(db, fakeAi([PROMPT_EN, SCENES.en.draft]), GUEST_B, 'en', DAY);
    const words = analyze(SCENES.en.story, 'en').types;
    await placeWager(db, {
        roundId: guestOpen.roundId,
        userId: GUEST_B,
        locale: 'en',
        day: DAY,
        wordKey: words[0].key,
        wordForm: words[0].display,
        side: 'uses',
        stake: 4,
        odds: SIDE_BET.usesPays
    });
    await addPurse(db, GUEST_B, 5);

    await claimAnonymousWork(db, GUEST_B, 'existing');

    // Member keeps their own open round, guest's conflicting open round was removed and refunded before purse merge.
    const stillOpen = await readOpenRound(db, 'existing', DAY);
    assert.equal(stillOpen?.id, memberOpen.roundId);
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'writing' AND user_id = 'existing'`)[0].n, 1);
    // Purse = 25 (member) + (15 - 10) = 30 — never gets a free duplicate 10-point seed!
    assert.equal(await readPurse(db, 'existing'), 30);
});

test('anonymous Siege: guests host, preview, join, display generated labels, cap by address, settle after 2h no-show, and claim on sign-up', async () => {
    const db = new SqliteD1();
    addPrompt(db, DAY, 'en', PROMPT_EN);

    // Guest A starts a room; Guest B previews without any cookie yet (userId=null), then joins.
    const created = await createRoom(db, {
        userId: GUEST_A,
        locale: 'en',
        day: DAY,
        startLimitKey: 'siege-start-1',
        joinLimitKey: 'siege-join-1'
    });
    assert.equal(created.players[0].name, guestLabel(GUEST_A, 'en'));

    const preview = await readSiege(db, null, created.code, DAY, { missKey: 'siege-miss-1' });
    assert.equal(preview?.view, null);
    assert.deepEqual(preview?.preview, { locale: 'en', members: 1, full: false });

    const joinedB = await joinRoom(db, {
        userId: GUEST_B,
        code: created.code,
        day: DAY,
        missKey: 'siege-miss-1',
        joinLimitKey: 'siege-join-2'
    });
    assert.equal(joinedB.players.length, 2);
    assert.ok(joinedB.players.some((p) => p.name === guestLabel(GUEST_A, 'en')));
    assert.ok(joinedB.players.some((p) => p.name === guestLabel(GUEST_B, 'en')));

    // Guest C also joins, then walks away without locking.
    await joinRoom(db, { userId: GUEST_C, code: created.code, day: DAY });
    await prepareSiege(db, fakeAi([SCENES.en.draft]), { userId: GUEST_A, code: created.code, day: DAY });

    await lockSiege(db, fakeAi(), { userId: GUEST_A, code: created.code, day: DAY, story: SCENES.en.story, ropes: SCENES.en.ropes });
    const afterB = await lockSiege(db, fakeAi(), {
        userId: GUEST_B,
        code: created.code,
        day: DAY,
        story: SCENES.en.story,
        ropes: ['lighthouse', 'gull']
    });
    assert.equal(afterB.status, 'writing', 'still waiting for Guest C right after locking');

    // The others locked long ago, but Guest C only just looked at the room: not left out.
    db.db.prepare("UPDATE siege_entries SET locked_at = datetime('now', '-125 minutes') WHERE locked_at IS NOT NULL").run();
    assert.equal((await stateOf(db, GUEST_A, created.code, DAY)).status, 'writing', 'someone who was just here is waited for');

    // Guest C has now been away for over two hours with two locked: the room stops waiting.
    db.db.prepare("UPDATE siege_entries SET updated_at = datetime('now', '-125 minutes') WHERE locked_at IS NULL").run();
    const settled = await stateOf(db, GUEST_A, created.code, DAY);
    assert.equal(settled.status, 'resolved');
    assert.equal(settled.result?.players, 2);
    assert.ok(settled.result?.table.some((r) => r.name === guestLabel(GUEST_A, 'en')));
    assert.ok(settled.result?.table.some((r) => r.name === guestLabel(GUEST_B, 'en')));

    // Guest C sees 'late' cleanly.
    const cView = await stateOf(db, GUEST_C, created.code, DAY);
    assert.equal(cView.you, 'late');

    // Per-address start cap: 1 start already counted on 'siege-start-1'; 4 more succeed, 6th fails even with fresh guest IDs.
    for (let i = 2; i <= SIEGE.startsPerDay; i++) {
        await createRoom(db, {
            userId: `anon:${String(i + 50).padStart(8, '0')}-0000-4000-8000-000000000000`,
            locale: 'en',
            day: DAY,
            startLimitKey: 'siege-start-1'
        });
    }
    await assert.rejects(
        () =>
            createRoom(db, {
                userId: 'anon:77777777-0000-4000-8000-000000000000',
                locale: 'en',
                day: DAY,
                startLimitKey: 'siege-start-1'
            }),
        (err) => err instanceof DuelError && err.status === 429 && err.code === 'too_many_starts'
    );

    // When Guest A signs up, their Siege room & result move onto their account and display their real name!
    await addUser(db, 'member-siege', { username: 'marta', name: 'Marta' });
    // Also put a Smuggle entry on Guest A to prove claimAnonymousWork transfers Smuggle + Siege together.
    const smuggleDayRow = await ensureSmuggleDay(db, fakeAi([PROMPT_EN, SCENES.en.story]), DAY, 'en');
    const smuggleWords = JSON.parse(String(smuggleDayRow.words));
    const smuggleStory =
        `Near the quiet dock at sunrise we spoke of ${smuggleWords[0]} and watched the mist lift over ${smuggleWords[1]}. ` +
        `A stray oar leaned beside ${smuggleWords[2]} while a gull circled near ${smuggleWords[3]} and lingered over ${smuggleWords[4]} ` +
        `before the harbour bell rang across the water and woke the sleepy boathouse.`;
    await submitSmuggle(db, fakeAi([JSON.stringify({ guesses: ['harbour', 'sunrise', 'mist', 'dock', 'bell'] }), 'Clean sweep!']), {
        userId: GUEST_A,
        locale: 'en',
        day: DAY,
        story: smuggleStory
    });

    await claimAnonymousWork(db, GUEST_A, 'member-siege');

    const rooms = await listMemberRooms(db, 'member-siege', DAY);
    assert.equal(rooms.length, 1);
    assert.equal(rooms[0].code, created.code);
    const afterClaimView = await stateOf(db, 'member-siege', created.code, DAY);
    assert.ok(afterClaimView.result?.table.some((r) => r.name === 'Marta' && r.mine));
    const smuggleBoard = await getSmuggleBoard(db, 'en', DAY, { userId: 'member-siege' });
    assert.equal(smuggleBoard.length, 1);
    assert.equal(smuggleBoard[0].name, 'Marta');
});

test('a guest’s duels of a day follow the member’s when the guest signs in: the member’s first stays the day’s', async () => {
    const db = new SqliteD1();
    await addUser(db, 'member-a', { username: 'ana', name: 'Ana', onBoard: 1 });
    const es = 'Escribe sobre una puerta dejada abierta en la última noche de invierno, y lo que entra por ella.';
    // The member lost the first exchange of the day's duel, and left it open.
    await prepareDuel(db, fakeAi([es, SCENES.es.draft]), 'member-a', 'es', DAY);
    await lockDuel(db, fakeAi(), { userId: 'member-a', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['padre'] });
    // The guest, on the same browser, played a whole duel of their own: two exchanges taken.
    const ropes = analyze(SCENES.es.story, 'es').types.map((type) => type.key);
    for (let exchange = 0; exchange < 2; exchange++) {
        await prepareDuel(db, fakeAi([es, SCENES.es.draft]), GUEST_A, 'es', DAY);
        await lockDuel(db, fakeAi(), { userId: GUEST_A, locale: 'es', day: DAY, story: SCENES.es.story, ropes });
    }
    await claimAnonymousWork(db, GUEST_A, 'member-a');
    const day = await readDayDuel(db, 'member-a', DAY);
    assert.deepEqual([day.mine, day.his, day.rounds, day.decided], [0, 1, 1, false], 'the day is still the member’s first duel, open');
    const current = await readCurrentDuel(db, 'member-a', DAY);
    assert.deepEqual([current.no, current.mine, current.his, current.rounds, current.decided, current.winner], [2, 2, 0, 2, true, 'you'], 'and the guest’s follows it');
});
