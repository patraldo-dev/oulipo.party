// Unit and server-flow tests for Snowball, a daily snowball in three forms:
// the counting — accents composed and decomposed, the ligatures, apostrophes
// straight and typographic, hyphens, the spaces a telephone writes, zero-width
// characters, every end of a line, a line of signs — the table of words ●●●
// One word is asked of, medals at 5, 7 and 10, one ball a day in each form,
// the clock read by the server alone, boards farthest first with ties kept as
// ties, the balls rolled again (kept, scoring nothing, numbered in turn), the
// card, anonymous transfer on sign-in, and the routes.
// node --test tests/snowball.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import { FORMS, SNOWBALL, checkSnowball, countLetters, medalsOf, snowballSpark, wordsOf } from '../src/lib/oulipo/snowball-rules.js';
import { decodeWordTable, encodeWordTable, foldWord, hashWord, tableHas, unknownWords, wordKnown } from '../src/lib/words.js';
import { openClock, readClock } from '../src/lib/server/clock.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { resultCard } from '../src/lib/server/share.js';
import {
    getSnowballBoard,
    getSnowballBoards,
    prepareSnowballReplay,
    readSnowballEntries,
    snowballClockKey,
    snowballClockRound,
    snowballDay,
    snowballStatus,
    submitSnowball,
    submitSnowballReplay
} from '../src/lib/server/snowball.js';
import { askedRound } from '../src/routes/api/clock/_clock.js';
import { SqliteD1, addUser } from './helpers.js';

const DAY = snowballDay();
const ORIGIN = 'https://oulipo.party';
/** What the site says, as the server's own `say` says it. */
const WORDS_OF = Object.fromEntries(['en', 'es', 'fr'].map((code) => [code, JSON.parse(readFileSync(new URL(`../src/lib/i18n/locales/${code}.json`, import.meta.url), 'utf8'))]));
/** A line of the site in a language, its holes filled. @param {string} locale */
const speaker =
    (locale) =>
    /** @param {string} key @param {Record<string, string | number>} [values] */
    (key, values = {}) =>
        Object.entries(values).reduce((out, [name, value]) => out.split(`{${name}}`).join(String(value)), WORDS_OF[locale]?.[key] ?? WORDS_OF.en[key] ?? key);
const WORDS = 'snow ball rolls down a long white hill past the old stone wall gate'.split(' ');
/** English words of one to fourteen letters, for ●●● One word. */
const SINGLE = ['a', 'an', 'the', 'word', 'storm', 'camera', 'country', 'distance', 'structure', 'background', 'information', 'presentation', 'understanding', 'responsibility'];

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
    if (!tables[lang]) {
        const table = decodeWordTable(readFileSync(new URL(`../static/dictionaries/${lang}.words.bin`, import.meta.url)));
        assert.ok(table, `${lang}: no table`);
        tables[lang] = table;
    }
    return tables[lang];
};

/** A clean snowball of `lines` lines in a form: one more each line, from one. @param {'words' | 'letters' | 'single'} form @param {number} lines */
const ballOf = (form, lines) =>
    Array.from({ length: lines }, (_, i) => {
        const n = i + 1;
        if (form === 'words') return WORDS.slice(0, n).join(' ');
        if (form === 'letters') return 'a'.repeat(n);
        return SINGLE[n - 1];
    }).join('\n');
/** Six clean lines in ● Words, then one that breaks the rule: the ball stops at six. */
const BROKEN = `${ballOf('words', 6)}\nthis line has seven words here it does indeed`;

const refused =
    (/** @type {string} */ code, /** @type {number} */ status) =>
    (/** @type {{ code: string, status: number }} */ error) =>
        error.code === code && error.status === status;
