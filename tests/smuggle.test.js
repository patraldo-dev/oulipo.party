// Unit and server-flow tests for Smuggle (inflection matching, deterministic
// 5-word picking, 3-color reveal segments, blind detective parsing/scoring,
// daily caching, validation gates, board ranking, and the customs scanner).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    SMUGGLE,
    checkSubmission,
    dealingPool,
    matchSmuggleWords,
    pickFiveWords,
    scoreGuesses,
    smuggleSegments,
    smuggleKeys,
    wordsMatch
} from '../src/lib/oulipo/smuggle-rules.js';
import { tokenize } from '../src/lib/oulipo/engine.js';
import { cleanNote, parseDetectiveAnswer } from '../src/lib/server/smuggle-gulliver.js';
import { SNIFF_MODEL, sniffWords } from '../src/lib/server/sniffer.js';
import {
    claimAnonymousReplays,
    claimAnonymousSmuggle,
    ensureSmuggleDay,
    getSmuggleBoard,
    prepareReplay,
    publicDayView,
    readOpenReplay,
    readSmuggleEntry,
    smuggleReplayClockKey,
    smuggleReplayClockRound,
    submitReplay,
    submitSmuggle
} from '../src/lib/server/smuggle.js';
import { openClock } from '../src/lib/server/clock.js';
import { askedRound } from '../src/routes/api/clock/_clock.js';
import { getToday } from '../src/lib/server/day.js';
import { SqliteD1, addUser, fakeAi } from './helpers.js';

const EN_PROMPT = 'The ferry is delayed by fog, and the only open counter sells lukewarm soup.';
const EN_DRAFT =
    'A damp stillness draped the terminal while travellers lingered beside frosted glass. ' +
    'Behind the aluminum counter, a sympathetic clerk ladled pale broth into paper cups, ' +
    'offering quiet solace to anyone shivering near the turnstile. Somewhere beyond the breakwater, ' +
    'a distant horn echoed through obscuring mist as gulls circled an empty bollard. ' +
    'An elderly violinist approached the bench, tightening a brass clasp on his case before humming ' +
    'a melody shrouded in patience and salt air.';

const ES_PROMPT = 'Encuentras una llave pegada debajo del tercer escalón de una casa que dejaste atrás.';
const ES_DRAFT =
    'La madera crujía bajo mis botas mientras el polvo flotaba en la penumbra del zaguán. ' +
    'Una linterna oxidada descansaba sobre la barandilla junto a un cuaderno manchado de humedad. ' +
    'Caminando despacio por el pasillo estrecho, recordé la campana del patio y la brisa salada ' +
    'que atravesaba las persianas cada otoño. Al girar la cerradura, un murmullo tibio pareció ' +
    'despertar los retratos dormidos detrás del espejo.';

const FR_PROMPT = 'Un inconnu oublie un parapluie sur le siège voisin alors que les portes du train se ferment.';
const FR_DRAFT =
    'Le wagon glissait lentement le long du quai désert sous une pluie fine et obstinée. ' +
    'Une lanterne tremblait près du guichet tandis qu’un voyageur murmurait une chanson ancienne. ' +
    'La poignée de cuivre gardait encore la chaleur d’une main pressée, et la doublure écarlate ' +
    'rappelait un théâtre oublié au bord du fleuve. Au loin, une cloche résonnait dans la brume ' +
    'épaisse qui enveloppait les faubourgs silencieux.';

describe('smuggle-rules: inflection-aware matching across en/es/fr', () => {
    it('matches English regular and irregular verb inflections without false short merges', () => {
        assert.equal(wordsMatch('hover', 'hovering', 'en'), true);
        assert.equal(wordsMatch('whispered', 'whispering', 'en'), true);
        assert.equal(wordsMatch('passed', 'pass', 'en'), true);
        assert.equal(wordsMatch('rewrite', 'rewriting', 'en'), true);
        assert.equal(wordsMatch('stopped', 'stopping', 'en'), true);
        assert.equal(wordsMatch('carried', 'carry', 'en'), true);
        assert.equal(wordsMatch('obscuring', 'obscured', 'en'), true);
        assert.equal(wordsMatch('went', 'go', 'en'), true);
        assert.equal(wordsMatch('hop', 'hope', 'en'), false);
        assert.equal(wordsMatch('hop', 'hoping', 'en'), false);
    });

    it('matches Spanish verb forms and accents', () => {
        assert.equal(wordsMatch('caminar', 'caminando', 'es'), true);
        assert.equal(wordsMatch('susurró', 'susurrando', 'es'), true);
        assert.equal(wordsMatch('querida', 'querer', 'es'), true);
        assert.equal(wordsMatch('linterna', 'linternas', 'es'), true);
    });

    it('matches French verb forms and accents', () => {
        assert.equal(wordsMatch('murmurer', 'murmurait', 'fr'), true);
        assert.equal(wordsMatch('murmuré', 'murmurant', 'fr'), true);
        assert.equal(wordsMatch('allé', 'aller', 'fr'), true);
        assert.equal(wordsMatch('lanterne', 'lanternes', 'fr'), true);
    });
});

