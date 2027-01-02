// Ruleta: the secrets and the wheel (ruleta-rules.js), the phrases Gulliver
// writes and those kept in reserve (ruleta-gulliver.js, ruleta-reserves.js),
// and the server's flow (ruleta.js): a round opened, spun, asked and named in
// code alone; what the page may see of it while it is open; the rounds played
// again; the board; a guest's rounds coming to their account. Nothing here
// touches a Cloudflare account or a live database.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SqliteD1, addUser, fakeAi } from './helpers.js';
import { ACROSTICS, HARD_KINDS, KINDS, LETTERS, RULETA, SLICES, VOWELS, allowedLetters, alsoKeeps, checkPhrase, drawSlice, holdsRule, isParam, isSlice, judgeSecret, playableSlices, letterAllowed, letterIn, masked, medalOf, phraseWords, ruletaSecret, saidPhrase, sliceAt } from '../src/lib/oulipo/ruleta-rules.js';
import { parametersOf, readPhrase } from '../src/lib/oulipo/ruleta-rules.js';
import { everyReservePhrase, reservePhrase, reservePhrases } from '../src/lib/oulipo/ruleta-reserves.js';
import { decodeWordTable, unknownWords } from '../src/lib/words.js';
import { SAPPHO_MODEL, THINKING_MODEL } from '../src/lib/server/sappho-persona.js';
import { modelFor, parsePhrase, parsePhrases, phraseCall, phrasePrompt, writePhrase } from '../src/lib/server/ruleta-gulliver.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { countStale, prune } from '../src/lib/server/prune.js';
import { askRuleta, claimAnonymousRuleta, ensureRuletaDay, finishRuletaRound, getRuletaBoard, guessRuleta, openRuletaRound, prepareRuletaReplay, readRoundRow, readRuletaDay, readRuletaRounds, ruletaStatus, spinRuleta } from '../src/lib/server/ruleta.js';

const DAY = '2026-12-19';
const LANGS = /** @type {const} */ (['en', 'es', 'fr']);
/** A day `days` after the first. @param {number} days */
const dayAfter = (days) => new Date(Date.UTC(2026, 11, 19 + days)).toISOString().slice(0, 10);
/** What a game's refusal looks like. @param {string} code @param {number} status */
const refused =
    (code, status) =>
    (/** @type {{ code: string, status: number }} */ error) =>
        error.code === code && error.status === status;

/** The language's table of words, as the site's static files hold it. */
const tables = /** @type {Record<string, Uint32Array>} */ ({});
/** The tables read from the folder, as the Worker's assets binding would hand them over. */
const ASSETS = {
    /** @param {string | URL | Request} request */
    fetch: async (request) => {
        const name = new URL(String(request)).pathname.split('/').pop() ?? '';
        return new Response(readFileSync(new URL(`../static/dictionaries/${name}`, import.meta.url)), { status: 200 });
    }
};
/** @param {string} lang */
const tableOf = (lang) => {
    if (!tables[lang]) tables[lang] = /** @type {Uint32Array} */ (decodeWordTable(readFileSync(new URL(`../static/dictionaries/${lang}.words.bin`, import.meta.url))));
    return tables[lang];
};
/** What asks the table of a language of a text. @param {string} lang */
const unknownOf = (lang) => (/** @type {string} */ text) => unknownWords(tableOf(lang), text);

/** A phrase kept in reserve, by what it keeps. @param {string} locale @param {string} kind @param {string} [param] */
const kept = (locale, kind, param = '') => {
    const one = everyReservePhrase().find((it) => it.locale === locale && it.kind === kind && it.param === param);
    if (!one) throw new Error(`no phrase in the reserve keeps ${locale} ${kind} ${param}`);
    return one;
};
/** The first day from the first whose secret of a round's number is this one. @param {string} locale @param {number} no @param {string} kind @param {string} [param] */
const dayOf = (locale, no, kind, param = '') => {
    for (let at = 0; at < 3000; at++) {
        const secret = ruletaSecret(dayAfter(at), locale, no);
        if (secret.kind === kind && secret.param === param) return dayAfter(at);
    }
    throw new Error(`${locale} has no day in eight years whose secret of round ${no} is ${kind} ${param}`);
};

const WITHOUT = kept('en', 'without', 'e');
const CARRIES = kept('en', 'carries', 'e');
const TAUTOGRAM = kept('en', 'tautogram', 'w');
const ACROSTIC = kept('en', 'acrostic', 'OULIPO');
const ONEVOWEL = kept('en', 'onevowel', 'a');
const VOWELSTART = kept('en', 'vowelstart');
const words = (/** @type {string} */ phrase) => phraseWords(phrase);