/** How many rows a question finds. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
const count = (db, sql, ...args) => Number(db.rows(sql, ...args)[0]?.n ?? 0);

describe('snowball-rules: counting a snowball', () => {
    it('counts a clean ball in each form, with its medals at 5, 7 and 10, and lets it roll on to fourteen', () => {
        assert.deepEqual([...SNOWBALL.medals], [5, 7, 10]);
        for (const form of ['words', 'letters', 'single']) {
            const ball = checkSnowball(ballOf(form, 14), form, tableOf('en'));
            assert.equal(ball.form, form);
            assert.equal(ball.lineCount, 14);
            assert.equal(ball.reached, 14, form);
            assert.equal(ball.medals, 3, form);
            assert.equal(ball.clean, true, form);
            assert.equal(ball.ready, true, form);
            assert.equal(ball.slips.length, 0, form);
            assert.equal(ball.slips.length + ball.lineCount, 14);
        }
        assert.deepEqual(checkSnowball(ballOf('words', 14), 'words').lines.slice(0, 3).map((line) => [line.n, line.words, line.ok]), [[1, 1, true], [2, 2, true], [3, 3, true]]);
        assert.deepEqual(checkSnowball(ballOf('letters', 14), 'letters').lines.slice(4, 7).map((line) => [line.n, line.letters, line.ok]), [[5, 5, true], [6, 6, true], [7, 7, true]]);
        for (const [reached, medals] of [[0, 0], [4, 0], [5, 1], [6, 1], [7, 2], [9, 2], [10, 3], [14, 3]]) assert.equal(medalsOf(reached), medals, `reached ${reached}`);
        // Fifteen lines is past the fourteen; so is a ball of more than 1,500 characters.
        assert.equal(checkSnowball(ballOf('letters', 15), 'letters').tooLong, true);
        assert.equal(checkSnowball(ballOf('letters', 15), 'letters').ready, false);
        assert.equal(checkSnowball(ballOf('words', 10), 'words').tooLong, false);
        assert.equal(checkSnowball(`${ballOf('words', 5)}\n${'word '.repeat(300)}`, 'words').tooLong, true);
        assert.equal(SNOWBALL.maxChars, 1500);
    });

    it('stops the ball at the first line that breaks the rule, and counts the clean lines before it', () => {
        const ball = checkSnowball(BROKEN, 'words');
        assert.equal(ball.lineCount, 7);
        assert.equal(ball.reached, 6);
        assert.equal(ball.medals, 1);
        assert.equal(ball.clean, false);
        assert.equal(ball.ready, false);
        assert.equal(ball.slips.length, 1);
        assert.equal(ball.slips[0].n, 7);
        assert.equal(ball.slips[0].words, 9);
        // What comes after the broken line is counted against its own number, and is a slip too.
        const after = checkSnowball(`${BROKEN}\n${WORDS.slice(0, 8).join(' ')}`, 'words');
        assert.equal(after.slips.length, 1, 'the eighth line holds eight words');
        assert.equal(after.reached, 6);
        // A ball short of its first medal is clean and not ready.
        const short = checkSnowball(ballOf('letters', 4), 'letters');
        assert.equal(short.clean, true);
        assert.equal(short.tooShort, true);
        assert.equal(short.ready, false);
        assert.equal(short.medals, 0);
        assert.equal(checkSnowball('', 'words').empty, true);
        assert.equal(checkSnowball('   \n  \n', 'words').empty, true);
        // Anything that is not a form is counted as the first.
        assert.equal(checkSnowball('a\nab', /** @type {string} */ ('chess')).form, 'words');
    });

    it('gives every line its place in the text as it was given, so a tap reaches it', () => {
        const text = `  ${WORDS[0]}\r\n\r\n${WORDS.slice(0, 2).join(' ')}\n\n  ${WORDS.slice(0, 3).join(' ')}  `;
        const ball = checkSnowball(text, 'words');
        assert.deepEqual(ball.lines.map((line) => line.n), [1, 2, 3]);
        assert.equal(text.slice(ball.lines[1].start, ball.lines[1].end), WORDS.slice(0, 2).join(' '));
        assert.equal(text.slice(ball.lines[2].start, ball.lines[2].end), WORDS.slice(0, 3).join(' '));
        assert.equal(ball.clean, true);
    });

    it('counts accents the same composed or decomposed, and ç, ñ, æ and œ as they are counted', () => {
        assert.equal(countLetters('é'), 1);
        assert.equal(countLetters('e\u0301'), 1, 'a decomposed é is one letter');
        assert.equal(countLetters('École'), 5);
        assert.equal(countLetters('ça'), 2);
        assert.equal(countLetters('ñoño'), 4);
        assert.equal(countLetters('æ'), 2);
        assert.equal(countLetters('œuf'), 4);
        assert.equal(countLetters('Œuvre'), 6, 'Œ is two letters');
        assert.equal(countLetters('e\u0301e\u0301'), 2, 'two letters, each with its accent');
        assert.equal(countLetters('42 !!! — …'), 0, 'figures and signs are nothing');
        assert.equal(checkSnowball('a\néé\nééé', 'letters').clean, true);
        assert.equal(checkSnowball('a\née\née\u0301e', 'letters').clean, true, 'a decomposed accent changes no count');
        assert.equal(checkSnowball('a\nab\naée\u0301', 'letters').clean, true);
        assert.equal(checkSnowball('a\nab\nœ', 'letters').clean, false, 'œ is two letters');
    });

    it('a word is what stands between spaces and has a letter in it: apostrophes straight and typographic, hyphens, figures, signs', () => {
        assert.deepEqual(wordsOf("l'amour est l’amour").map((one) => one.word), ["l'amour", 'est', 'l’amour']);
        assert.equal(countLetters("l'amour"), 6);
        assert.equal(countLetters('l’amour'), 6, 'the typographic apostrophe is no letter either');
        assert.equal(wordsOf('porte-monnaie').length, 1, 'a hyphenated word is one word');
        assert.equal(countLetters('porte-monnaie'), 12);
        assert.equal(wordsOf('42 43 !!!').length, 0, 'figures and signs are no words');
        assert.equal(wordsOf('— à').length, 1);
        assert.equal(checkSnowball("a\nl’amour roule\nporte-monnaie roule loin", 'words').clean, true);
        assert.equal(checkSnowball('a\nab\nabc', 'words').lineCount, 3, 'letters are words too');
    });

    it('a line of signs alone is no line; a blank line is no line; every end of a line is one', () => {
        const ball = checkSnowball('a\n!!!\n\t \na b\r\n\u2028a b c\u2029\r\n\n42 43\na b c d', 'words');
        assert.deepEqual(ball.lines.map((line) => [line.n, line.words]), [[1, 1], [2, 2], [3, 3], [4, 4]]);
        assert.equal(ball.lineCount, 4);
        assert.equal(ball.clean, true);
        // The offsets still run through the text as it was given, two-character ends and all.
        const text = 'a\r\nab\r\nabc';
        const lines = checkSnowball(text, 'words').lines;
        assert.equal(text.slice(lines[2].start, lines[2].end), 'abc');
        assert.equal(text.slice(lines[1].start, lines[1].end), 'ab');
    });

    it('the spaces a telephone writes separate words as spaces do; zero-width characters are nothing', () => {
        // A French keyboard puts a narrow no-break space before ? ! : ;
        assert.equal(wordsOf('Où\u202f?').length, 1);
        assert.equal(checkSnowball('à\noù\u202f?', 'letters').clean, true, 'the sign is nothing, and the line holds its two letters');
        assert.equal(wordsOf('New\u00a0York').length, 2, 'a no-break space is a space');
        assert.equal(wordsOf('a\u2009b').length, 2, 'a thin space is a space');
        assert.equal(wordsOf('a\u200bb').length, 1, 'a zero-width space does not divide a word');
        assert.equal(countLetters('a\u200bb'), 2);
        assert.equal(countLetters('ab\u200dcd'), 4, 'a zero-width joiner is nothing');
        assert.equal(countLetters('ab\u00adcd'), 4, 'a soft hyphen is nothing');
        assert.equal(checkSnowball('a\nab\u200b cd', 'words').clean, true, 'two words: one of two letters with a zero-width space in it, one of two');
        assert.equal(checkSnowball('a\nab\u200b', 'letters').clean, true, 'two letters, whatever nothing is between them');
        assert.equal(checkSnowball('a\n\u200b', 'letters').lineCount, 1, 'a zero-width space alone is no line');
    });
});