describe('smuggle-rules: pickFiveWords, scoring, and 3-color segments', () => {
    it('picks 5 distinctive non-prompt words deterministically for en, es, fr', () => {
        for (const [lang, prompt, draft] of [
            ['en', EN_PROMPT, EN_DRAFT],
            ['es', ES_PROMPT, ES_DRAFT],
            ['fr', FR_PROMPT, FR_DRAFT]
        ]) {
            const a = pickFiveWords(draft, prompt, lang, `2026-12-03:${lang}`);
            const b = pickFiveWords(draft, prompt, lang, `2026-12-03:${lang}`);
            assert.deepEqual(a, b);
            assert.equal(a.length, SMUGGLE.wordCount);
            assert.equal(new Set(a).size, SMUGGLE.wordCount);
            // None of the picked words may match a word already in the prompt.
            const promptMatches = matchSmuggleWords(prompt, a, lang);
            assert.ok(
                promptMatches.every((m) => !m.found),
                `${lang}: picked a prompt word: ${JSON.stringify(promptMatches)}`
            );
        }
    });

    it('deals from the whole pool: over two thousand days, as many different hands as the pool allows', () => {
        // Forty rich words, so that each of the five slices holds eight — the width at which the deal, while it drew
        // from the low bits of its generator, gave eight hands in 32,768.
        const words = 'bramplet quivonade torbiscul fandelune morvacel pributox salvedra glimphore yevroskat dunavelle chortibax flunembar voprecid halswimek grendolup zimbarvel orquatine belmatrox curphenlad rivastole nuphragine dolwetsar kepolumba stravorend tylgumex vandsoric plubrennar ogilvastem quefhilor masdarbent hilvocrene trobelsapur fenquagord luswemba xarnoveld tephruscam bidrolume kwastefenn jorvipale umbrachet'.split(' ');
        const piece = `${words.join(' ')}.`;
        const pool = dealingPool(piece, '', 'en');
        assert.equal(pool.length, 40, 'forty words to deal from');
        const width = pool.length / SMUGGLE.wordCount;
        /** @type {Map<string, number>} */
        const hands = new Map();
        for (let day = 1; day <= 2000; day++) {
            const hand = pickFiveWords(piece, '', 'en', `2027-${String(day).padStart(4, '0')}:en`);
            // One word out of each slice of the pool, in the order of the text.
            assert.deepEqual(
                hand.map((word) => Math.floor(pool.findIndex((one) => one.display === word) / width)),
                [0, 1, 2, 3, 4]
            );
            hands.set(hand.join(' '), (hands.get(hand.join(' ')) ?? 0) + 1);
        }
        const most = Math.max(...hands.values());
        assert.ok(hands.size >= 1500, `${hands.size} different hands in 2,000 days`);
        assert.ok(most <= 20, `the most frequent hand came ${most} times in 2,000 days`);
    });

    it('filters hallucinated guesses, scores hits/decoys, and produces non-overlapping segments', () => {
        const story =
            'Beside the shrouded pier, a sympathetic baker poured tea while obscuring clouds hid the lantern. ' +
            'Two gulls approached the velvet awning, seeking solace from the harbour gale.';
        const targets = ['shrouded', 'sympathetic', 'obscuring', 'approached', 'solace'];
        const scored = scoreGuesses(
            story,
            targets,
            ['sympathetic', 'velvet', 'solace', 'hallucinated_word', 'lantern', 'awning'],
            'en'
        );
        assert.deepEqual(scored.spotted, ['sympathetic', 'solace']);
        assert.deepEqual(scored.smuggledWords, ['shrouded', 'obscuring', 'approached']);
        assert.deepEqual(scored.decoys, ['velvet', 'lantern', 'awning']);
        assert.equal(scored.smuggled, 3);
        assert.equal(scored.spottedCount, 2);
        assert.ok(!scored.guesses.includes('hallucinated_word'));

        const segs = smuggleSegments(story, scored.smuggledWords, scored.spotted, scored.decoys, 'en');
        // Joining every segment reproduces the full story verbatim.
        assert.equal(segs.map((s) => s.text).join(''), story);
        const byKind = (kind) => segs.filter((s) => s.kind === kind).map((s) => s.text.toLowerCase());
        assert.deepEqual(byKind('caught'), ['sympathetic', 'solace']);
        assert.deepEqual(byKind('smuggled'), ['shrouded', 'obscuring', 'approached']);
        assert.deepEqual(byKind('decoy'), ['lantern', 'velvet', 'awning']);
    });
});

describe('smuggle-gulliver: parseDetectiveAnswer and cleanNote', () => {
    it('parses strict JSON, fenced JSON, and bare arrays gracefully', () => {
        const a = parseDetectiveAnswer('{"guesses": ["velvet", "solace"], "note": "  \\"Velvet felt theatrical.\\" "}');
        assert.deepEqual(a.guesses, ['velvet', 'solace']);
        assert.equal(a.note, 'Velvet felt theatrical.');

        const b = parseDetectiveAnswer('```json\n{"guesses": ["Lantern", "Bollard"]}\n```');
        assert.deepEqual(b.guesses, ['lantern', 'bollard']);
        assert.equal(b.note, '');

        const c = parseDetectiveAnswer('["alpha", "beta", "gamma"]');
        assert.deepEqual(c.guesses, ['alpha', 'beta', 'gamma']);
        assert.equal(c.note, '');
    });

    it('cleans speaker prefixes, quotes, suffixes, and accidental JSON wrappers', () => {
        assert.equal(
            cleanNote('Gulliver: "I stared right at compass while the rest walked past me." — Gulliver'),
            'I stared right at compass while the rest walked past me.'
        );
        assert.equal(cleanNote('{"note": "Caught one, fell for two."}'), 'Caught one, fell for two.');
        assert.equal(cleanNote('{"guesses": ["only"]}'), '');
    });
});