/** The day's phrase written straight to the table, as the night would have it. @param {ReturnType<typeof SqliteD1>} db */
const addDay = (db, { day = DAY, locale = 'en', no = 1, kind, param = '', phrase }) =>
    db
        .prepare('INSERT OR IGNORE INTO ruleta_days (id, locale, ruleta_date, no, kind, param, phrase, model, reserved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(`day:${day}:${locale}:${no}`, locale, day, no, kind, param, phrase, 'test', 0)
        .run();

/** A player's round of the day, open on the reserve's phrase without E — or on another secret given in its place, the day's phrase written anew. @param {ReturnType<typeof SqliteD1>} db @param {string} [userId] @param {{ kind?: string, param?: string, phrase?: string }} [on] */
const opened = async (db, userId = 'ana', { kind = WITHOUT.kind, param = WITHOUT.param, phrase = WITHOUT.phrase } = {}) => {
    db.prepare('DELETE FROM ruleta_days WHERE ruleta_date = ? AND locale = ? AND no = ?').bind(DAY, 'en', 1).run();
    addDay(db, { kind, param, phrase });
    const row = await readRuletaDay(db, DAY, 'en', 1);
    return openRuletaRound(db, { userId, locale: 'en', day: DAY, replay: 1, dayRow: /** @type {NonNullable<Awaited<ReturnType<typeof readRuletaDay>>>} */ (row) });
};
/** A slice set by hand, to play a turn under it. @param {ReturnType<typeof SqliteD1>} db @param {string} id @param {string} slice */
const setSlice = (db, id, slice) => db.prepare('UPDATE ruleta_rounds SET slice = ? WHERE id = ?').bind(slice, id).run();
/** Every turn of a player's round spent on a letter asked for under the free slice — the turns of RULETA: the last chance stands. @param {ReturnType<typeof SqliteD1>} db @param {{ id: string }} round @param {string} userId */
const spentAll = async (db, round, userId) => {
    for (const letter of [...'abcdefgh'].slice(0, RULETA.turns)) {
        setSlice(db, round.id, 'free');
        await askRuleta(db, { userId, locale: 'en', day: DAY, replay: 1, letter });
    }
};
/** A player's round as the page has it now. @param {ReturnType<typeof SqliteD1>} db @param {string} userId @param {number} [replay] */
const roundNow = async (db, userId, replay = 1) => /** @type {import('../src/lib/oulipo/types.js').RuletaRoundView | null} */ ((await readRuletaRounds(db, userId, DAY, 'en')).find((one) => one.replay === replay) ?? null);
/** The first letter a slice lets be asked for that is in a phrase, or absent from it. @param {string} slice @param {string} phrase @param {boolean} in */
const letterToAsk = (slice, phrase, in_) => allowedLetters(slice, 'en').find((one) => letterIn(phrase, one) === in_) ?? '';
/** A round kept straight to the table, as a finished one. @param {ReturnType<typeof SqliteD1>} db */
const addRound = (db, { userId, day = DAY, replay = 1, over = 1, medal = 0, left = 0, how = '' }) =>
    db
        .prepare('INSERT INTO ruleta_rounds (id, user_id, locale, ruleta_date, replay, kind, param, phrase, over, won, medal, how, ended_left) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(`r:${userId}:${replay}:${day}`, userId, 'en', day, replay, WITHOUT.kind, WITHOUT.param, WITHOUT.phrase, over, medal > 0 ? 1 : 0, medal, how, left)
        .run();
/** How many rows a question finds. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
const count = (db, sql, ...args) => Number(db.rows(sql, ...args)[0]?.n ?? 0);

// ── The secrets ─────────────────────────────────────────────────────────

describe('the secrets', () => {
    it('eight turns, nine slices, six kinds from the strongest to the weakest', () => {
        assert.equal(RULETA.turns, 8);
        assert.equal(RULETA.goldLeft, 5);
        assert.deepEqual(SLICES.map((one) => one.id), ['vowel', 'consonant', 'common', 'oulipo', 'noe', 'free', 'double', 'hint', 'lose']);
        assert.deepEqual(KINDS.map((one) => one.id), ['tautogram', 'acrostic', 'onevowel', 'carries', 'vowelstart', 'without']);
        assert.deepEqual([...HARD_KINDS], ['onevowel', 'without']);
        assert.deepEqual({ ...RULETA }, { turns: 8, goldLeft: 5, replaysPerDay: 9, anonDailyIpLimit: 30, replaysPerAddress: 270, boardSize: 20, words: [6, 10], letters: [24, 60], wordLetters: 12, attempts: 3 });
    });

    it('the same secret wherever it is asked, every kind and every letter drawn in a season, a round played again never on a kind the model that thinks writes', () => {
        for (const locale of LANGS) {
            /** @type {Record<string, Set<string>>} */
            const drawn = {};
            for (let at = 0; at < 3650; at++) {
                const day = dayAfter(at);
                const secret = ruletaSecret(day, locale, 1);
                assert.deepEqual(ruletaSecret(day, locale, 1), secret, `${locale} ${day}`);
                assert.ok(isParam(secret.kind, secret.param, locale), `${locale} ${day}: ${secret.kind} ${secret.param}`);
                (drawn[secret.kind] ??= new Set()).add(secret.param);
                const again = ruletaSecret(day, locale, 1 + (at % 9) + 1);
                assert.ok(!HARD_KINDS.includes(again.kind), `${locale} ${day}: a round played again drew ${again.kind}`);
                assert.ok(isParam(again.kind, again.param, locale));
            }
            assert.deepEqual(Object.keys(drawn).sort(), KINDS.map((one) => one.id).sort(), `${locale}: every kind comes`);
            for (const one of KINDS) {
                const list = one.param === 'vowel' ? [...parametersOf('onevowel', locale)] : one.param === 'word' ? ACROSTICS[locale] : one.param === '' ? [''] : [...LETTERS[locale][/** @type {'without' | 'carries' | 'tautogram'} */ (one.id)]];
                for (const param of list) assert.ok(drawn[one.id].has(param), `${locale}: ${one.id} ${param} never came in ten years`);
            }
        }
        assert.equal(ruletaSecret(DAY, 'de', 1).kind, ruletaSecret(DAY, 'en', 1).kind);
    });

    it('the letters kept are those a phrase can be made of: a letter carried everywhere is a vowel, and no phrase of one vowel is asked for in I or U', () => {
        for (const locale of LANGS) {
            assert.deepEqual([...LETTERS[locale].carries], ['a', 'e', 'o'], `${locale}: a letter carried everywhere`);
            assert.ok(!parametersOf('onevowel', locale).includes('u') && !parametersOf('onevowel', locale).includes('i'), `${locale}: the vowels of one vowel`);
            for (const kind of ['carries', 'tautogram']) for (const param of parametersOf(kind, locale)) assert.equal(isParam(kind, param, locale), true);
        }
        assert.equal(isParam('onevowel', 'u', 'es'), false, 'a phrase of U is nobody’s to write');
        assert.equal(isParam('carries', 's', 'es'), false, 'the quick model wrote nothing under it on production’s first day');
    });

    it('what keeps a secret and what does not', () => {
        assert.equal(holdsRule(words(WITHOUT.phrase), 'without', 'e'), true);
        assert.equal(holdsRule(words(WITHOUT.phrase), 'without', 'a'), false, 'the phrase has an A');
        assert.equal(holdsRule(words(WITHOUT.phrase), 'carries', 'o'), false);
        assert.equal(holdsRule(words(CARRIES.phrase), 'carries', 'e'), true);
        assert.equal(holdsRule(words(CARRIES.phrase), 'without', 'e'), false);
        assert.equal(holdsRule(words(TAUTOGRAM.phrase), 'tautogram', 'w'), true);
        assert.equal(holdsRule(words(TAUTOGRAM.phrase), 'carries', 'w'), true, 'a tautogram is also a phrase whose words carry their letter');
        assert.equal(holdsRule(words(ACROSTIC.phrase), 'acrostic', 'oulipo'), true, 'whatever its case');
        assert.equal(holdsRule(words(ACROSTIC.phrase), 'acrostic', 'secret'), false);
        assert.equal(holdsRule(words(ONEVOWEL.phrase), 'onevowel', 'a'), true);
        assert.equal(holdsRule(words(ONEVOWEL.phrase), 'without', 'e'), true, 'one vowel is also many letters left out');
        assert.equal(holdsRule(words(VOWELSTART.phrase), 'vowelstart'), true);
        assert.equal(holdsRule(words(VOWELSTART.phrase), 'tautogram', 'a'), false);
        assert.equal(holdsRule([], 'without', 'e'), false);
        assert.equal(holdsRule(['a', '—'], 'without', 'e'), false, 'a word with no letter in it');
    });

    it('the other secrets a phrase keeps, the stronger first', () => {
        assert.deepEqual(alsoKeeps(words(ACROSTIC.phrase), 'acrostic', 'OULIPO', 'en'), [{ kind: 'without', param: 'h' }], 'a weaker truth is allowed: this phrase has no H');
        // Only what the lists give is looked for: W is no letter a phrase may be said to carry everywhere.
        assert.deepEqual(alsoKeeps(words(TAUTOGRAM.phrase), 'tautogram', 'w', 'en').filter((one) => one.kind === 'carries'), []);
        assert.ok(alsoKeeps(words(TAUTOGRAM.phrase), 'tautogram', 'w', 'en').length > 0, 'and the letters it leaves out are weaker truths');
        assert.deepEqual(alsoKeeps(words(TAUTOGRAM.phrase), 'tautogram', 'w', 'en').filter((one) => one.kind === 'vowelstart'), [], 'no word of it begins with a vowel');
        const oneVowel = alsoKeeps(words(ONEVOWEL.phrase), 'onevowel', 'a', 'en');
        assert.ok(oneVowel.filter((one) => one.kind === 'without').length >= 4, 'a phrase of one vowel keeps the letters it leaves out');
        assert.deepEqual([...new Set(oneVowel.map((one) => one.kind))].sort(), ['carries', 'without'], 'and nothing stronger than its own secret');
    });
});