describe('the table of words', () => {
    const en = tableOf('en');
    const fr = tableOf('fr');
    const es = tableOf('es');

    it('folds a word as every keyboard spells it, and hashes it to one place', () => {
        assert.equal(foldWord('Chat'), 'chat');
        assert.equal(foldWord('CHAT'), 'chat');
        assert.equal(foldWord('e\u0301cole'), 'école');
        assert.equal(foldWord('l’amour'), "l'amour");
        assert.equal(foldWord('ﬁèvre'), 'fièvre');
        assert.equal(foldWord('ﬀ'), 'ff');
        assert.equal(foldWord('ſœur'), 'soeur', 'the long s and the ligature');
        assert.equal(foldWord('œuvre'), 'oeuvre');
        assert.equal(foldWord('a\u200bb'), 'ab');
        assert.equal(foldWord(null), '');
        assert.equal(hashWord('chat'), hashWord('chat'));
        assert.notEqual(hashWord('chat'), hashWord('chas'));
    });

    it('knows the words of each language, and not what is not a word', () => {
        for (const [table, known, unknown] of [
            [en, ['running', 'Running', 'xylophone', 'notebook', 'a', 'I', 'cat’s', "cat's", 'well-known'], ['ccc', 'qwrtz']],
            [es, ['casa', 'Casa', 'casas', 'abandonó', 'árbol', 'a\u0301rbol', 'ñandú', 'y', 'o', 'a'], ['bb', 'ccc', 'qwrtz']],
            [fr, ['aujourd’hui', "aujourd'hui", 'l’amour', 'chaton', 'chatons', 'mangeons', 'porte-monnaie', 'rendez-vous', 'à', 'œuvre', 'oeuvre', 'ﬁèvre'], ['bb', 'ccc', 'qwrtz']]
        ]) {
            for (const word of known) assert.equal(wordKnown(table, word), true, `"${word}" is a word`);
            for (const word of unknown) assert.equal(wordKnown(table, word), false, `"${word}" is not`);
        }
        assert.equal(wordKnown(null, 'chat'), false, 'no table, no word');
        assert.equal(wordKnown(en, ''), false);
        assert.equal(wordKnown(en, '-'), false, 'hyphens alone are no word');
        // Every word of the ●●● One word fixture is a word.
        for (const word of SINGLE) assert.equal(wordKnown(en, word), true, word);
        // The table is sorted, as a search needs it to be.
        assert.ok(tableHas(en, hashWord(foldWord('running'))));
        assert.equal(tableHas(en, 0), false);
    });

    it('names the words of a text the language does not know, once each, never a name, and never the word a page is still writing', () => {
        assert.deepEqual(unknownWords(en, 'The cat sat on the qwrtz mat today, qwrtz again.'), ['qwrtz']);
        assert.deepEqual(unknownWords(en, 'Ana went to Oaxaca with qwrtz.'), ['qwrtz']);
        assert.deepEqual(unknownWords(en, 'The cat sat on the qzqx'), ['qzqx'], 'a page not said to be writing is judged whole');
        assert.deepEqual(unknownWords(en, 'The cat sat on the qzqx', { writing: true }), [], 'the last word is still being written');
        assert.deepEqual(unknownWords(en, 'The cat sat on the qwrtz and qzqx', { writing: true }), ['qwrtz'], 'the ones before the last word are not');
        assert.deepEqual(unknownWords(en, 'The cat sat on the qzqx ', { writing: true }), ['qzqx'], 'until a space comes');
        assert.deepEqual(unknownWords(en, 'a I x'), [], 'words of two letters or more');
        assert.deepEqual(unknownWords(null, 'qwrtz'), []);
        assert.equal(unknownWords(en, Array.from({ length: 80 }, () => 'qwrtz').join(' ')).length, 1);
        // The dictionary knows what it knows: "qr" is a word to it.
        assert.equal(wordKnown(en, 'qr'), true);
    });

    it('a table written is the table read back', () => {
        const sorted = Uint32Array.from([0, 1, 127, 128, 16_383, 16_384, 2_097_151, 2_097_152, 268_435_455, 4_294_967_295]);
        const bytes = encodeWordTable(sorted);
        assert.deepEqual([...decodeWordTable(bytes)], [...sorted]);
        assert.deepEqual([...decodeWordTable(new Uint8Array(bytes))], [...sorted]);
        assert.equal(decodeWordTable(new Uint8Array([1, 2, 3])), null);
        assert.equal(decodeWordTable(encodeWordTable(new Uint32Array())).length, 0);
        // Two words never fall in the same place in what the dictionaries hold.
        for (const lang of ['en', 'es', 'fr']) assert.ok(tableOf(lang).length > 100_000, lang);
    });
});