describe('smuggle server flow', () => {
    /** Build a valid 55-word piece containing every target word (with an inflected verb!). */
    function buildPiece(words) {
        return (
            `We waited by the rain-slicked dock while the clerk stacked chipped mugs behind the warm counter. ` +
            `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
            `near the quiet ticket window. Someone folded a damp newspaper beside ${words[2]} and tapped a brass ` +
            `compass on the bench, speaking of ${words[3]} before the ferry bell echoed across ${words[4]} and the dark water.`
        );
    }

    it('caches one daily puzzle per language and never leaks gulliver_piece in publicDayView', async () => {
        const db = new SqliteD1();
        const ai = fakeAi([EN_PROMPT, EN_DRAFT]);
        const row1 = await ensureSmuggleDay(db, ai, '2026-12-03', 'en');
        const row2 = await ensureSmuggleDay(db, ai, '2026-12-03', 'en');
        assert.equal(row1.id, row2.id);
        // Only prompt + proofread + draft ran once; second call hit the cache.
        assert.equal(ai.calls.length, 3);

        const view = publicDayView(row1);
        assert.equal(view.prompt, EN_PROMPT);
        assert.equal(view.words.length, 5);
        assert.equal('gulliverPiece' in view, false);
        assert.equal('gulliver_piece' in view, false);
    });

    it('validates story length, required words, and duplicate submissions', async () => {
        const db = new SqliteD1();
        await addUser(db, 'u1', { username: 'alice', name: 'Alice' });
        const ai = fakeAi([EN_PROMPT, EN_DRAFT]);
        const dayRow = await ensureSmuggleDay(db, ai, '2026-12-03', 'en');
        const words = JSON.parse(dayRow.words);

        await assert.rejects(
            () => submitSmuggle(db, ai, { userId: 'u1', locale: 'en', day: '2026-12-03', story: 'Too short.' }),
            (err) => err.code === 'story_too_short' && err.status === 400
        );

        const tooLong = Array.from({ length: 160 }, (_, i) => `word${i}`).join(' ');
        await assert.rejects(
            () => submitSmuggle(db, ai, { userId: 'u1', locale: 'en', day: '2026-12-03', story: tooLong }),
            (err) => err.code === 'story_too_long' && err.status === 400
        );

        const missingOne = buildPiece([...words.slice(0, 4), 'ordinary']);
        await assert.rejects(
            () => submitSmuggle(db, ai, { userId: 'u1', locale: 'en', day: '2026-12-03', story: missingOne }),
            (err) => err.code === 'words_missing' && err.status === 400
        );
    });

    it('runs blind detective, stores reveal, ranks board by smuggled then tightness, and respects opt-out', async () => {
        const db = new SqliteD1();
        await addUser(db, 'u1', { username: 'alice', name: 'Alice', onBoard: 1 });
        await addUser(db, 'u2', { username: 'bob', name: 'Bob', onBoard: 1 });
        await addUser(db, 'u3', { username: 'carol', name: 'Carol', onBoard: 0 });

        const dayAi = fakeAi([EN_PROMPT, EN_DRAFT]);
        const dayRow = await ensureSmuggleDay(db, dayAi, '2026-12-03', 'en');
        const words = JSON.parse(dayRow.words);

        // Alice writes a tighter piece (~58w); Gulliver spots 1 of 5 and falls for "compass", "chipped", "ticket".
        const aliceStory = buildPiece(words);
        assert.equal(checkSubmission(aliceStory, words, 'en').ready, true);
        const aliceAi = fakeAi([
            JSON.stringify({ guesses: [words[0], 'compass', 'chipped', 'ticket', 'nonexistent'] }),
            'I kept eyeing that brass compass while four of your real words strolled right past me.'
        ]);
        const aliceEntry = await submitSmuggle(db, aliceAi, {
            userId: 'u1',
            locale: 'en',
            day: '2026-12-03',
            story: aliceStory
        });

        // No scanner answered, so he guessed blind. Confirm the guess was genuinely
        // blind, while the reaction saw the exact scored outcome.
        const asked = aliceAi.calls.filter((call) => call.model !== SNIFF_MODEL);
        assert.equal(asked.length, 2);
        assert.equal(aliceAi.calls[0].model, SNIFF_MODEL);
        const detPrompt = asked[0].input.messages.map((m) => m.content).join('\n');
        assert.equal(detPrompt.includes(EN_DRAFT), false);
        assert.equal(detPrompt.includes('Secret words that slipped past you'), false);
        const reactPrompt = asked[1].input.messages.map((m) => m.content).join('\n');
        assert.match(reactPrompt, /4 of 5 smuggled past you/);
        assert.ok(reactPrompt.includes(words[0]));
        assert.ok(reactPrompt.includes('compass'));

        assert.equal(aliceEntry.smuggled, 4);
        assert.equal(aliceEntry.spottedCount, 1);
        assert.deepEqual(aliceEntry.spotted, [words[0]]);
        assert.deepEqual(aliceEntry.decoys, ['compass', 'chipped', 'ticket']);
        assert.equal(aliceEntry.gulliverPiece, EN_DRAFT);
        assert.match(aliceEntry.note, /compass/);

        // Reloading the same day returns the exact stored entry.
        const reloaded = await readSmuggleEntry(db, 'u1', '2026-12-03', 'en');
        assert.deepEqual(reloaded, aliceEntry);

        // Second submission the same day is refused cleanly with 409.
        await assert.rejects(
            () => submitSmuggle(db, aliceAi, { userId: 'u1', locale: 'en', day: '2026-12-03', story: aliceStory }),
            (err) => err.code === 'already_submitted' && err.status === 409
        );

        // Bob also gets 4/5 smuggled, but with a LONGER piece — Alice should rank ahead of Bob.
        // Also proves a failing reaction call never fails the round.
        const bobStory =
            aliceStory +
            ' Meanwhile the rain kept drumming softly on the corrugated tin roof above the quiet benches and empty lockers.';
        const bobAi = fakeAi([
            JSON.stringify({ guesses: [words[1], 'lockers', 'benches', 'compass', 'ticket'] }),
            new Error('reaction timed out')
        ]);
        const bobEntry = await submitSmuggle(db, bobAi, { userId: 'u2', locale: 'en', day: '2026-12-03', story: bobStory });
        assert.equal(bobEntry.smuggled, 4);
        assert.equal(bobEntry.note, '');

        // Carol gets 5/5 smuggled, but opted out of the scoreboard — must never appear on the board.
        const carolAi = fakeAi([
            JSON.stringify({ guesses: ['compass', 'chipped', 'ticket', 'mugs', 'bench'] }),
            'Clean sweep — I spent the whole time staring at chipped mugs.'
        ]);
        await submitSmuggle(db, carolAi, { userId: 'u3', locale: 'en', day: '2026-12-03', story: aliceStory });

        const board = await getSmuggleBoard(db, 'en', '2026-12-03', { userId: 'u2' });
        assert.equal(board.length, 2);
        assert.equal(board[0].name, 'Alice');
        assert.equal(board[0].mine, false);
        assert.equal(board[1].name, 'Bob');
        assert.equal(board[1].mine, true);
        assert.ok(board[0].wordCount < board[1].wordCount);
    });

    it('lets anonymous guests play, excludes them from the board, caps per-IP attempts, and transfers on sign-up', async () => {
        const db = new SqliteD1();
        await addUser(db, 'new_member', { username: 'dana', name: 'Dana', onBoard: 1 });
        await addUser(db, 'existing', { username: 'eli', name: 'Eli', onBoard: 1 });

        const dayAi = fakeAi([EN_PROMPT, EN_DRAFT]);
        const dayRow = await ensureSmuggleDay(db, dayAi, '2026-12-03', 'en');
        const words = JSON.parse(dayRow.words);
        const story = buildPiece(words);

        // Anonymous guest plays with zero account — never appears on board, kept on reload, blocked from 2nd submit.
        const guestId = 'anon:11111111-1111-4111-8111-111111111111';
        const ipHash = 'deadbeefhash';
        const guestAi = fakeAi([
            JSON.stringify({ guesses: [words[0], 'compass', 'ticket', 'mugs', 'bench'] }),
            'That compass threw me right off the trail.'
        ]);
        const entry = await submitSmuggle(db, guestAi, {
            userId: guestId,
            locale: 'en',
            day: '2026-12-03',
            story,
            anonymousIpHash: ipHash
        });
        assert.equal(entry.smuggled, 4);
        assert.deepEqual(await readSmuggleEntry(db, guestId, '2026-12-03', 'en'), entry);
        assert.deepEqual(await getSmuggleBoard(db, 'en', '2026-12-03'), []);

        await assert.rejects(
            () => submitSmuggle(db, guestAi, { userId: guestId, locale: 'en', day: '2026-12-03', story, anonymousIpHash: ipHash }),
            (err) => err.code === 'already_submitted' && err.status === 409
        );

        // When the guest signs up as Dana, their entry moves onto Dana's account and appears on the board!
        const claimed = await claimAnonymousSmuggle(db, guestId, 'new_member');
        assert.equal(claimed, 1);
        assert.equal(await readSmuggleEntry(db, guestId, '2026-12-03', 'en'), null);
        assert.equal((await readSmuggleEntry(db, 'new_member', '2026-12-03', 'en'))?.id, entry.id);
        const board = await getSmuggleBoard(db, 'en', '2026-12-03', { userId: 'new_member' });
        assert.equal(board.length, 1);
        assert.equal(board[0].name, 'Dana');
        assert.equal(board[0].mine, true);

        // If an existing member already played today, claiming a duplicate guest entry keeps the member's own entry cleanly.
        const eliAi = fakeAi([JSON.stringify({ guesses: ['compass', 'ticket', 'mugs', 'bench', 'dock'] }), 'Clean sweep!']);
        const eliEntry = await submitSmuggle(db, eliAi, { userId: 'existing', locale: 'en', day: '2026-12-03', story });
        const guest2 = 'anon:22222222-2222-4222-8222-222222222222';
        await submitSmuggle(db, fakeAi([JSON.stringify({ guesses: words }), 'Caught all five today.']), {
            userId: guest2,
            locale: 'en',
            day: '2026-12-03',
            story,
            anonymousIpHash: ipHash
        });
        assert.equal(await claimAnonymousSmuggle(db, guest2, 'existing'), 0);
        assert.equal((await readSmuggleEntry(db, 'existing', '2026-12-03', 'en'))?.id, eliEntry.id);

        // Exhaust the remaining slots of the address (2 already used on ipHash) → the attempt past the limit returns terse 429 detective_failed.
        for (let i = 3; i <= SMUGGLE.anonDailyIpLimit; i++) {
            await submitSmuggle(db, fakeAi([JSON.stringify({ guesses: ['compass'] }), 'Fell for compass.']), {
                userId: `anon:${i}0000000-0000-4000-8000-000000000000`,
                locale: 'en',
                day: '2026-12-03',
                story,
                anonymousIpHash: ipHash
            });
        }
        await assert.rejects(
            () =>
                submitSmuggle(db, fakeAi([JSON.stringify({ guesses: ['compass'] }), 'Blocked.']), {
                    userId: 'anon:99999999-9999-4999-8999-999999999999',
                    locale: 'en',
                    day: '2026-12-03',
                    story,
                    anonymousIpHash: ipHash
                }),
            (err) => err.code === 'detective_failed' && err.status === 429
        );
    });
});

describe('Gulliver’s customs scanner', () => {
    const SCAN_DAY = '2026-12-06';
    const NAKED = ['threshold', 'pendulum', 'obsidian'];
    const KEPT = ['drift', 'mend'];
    // Three of the day's words sit alone; two have a form of their own family beside them.
    const SCAN_STORY =
        'A man sat by a door with a cup of tea. He had come to a threshold and did not know why. ' +
        'A pendulum hung from a beam and kept its time. He felt for a piece of obsidian in his coat and held it tight. ' +
        'Drift let his mind drift, and drifted far. He would mend what he could, mending it bit by bit, and then let the day go dark.';

    /**
     * A stand-in for the model the scanner uses. A word's meaning is the keys
     * that make it its family, and a text's is the sum of its words'; so a
     * word fits a stretch of prose exactly as well as one of its own family
     * is in it, and nothing else makes it fit.
     */
    function standInScanner() {
        const WIDTH = 1024;
        const dims = new Map();
        const vectorOf = (text) => {
            const vector = new Array(WIDTH).fill(0);
            for (const tok of tokenize(text, 'en', { verbs: /** @type {const} */ ('families') })) {
                if (!tok.content) continue;
                for (const key of smuggleKeys(tok.form, 'en', tok.key)) {
                    if (!dims.has(key)) dims.set(key, dims.size);
                    vector[dims.get(key)] += 1;
                }
            }
            assert.ok(dims.size < WIDTH, 'every key has a place of its own');
            return vector;
        };
        const seen = [];
        return {
            seen,
            answer(input) {
                seen.push(input.text);
                return { data: input.text.map(vectorOf), shape: [input.text.length, WIDTH] };
            }
        };
    }

    const addScanDay = (db, words) =>
        db
            .prepare('INSERT INTO smuggle_days (id, locale, smuggle_date, prompt_text, gulliver_piece, words, model) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind('day-scan', 'en', SCAN_DAY, EN_PROMPT, 'Not read in these tests.', JSON.stringify(words), 'test')
            .run();

    it('ranks the words of a piece, the ones least at home in it first, and never sees the five words', async () => {
        const scanner = standInScanner();
        const scanned = await sniffWords({ run: async () => scanner.answer({ text: [] }) }, '', '', 'en');
        assert.equal(scanned, null, 'nothing to rank in an empty piece');

        const ai = { run: async (model, input) => (model === SNIFF_MODEL ? scanner.answer(input) : assert.fail('only the scanner is asked')) };
        const { ranked, fit } = await sniffWords(ai, SCAN_STORY, EN_PROMPT, 'en');
        assert.equal(ranked.length, fit.length);
        assert.equal(new Set(ranked).size, ranked.length, 'every word once');

        // The three words that sit alone come first; the two with family beside them come after every word that sits alone.
        // Words of the stimulus are never suspects.
        assert.deepEqual(new Set(ranked.slice(0, 3)), new Set(NAKED));
        const alone = fit.filter((one) => one.fit === 0).length;
        assert.ok(alone >= 3);
        assert.equal(fit[alone - 1].fit, 0);
        assert.ok(fit[alone].fit > 0);
        for (const word of KEPT) assert.ok(ranked.indexOf(word) >= alone, `${word} is at home`);
        // Each word went to the model with the prose around it, and without itself.
        const texts = scanner.seen.flat();
        assert.equal(texts.length, ranked.length * 2);
        assert.ok(texts.includes('threshold'));
        assert.ok(texts.includes('pendulum'));
        assert.equal(fit.some((one) => one.word === 'fog' || one.word === 'counter'), false);
    });

    it('makes his five guesses the five words least at home, without asking him to guess, and says so', async () => {
        const db = new SqliteD1();
        addUser(db, 'nora', { username: 'nora', name: 'Nora' });
        const words = [...NAKED, ...KEPT];
        await addScanDay(db, words);
        const scanner = standInScanner();
        const ai = fakeAi(['Three of them stood out like stones in a river.'], { sniff: [scanner.answer] });

        const entry = await submitSmuggle(db, ai, { userId: 'nora', locale: 'en', day: SCAN_DAY, story: SCAN_STORY });
        assert.equal(entry.scanner, 'scan');
        assert.deepEqual(new Set(entry.guesses.slice(0, 3)), new Set(NAKED));
        assert.equal(entry.guesses.length, 5);
        assert.deepEqual(new Set(entry.spotted), new Set(NAKED));
        assert.equal(entry.smuggled, 2);
        assert.equal(entry.note, 'Three of them stood out like stones in a river.');

        // The scanner was asked once; the only other call is the reaction, which saw the score.
        const asked = ai.calls.filter((call) => call.model !== SNIFF_MODEL);
        assert.equal(asked.length, 1);
        assert.equal(ai.calls[0].model, SNIFF_MODEL);
        assert.match(asked[0].input.messages.map((m) => m.content).join('\n'), /2 of 5 smuggled past you/);
        // Kept as it went: a round read later tells a scan from a guess.
        assert.equal((await readSmuggleEntry(db, 'nora', SCAN_DAY, 'en'))?.scanner, 'scan');
        await db.prepare('UPDATE smuggle_entries SET scanner = NULL').bind().run();
        assert.equal((await readSmuggleEntry(db, 'nora', SCAN_DAY, 'en'))?.scanner, 'blind', 'a round from before the scanner reads as a guess');
    });

    it('falls back on his blind guess whenever the scanner has nothing to give', async () => {
        const words = [...NAKED, ...KEPT];
        const blind = () => [JSON.stringify({ guesses: [words[0], 'piece', 'tight', 'door', 'coat'] }), 'I went by look alone.'];
        const run = async (sniff, story = SCAN_STORY) => {
            const db = new SqliteD1();
            addUser(db, 'nora', { username: 'nora', name: 'Nora' });
            await addScanDay(db, words);
            const ai = fakeAi(blind(), { sniff });
            const entry = await submitSmuggle(db, ai, { userId: 'nora', locale: 'en', day: SCAN_DAY, story });
            return { ai, entry };
        };

        // Out of reach.
        for (const sniff of [[new Error('scanner down')], [undefined], []]) {
            const { ai, entry } = await run(sniff);
            assert.equal(entry.scanner, 'blind');
            assert.equal(entry.smuggled, 4);
            assert.equal(ai.calls.filter((call) => call.model !== SNIFF_MODEL).length, 2, 'he guessed, then reacted');
        }
        // An answer that is not one vector per text.
        const shapes = [
            { response: 'not a vector in sight' },
            { data: [1, 2, 3], shape: [3, 1] },
            { data: [[1, 2], [3, 4]] },
            { data: null }
        ];
        for (const shape of shapes) {
            const { entry } = await run([shape]);
            assert.equal(entry.scanner, 'blind', JSON.stringify(shape));
        }
        const thin = standInScanner();
        const { entry } = await run([
            (input) => {
                const full = thin.answer({ text: input.text.slice(1) });
                return { data: full.data, shape: [input.text.length, 1024] };
            }
        ]);
        assert.equal(entry.scanner, 'blind', 'one vector short of what was asked for');

        // Too few words to rank: the scanner is not asked at all, and he guesses.
        const db = new SqliteD1();
        const asked = [];
        assert.equal(
            await sniffWords({ run: async (model, input) => (asked.push([model, input]), { data: [] }) }, 'He sat by the door.', '', 'en'),
            null
        );
        assert.equal(asked.length, 0);
    });
});


describe('pages played again', () => {
    // The site's own today: the clock's route is asked for today's page, and a date written by hand passes on that day alone.
    const DAY = getToday();
    const GUEST = 'anon:11111111-1111-4111-8111-111111111111';
    const OTHER_PROMPT = 'Write about a lighthouse whose keeper keeps a log of every ship that never arrived.';
    /** A piece of the right length holding the five words of a page. @param {string[]} words */
    const piece = (words) =>
        (
            `We waited by the rain-slicked dock while the clerk stacked chipped mugs behind the warm counter. ` +
            `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
            `near the quiet ticket window. Someone folded a damp newspaper beside ${words[2]} and tapped a brass ` +
            `compass on the bench, speaking of ${words[3]} before the ferry bell echoed across ${words[4]} and the dark water.`
        );
    /** Gulliver's blind guess: five words of nowhere, then a remark. */
    const blind = () => fakeAi([JSON.stringify({ guesses: ['nowhere', 'nothing', 'nobody', 'none', 'nope'] }), 'A note of his.']);
    /** `who` hands in the day's page; the five words of the day are returned. @param {ReturnType<typeof SqliteD1>} db @param {string} [who] */
    async function played(db, who = 'u1') {
        const dayRow = await ensureSmuggleDay(db, fakeAi([EN_PROMPT, EN_DRAFT]), DAY, 'en');
        await submitSmuggle(db, blind(), { userId: who, locale: 'en', day: DAY, story: piece(JSON.parse(dayRow.words)) });
        return JSON.parse(dayRow.words);
    }

    it('comes only once the day’s page is handed in', async () => {
        const db = new SqliteD1();
        await addUser(db, 'u1');
        await ensureSmuggleDay(db, fakeAi([EN_PROMPT, EN_DRAFT]), DAY, 'en');
        await assert.rejects(
            () => prepareReplay(db, fakeAi(), { userId: 'u1', locale: 'en', day: DAY }),
            (err) => err.code === 'first_page_first' && err.status === 409
        );
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM smuggle_replays')[0].n, 0, 'no page was written');
    });

    it('is a page of the player’s own — another opening line, five other words — read as the day’s is, kept, and scoring nothing', async () => {
        const db = new SqliteD1();
        await addUser(db, 'u1', { username: 'alice', name: 'Alice', onBoard: 1 });
        const dayWords = await played(db);
        const dayEntry = await readSmuggleEntry(db, 'u1', DAY, 'en');

        const ai = fakeAi([OTHER_PROMPT, EN_DRAFT]);
        const again = await prepareReplay(db, ai, { userId: 'u1', locale: 'en', day: DAY });
        assert.deepEqual(Object.keys(again).sort(), ['date', 'locale', 'prompt', 'replay', 'words']);
        assert.equal(again.replay, 2, 'the second page of the day');
        assert.equal(again.prompt, OTHER_PROMPT, 'an opening line of its own');
        assert.equal(again.words.length, 5);
        assert.ok(!JSON.stringify(again).includes('damp stillness'), 'the piece is not in the answer');
        assert.equal((await readOpenReplay(db, 'u1', DAY, 'en'))?.replay, 2);

        // Asked for again before the piece is handed in: the page that stands open, and nothing written twice.
        const calls = ai.calls.length;
        const same = await prepareReplay(db, fakeAi(), { userId: 'u1', locale: 'en', day: DAY });
        assert.equal(same.prompt, OTHER_PROMPT);
        assert.equal(ai.calls.length, calls);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM smuggle_replays')[0].n, 1);

        // Its clock is its own.
        assert.equal(await smuggleReplayClockRound(db, 'u1', DAY, 'en', 2), `${DAY}:en:again:2`);
        assert.equal(await smuggleReplayClockRound(db, 'u1', DAY, 'en', 3), null, 'no third page is open');
        const ask = (input) => askedRound({ locals: { db, locale: 'en' } }, 'u1', input);
        assert.equal((await ask({ game: 'smuggle', step: 2 })).roundKey, `${DAY}:en:again:2`, 'the clock is told the page by its number');
        assert.equal((await ask({ game: 'smuggle' })).roundKey, `${DAY}:en`, 'the day’s page keeps its clock');
        assert.equal(await ask({ game: 'smuggle', step: 3 }), null, 'a page that is not open has no clock');

        const entry = await submitReplay(db, blind(), { userId: 'u1', locale: 'en', day: DAY, replay: 2, story: piece(again.words) });
        assert.deepEqual([entry.replay, entry.scanner, entry.prompt, entry.gulliverPiece, entry.smuggled], [2, 'blind', OTHER_PROMPT, EN_DRAFT, 5]);
        assert.equal(await readOpenReplay(db, 'u1', DAY, 'en'), null);
        assert.equal(await smuggleReplayClockRound(db, 'u1', DAY, 'en', 2), null, 'sent: nothing stands under its clock');

        // The day stands as it was: its entry, its board, its one piece a day.
        assert.deepEqual(await readSmuggleEntry(db, 'u1', DAY, 'en'), dayEntry);
        assert.deepEqual(
            (await getSmuggleBoard(db, 'en', DAY, { userId: 'u1' })).map((row) => [row.name, row.smuggled, row.wordCount]),
            [['Alice', 5, dayEntry.wordCount]],
            'one row, the day’s'
        );
        await assert.rejects(
            () => submitSmuggle(db, blind(), { userId: 'u1', locale: 'en', day: DAY, story: piece(dayWords) }),
            (err) => err.code === 'already_submitted'
        );

        // A second press on a page sent already is answered with what was kept, and judges nothing twice.
        const kept = await submitReplay(db, fakeAi(), { userId: 'u1', locale: 'en', day: DAY, replay: 2, story: piece(again.words) });
        assert.deepEqual(kept, entry);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM smuggle_replays')[0].n, 1);
        await assert.rejects(() => submitReplay(db, fakeAi(), { userId: 'u1', locale: 'en', day: DAY, replay: 7, story: piece(again.words) }), (err) => err.code === 'no_page');

        // And another can be asked for: the third.
        const next = await prepareReplay(db, fakeAi(['Write about a ferry delayed by fog.', EN_DRAFT]), { userId: 'u1', locale: 'en', day: DAY });
        assert.deepEqual([next.replay, next.prompt !== OTHER_PROMPT], [3, true]);
    });

    it('under the clock its five words are not required, as on the day’s page', async () => {
        const db = new SqliteD1();
        await addUser(db, 'u1');
        await played(db);
        const again = await prepareReplay(db, fakeAi([OTHER_PROMPT, EN_DRAFT]), { userId: 'u1', locale: 'en', day: DAY });
        const four = piece([...again.words.slice(0, 4), 'ordinary']);
        await assert.rejects(() => submitReplay(db, blind(), { userId: 'u1', locale: 'en', day: DAY, replay: 2, story: four }), (err) => err.code === 'words_missing');
        assert.ok(await openClock(db, { userId: 'u1', game: 'smuggle', roundKey: smuggleReplayClockKey(DAY, 'en', 2), minutes: 3 }), 'the clock is opened for that page');
        const entry = await submitReplay(db, blind(), { userId: 'u1', locale: 'en', day: DAY, replay: 2, story: four, timed: true });
        assert.deepEqual([entry.absent, entry.timedMinutes, typeof entry.clockSeconds], [[again.words[4]], 3, 'number']);
    });

    it('stops at the day’s longest day, for a member and for a guest’s address alike', async () => {
        assert.equal(SMUGGLE.replaysPerDay, 30);
        const db = new SqliteD1();
        await addUser(db, 'u1');
        await played(db);
        await played(db, GUEST);
        const script = Array.from({ length: 2 * SMUGGLE.replaysPerDay }, () => [OTHER_PROMPT, EN_DRAFT, JSON.stringify({ guesses: ['nowhere', 'nothing', 'nobody', 'none', 'nope'] }), 'A note of his.']).flat();
        const ai = fakeAi(script);
        for (const [who, extra] of [
            ['u1', {}],
            [GUEST, { anonymousIpHash: 'addr' }]
        ]) {
            for (let page = 1; page <= SMUGGLE.replaysPerDay; page++) {
                const again = await prepareReplay(db, ai, { userId: who, locale: 'en', day: DAY, ...extra });
                assert.equal(again.replay, page + 1);
                await submitReplay(db, ai, { userId: who, locale: 'en', day: DAY, replay: page + 1, story: piece(again.words) });
            }
            await assert.rejects(
                () => prepareReplay(db, fakeAi(), { userId: who, locale: 'en', day: DAY, ...extra }),
                (err) => err.code === 'again_limit' && err.status === 429
            );
        }
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM smuggle_replays')[0].n, 60);
        assert.equal(ai.pending, 0, 'the refusals wrote nothing');
    });

    it('a guest’s pages come to their account on sign-in; one the account already has stays the account’s', async () => {
        const db = new SqliteD1();
        await addUser(db, 'member', { username: 'ana', name: 'Ana' });
        await played(db, 'member');
        await played(db, GUEST);
        for (const who of ['member', GUEST]) {
            const again = await prepareReplay(db, fakeAi([OTHER_PROMPT, EN_DRAFT]), { userId: who, locale: 'en', day: DAY });
            await submitReplay(db, blind(), { userId: who, locale: 'en', day: DAY, replay: again.replay, story: piece(again.words) });
        }
        await prepareReplay(db, fakeAi(['Write about a ferry delayed by fog.', EN_DRAFT]), { userId: GUEST, locale: 'en', day: DAY });
        assert.equal(await claimAnonymousReplays(db, GUEST, 'member'), 1, 'the guest’s second page, still open, is the account’s');
        assert.deepEqual(
            db.rows('SELECT user_id, replay, sent_at IS NULL AS open FROM smuggle_replays ORDER BY replay').map((row) => [row.user_id, row.replay, row.open]),
            [
                ['member', 2, 0],
                ['member', 3, 1]
            ],
            'the first page stays the account’s; the guest’s is dropped'
        );
    });

    it('two pages left open — the account’s and a guest’s, of different numbers — leave one: the account’s', async () => {
        const db = new SqliteD1();
        await addUser(db, 'member');
        await played(db, 'member');
        await played(db, GUEST);
        const first = await prepareReplay(db, fakeAi([OTHER_PROMPT, EN_DRAFT]), { userId: 'member', locale: 'en', day: DAY });
        await submitReplay(db, blind(), { userId: 'member', locale: 'en', day: DAY, replay: first.replay, story: piece(first.words) });
        await prepareReplay(db, fakeAi(['Write about a ferry delayed by fog.', EN_DRAFT]), { userId: 'member', locale: 'en', day: DAY });
        await prepareReplay(db, fakeAi([OTHER_PROMPT, EN_DRAFT]), { userId: GUEST, locale: 'en', day: DAY });
        await claimAnonymousReplays(db, GUEST, 'member');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM smuggle_replays')[0].n, 2, 'the account’s two');
        assert.equal((await readOpenReplay(db, 'member', DAY, 'en'))?.replay, 3, 'and the one open is the account’s');
    });

    it('asks Gulliver for a page once, however many asks arrive together', async () => {
        const db = new SqliteD1();
        await addUser(db, 'u1');
        await played(db);
        const ai = fakeAi([OTHER_PROMPT, EN_DRAFT]);
        const [mine, yours] = await Promise.all([1, 2].map(() => prepareReplay(db, ai, { userId: 'u1', locale: 'en', day: DAY })));
        // What one ask alone asks of Gulliver.
        const alone = new SqliteD1();
        await addUser(alone, 'u2');
        await played(alone, 'u2');
        const oneAsk = fakeAi([OTHER_PROMPT, EN_DRAFT]);
        await prepareReplay(alone, oneAsk, { userId: 'u2', locale: 'en', day: DAY });
        assert.equal(ai.calls.length, oneAsk.calls.length, 'one page written, not two');
        assert.deepEqual({ ...mine }, { ...yours }, 'and both pages are given it');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM smuggle_replays')[0].n, 1);
    });
});