describe('a phrase as the day’s', () => {
    it('every phrase of the reserve keeps the secret it was written for, the table of its language asked, and keeps no stronger one', () => {
        const all = everyReservePhrase();
        assert.equal(all.length, 49);
        for (const one of all) assert.ok(isParam(one.kind, one.param, one.locale), `${one.locale}: ${one.kind} ${one.param} is one the page can name`);
        for (const locale of LANGS) for (const one of KINDS) assert.ok(reservePhrases(locale, one.id).length >= (HARD_KINDS.includes(one.id) ? 2 : 3), `${locale} ${one.id}: how many the reserve holds`);
        for (const one of all) {
            const verdict = checkPhrase(one.phrase, one.kind, one.param, one.locale, unknownOf(one.locale));
            assert.equal(verdict.ok, true, `${one.locale} ${one.kind} ${one.param}: ${verdict.reason} ${verdict.strange.join(', ')} ${JSON.stringify(verdict.stronger)} — ${one.phrase}`);
            assert.deepEqual(verdict.words, words(one.phrase));
        }
        for (const locale of LANGS) for (const one of KINDS) assert.ok(reservePhrase(locale, one.id, 'x'), `${locale} has a phrase for ${one.id}`);
    });

    it('never gives again a phrase the day has already used in the language, while the reserve has another', () => {
        const every = reservePhrases('es', 'carries').map((one) => one.phrase);
        assert.ok(every.length >= 2, 'the kind has more than one phrase');
        const first = reservePhrase('es', 'carries', 'day:2')?.phrase ?? '';
        assert.ok(first, 'a phrase is drawn');
        const second = reservePhrase('es', 'carries', 'day:2', [first]);
        assert.ok(second && second.phrase !== first, 'another one, the first being used');
        assert.equal(reservePhrase('es', 'carries', 'day:2', every.slice(0, -1))?.phrase, every[every.length - 1], 'the last one left');
        assert.equal(reservePhrase('es', 'carries', 'day:2', every)?.phrase, first, 'when every one was used, the seed decides again');
    });

    it('refuses a phrase by what is wrong with it, the first thing looked at first', () => {
        const of = (/** @type {string} */ phrase, /** @type {string} */ [kind = 'without', param = 'e', locale = 'en'] = /** @type {[string, string, string]} */ ([])) => checkPhrase(phrase, kind, param, locale, unknownOf(locale));
        assert.equal(of('').reason, 'empty');
        assert.equal(of('A soft wind blows').reason, 'words', 'four words');
        assert.equal(of('A soft wind blows through a dark and quiet old wood').reason, 'words', 'eleven words');
        assert.equal(of('A big dog ran fast and far').reason, 'letters', 'twenty letters');
        assert.equal(of('A soft wind blows through a dark extraordinary wood').reason, 'long_word');
        assert.equal(of('A soft wind blows through a dark, dark wood').ok, true, 'a comma is only a breath: it is left out where the phrase is read');
        assert.equal(of('A soft wind: blows through a dark; dark wood').ok, true, 'and so are a colon and a semicolon');
        assert.equal(of('A soft wind — blows through a dark wood').reason, 'marks', 'a dash is not');
        assert.equal(of('A soft wind blows through 8 dark woods').reason, 'marks', 'a figure');
        const strange = of('A soft wind blows through a dark xyzzyq wood');
        assert.equal(strange.reason, 'unknown');
        assert.deepEqual(strange.strange, ['xyzzyq']);
        assert.equal(of(CARRIES.phrase).reason, 'rule', 'it has an E');
        const shadowed = of('La luna baña los patios vacíos', ['without', 'e', 'es']);
        assert.equal(shadowed.reason, 'shadowed', 'it keeps «without R» and «without D» as well');
        assert.deepEqual(shadowed.stronger.map((one) => one.param), ['r', 'd']);
        const ok = of(WITHOUT.phrase);
        assert.equal(ok.ok, true);
        assert.equal(ok.letterCount, 30);
        assert.equal(of('A soft wind blows through a dark wood.', ['without', 'e', 'en']).ok, true, 'a final full stop is nothing');
        assert.equal(checkPhrase(WITHOUT.phrase, 'without', 'e', 'en').ok, true, 'without a table nothing is refused over a word');
        assert.equal(checkPhrase('A soft wind blows through a dark xyzzyq wood', 'without', 'e', 'en', null).ok, true);
    });

    it('what a naming comes to: the secret, a lesser truth of the phrase, or nothing', () => {
        assert.equal(judgeSecret(words(WITHOUT.phrase), { kind: 'without', param: 'e' }, 'en', 'without', 'e'), 'right');
        assert.equal(judgeSecret(words(WITHOUT.phrase), { kind: 'without', param: 'e' }, 'en', 'without', 'E'), 'right', 'whatever its case');
        assert.equal(judgeSecret(words(WITHOUT.phrase), { kind: 'without', param: 'e' }, 'en', 'carries', 'a'), 'wrong');
        assert.equal(judgeSecret(words(ACROSTIC.phrase), { kind: 'acrostic', param: 'OULIPO' }, 'en', 'without', 'h'), 'weaker', 'true of the phrase, and not the secret');
        assert.equal(judgeSecret(words(TAUTOGRAM.phrase), { kind: 'tautogram', param: 'w' }, 'en', 'carries', 'w'), 'wrong', 'true of the phrase, but W is no letter the lists give, so nobody can name it');
        assert.equal(judgeSecret(words(TAUTOGRAM.phrase), { kind: 'tautogram', param: 'w' }, 'en', 'tautogram', 'w'), 'right');
        assert.equal(judgeSecret(words(ONEVOWEL.phrase), { kind: 'onevowel', param: 'a' }, 'en', 'without', 'e'), 'weaker');
        assert.equal(judgeSecret(words(ACROSTIC.phrase), { kind: 'acrostic', param: 'OULIPO' }, 'en', 'acrostic', 'oulipo'), 'right');
        assert.equal(judgeSecret(words(ACROSTIC.phrase), { kind: 'acrostic', param: 'OULIPO' }, 'en', 'acrostic', 'nonesuch'), 'wrong', 'not a word of the list');
    });

    it('the phrase with its letters hidden', () => {
        assert.deepEqual(masked(WITHOUT.phrase, []), ['_', '____', '____', '_____', '_______', '_', '____', '____']);
        assert.deepEqual(masked(WITHOUT.phrase, ['o', 'a']), ['A', '_o__', '____', '__o__', '___o___', 'a', '_a__', '_oo_']);
        assert.deepEqual(masked('Un élégant oiseau a élu un arbre', ['e']), ['__', 'é_é____', '___e__', '_', 'é__', '__', '____e'], 'a letter asked is shown as the phrase writes it');
        assert.deepEqual(masked(kept('fr', 'onevowel', 'a').phrase, ['a']), ['_a', '_a_a_', '_a__a', '_a', '_a__a', '_à-_a_'], 'an apostrophe and a hyphen stand as they are');
        assert.deepEqual(masked('Un cœur', ['e']), ['__', '_____'], 'the ligature is two letters');
        assert.deepEqual(masked('Un cœur', ['e', 'o', 'u']), ['U_', '_œu_']);
        assert.deepEqual(masked(kept('es', 'carries', 'a').phrase, ['n', 'a']), ['_a_', '_añana_', '__a_n', '_a__a', 'a', '_a_', '_a_a_'], 'ñ is n');
        assert.deepEqual(masked('A soft wind blows through a dark wood.', ['a']), ['A', '____', '____', '_____', '_______', 'a', '_a__', '____']);
    });

    it('a phrase as a player says it, to be compared with the day’s', () => {
        assert.equal(saidPhrase('  Un élégant OISEAU, a élu… un arbre! '), 'un elegant oiseau a elu un arbre');
        assert.equal(saidPhrase(''), '');
        assert.equal(saidPhrase(WITHOUT.phrase), saidPhrase(`${WITHOUT.phrase.toUpperCase()}.`));
    });
});

describe('the wheel', () => {
    it('what each slice lets be asked for', () => {
        assert.equal(letterAllowed('vowel', 'e', 'en'), true);
        assert.equal(letterAllowed('vowel', 't', 'en'), false);
        assert.equal(letterAllowed('consonant', 't', 'en'), true);
        assert.equal(letterAllowed('consonant', 'e', 'en'), false);
        assert.equal(letterAllowed('common', 'd', 'en'), true);
        assert.equal(letterAllowed('common', 'r', 'en'), false);
        assert.equal(letterAllowed('common', 'd', 'es'), false, 'in Spanish D is one of the five');
        assert.equal(letterAllowed('common', 't', 'es'), true);
        assert.equal(letterAllowed('oulipo', 'p', 'en'), true);
        assert.equal(letterAllowed('oulipo', 'a', 'en'), false);
        assert.equal(letterAllowed('noe', 'a', 'en'), true);
        assert.equal(letterAllowed('noe', 'e', 'en'), false);
        assert.equal(letterAllowed('free', 'q', 'en'), true);
        assert.equal(letterAllowed('double', 'y', 'en'), true);
        assert.equal(letterAllowed('hint', 'a', 'en'), false, 'nothing is asked for under the hint');
        assert.equal(letterAllowed('free', '7', 'en'), false);
        assert.equal(letterAllowed('free', 'é', 'en'), false);
        assert.deepEqual(allowedLetters('oulipo', 'en'), ['i', 'l', 'o', 'p', 'u']);
        assert.deepEqual(allowedLetters('vowel', 'en'), [...VOWELS]);
        assert.deepEqual(allowedLetters('hint', 'en'), []);
        assert.equal(allowedLetters('noe', 'fr').length, 4);
        assert.equal(allowedLetters('consonant', 'es').length, 21);
    });

    it('the slice of a turn is drawn by the byte among the slices that may be given now, each as likely as another, and never one that could not be played', () => {
        const phrase = 'cada casa cuenta una historia';
        assert.equal(playableSlices([], 'es', phrase).length, 9, 'at the start every slice may come, the one that loses the turn too');
        const count = Object.fromEntries(playableSlices([], 'es', phrase).map((one) => [one, 0]));
        for (let byte = 0; byte < 256; byte++) count[drawSlice(byte, [], 'es', phrase)] += 1;
        assert.ok(Object.values(count).every((n) => n === 28 || n === 29), `over 256 bytes each of the nine comes 28 or 29 times: ${JSON.stringify(count)}`);
        // Held for a walk (RULETA_WHEEL): the slice that loses the turn stays out, or a named slice comes alone while it may come.
        assert.equal(drawSlice(5, [], 'es', phrase, false, 'lose'), 'lose');
        assert.equal(drawSlice(0, [], 'es', phrase, false, 'no-lose'), 'vowel');
        assert.equal(drawSlice(255, [], 'es', phrase, false, 'no-lose'), 'hint');
        assert.equal(drawSlice(255, [...'abcdefghijklmnopqrstuvwxyz'], 'es', phrase, true, 'no-lose'), 'free', 'with nothing that may come, the slice that asks any letter stands');
        assert.equal(drawSlice(3, [], 'es', phrase, false, 'hint'), 'hint', 'a walk may hold the wheel to the hint');
        assert.equal(drawSlice(3, [], 'es', phrase, true, 'hint'), 'free', 'and held to a slice that may not come, the slice that asks any letter stands');
        assert.equal(letterAllowed('lose', 'a', 'es'), false, 'and no letter is asked under the slice that loses the turn');
        assert.equal(drawSlice('nope', [], 'es', phrase), 'vowel', 'a byte that is not one is the first');
    });


    it('nine equal slices, round and round', () => {
        assert.deepEqual([...Array(9).keys()].map((byte) => sliceAt(byte).id), SLICES.map((one) => one.id));
        assert.equal(sliceAt(9).id, SLICES[0].id);
        assert.equal(sliceAt(7).id, 'hint');
        assert.equal(sliceAt(8).id, 'lose', 'the last of them, since 2027-01-01, is the one that loses the turn');
        assert.equal(sliceAt(18.9).id, SLICES[0].id);
        assert.equal(sliceAt('nope').id, SLICES[0].id);
        assert.equal(isSlice('free'), true);
        assert.equal(isSlice('jackpot'), false);
    });

    it('the medals', () => {
        assert.equal(medalOf('rule', 5), 3);
        assert.equal(medalOf('rule', 7), 3);
        assert.equal(medalOf('rule', 4), 2);
        assert.equal(medalOf('rule', 0), 2);
        assert.equal(medalOf('phrase', 3), 1);
        assert.equal(medalOf('phrase', 0), 1);
        assert.equal(medalOf('', 4), 0);
    });
});

// ── What Gulliver writes ────────────────────────────────────────────────