describe('snowball-rules: the forms and their words', () => {
    it('in ●●● One word a line is one word of the language: a word the table does not know is a slip, and without a table nothing is refused over a word', () => {
        // Five lines that hold, as far as letters and words can tell — and a fifth word the language does not know.
        const story = `${ballOf('single', 4)}\nqwrtz`;
        const withTable = checkSnowball(story, 'single', tableOf('en'));
        assert.equal(withTable.lines[4].ok, false);
        assert.equal(withTable.lines[4].unknown, true);
        assert.equal(withTable.reached, 4);
        assert.equal(withTable.medals, 0);
        assert.equal(withTable.slips.length, 1);
        assert.equal(withTable.ready, false);
        // Structure alone passes it: counted by its letters, the ball rolls to five.
        const unchecked = checkSnowball(story, 'single', null);
        assert.equal(unchecked.lines[4].ok, true);
        assert.equal(unchecked.lines[4].unknown, false);
        assert.equal(unchecked.unchecked, true);
        assert.equal(unchecked.reached, 5);
        assert.equal(unchecked.medals, 1);
        assert.equal(unchecked.ready, true);
        // A word too long for its line is a slip before it is a word.
        const long = checkSnowball(`${ballOf('single', 4)}\nxylophon`, 'single', tableOf('en'));
        assert.equal(long.lines[4].ok, false);
        assert.equal(long.lines[4].unknown, true);
        // Two words on a line break the form, table or no table.
        const two = checkSnowball(`${ballOf('single', 2)}\nis a\nword`, 'single', tableOf('en'));
        assert.equal(two.lines[2].words, 2);
        assert.equal(two.lines[2].ok, false);
        assert.equal(two.lines[2].unknown, false);
        assert.equal(two.reached, 2);
        assert.equal(checkSnowball(ballOf('single', 10), 'single', null).unchecked, true);
        assert.equal(checkSnowball(ballOf('words', 10), 'words', null).unchecked, false);
        assert.equal(checkSnowball(ballOf('single', 10), 'letters', null).unchecked, false, 'only ●●● asks the language');
        // The other forms never mark a word unknown.
        const loose = checkSnowball(`${ballOf('letters', 2)}\nxyz`, 'letters', tableOf('en'));
        assert.equal(loose.lines[2].unknown, false);
        assert.equal(loose.clean, true);
    });

    it('the forms that take any words carry a hint of the words the language does not know, and never refuse them', () => {
        const story = `${ballOf('words', 5)}\nsnow ball rolls down a qwrtz`;
        const words = checkSnowball(story, 'words', tableOf('en'));
        assert.equal(words.clean, true);
        assert.equal(words.ready, true);
        assert.deepEqual(words.strange, ['qwrtz']);
        // While the last word is still being written, the hint waits for it.
        assert.deepEqual(checkSnowball(story, 'words', tableOf('en'), { writing: true }).strange, []);
        const letters = checkSnowball('a\nan\nthe\nword\nqwrtz!', 'letters', tableOf('en'));
        assert.equal(letters.clean, true);
        assert.deepEqual(letters.strange, ['qwrtz']);
        assert.deepEqual(checkSnowball(story, 'words', null).strange, [], 'no table, no hint');
        assert.deepEqual(checkSnowball(`${ballOf('single', 2)}\nqwrtz`, 'single', tableOf('en')).strange, [], '●●● refuses, it does not hint');
    });

    it('three forms, from the lightest to the hardest, each with its spark of the day', () => {
        assert.deepEqual(FORMS.map((one) => one.id), ['words', 'letters', 'single']);
        for (const one of FORMS) {
            const spark = snowballSpark(DAY, 'es', one.id);
            assert.ok(spark.length > 10, `${one.id}: a line to be lit by`);
            assert.equal(snowballSpark(DAY, 'es', one.id), spark, 'the same all the day');
        }
        assert.equal(new Set(FORMS.map((one) => snowballSpark('2026-12-17', 'es', one.id))).size >= 2, true, 'the forms are not all lit by one line');
        for (const lang of ['en', 'es', 'fr']) assert.ok(snowballSpark('2026-12-17', /** @type {'en' | 'es' | 'fr'} */ (lang), 'words').length > 10, lang);
    });
});