describe('what Gulliver writes', () => {
    it('the model that thinks writes a letter left out and a single vowel; the quick one the rest', () => {
        assert.equal(modelFor('without'), THINKING_MODEL);
        assert.equal(modelFor('onevowel'), THINKING_MODEL);
        for (const one of KINDS) assert.equal(modelFor(one.id), HARD_KINDS.includes(one.id) ? THINKING_MODEL : SAPPHO_MODEL, one.id);
        assert.ok(phraseCall('without').max_tokens >= 2000 && phraseCall('without').reasoning_effort === 'low');
        assert.ok(phraseCall('carries').max_tokens < 500 && phraseCall('carries').reasoning_effort === undefined);
    });

    it('what he is told, in each language: the secret as the code holds it, and the size', () => {
        for (const locale of LANGS) {
            const acrostic = phrasePrompt(/** @type {'en'} */ (locale), { kind: 'acrostic', param: 'OULIPO' });
            assert.ok(acrostic.includes('OULIPO') && acrostic.includes('6') && acrostic.includes('O, U, L, I, P, O') && /JSON/.test(acrostic), locale);
            assert.ok(phrasePrompt(/** @type {'en'} */ (locale), { kind: 'without', param: 'e' }).includes(LETTERS[locale].without.filter((one) => one !== 'e').map((one) => one.toUpperCase()).join(', ')), `${locale}: the other letters the phrase must carry`);
            assert.ok(phrasePrompt(/** @type {'en'} */ (locale), { kind: 'tautogram', param: 'q' }).includes('Q'), locale);
            assert.ok(phrasePrompt(/** @type {'en'} */ (locale), { kind: 'onevowel', param: 'e' }).includes('A'), locale);
        }
        assert.ok(phrasePrompt('en', { kind: 'carries', param: 'e' }).includes('A, O'), 'the other vowels: a letter carried everywhere is a vowel');
        assert.equal(phrasePrompt(/** @type {'en'} */ ('de'), { kind: 'vowelstart' }), phrasePrompt('en', { kind: 'vowelstart' }), 'a language the site has not is English');
    });

    it('the phrase in an answer, wherever it was put', () => {
        assert.equal(parsePhrase('{"phrase":"Old umbrellas lean in puddles outside"}'), 'Old umbrellas lean in puddles outside');
        assert.equal(parsePhrase('```json\n{"text": "A B C D"}\n```'), 'A B C D');
        assert.equal(parsePhrase('{"lines":["x"]}'), '');
        assert.equal(parsePhrase('Old umbrellas lean in puddles outside.'), 'Old umbrellas lean in puddles outside');
        assert.equal(parsePhrase('No'), '', 'a word or two is not a sentence');
        assert.equal(parsePhrase(''), '');
        assert.equal(parsePhrase('[1, 2]'), '');
    });

    it('keeps the first phrase that may be the round’s, asks again while one may not, three times at most, and reads the reserve never', async () => {
        const secret = { kind: 'acrostic', param: 'OULIPO' };
        const ai = fakeAi(['{"phrase":"Some old umbrellas lean in puddles outside"}', `{"phrase":"${ACROSTIC.phrase}"}`]);
        const written = await writePhrase(ai, 'en', secret, unknownOf('en'));
        assert.equal(written?.phrase, ACROSTIC.phrase);
        assert.equal(written?.attempts, 2);
        assert.equal(written?.model, SAPPHO_MODEL);
        assert.equal(ai.calls.length, 2);

        const failing = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Still nope nope nope"}', '{"phrase":"Yet again nope nope"}', '{"phrase":"Old umbrellas lean in puddles outside"}']);
        assert.equal(await writePhrase(failing, 'en', secret, unknownOf('en')), null);
        assert.equal(failing.calls.length, 3, 'the fourth answer is never asked for');

        const notResort = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Still nope nope nope"}', '{"phrase":"Yet again nope nope"}', `{"phrase":"${ACROSTIC.phrase}"}`]);
        assert.equal(await writePhrase(notResort, 'en', secret, unknownOf('en'), false), null);
        assert.equal(notResort.calls.length, 3, 'and by a round played again the model that thinks is never asked');

        const Fault = new Error('a call that did not come');
        const faulted = fakeAi([Fault, `{"phrase":"${ACROSTIC.phrase}"}`]);
        const afterFault = await writePhrase(faulted, 'en', secret, unknownOf('en'));
        assert.equal(afterFault?.phrase, ACROSTIC.phrase);
        assert.equal(afterFault?.faults, 1);
        assert.equal(afterFault?.attempts, 2);
    });

    it('five phrases are asked for in an answer, and the first that may be the round’s is kept; an answer of one is read all the same', async () => {
        const secret = { kind: 'without', param: 'e' };
        const good = kept('es', 'without', 'e').phrase;
        const ai = fakeAi([JSON.stringify({ phrases: ['Una frase que lleva la letra E', 'Otra frase corta', good, 'Una tercera que también lleva una E'] })]);
        const written = await writePhrase(ai, 'es', secret, unknownOf('es'));
        assert.equal(written?.phrase, good);
        assert.equal(written?.attempts, 1);
        assert.equal(ai.calls.length, 1);
        assert.ok(String(ai.calls[0].input.messages[0].content).includes('"phrases"'), 'asked for several');
        assert.ok(phraseCall('carries').max_tokens < 500 && phraseCall('without').max_tokens >= 2000, 'room for five phrases, and for a thinking model’ thinking');
        assert.deepEqual(parsePhrases('{"phrase":"Old umbrellas lean in puddles outside"}'), ['Old umbrellas lean in puddles outside']);
        assert.deepEqual(parsePhrases('{\"phrases\":["Uno dos tres cuatro", "Cinco seis siete ocho"]}'), ['Uno dos tres cuatro', 'Cinco seis siete ocho']);
        assert.deepEqual(parsePhrases('["Uno dos tres cuatro", 7]'), ['Uno dos tres cuatro']);
        assert.deepEqual(parsePhrases('{"lines":["x"]}'), []);
        assert.equal(parsePhrase('{"phrases":["Uno dos tres cuatro", "Cinco seis siete ocho"]}'), 'Uno dos tres cuatro');
    });

    it('for the day’s own phrase, when the quick model has written nothing three times, the model that thinks is asked once before the reserve', async () => {
        const secret = { kind: 'acrostic', param: 'OULIPO' };
        const ai = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Still nope nope nope"}', '{"phrase":"Yet again nope nope"}', `{"phrase":"${ACROSTIC.phrase}"}`]);
        const written = await writePhrase(ai, 'en', secret, unknownOf('en'), true);
        assert.equal(written?.phrase, ACROSTIC.phrase);
        assert.equal(written?.model, THINKING_MODEL);
        assert.equal(written?.attempts, 4);
        assert.deepEqual(ai.calls.map((one) => one.model), [SAPPHO_MODEL, SAPPHO_MODEL, SAPPHO_MODEL, THINKING_MODEL]);
        assert.ok(ai.calls[3].input.max_tokens >= 2000, 'room for its thinking');
        const failing = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Still nope nope nope"}', '{"phrase":"Yet again nope nope"}', '{"phrase":"Nope once more"}']);
        assert.equal(await writePhrase(failing, 'en', secret, unknownOf('en'), true), null, 'and once alone');
        assert.equal(failing.calls.length, 4);
        const hard = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Still nope nope nope"}', '{"phrase":"Yet again nope nope"}']);
        assert.equal(await writePhrase(hard, 'en', { kind: 'without', param: 'e' }, unknownOf('en'), true), null);
        assert.equal(hard.calls.length, 3, 'a kind the model that thinks writes is asked nothing more');
    });

    it('a letter left out goes to the model that thinks', async () => {
        const ai = fakeAi([`{"phrase":"${WITHOUT.phrase}"}`]);
        const written = await writePhrase(ai, 'en', { kind: 'without', param: 'e' }, unknownOf('en'));
        assert.equal(written?.phrase, WITHOUT.phrase);
        assert.equal(ai.calls[0].model, THINKING_MODEL);
        assert.equal(ai.calls[0].input?.messages?.length, 1, 'one message, and it is the system’s');
    });
});

// ── The phrases of the day ──────────────────────────────────────────────