describe('snowball server flow: a ball a day in each form', () => {
    it('keeps one ball a day in each form, with how far it rolled and its medals; the second is refused', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const { entry, days } = await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 12) });
        assert.equal(entry.form, 'words');
        assert.equal(entry.replay, 1);
        assert.equal(entry.date, DAY);
        assert.equal(entry.reached, 12);
        assert.equal(entry.lineCount, 12);
        assert.equal(entry.medals, 3);
        assert.equal(entry.wordCount, 78);
        assert.equal(entry.slips, 0);
        assert.equal(entry.timedMinutes, null);
        assert.equal(entry.clockSeconds, null);
        assert.equal(entry.story, ballOf('words', 12));
        assert.deepEqual(days.map((one) => one.form), ['words']);
        await assert.rejects(submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 5) }), refused('already_submitted', 409));
        // Two sends of one ball at once: one is kept.
        const both = await Promise.allSettled([submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 7) }), submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 9) })]);
        assert.equal(both.filter((one) => one.status === 'fulfilled').length, 1);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries WHERE user_id = ?', 'alice'), 2);
        await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'single', story: ballOf('single', 10), assets: ASSETS });
        assert.deepEqual((await readSnowballEntries(db, 'alice', DAY, 'en')).map((one) => [one.form, one.reached]), [['words', 12], ['letters', 7], ['single', 10]], 'in the forms’ order');
        assert.deepEqual(await snowballStatus(db, 'alice', DAY, 'en'), { medals: 8, total: 9 });
        // Another day, another ball.
        const tomorrow = '2030-01-02';
        const next = await submitSnowball(db, { userId: 'alice', locale: 'en', day: tomorrow, form: 'words', story: ballOf('words', 5) });
        assert.equal(next.entry.date, tomorrow, 'a ball belongs to the day the server holds when it is sent');
        assert.deepEqual((await readSnowballEntries(db, 'alice', tomorrow, 'en')).map((one) => one.form), ['words']);
        assert.equal((await readSnowballEntries(db, 'alice', DAY, 'en')).length, 3, 'and yesterday keeps its own');
    });

    it('the day is counted by language', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 10) });
        await submitSnowball(db, { userId: 'alice', locale: 'es', day: DAY, form: 'letters', story: ballOf('letters', 5) });
        // ●●● One word in Spanish: words of one to seven letters, asked of the Spanish table.
        await submitSnowball(db, { userId: 'alice', locale: 'es', day: DAY, form: 'single', story: 'y\nun\nojo\ncasa\nperro\ncamino\nventana', assets: ASSETS });
        assert.deepEqual(await snowballStatus(db, 'alice', DAY, 'en'), { medals: 3, total: 9 });
        assert.deepEqual(await snowballStatus(db, 'alice', DAY, 'es'), { medals: 3, total: 9 }, 'one medal for the letters, two for the words');
        assert.equal(await snowballStatus(db, 'alice', DAY, 'fr'), null, 'nothing in French');
        // The same ball may be rolled in each language.
        const both = await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 5) });
        assert.equal(both.entry.form, 'letters');
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries WHERE user_id = ?', 'alice'), 4);
    });

    it('refuses what does not hold — nothing, a ball short of its first medal, one with slips, one too long — and says which line broke', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const send = (/** @type {unknown} */ story, /** @type {unknown} */ form = 'words') => submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form, story, assets: ASSETS });
        await assert.rejects(send(''), refused('story_missing', 400));
        await assert.rejects(send('   \n '), refused('story_missing', 400));
        await assert.rejects(send(undefined), refused('story_missing', 400));
        await assert.rejects(send(42), refused('story_missing', 400));
        await assert.rejects(send(ballOf('words', 4)), refused('snowball_short', 400));
        await assert.rejects(send(ballOf('letters', 4), 'letters'), refused('snowball_short', 400));
        await assert.rejects(send(BROKEN), (/** @type {{ code: string, status: number, detail: string | null }} */ error) => error.code === 'snowball_slips' && error.status === 400 && error.detail === '7');
        await assert.rejects(send(ballOf('words', 15)), refused('story_too_long', 400));
        await assert.rejects(send('a'.repeat(1501)), refused('story_too_long', 400));
        await assert.rejects(send(ballOf('words', 5), 'chess'), refused('bad_form', 400));
        await assert.rejects(send(ballOf('words', 5), /** @type {unknown} */ (null)), refused('bad_form', 400));
        await assert.rejects(submitSnowball(db, { userId: 'alice', locale: /** @type {'en'} */ ('de'), day: DAY, form: 'words', story: ballOf('words', 5) }), refused('bad_locale', 400));
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries'), 0);
        assert.equal(await snowballStatus(db, 'alice', DAY, 'en'), null);
        // A ball short of its first medal may still be clean: it is the medal it lacks.
        assert.equal(checkSnowball(ballOf('words', 4), 'words').clean, true);
    });

    it('in ●●● One word the server asks its own table of words: a word it does not know is refused, named; with no table the letters alone count', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        // Five lines that hold as far as letters can tell, and a fifth word the language does not know.
        const story = `${ballOf('single', 4)}\nqwrtz`;
        await assert.rejects(submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'single', story, assets: ASSETS }), (/** @type {{ code: string, detail: string | null }} */ error) => error.code === 'snowball_words' && error.detail === 'qwrtz');
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries'), 0, 'nothing is kept of a refused ball');
        // No assets to read a table from (a Worker without the binding, a test): the ball is counted by its letters, and never refused over a word.
        const loose = await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'single', story });
        assert.equal(loose.entry.reached, 5);
        assert.equal(loose.entry.medals, 1);
        // Two words on a line is the form's own rule, table or no table.
        await assert.rejects(submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'single', story: `${ballOf('single', 4)}\nis a\nword`, assets: ASSETS }), refused('already_submitted', 409));
        const db2 = new SqliteD1();
        addUser(db2, 'bob');
        await assert.rejects(submitSnowball(db2, { userId: 'bob', locale: 'en', day: DAY, form: 'single', story: `${ballOf('single', 4)}\nis a\nword`, assets: ASSETS }), refused('snowball_slips', 400));
        const db3 = new SqliteD1();
        addUser(db3, 'carl');
        // A real word, its accent composed or decomposed, is a word.
        const french = await submitSnowball(db3, { userId: 'carl', locale: 'fr', day: DAY, form: 'single', story: 'a\net\nété\naime\naprès', assets: ASSETS });
        assert.equal(french.entry.reached, 5);
        assert.equal(french.entry.medals, 1);
    });

    it('a guest may send the day’s balls, bounded by the address: ten guests behind one address, each with their three', async () => {
        const db = new SqliteD1();
        let sent = 0;
        for (let i = 0; i < SNOWBALL.anonDailyIpLimit; i++) {
            await submitSnowball(db, { userId: `anon:${String(i).padStart(8, '0')}`, locale: 'en', day: DAY, form: 'words', story: ballOf('words', 5), anonymousIpHash: 'one-address' });
            sent++;
        }
        assert.equal(sent, 30);
        await assert.rejects(submitSnowball(db, { userId: 'anon:overflow', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 5), anonymousIpHash: 'one-address' }), refused('snowball_limit', 429));
        // Another address is another count; a member's address is not counted.
        await submitSnowball(db, { userId: 'anon:elsewhere', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 5), anonymousIpHash: 'another-address' });
        // A refused ball is not kept.
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries WHERE user_id = ?', 'anon:overflow'), 0);
    });
});

describe('snowball: the clock is the server’s alone', () => {
    it('a ball is under the clock when a clock is open for it, whatever a page may say, and at zero the ball is taken as it stands', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        // A clock of two minutes, opened three minutes ago: run out.
        await openClock(db, { userId: 'alice', game: 'snowball', roundKey: snowballClockKey(DAY, 'en', 'words'), minutes: 2, now: Date.now() - 3 * 60_000 });
        const taken = await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', story: BROKEN });
        // No page said the ball was under the clock: the server's own clock said it.
        assert.equal(taken.entry.reached, 6, 'the clean lines from the first');
        assert.equal(taken.entry.medals, 1);
        assert.equal(taken.entry.slips, 1);
        assert.equal(taken.entry.lineCount, 7);
        assert.equal(taken.entry.timedMinutes, 2);
        assert.equal(taken.entry.clockSeconds, 120, 'the whole length, for the clock ran out first');
        assert.equal(await readClock(db, { userId: 'alice', game: 'snowball', roundKey: snowballClockKey(DAY, 'en', 'words') }), null, 'the clock closed with its ball');
        // Nothing at all when the clock ran out: nothing is kept, and the form stays open.
        await openClock(db, { userId: 'alice', game: 'snowball', roundKey: snowballClockKey(DAY, 'en', 'letters'), minutes: 5, now: Date.now() - 10 * 60_000 });
        await assert.rejects(submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'letters', story: '  ' }), refused('story_missing', 400));
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries WHERE form = ?', 'letters'), 0);
        // A clock still running: the rules are the game's, and the ball sent under it keeps its time.
        const running = await openClock(db, { userId: 'alice', game: 'snowball', roundKey: snowballClockKey(DAY, 'en', 'single'), minutes: 5, now: Date.now() - 20_000 });
        assert.ok(running);
        await assert.rejects(submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'single', story: `${ballOf('single', 4)}\nqwrtz`, assets: ASSETS }), (/** @type {{ code: string }} */ error) => error.code === 'snowball_words');
        await assert.rejects(submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'single', story: ballOf('single', 4), assets: ASSETS }), refused('snowball_short', 400));
        const under = await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'single', story: ballOf('single', 10), assets: ASSETS });
        assert.equal(under.entry.timedMinutes, 5);
        assert.ok(under.entry.clockSeconds !== null && under.entry.clockSeconds >= 10 && under.entry.clockSeconds < 40, `the count, and the few seconds of writing: read from the server’s clock (${under.entry.clockSeconds})`);
        assert.equal(under.entry.reached, 10);
        assert.equal(under.entry.medals, 3);
    });
});