describe('the phrases of the day', () => {
    it('written once by whoever asks first, and read after; a phrase that is there wants no engine', async () => {
        const db = new SqliteD1();
        const day = dayOf('en', 1, 'acrostic', 'OULIPO');
        await assert.rejects(ensureRuletaDay(db, null, day, 'en', 1), refused('no_engine', 503), 'nothing is written and there is no engine');
        const ai = fakeAi([`{"phrase":"${ACROSTIC.phrase}"}`]);
        const first = await ensureRuletaDay(db, ai, day, 'en', 1, ASSETS);
        assert.equal(first.phrase, ACROSTIC.phrase);
        assert.equal(first.kind, 'acrostic');
        assert.equal(first.param, 'OULIPO');
        assert.equal(Number(first.reserved), 0);
        assert.equal(first.model, SAPPHO_MODEL);
        assert.equal(ai.calls.length, 1);
        const again = await ensureRuletaDay(db, null, day, 'en', 1);
        assert.equal(again?.id, first.id, 'asked for twice, the phrase is the same');
        await assert.rejects(ensureRuletaDay(db, ai, day, 'xx', 1), refused('bad_locale', 400));
    });

    it('what none of Gulliver’s phrases may be, a phrase of the reserve is, under the secret it was written for', async () => {
        const db = new SqliteD1();
        const day = dayOf('en', 1, 'acrostic', 'OULIPO');
        const ai = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Nope nope nope"}', '{"phrase":"Nope nope nope"}', '{"phrase":"Nope once more"}']);
        const row = await ensureRuletaDay(db, ai, day, 'en', 1, ASSETS);
        assert.equal(ai.calls.length, 4, 'three of the quick model, and one of the model that thinks for the day’s own phrase');
        assert.equal(ai.calls[3].model, THINKING_MODEL);
        assert.equal(Number(row.reserved), 1);
        const reserve = reservePhrase('en', 'acrostic', `${day}:1`);
        assert.equal(row.phrase, reserve?.phrase);
        assert.equal(row.param, reserve?.param);
        assert.equal(checkPhrase(row.phrase, 'acrostic', String(row.param), 'en', unknownOf('en')).ok, true);
    });

    it('a round played again is not given the day’s own phrase over again when both come from the reserve', async () => {
        // A day whose round and whose first round played again draw the same kind, in Spanish.
        let day = '';
        for (let at = 0; at < 3650 && !day; at++) {
            const own = ruletaSecret(dayAfter(at), 'es', 1);
            const again = ruletaSecret(dayAfter(at), 'es', 2);
            if (own.kind === again.kind && !HARD_KINDS.includes(own.kind)) day = dayAfter(at);
        }
        assert.ok(day, 'such a day comes within ten years');
        const db = new SqliteD1();
        const refusing = () => fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Nope nope nope"}', '{"phrase":"Nope nope nope"}']);
        const own = await ensureRuletaDay(db, refusing(), day, 'es', 1, ASSETS);
        const again = await ensureRuletaDay(db, refusing(), day, 'es', 2, ASSETS);
        assert.equal(Number(own.reserved), 1);
        assert.equal(Number(again.reserved), 1);
        assert.equal(again.kind, own.kind, 'the reserve’s phrase of the kind drawn');
        assert.notEqual(again.phrase, own.phrase, 'another phrase of the reserve');
    });

    it('the day’s own phrase that the quick model cannot write is written by the model that thinks before the reserve is read', async () => {
        const db = new SqliteD1();
        const day = dayOf('en', 1, 'acrostic', 'OULIPO');
        const ai = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Nope nope nope"}', '{"phrase":"Nope nope nope"}', `{"phrase":"${ACROSTIC.phrase}"}`]);
        const row = await ensureRuletaDay(db, ai, day, 'en', 1, ASSETS);
        assert.equal(Number(row.reserved), 0);
        assert.equal(row.model, THINKING_MODEL);
        assert.equal(row.phrase, ACROSTIC.phrase);
        assert.equal(ai.calls.length, 4);
    });

    it('a letter left out takes the model that thinks; a round played again never draws one', async () => {
        const db = new SqliteD1();
        const day = dayOf('en', 1, 'without', 'e');
        const ai = fakeAi([`{"phrase":"${WITHOUT.phrase}"}`]);
        const row = await ensureRuletaDay(db, ai, day, 'en', 1, ASSETS);
        assert.equal(row.model, THINKING_MODEL);
        assert.equal(ai.calls[0].model, THINKING_MODEL);
        const spareDay = dayOf('en', 2, 'carries', 'e');
        const spares = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Nope nope nope"}', '{"phrase":"Nope nope nope"}']);
        const spare = await ensureRuletaDay(db, spares, spareDay, 'en', 2, ASSETS);
        assert.equal(spares.calls.length, 3, 'a round played again never asks the model that thinks for a kind the quick model writes');
        assert.equal(spare.kind, 'carries', 'the kind drawn for a round played again, or the reserve’s own of it');
        assert.ok(!HARD_KINDS.includes(spare.kind));
        assert.equal((await readRuletaDay(db, spareDay, 'en', 2))?.ruleta_date, spareDay, 'another phrase of the day, apart from the day’s own');
        assert.equal(await readRuletaDay(db, spareDay, 'en', 1), null);
    });
});

// ── A round ─────────────────────────────────────────────────────────────

describe('a round', () => {
    it('opened once for a player, and the same asked for twice; while it is open the page sees no secret', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        const again = await opened(db);
        assert.equal(again.id, round.id);
        assert.equal(round.over, false);
        assert.equal(round.won, false);
        assert.equal(round.medal, 0);
        assert.equal(round.secret, null);
        assert.equal(round.hint, '');
        assert.equal(round.slice, '');
        assert.equal(round.turns, 0);
        assert.equal(round.left, RULETA.turns);
        assert.deepEqual(round.words, masked(WITHOUT.phrase, []));
        const seen = JSON.stringify(round);
        for (const word of WITHOUT.phrase.split(' ').slice(1).filter((one) => one.length >= 3)) assert.equal(seen.includes(word), false, `${word} is not told`);
        assert.equal(seen.includes('without'), false, 'the kind is not told');
        // Nobody else's round exists until it is opened.
        assert.equal(await roundNow(db, 'bo'), null);
    });

    it('the wheel gives a slice that waits to be played; nothing is spent until it is', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        const spun = await spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose');
        assert.ok(isSlice(spun.slice));
        assert.equal(spun.turns, 0);
        await assert.rejects(spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose'), refused('slice_pending', 409), 'not twice');
        await assert.rejects(guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'e' }), refused('slice_pending', 409), 'nothing is named while a slice waits');
        await assert.rejects(askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 9, letter: 'a' }), refused('no_round', 409));
        // Every slice comes in a hundred spins; a slice left unplayed is taken off by hand between them.
        const seen = new Set();
        for (let at = 0; at < 400; at++) {
            setSlice(db, round.id, '');
            seen.add((await spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose')).slice);
        }
        assert.equal(seen.size, 8);
        assert.equal((await roundNow(db, 'ana'))?.turns, 0, 'a spin spends nothing');
    });

    it('the slice that loses the turn takes it at once: nothing waits to be played, the turn is spent, and the view says which slice it was', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        const spun = await spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'lose');
        assert.equal(spun.gave, 'lose');
        assert.equal(spun.slice, '', 'nothing waits to be played');
        assert.equal(spun.turns, 1, 'the turn is spent by the wheel itself');
        assert.deepEqual(spun.trail.at(-1), { type: 'lose' });
        assert.equal(spun.left, RULETA.turns - 1);
        // The wheel may be turned again at once: nothing waits, and the next slice is an honest one.
        const again = await spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose');
        assert.ok(isSlice(again.slice) && again.slice !== 'lose', 'the next spin gives a slice that waits');
        assert.equal(again.gave, '', 'and says nothing of losing');
        assert.equal(again.turns, 1, 'a spin spends nothing');
        // Held for a walk, the wheel never gives it.
        for (let at = 0; at < 60; at++) {
            setSlice(db, round.id, '');
            assert.notEqual((await spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose')).gave, 'lose');
        }
    });

    it('never a slice whose every letter was asked for already: it is not drawn', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        for (const letter of ['a', 'i', 'o', 'u']) {
            setSlice(db, round.id, 'free');
            await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter });
        }
        /** @type {Set<string>} */
        const seen = new Set();
        for (let at = 0; at < 200; at++) {
            const spun = await spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose');
            seen.add(spun.slice);
            assert.equal(spun.turns, 4, 'a spin spends nothing');
            setSlice(db, round.id, '');
        }
        assert.equal(seen.has('noe'), false, 'every letter of that slice was asked for');
        assert.ok(seen.size >= 2, `the wheel still turns: ${[...seen].join(', ')}`);
        assert.ok([...seen].every(isSlice));
    });

    it('never a slice with no letter of the phrase left to find, nor the hint twice: the slice the wheel stops on always holds a letter', async () => {
        const db = new SqliteD1();
        // A phrase with no letter of OULIPO in it, and no vowel but E.
        const round = await opened(db, 'ana', { phrase: 'she sent her men there' });
        /** @type {Set<string>} */
        const seen = new Set();
        for (let at = 0; at < 600; at++) {
            setSlice(db, round.id, '');
            const spun = await spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose');
            assert.ok(spun.slice !== 'oulipo' && spun.slice !== 'noe', `the wheel gave ${spun.slice}, and the phrase has no letter of it`);
            seen.add(spun.slice);
        }
        assert.ok(seen.size >= 5, `the wheel still turns: ${[...seen].join(', ')}`);

        // The hint, once taken, does not come again: it would say what was said.
        setSlice(db, round.id, 'hint');
        await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 });
        for (let at = 0; at < 600; at++) {
            setSlice(db, round.id, '');
            assert.notEqual((await spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose')).slice, 'hint', 'the hint was taken already');
        }
        assert.equal((await roundNow(db, 'ana'))?.turns, 1, 'a spin spends nothing');
    });

    it('two asks on one turn, arriving together, keep one move: the other is told the round changed under it', async () => {
        const db = new SqliteD1();
        const round = await opened(db, 'ana', { phrase: 'she sent her men there again' });
        setSlice(db, round.id, 'free');
        const both = await Promise.allSettled([
            askRuleta(db, { letter: 'e', userId: 'ana', locale: 'en', day: DAY, replay: 1 }),
            askRuleta(db, { letter: 'a', userId: 'ana', locale: 'en', day: DAY, replay: 1 })
        ]);
        assert.equal(both.filter((one) => one.status === 'fulfilled').length, 1, 'one move was kept');
        const error = /** @type {PromiseRejectedResult} */ (both.find((one) => one.status === 'rejected'))?.reason;
        assert.ok(refused('turn_conflict', 409)(/** @type {{ code: string, status: number }} */ (error)), String(error));
        const now = await roundNow(db, 'ana');
        assert.equal(now?.turns, 1, 'one turn spent');
        assert.equal(now?.slice, '', 'and the slice played');
    });

    it('a letter is asked for under the slice, and every place of it comes to light; one asked for again is refused', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        setSlice(db, round.id, 'consonant');
        const letter = letterToAsk('consonant', WITHOUT.phrase, true);
        assert.ok(letter);
        const after = await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter });
        assert.equal(after.turns, 1);
        assert.equal(after.left, 7);
        assert.equal(after.slice, '');
        assert.deepEqual(after.asked, [{ letter, found: true }]);
        assert.deepEqual(after.words, masked(WITHOUT.phrase, [letter]));
        assert.deepEqual(after.trail, [{ type: 'letter', letter, found: true, refunded: false }]);
        assert.equal(after.secret, null);
        setSlice(db, round.id, 'vowel');
        await assert.rejects(askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter }), refused('letter_not_allowed', 400), 'a letter the slice does not let be asked for');
        await assert.rejects(askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter: '7' }), refused('bad_letter', 400));
        const vowel = 'a';
        const asked = await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter: vowel });
        assert.equal(asked.turns, 2);
        await assert.rejects(askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter: 'i' }), refused('no_slice', 409), 'a slice is played once');
        // A letter refused is not a turn spent: the slice still waits.
        setSlice(db, round.id, 'vowel');
        await assert.rejects(askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter: vowel }), refused('letter_again', 400));
        assert.equal((await roundNow(db, 'ana'))?.slice, 'vowel');
        assert.equal((await roundNow(db, 'ana'))?.turns, 2);
    });

    it('a letter that is not in the phrase is asked for all the same, and says so', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        setSlice(db, round.id, 'free');
        const absent = letterToAsk('free', WITHOUT.phrase, false);
        const after = await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter: absent });
        assert.equal(letterIn(WITHOUT.phrase, absent), false);
        assert.deepEqual(after.asked, [{ letter: absent, found: false }]);
        assert.equal(after.turns, 1);
        assert.deepEqual(after.words, masked(WITHOUT.phrase, []));
    });

    it('double or nothing: a letter that is in the phrase costs no turn, one that is not costs it', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        setSlice(db, round.id, 'double');
        const present = letterToAsk('double', WITHOUT.phrase, true);
        const free = await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter: present });
        assert.equal(free.turns, 0);
        assert.deepEqual(free.trail, [{ type: 'letter', letter: present, found: true, refunded: true }]);
        setSlice(db, round.id, 'double');
        const absent = letterToAsk('double', WITHOUT.phrase, false);
        const spent = await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter: absent });
        assert.equal(spent.turns, 1);
        assert.equal(spent.trail[1].refunded, false);
        assert.equal(Number((await readRoundRow(db, 'ana', DAY, 'en', 1))?.refunded), 1);
    });

    it('the hint names the kind of the secret, costs the turn and asks for no letter', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        setSlice(db, round.id, 'hint');
        const after = await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 });
        assert.equal(after.turns, 1);
        assert.equal(after.hint, 'ruleta.hint_without');
        assert.equal(after.slice, '');
        assert.deepEqual(after.trail, [{ type: 'hint' }]);
        assert.equal(after.secret, null, 'the parameter is still not told');
        assert.equal(JSON.stringify(after).includes(WITHOUT.phrase.split(' ')[1]), false);
    });

    it('the secret named ends the round: gold with five turns or more to spare, silver after', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        const gold = await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'e' });
        assert.equal(gold.verdict, 'right');
        assert.equal(gold.round.over, true);
        assert.equal(gold.round.won, true);
        assert.equal(gold.round.medal, 3);
        assert.equal(gold.round.how, 'rule');
        assert.equal(gold.round.turns, 1);
        assert.equal(gold.round.endedLeft, 7);
        assert.deepEqual(gold.round.secret, { kind: 'without', param: 'e', phrase: WITHOUT.phrase });
        assert.deepEqual(gold.round.words, words(WITHOUT.phrase), 'the phrase whole at the end');
        await assert.rejects(spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose'), refused('round_over', 409));

        await opened(db, 'bo');
        for (let at = 0; at < 4; at++) {
            const wrong = await guessRuleta(db, { userId: 'bo', locale: 'en', day: DAY, replay: 1, kind: 'carries', param: 'a' });
            assert.equal(wrong.verdict, 'wrong');
            assert.equal(wrong.round.turns, at + 1);
        }
        const silver = await guessRuleta(db, { userId: 'bo', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'E' });
        assert.equal(silver.round.medal, 2, 'five turns spent, three to spare');
        assert.equal(silver.round.endedLeft, 3);
    });

    it('a naming that is not of the lists costs nothing; one that is true of the phrase but not the secret is a lesser truth', async () => {
        const db = new SqliteD1();
        await opened(db);
        await assert.rejects(guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'jackpot', param: 'e' }), refused('bad_guess', 400));
        await assert.rejects(guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'z' }), refused('bad_guess', 400), 'a letter no day draws');
        assert.equal((await roundNow(db, 'ana'))?.turns, 0);

        // A phrase whose secret is an acrostic keeps a weaker one too: it has no H.
        await opened(db, 'cleo', ACROSTIC);
        const lesser = await guessRuleta(db, { userId: 'cleo', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'h' });
        assert.equal(lesser.verdict, 'weaker');
        assert.equal(lesser.round.over, false);
        assert.equal(lesser.round.turns, 1);
        assert.equal(lesser.round.medal, 0);
        assert.deepEqual(lesser.round.trail, [{ type: 'guess', right: false, weaker: true, kind: 'without', param: 'h' }]);
        assert.equal(lesser.round.secret, null, 'the lesser truth told nothing of the secret');
    });

    it('a round that runs out is over, won nothing, and tells the secret', async () => {
        const db = new SqliteD1();
        await opened(db);
        for (let at = 0; at < RULETA.turns; at++) {
            const wrong = await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'carries', param: 'a' });
            assert.equal(wrong.round.over, at === RULETA.turns - 1);
        }
        const over = await roundNow(db, 'ana');
        assert.equal(over?.won, false);
        assert.equal(over?.medal, 0);
        assert.equal(over?.how, '');
        assert.equal(over?.left, 0);
        assert.deepEqual(over?.secret?.kind, 'without');
        await assert.rejects(guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'e' }), refused('round_over', 409));
    });

    it('the last chance: a letter that spends the last turn leaves the round open for one naming more, and the wheel is done', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        for (let at = 0; at < RULETA.turns - 1; at++) await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'carries', param: 'a' });
        assert.equal((await roundNow(db, 'ana'))?.left, 1);
        setSlice(db, round.id, 'free');
        const absent = letterToAsk('free', WITHOUT.phrase, false);
        const after = await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, letter: absent });
        assert.equal(after.turns, RULETA.turns);
        assert.equal(after.left, 0);
        assert.equal(after.over, false, 'the turns are spent and the round stands: the letter came, and there is a naming to make of it');
        assert.equal(after.won, false);
        assert.equal(after.medal, 0);
        assert.equal(after.secret, null, 'and the secret is still the secret');
        assert.deepEqual(after.words, masked(WITHOUT.phrase, [absent]));
        assert.ok(after.trail.every((one) => one.last === undefined), 'a mark of the turns before is not of the last chance');
        await assert.rejects(spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose'), refused('no_turns_left', 409), 'the wheel is done');
        await assert.rejects(prepareRuletaReplay(db, { userId: 'ana', locale: 'en', day: DAY }), refused('first_round_first', 409), "the day's round is not over");

        const named = await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'e' });
        assert.equal(named.verdict, 'right');
        assert.equal(named.round.over, true);
        assert.equal(named.round.won, true);
        assert.equal(named.round.medal, 2, 'the secret named on the last chance is the silver');
        assert.equal(named.round.how, 'rule');
        assert.equal(named.round.turns, RULETA.turns, 'no turn was spent');
        assert.equal(named.round.endedLeft, 0);
        assert.deepEqual(named.round.trail.at(-1), { type: 'guess', right: true, weaker: false, kind: 'without', param: 'e', last: true });
        assert.deepEqual(named.round.secret, { kind: WITHOUT.kind, param: WITHOUT.param, phrase: WITHOUT.phrase });
        await assert.rejects(guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'e' }), refused('round_over', 409), 'the last chance was one naming');
    });

    it('the hint that spends the last turn leaves the last chance too', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        for (let at = 0; at < RULETA.turns - 1; at++) await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'carries', param: 'a' });
        setSlice(db, round.id, 'hint');
        const after = await askRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 });
        assert.equal(after.turns, RULETA.turns);
        assert.equal(after.over, false);
        assert.equal(after.hint, 'ruleta.hint_without');
        assert.equal(after.secret, null);
        const named = await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'carries', param: 'a' });
        assert.equal(named.verdict, 'wrong');
        assert.equal(named.round.over, true, 'a wrong naming on the last chance is the end');
        assert.equal(named.round.won, false);
        assert.equal(named.round.medal, 0);
        assert.equal(named.round.turns, RULETA.turns);
        assert.deepEqual(named.round.trail.at(-1), { type: 'guess', right: false, weaker: false, kind: 'carries', param: 'a', last: true });
    });

    it('on the last chance the phrase said is the bronze and the end, and a wrong saying ends the round with nothing', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        await spentAll(db, round, 'ana');
        assert.equal((await roundNow(db, 'ana'))?.over, false);
        const said = await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, phrase: WITHOUT.phrase });
        assert.equal(said.verdict, 'right');
        assert.equal(said.round.over, true);
        assert.equal(said.round.won, true);
        assert.equal(said.round.medal, 1);
        assert.equal(said.round.how, 'phrase');
        assert.equal(said.round.turns, RULETA.turns);
        assert.deepEqual(said.round.trail.at(-1), { type: 'guess', right: true, phrase: true, last: true });

        await opened(db, 'bo');
        await spentAll(db, /** @type {{ id: string }} */ (await readRoundRow(db, 'bo', DAY, 'en', 1)), 'bo');
        const wrong = await guessRuleta(db, { userId: 'bo', locale: 'en', day: DAY, replay: 1, phrase: 'a soft wind blows through a dark garden' });
        assert.equal(wrong.verdict, 'wrong');
        assert.equal(wrong.round.over, true);
        assert.equal(wrong.round.won, false);
        assert.equal(wrong.round.medal, 0);
        assert.equal(wrong.round.how, '');
        assert.equal(wrong.round.turns, RULETA.turns);
        assert.deepEqual(wrong.round.trail.at(-1), { type: 'guess', right: false, phrase: true, last: true });
        assert.deepEqual(wrong.round.secret, { kind: WITHOUT.kind, param: WITHOUT.param, phrase: WITHOUT.phrase }, 'the secret is told at the end');
    });

    it('the last chance may be given up: the round is over, the secret is told, and nothing is won — or the bronze kept when the phrase was said', async () => {
        const db = new SqliteD1();
        const round = await opened(db);
        await spentAll(db, round, 'ana');
        const givenUp = await finishRuletaRound(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 });
        assert.equal(givenUp.over, true);
        assert.equal(givenUp.won, false);
        assert.equal(givenUp.medal, 0);
        assert.equal(givenUp.how, '');
        assert.equal(givenUp.turns, RULETA.turns);
        assert.equal(givenUp.endedLeft, 0);
        assert.deepEqual(givenUp.secret, { kind: WITHOUT.kind, param: WITHOUT.param, phrase: WITHOUT.phrase });
        assert.deepEqual(givenUp.words, words(WITHOUT.phrase), 'the phrase whole at the end');
        await assert.rejects(finishRuletaRound(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }), refused('round_over', 409));
        assert.deepEqual(await prepareRuletaReplay(db, { userId: 'ana', locale: 'en', day: DAY }), { replay: 2 }, 'another round comes now');

        // Said with turns to spare, the last turn spent on a letter: the round stands for the naming, and may be left with the bronze.
        await opened(db, 'bo');
        const bo = /** @type {{ id: string }} */ (await readRoundRow(db, 'bo', DAY, 'en', 1));
        await guessRuleta(db, { userId: 'bo', locale: 'en', day: DAY, replay: 1, phrase: WITHOUT.phrase });
        for (const letter of [...'abc']) {
            setSlice(db, bo.id, 'free');
            await askRuleta(db, { userId: 'bo', locale: 'en', day: DAY, replay: 1, letter });
        }
        setSlice(db, bo.id, 'double');
        const present = [...'abcdefghijklmnopqrstuvwxyz'].find((one) => letterIn(WITHOUT.phrase, one) && !'abc fghi'.includes(one)) ?? '';
        assert.ok(present, 'a letter of the phrase that was not asked for');
        await askRuleta(db, { userId: 'bo', locale: 'en', day: DAY, replay: 1, letter: present });
        const stands = await roundNow(db, 'bo');
        assert.equal(stands?.over, false, 'four turns spent: the round goes on');
        for (const letter of [...'fghi']) {
            setSlice(db, bo.id, 'free');
            await askRuleta(db, { userId: 'bo', locale: 'en', day: DAY, replay: 1, letter });
        }
        const last = await roundNow(db, 'bo');
        assert.equal(last?.turns, RULETA.turns, 'a letter under double or nothing that is in the phrase costs no turn');
        assert.equal(last?.left, 0);
        assert.equal(last?.over, false);
        assert.equal(last?.phraseSaid, true);
        const kept = await finishRuletaRound(db, { userId: 'bo', locale: 'en', day: DAY, replay: 1 });
        assert.equal(kept.over, true);
        assert.equal(kept.won, true);
        assert.equal(kept.medal, 1);
        assert.equal(kept.how, 'phrase');
        assert.equal(kept.endedLeft, 0);
    });

    it('the phrase said: the bronze at once, the round goes on while it has turns, the secret may still be named, and the wheel is done', async () => {
        const db = new SqliteD1();
        await opened(db);
        const said = await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, phrase: `${WITHOUT.phrase.toUpperCase()}.` });
        assert.equal(said.verdict, 'right');
        assert.equal(said.round.phraseSaid, true);
        assert.equal(said.round.medal, 1);
        assert.equal(said.round.over, false);
        assert.equal(said.round.turns, 1);
        assert.deepEqual(said.round.words, words(WITHOUT.phrase), 'whole now');
        assert.equal(said.round.secret, null, 'the secret is still the secret');
        await assert.rejects(spinRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }, 'no-lose'), refused('only_name', 409));
        await assert.rejects(guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, phrase: WITHOUT.phrase }), refused('already_said', 409));
        const named = await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'e' });
        assert.equal(named.round.medal, 3, 'two turns spent, six to spare');
        assert.equal(named.round.how, 'rule');
        assert.equal(named.round.over, true);
    });

    it('the phrase said with the last turn is the bronze and the end; a wrong phrase spends the turn, an empty one is nothing', async () => {
        const db = new SqliteD1();
        await opened(db);
        await assert.rejects(guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, phrase: '   ' }), refused('bad_guess', 400));
        for (let at = 0; at < RULETA.turns - 1; at++) await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, phrase: at % 2 ? 'A soft wind blows through a dark garden' : 'carries' });
        assert.equal((await roundNow(db, 'ana'))?.turns, RULETA.turns - 1);
        const said = await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, phrase: WITHOUT.phrase });
        assert.equal(said.round.over, true);
        assert.equal(said.round.won, true);
        assert.equal(said.round.medal, 1);
        assert.equal(said.round.how, 'phrase');
        assert.equal(said.round.endedLeft, 0);
        assert.equal(said.round.trail.filter((one) => one.type === 'guess' && one.right === false).length, RULETA.turns - 1);
    });

    it('the phrase said, the round may be ended there with the bronze kept, and not before the phrase is said; a naming leaves on the trail the kind and the parameter it named', async () => {
        const db = new SqliteD1();
        await opened(db);
        await assert.rejects(finishRuletaRound(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }), refused('phrase_first', 409));
        await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'tautogram', param: 'w' });
        await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, phrase: WITHOUT.phrase });
        const trail = (await roundNow(db, 'ana'))?.trail ?? [];
        assert.deepEqual(
            trail.map((one) => [one.type, one.kind ?? '', one.param ?? '', Boolean(one.phrase)]),
            [
                ['guess', 'tautogram', 'w', false],
                ['guess', '', '', true]
            ]
        );
        const done = await finishRuletaRound(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 });
        assert.equal(done.over, true);
        assert.equal(done.won, true);
        assert.equal(done.medal, 1);
        assert.equal(done.how, 'phrase');
        assert.equal(done.endedLeft, RULETA.turns - 2);
        assert.deepEqual(done.words, words(WITHOUT.phrase));
        assert.deepEqual(done.secret, { kind: WITHOUT.kind, param: WITHOUT.param, phrase: WITHOUT.phrase });
        await assert.rejects(finishRuletaRound(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1 }), refused('round_over', 409));
        assert.deepEqual(await prepareRuletaReplay(db, { userId: 'ana', locale: 'en', day: DAY }), { replay: 2 }, 'another round comes now');
    });
});