describe('snowball: balls rolled again', () => {
    it('come only after the day’s ball, each numbered in turn — none skipped, none twice — and score nothing', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await assert.rejects(prepareSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words' }), refused('first_ball_first', 409));
        await assert.rejects(submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', replay: 2, story: ballOf('words', 5) }), refused('first_ball_first', 409));
        const day = await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 10) });
        // Asked for twice, the number is the same; nothing is written until a ball is.
        assert.deepEqual(await prepareSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words' }), { form: 'words', replay: 2 });
        assert.deepEqual(await prepareSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words' }), { form: 'words', replay: 2 });
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries'), 1);
        // A ball that is not the one to roll now: skipped ahead, or one already rolled.
        for (const bad of [1, 0, -2, 1.5, 'two', null, undefined, 3, SNOWBALL.replaysPerDay + 2]) {
            await assert.rejects(submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', replay: bad, story: ballOf('words', 5) }), refused('no_ball', 409), `replay ${String(bad)}`);
        }
        const again = await submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', replay: 2, story: ballOf('words', 14) });
        assert.equal(again.entry.replay, 2);
        assert.equal(again.entry.reached, 14);
        assert.equal(again.entry.medals, 3);
        await assert.rejects(submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', replay: 2, story: ballOf('words', 5) }), refused('no_ball', 409), 'one just rolled stays locked');
        await assert.rejects(submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', replay: 4, story: ballOf('words', 5) }), refused('no_ball', 409));
        // Two sends of one ball at once: one is kept.
        const both = await Promise.allSettled([3, 3].map(() => submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', replay: 3, story: ballOf('words', 5) })));
        assert.equal(both.filter((one) => one.status === 'fulfilled').length, 1);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries WHERE form = ?', 'words'), 3);
        // The day's ball, the status and the board count the first alone.
        assert.deepEqual(await readSnowballEntries(db, 'alice', DAY, 'en'), day.days);
        assert.deepEqual(await snowballStatus(db, 'alice', DAY, 'en'), { medals: 3, total: 9 });
        assert.deepEqual((await getSnowballBoard(db, 'en', DAY, { form: 'words' })).map((row) => [row.reached, row.medals]), [[10, 3]]);
        // A form without its day's ball has no other.
        await assert.rejects(prepareSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'letters' }), refused('first_ball_first', 409));
        await assert.rejects(prepareSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'chess' }), refused('bad_form', 400));
    });

    it('have a clock of their own, and only the ball to roll now has one', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        /** The clock’s route, asked for a round. @param {Record<string, unknown>} input */
        const ask = (input) => askedRound({ locals: { db, locale: 'en' } }, 'alice', input);
        assert.equal((await ask({ game: 'snowball', code: 'words', step: 1 })).roundKey, `${DAY}:en:words`, 'the day’s ball keeps its clock');
        assert.equal(await ask({ game: 'snowball', code: 'words', step: 2 }), null, 'no other ball before the day’s');
        assert.equal(await ask({ game: 'snowball', code: 'chess', step: 1 }), null);
        assert.equal(await ask({ game: 'snowball' }), null, 'a ball is told by its form, in `code`');
        await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 5) });
        assert.equal((await ask({ game: 'snowball', code: 'words', step: 2 })).roundKey, `${DAY}:en:words:again:2`);
        assert.equal(await ask({ game: 'snowball', code: 'words', step: 3 }), null, 'the third is not the one to roll now');
        assert.equal(await snowballClockRound(db, 'alice', DAY, 'en', 'words', 3), null);
        await submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', replay: 2, story: ballOf('words', 5) });
        assert.equal((await ask({ game: 'snowball', code: 'words', step: 3 })).roundKey, `${DAY}:en:words:again:3`);
        assert.equal(await ask({ game: 'snowball', code: 'words', step: 2 }), null, 'the ball just rolled is no longer one to roll: its clock closed with it');
    });

    it('are bounded in a day — thirty for a player in a form, far more for an address — and take no slot of the day’s', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 5), anonymousIpHash: null });
        for (let replay = 2; replay <= SNOWBALL.replaysPerDay + 1; replay++) {
            await submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', replay, story: ballOf('words', 5) });
        }
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries WHERE user_id = ?', 'alice'), SNOWBALL.replaysPerDay + 1);
        await assert.rejects(prepareSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words' }), refused('again_limit', 429));
        // An address: players behind one address are many, and each has their thirty.
        const db2 = new SqliteD1();
        addUser(db2, 'bob');
        await submitSnowball(db2, { userId: 'bob', locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 5) });
        let asks = 0;
        for (; asks < SNOWBALL.replaysPerAddress; asks++) await prepareSnowballReplay(db2, { userId: 'bob', locale: 'en', day: DAY, form: 'letters', anonymousIpHash: 'behind-one-address' });
        assert.equal(asks, SNOWBALL.replaysPerAddress);
        assert.ok(SNOWBALL.replaysPerAddress >= SNOWBALL.replaysPerDay * 9, 'far above what the players behind one address write');
        await assert.rejects(prepareSnowballReplay(db2, { userId: 'bob', locale: 'en', day: DAY, form: 'letters', anonymousIpHash: 'behind-one-address' }), refused('again_limit', 429));
        assert.equal(count(db2, 'SELECT hits AS n FROM smuggle_guest_limits WHERE ip_hash = ?', 'behind-one-address'), SNOWBALL.replaysPerAddress + 1, 'a refused ask counts one');
    });

    it('move with a guest onto the account they open; where the account already has that day, language, form and number, the guest’s goes', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const guest = 'anon:11111111-1111-4111-8111-111111111111';
        await submitSnowball(db, { userId: guest, locale: 'en', day: DAY, form: 'words', story: ballOf('words', 7) });
        await submitSnowballReplay(db, { userId: guest, locale: 'en', day: DAY, form: 'words', replay: 2, story: ballOf('words', 9) });
        await submitSnowball(db, { userId: guest, locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 5) });
        await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 10) });
        await claimAnonymousWork(db, guest, 'alice');
        assert.deepEqual((await readSnowballEntries(db, 'alice', DAY, 'en')).map((one) => [one.form, one.reached]), [['words', 7], ['letters', 10]], 'the account’s own letters stay');
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries WHERE user_id = ?', guest), 0);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM snowball_entries WHERE user_id = ? AND replay = 2', 'alice'), 1, 'the ball rolled again came along');
        assert.deepEqual(await snowballStatus(db, 'alice', DAY, 'en'), { medals: 5, total: 9 }, 'two medals for seven lines, three for ten');
    });
});