// ── Rounds played again ─────────────────────────────────────────────────

describe('rounds played again', () => {
    it('another comes after the day’s is over, by its number, nine at most, and scores nothing', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        await opened(db);
        await assert.rejects(prepareRuletaReplay(db, { userId: 'ana', locale: 'en', day: DAY }), refused('first_round_first', 409), 'the day’s round is still open');
        await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 1, kind: 'without', param: 'e' });
        assert.deepEqual(await prepareRuletaReplay(db, { userId: 'ana', locale: 'en', day: DAY }), { replay: 2 });
        // A round played again that is still open — a page closed in the middle of it — is given again, not another beside it.
        await addDay(db, { no: 2, kind: WITHOUT.kind, param: WITHOUT.param, phrase: WITHOUT.phrase });
        const row = /** @type {NonNullable<Awaited<ReturnType<typeof readRuletaDay>>>} */ (await readRuletaDay(db, DAY, 'en', 2));
        await openRuletaRound(db, { userId: 'ana', locale: 'en', day: DAY, replay: 2, dayRow: row });
        assert.deepEqual(await prepareRuletaReplay(db, { userId: 'ana', locale: 'en', day: DAY }), { replay: 2 });
        await guessRuleta(db, { userId: 'ana', locale: 'en', day: DAY, replay: 2, kind: 'without', param: 'e' });
        assert.deepEqual(await prepareRuletaReplay(db, { userId: 'ana', locale: 'en', day: DAY }), { replay: 3 });
        for (let replay = 3; replay <= RULETA.replaysPerDay + 1; replay++) addRound(db, { userId: 'ana', replay, medal: 3, left: 7, how: 'rule' });
        await assert.rejects(prepareRuletaReplay(db, { userId: 'ana', locale: 'en', day: DAY }), refused('again_limit', 429));
        await assert.rejects(prepareRuletaReplay(db, { userId: 'ana', locale: 'xx', day: DAY }), refused('bad_locale', 400));
        // The day’s medal is the day’s alone.
        assert.deepEqual(await ruletaStatus(db, 'ana', DAY, 'en'), { medal: 3 });
        assert.equal((await getRuletaBoard(db, 'en', DAY, {})).filter((one) => one.id === 'ana').length, 1);
    });

    it('a player’s status for the front page: nothing until the day’s round is over, then its medal', async () => {
        const db = new SqliteD1();
        await opened(db);
        assert.equal(await ruletaStatus(db, 'ana', DAY, 'en'), null);
        addRound(db, { userId: 'bo', medal: 1, how: 'phrase' });
        assert.deepEqual(await ruletaStatus(db, 'bo', DAY, 'en'), { medal: 1 });
        addRound(db, { userId: 'cy', medal: 0, how: '' });
        assert.deepEqual(await ruletaStatus(db, 'cy', DAY, 'en'), { medal: 0 });
        assert.equal(await ruletaStatus(db, 'nobody', DAY, 'en'), null);
    });
});

// ── The board, and a guest’s rounds ─────────────────────────────────────

describe('the board, and a guest’s rounds', () => {
    it('the medal first and then the turns to spare; those who came out alike share a place; guests stay off it', async () => {
        const db = new SqliteD1();
        for (const id of ['ana', 'bo', 'cleo', 'dan', 'eve', 'fay', 'gus']) addUser(db, id, { name: id.toUpperCase() });
        addRound(db, { userId: 'cleo', medal: 3, left: 5, how: 'rule' });
        addRound(db, { userId: 'bo', medal: 3, left: 6, how: 'rule' });
        addRound(db, { userId: 'ana', medal: 3, left: 6, how: 'rule' });
        addRound(db, { userId: 'dan', medal: 2, left: 3, how: 'rule' });
        addRound(db, { userId: 'eve', medal: 1, left: 0, how: 'phrase' });
        addRound(db, { userId: 'fay', medal: 0, left: 0, how: '' });
        addRound(db, { userId: 'gus', replay: 1, over: 0 });
        addRound(db, { userId: 'ana', replay: 2, medal: 3, left: 7, how: 'rule' });
        addRound(db, { userId: 'anon:g', medal: 3, left: 7, how: 'rule' });
        const board = await getRuletaBoard(db, 'en', DAY, { userId: 'bo' });
        assert.deepEqual(
            board.map((one) => [one.id, one.place, one.medal, one.left, one.mine]),
            [
                ['ana', 1, 3, 6, false],
                ['bo', 1, 3, 6, true],
                ['cleo', 3, 3, 5, false],
                ['dan', 4, 2, 3, false],
                ['eve', 5, 1, 0, false],
                ['fay', 6, 0, 0, false]
            ]
        );
        assert.equal(board[0].name, 'ANA');
        assert.equal(board[0].how, 'rule');
    });

    it('a guest’s address may keep so many rounds a day', async () => {
        const db = new SqliteD1();
        addDay(db, { kind: WITHOUT.kind, param: WITHOUT.param, phrase: WITHOUT.phrase });
        const row = await readRuletaDay(db, DAY, 'en', 1);
        const open = (/** @type {string} */ id) => openRuletaRound(db, { userId: `anon:${id}`, locale: 'en', day: DAY, replay: 1, dayRow: /** @type {any} */ (row), anonymousIpHash: 'one address' });
        for (let at = 0; at < RULETA.anonDailyIpLimit; at++) await open(`g${at}`);
        await assert.rejects(open('one too many'), refused('ruleta_limit', 429));
        const had = (await roundNow(db, 'anon:g0'))?.id;
        assert.equal((await open('g0')).id, had, 'a round already open is returned, and counted for nothing');
    });

    it('a guest’s rounds come to their account on sign-in; a round the account has stays the account’s', async () => {
        const db = new SqliteD1();
        addUser(db, 'm1');
        await opened(db, 'anon:g1');
        addRound(db, { userId: 'anon:g1', replay: 2, medal: 3, left: 6, how: 'rule' });
        await opened(db, 'm1');
        const mine = (await roundNow(db, 'm1'))?.id;
        assert.equal(await claimAnonymousRuleta(db, 'anon:g1', 'm1'), 1, 'the round played again, and not the day’s, which the account has');
        assert.equal((await roundNow(db, 'm1'))?.id, mine, 'the day’s round stays the account’s own');
        assert.equal((await readRuletaRounds(db, 'anon:g1', DAY, 'en')).length, 0);
        assert.equal((await roundNow(db, 'm1', 2))?.replay, 2);
        assert.equal(await claimAnonymousRuleta(db, 'anon:g2', 'm1'), 0);
        assert.equal(await claimAnonymousRuleta(db, 'm1', 'm1'), 0);

        // The same through the way every game's guest rounds come to an account.
        await opened(db, 'anon:g3');
        const g3 = (await roundNow(db, 'anon:g3'))?.id;
        addUser(db, 'm2');
        await claimAnonymousWork(db, 'anon:g3', 'm2');
        assert.equal((await roundNow(db, 'm2'))?.id, g3);
        assert.equal(await roundNow(db, 'anon:g3'), null);
    });
});

// ── The day’s cleaning ──────────────────────────────────────────────────

describe('the day’s cleaning', () => {
    it('an old day’s phrases and an old guest’s round go with the month; a member’s round and a later guest’s stay', async () => {
        const OLD = '2026-11-20';
        const LATE = '2026-12-20';
        const NOW = Date.parse('2026-12-21T12:00:00Z');
        const db = new SqliteD1();
        addUser(db, 'ana');
        for (const day of [OLD, LATE]) {
            addDay(db, { day, kind: WITHOUT.kind, param: WITHOUT.param, phrase: WITHOUT.phrase });
            addDay(db, { day, no: 2, kind: CARRIES.kind, param: CARRIES.param, phrase: CARRIES.phrase });
        }
        addRound(db, { userId: 'ana', day: OLD, medal: 3, left: 6, how: 'rule' });
        addRound(db, { userId: 'anon:g', day: OLD, medal: 1, how: 'phrase' });
        addRound(db, { userId: 'anon:h', day: LATE, medal: 0 });

        const stale = await countStale(db, NOW);
        assert.equal(stale.tables.ruleta_days, 2, 'the two phrases of the old day');
        assert.equal(stale.tables.ruleta_rounds, 1, 'the old guest’s round alone');
        assert.equal(stale.counters, 2);
        assert.equal(stale.guests, 1);

        const swept = await prune(db, NOW);
        assert.equal(swept.counters, 2);
        assert.equal(swept.guests, 1);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM ruleta_days WHERE ruleta_date = ?', OLD), 0);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM ruleta_days WHERE ruleta_date = ?', LATE), 2);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM ruleta_rounds WHERE user_id = ?', 'ana'), 1, 'a member’s round stays, though its day’s phrase is gone — it keeps its own');
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM ruleta_rounds WHERE user_id = ?', 'anon:g'), 0);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM ruleta_rounds WHERE user_id = ?', 'anon:h'), 1);
    });
});

// What the tiles show, read where a rule is named: the initials and the letters come to light.
describe('readPhrase', () => {
    it('reads the first letter of each word and every letter come to light, once, in the order of the alphabet', () => {
        assert.deepEqual(readPhrase(['O_S', 'U_', 'LA_GO', 'I_IOMA', 'PA_A', 'OT_OS']), {
            initials: ['o', 'u', 'l', 'i', 'p', 'o'],
            letters: ['a', 'g', 'i', 'l', 'm', 'o', 'p', 's', 't', 'u']
        });
    });
    it('an initial still hidden is empty, though the rest of its word has come to light', () => {
        assert.deepEqual(readPhrase(['_ARGO', '__']), { initials: ['', ''], letters: ['a', 'g', 'o', 'r'] });
    });
    it('a mark is no letter, and a letter is one whatever is written over it', () => {
        assert.deepEqual(readPhrase(['L\u2019_T\u00c9', 'D\u00cd_A.']), { initials: ['l', 'd'], letters: ['a', 'd', 'e', 'i', 'l', 't'] });
    });
    it('shows nothing as nothing', () => {
        assert.deepEqual(readPhrase([]), { initials: [], letters: [] });
        assert.deepEqual(readPhrase(['___']), { initials: [''], letters: [] });
    });
});