describe('snowball: the boards', () => {
    it('rank the day’s balls farthest first, keep ties as ties, leave a guest off until sign-in, honor the choice to stay off, and carry the clock’s time', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        addUser(db, 'bob', { name: 'Bob' });
        addUser(db, 'carl', { name: 'Carl', onBoard: 0 });
        addUser(db, 'dan', { name: 'Dan' });
        const guest = 'anon:22222222-2222-4222-8222-222222222222';
        // Ana under the clock of five minutes, opened a minute ago: it had four minutes and some left.
        await openClock(db, { userId: 'ana', game: 'snowball', roundKey: snowballClockKey(DAY, 'en', 'words'), minutes: 5, now: Date.now() - 60_000 });
        await submitSnowball(db, { userId: 'ana', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 10) });
        await submitSnowball(db, { userId: 'bob', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 12) });
        await submitSnowball(db, { userId: 'carl', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 14) });
        await submitSnowball(db, { userId: 'dan', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 10) });
        await submitSnowball(db, { userId: guest, locale: 'en', day: DAY, form: 'words', story: ballOf('words', 14) });
        await submitSnowball(db, { userId: 'dan', locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 5) });
        // A ball rolled again, farther than the day's: not on the board.
        await submitSnowballReplay(db, { userId: 'dan', locale: 'en', day: DAY, form: 'letters', replay: 2, story: ballOf('letters', 14) });
        const board = await getSnowballBoard(db, 'en', DAY, { form: 'words', userId: 'dan' });
        assert.deepEqual(
            board.map((row) => [row.place, row.name, row.reached, row.medals, row.mine]),
            [
                [1, 'Bob', 12, 3, false],
                [2, 'Ana', 10, 3, false],
                [2, 'Dan', 10, 3, true]
            ]
        );
        // Ties stay ties: no time divides Ana from Dan.
        assert.equal(board[1].place, board[2].place);
        // Fifty seconds by the server's clock when the ball was sent: the count, and forty of the five minutes.
        assert.equal(board[1].clocks.length, 1);
        assert.equal(board[1].clocks[0].timedMinutes, 5);
        assert.equal(board[1].clocks[0].step, 1);
        assert.ok(board[1].clocks[0].clockSeconds >= 50 && board[1].clocks[0].clockSeconds < 70, String(board[1].clocks[0].clockSeconds));
        assert.deepEqual(board[2].clocks, [], 'without the clock, no time');
        const boards = await getSnowballBoards(db, 'en', DAY, { userId: 'dan' });
        assert.deepEqual(boards.letters.map((row) => [row.place, row.name, row.reached]), [[1, 'Dan', 5]], 'each form has its own board');
        assert.deepEqual(boards.single, []);
        // Another language is another board.
        assert.deepEqual(await getSnowballBoard(db, 'es', DAY, { form: 'words' }), []);
        await assert.rejects(getSnowballBoard(db, 'en', DAY, { form: 'chess' }), refused('bad_form', 400));
        // Once the guest signs in, their ball is on the board — in first, at fourteen.
        addUser(db, 'eva', { name: 'Eva' });
        await claimAnonymousWork(db, guest, 'eva');
        assert.deepEqual((await getSnowballBoard(db, 'en', DAY, { form: 'words' })).map((row) => [row.place, row.name]), [[1, 'Eva'], [2, 'Bob'], [3, 'Ana'], [3, 'Dan']]);
    });

    it('hold as many as a board holds — and never one of a tie without the rest of it', async () => {
        const db = new SqliteD1();
        const many = SNOWBALL.boardSize + 6;
        for (let i = 0; i < many; i++) {
            const id = `member-${String(i).padStart(2, '0')}`;
            addUser(db, id, { name: id });
            await submitSnowball(db, { userId: id, locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 7) });
        }
        const board = await getSnowballBoard(db, 'en', DAY, { form: 'letters' });
        assert.equal(board.length, many, 'all twenty-six came as far: none is cut from a tie');
        assert.ok(board.every((row) => row.place === 1));
        // One farther than the rest: the rest share the second place, whole.
        addUser(db, 'far', { name: 'Far' });
        await submitSnowball(db, { userId: 'far', locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 9) });
        const ranked = await getSnowballBoard(db, 'en', DAY, { form: 'letters' });
        assert.equal(ranked[0].name, 'Far');
        assert.equal(ranked[0].place, 1);
        assert.equal(ranked.length, many + 1);
        assert.ok(ranked.slice(1).every((row) => row.place === 2));
    });
});

describe('snowball: the card and the routes', () => {
    it('the card of a result: the day’s balls, each with its medals and how far it rolled — never one rolled again, never the ball itself', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice', { name: 'Ana' });
        const none = await resultCard(db, { userId: 'alice', name: 'Ana', locale: 'en', game: 'snowball', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.equal(none, null);
        await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'words', story: ballOf('words', 10) });
        await submitSnowball(db, { userId: 'alice', locale: 'en', day: DAY, form: 'letters', story: ballOf('letters', 7) });
        await submitSnowballReplay(db, { userId: 'alice', locale: 'en', day: DAY, form: 'letters', replay: 2, story: ballOf('letters', 14) });
        const card = await resultCard(db, { userId: 'alice', name: 'Ana', locale: 'en', game: 'snowball', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.ok(card);
        assert.equal(card.title, 'Snowball');
        assert.equal(card.description, '5/9 medals today\nWords ●●● · line 10\nLetters ●●○ · line 7');
        assert.equal(card.author, 'Ana');
        assert.equal(card.game, 'snowball');
        assert.equal(card.roundKey, `${DAY}:en`);
        assert.equal(card.color, 0xf2b5cf);
        assert.equal(card.url, `${ORIGIN}/snowball`);
        assert.equal(card.image, `${ORIGIN}/og/snowball-en.png`);
        assert.deepEqual(card.fields, []);
        assert.equal(card.description.includes('snow'), false, 'never a word of the ball');
        // A ball under the clock carries its time.
        const db2 = new SqliteD1();
        addUser(db2, 'bob');
        await openClock(db2, { userId: 'bob', game: 'snowball', roundKey: snowballClockKey(DAY, 'en', 'single'), minutes: 3, now: Date.now() - 65_000 });
        await submitSnowball(db2, { userId: 'bob', locale: 'en', day: DAY, form: 'single', story: ballOf('single', 5), assets: ASSETS });
        const timed = await resultCard(db2, { userId: 'bob', locale: 'en', game: 'snowball', origin: ORIGIN, say: speaker('en'), day: DAY });
        assert.match(timed?.description ?? '', /^1\/9 medals today\nOne word ●○○ · line 5 · With the clock: 3 min · 0:5[5-9]$/, String(timed?.description));
    });

    it('the routes of Snowball are three: submit, again, board', () => {
        assert.deepEqual(readdirSync(new URL('../src/routes/api/snowball', import.meta.url)).sort(), ['again', 'board', 'submit']);
    });
});
