// The report (src/lib/oulipo/report-rules.js, src/lib/server/report.js):
// what may be reported and by whom, what the mail says, the counts of a day,
// and that nothing is kept of any of it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { REPORT, clip, isReportKind, noteText, roomOfPath, roomPath } from '../src/lib/oulipo/report-rules.js';
import { chatSince, sayInRoom } from '../src/lib/server/chat.js';
import { createRoom as startSneak, joinRoom as joinSneak } from '../src/lib/server/sneak.js';
import { createRoom as startSiege, joinRoom as joinSiege } from '../src/lib/server/siege.js';
import { createRoom as startBasta } from '../src/lib/server/basta-room.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { reportAddress, reportMail, takeReport } from '../src/lib/server/report.js';
import { dailyIpHash } from '../src/lib/server/guest.js';
import { SqliteD1, addPrompt, addUser } from './helpers.js';

// A day safely in the past, so that nothing here depends on the real calendar.
const DAY = '2026-11-20';
const NOW = Date.parse(`${DAY}T12:00:00Z`);
const MINUTE = 60_000;
const GUEST_A = 'anon:11111111-1111-4111-8111-111111111111';
const GUEST_B = 'anon:22222222-2222-4222-8222-222222222222';
const GUEST_C = 'anon:33333333-3333-4333-8333-333333333333';
const OWNER = 'quien-lleva@oulipo.party';
const MAP = 'You find an old map in a drawer, and one street on it is missing.';

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}

/** The Worker as the tests hold it: the address reports go to, and the mail it sends, kept instead of sent. */
const worker = () => {
    /** @type {{ to: string, from: unknown, subject: string, html: string, text: string }[]} */
    const sent = [];
    const env = {
        REPORT_TO: OWNER,
        BETTER_AUTH_URL: 'https://oulipo.party',
        EMAIL_FROM: 'oulipo.party <noreply@oulipo.party>',
        EMAIL: {
            /** @param {{ to: string, from: unknown, subject: string, html: string, text: string }} mail */
            send: async (mail) => {
                sent.push(mail);
            }
        }
    };
    return { env, sent };
};

/** A guest behind an address of their own, unless `address` says otherwise. @param {string} userId @param {string} [address] */
const guest = (userId, address = `address-${userId}`) => ({ userId, anonymous: true, addressKey: async () => address });
/** A member, whom no address counts. @param {string} userId */
const member = (userId) => ({ userId, anonymous: false, addressKey: async () => null });

/** A room of Sneakle run by a member, with a guest in it. */
async function room() {
    const db = new SqliteD1();
    addUser(db, 'mara', { name: 'Mara' });
    addPrompt(db, DAY, 'en', MAP);
    const started = await startSneak(db, { userId: 'mara', locale: 'en', day: DAY });
    await joinSneak(db, { userId: GUEST_A, code: started.code, day: DAY });
    return { db, code: started.code };
}

describe('the rules of a report', () => {
    it('name three things that may be reported, and nothing else', () => {
        for (const kind of ['message', 'player', 'other']) assert.equal(isReportKind(kind), true);
        for (const kind of ['', null, undefined, 'room', 'MESSAGE', 0]) assert.equal(isReportKind(kind), false);
    });

    it('count three a day by one player, eight by one address and fifty by the site', () => {
        assert.equal(REPORT.perPlayer, 3);
        assert.equal(REPORT.perAddress, 8);
        assert.equal(REPORT.perDay, 50);
        assert.ok(REPORT.perAddress > REPORT.perPlayer, 'two players behind one address are not one player');
        assert.ok(REPORT.perDay > REPORT.perAddress);
    });

    it('know the room a page is the page of, and that any other page is none', () => {
        assert.deepEqual(roomOfPath('/sneakle/ABCDE'), { game: 'sneak', code: 'ABCDE' });
        assert.deepEqual(roomOfPath('/basta/sala/FGHJK'), { game: 'basta', code: 'FGHJK' });
        assert.deepEqual(roomOfPath('/miroir/sala/STVWX'), { game: 'miroir', code: 'STVWX' });
        assert.deepEqual(roomOfPath('/siege/MNPQR'), { game: 'siege', code: 'MNPQR' });
        assert.deepEqual(roomOfPath('/siege/MNPQR/2026-11-19'), { game: 'siege', code: 'MNPQR' }, 'an earlier day of a siege room is still the room');
        for (const path of ['/', '/sneakle', '/basta/sala', '/miroir/sala', '/basta', '/duel', '/miroir', '', null, undefined, '/sneakle/ABCDE/more']) assert.equal(roomOfPath(/** @type {string} */ (path)), null, String(path));
        assert.equal(roomPath('sneak', 'ABCDE'), '/sneakle/ABCDE');
        assert.equal(roomPath('basta', 'FGHJK'), '/basta/sala/FGHJK');
        assert.equal(roomPath('miroir', 'STVWX'), '/miroir/sala/STVWX');
        assert.equal(roomPath('siege', 'MNPQR'), '/siege/MNPQR');
    });

    it('take a note as one line of whole characters, within the length allowed', () => {
        assert.equal(noteText('  Hola,\n  ¿qué   pasa?  '), 'Hola, ¿qué pasa?');
        assert.equal(noteText(null), '');
        assert.equal([...noteText('🙂'.repeat(REPORT.noteChars + 20))].length, REPORT.noteChars, 'cut between characters, never inside one');
        assert.equal(clip('Ana  \n López ', REPORT.nameChars), 'Ana López');
        assert.equal(clip('abcdef', 3), 'abc');
    });
});

describe('the mail of a report', () => {
    it('says what, where, what was said and by whom, who reports it and from where, and when', () => {
        const mail = reportMail(
            {
                kind: 'message',
                at: NOW,
                page: '/sneakle/ABCDE',
                note: '',
                reporter: { userId: GUEST_B, name: 'Invitado ABCD', member: false },
                room: { game: 'sneak', code: 'ABCDE' },
                message: { text: 'Nos vemos a las ocho', at: new Date(NOW - MINUTE).toISOString(), name: 'Mara', userId: 'mara', gone: false },
                player: null
            },
            { to: OWNER, site: 'https://oulipo.party' }
        );
        assert.equal(mail.to, OWNER);
        assert.equal(mail.subject, 'Reporte · Tramposo ABCDE · mensaje');
        for (const words of ['QUÉ: un mensaje del chat', 'DÓNDE: Tramposo ABCDE · https://oulipo.party/sneakle/ABCDE', '«Nos vemos a las ocho»', 'De: Mara (mara)', 'QUIÉN REPORTA: Invitado ABCD (anon:', 'invitado', 'DESDE: /sneakle/ABCDE', '(Ciudad de México)', ' UTC']) {
            assert.ok(mail.text.includes(words), words);
        }
        assert.ok(!mail.text.includes('NOTA:'), 'a report without a note does not speak of one');
        assert.ok(mail.html.includes('<table'), 'the mail is a page too');
    });

    it('of a player says whether they run the room and whether they are still in it; of a message gone, that it is gone', () => {
        const base = { at: NOW, page: '/siege/MNPQR', reporter: { userId: 'mara', name: 'Mara', member: true }, message: null };
        const runs = reportMail({ ...base, kind: 'player', note: '', room: { game: 'sneak', code: 'ABCDE' }, player: { userId: GUEST_A, name: 'Invitado WXYZ', inRoom: true, runs: true } }, { to: OWNER, site: 'https://oulipo.party' });
        assert.ok(runs.text.includes(`JUGADOR: Invitado WXYZ (${GUEST_A}) · lleva la sala`));
        assert.ok(runs.text.includes('con cuenta'));
        const left = reportMail({ ...base, kind: 'player', note: '', room: { game: 'siege', code: 'MNPQR' }, player: { userId: GUEST_A, name: 'Invitado WXYZ', inRoom: false, runs: null } }, { to: OWNER, site: 'https://oulipo.party' });
        assert.ok(left.text.includes(`JUGADOR: Invitado WXYZ (${GUEST_A}) · ya no está en la sala`));
        assert.ok(!left.text.includes('lleva la sala'), 'a siege room has nobody who runs it');
        const gone = reportMail({ ...base, kind: 'message', note: '', room: { game: 'siege', code: 'MNPQR' }, message: { text: 'Ya no estoy', at: '', name: 'Ana', userId: '', gone: true } }, { to: OWNER, site: 'https://oulipo.party' });
        assert.ok(gone.text.includes('MENSAJE (YA NO ESTABA EN LA SALA'));
        assert.ok(gone.text.includes('«Ya no estoy»'), 'the page keeps the text the message had');
    });

    it('carries nothing a page of mail could take for mark-up, and is of one address', () => {
        const mail = reportMail(
            {
                kind: 'other',
                at: NOW,
                page: '/snowball',
                note: '<script>alert("1")</script> & "más"',
                reporter: { userId: 'x"y', name: '<b>Ana</b>', member: true },
                room: null,
                message: null,
                player: null
            },
            { to: OWNER, site: 'https://oulipo.party' }
        );
        assert.equal(mail.subject, 'Reporte · otra cosa');
        assert.ok(!mail.html.includes('<script>'));
        assert.ok(!mail.html.includes('<b>Ana</b>'));
        assert.ok(mail.html.includes('&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &quot;más&quot;'));
        assert.ok(mail.html.includes('x&quot;y'));
        assert.equal(reportAddress({ REPORT_TO: '  quien@oulipo.party  ' }), 'quien@oulipo.party');
        assert.equal(reportAddress({}), '');
        assert.equal(reportAddress(undefined), '');
    });
});

describe('a report is taken', () => {
    it('of a message of a room, by whoever is in the room: the mail carries the message, who wrote it and the room', async () => {
        const { db, code } = await room();
        const said = await sayInRoom(db, { userId: GUEST_A, code, text: 'Nos vemos a las ocho', now: NOW });
        const { env, sent } = worker();
        assert.deepEqual(await takeReport(db, env, { player: member('mara'), body: { kind: 'message', code, id: said.last, page: `/sneakle/${code}` }, day: DAY, now: NOW + 1000 }), {
            ok: true,
            kind: 'message'
        });
        assert.equal(sent.length, 1);
        assert.equal(sent[0].to, OWNER);
        assert.equal(sent[0].subject, `Reporte · Tramposo ${code} · mensaje`);
        assert.ok(sent[0].text.includes('«Nos vemos a las ocho»'));
        assert.ok(sent[0].text.includes(`https://oulipo.party/sneakle/${code}`));
        assert.match(String(sent[0].text), /De: Invitado [A-Z2-9]{4} \(/);
        assert.ok(sent[0].text.includes('QUIÉN REPORTA: Mara (mara) · con cuenta'));
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, 1, 'the message is left where it was');
    });

    it('of a player, by whoever is in the room — of who runs it too; and never of oneself', async () => {
        const { db, code } = await room();
        const { env, sent } = worker();
        assert.deepEqual(await takeReport(db, env, { player: guest(GUEST_A), body: { kind: 'player', code, userId: 'mara' }, day: DAY, now: NOW }), { ok: true, kind: 'player' });
        assert.ok(sent[0].text.includes('JUGADOR: Mara (mara) · lleva la sala'));
        assert.match(String(sent[0].text), /QUIÉN REPORTA: Invitado [A-Z2-9]{4} \(anon:[^)]*\) · invitado/);
        await refuses(takeReport(db, env, { player: guest(GUEST_A), body: { kind: 'player', code, userId: GUEST_A }, day: DAY, now: NOW }), 400, 'bad_report');
        const mine = await sayInRoom(db, { userId: GUEST_A, code, text: 'Mío', now: NOW });
        await refuses(takeReport(db, env, { player: guest(GUEST_A), body: { kind: 'message', code, id: mine.last }, day: DAY, now: NOW }), 400, 'bad_report');
        assert.equal(sent.length, 1, 'nothing was sent of what was refused');
    });

    it('is refused to whoever is not in the room, and counts nothing against anybody', async () => {
        const { db, code } = await room();
        await sayInRoom(db, { userId: GUEST_A, code, text: 'Hola', now: NOW });
        const { env, sent } = worker();
        await refuses(takeReport(db, env, { player: guest(GUEST_C), body: { kind: 'message', code, id: 1 }, day: DAY, now: NOW }), 403, 'not_a_member');
        await refuses(takeReport(db, env, { player: guest(GUEST_C), body: { kind: 'player', code, userId: GUEST_A }, day: DAY, now: NOW }), 403, 'not_a_member');
        await refuses(takeReport(db, env, { player: guest(GUEST_C), body: { kind: 'player', code: 'ZZZZZ', userId: GUEST_A }, day: DAY, now: NOW }), 404, 'no_room');
        assert.equal(sent.length, 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM smuggle_guest_limits WHERE limit_date = ?', DAY)[0].n, 0, 'a refusal outside the room is not counted');
    });

    it('of anything else needs a note, and anyone may send it', async () => {
        const db = new SqliteD1();
        const { env, sent } = worker();
        await refuses(takeReport(db, env, { player: guest(GUEST_A), body: { kind: 'other', page: '/snowball' }, day: DAY, now: NOW }), 400, 'bad_report');
        await refuses(takeReport(db, env, { player: guest(GUEST_A), body: { kind: 'other', note: '   ' }, day: DAY, now: NOW }), 400, 'bad_report');
        assert.deepEqual(await takeReport(db, env, { player: guest(GUEST_A), body: { kind: 'other', page: '/snowball', note: 'Un nombre grosero en la tabla' }, day: DAY, now: NOW }), { ok: true, kind: 'other' });
        assert.equal(sent.length, 1);
        assert.ok(sent[0].text.includes('NOTA: Un nombre grosero en la tabla'));
        assert.ok(sent[0].text.includes('DESDE: /snowball'));
        for (const body of [null, 'other', {}, { kind: 'room' }, { kind: 'MESSAGE' }]) {
            await refuses(takeReport(db, env, { player: guest(GUEST_A), body, day: DAY, now: NOW }), 400, 'bad_report');
        }
    });

    it('of a message already gone carries what the page had, and says that the message is gone', async () => {
        const { db, code } = await room();
        const said = await sayInRoom(db, { userId: GUEST_A, code, text: 'Ya no estoy en la sala', now: NOW });
        // A quarter of an hour unasked, and the room's chat is over.
        await chatSince(db, { userId: 'mara', code, now: NOW + 16 * MINUTE });
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, 0);
        const { env, sent } = worker();
        const page = { kind: 'message', code, id: said.last, text: 'Ya no estoy en la sala', at: new Date(NOW).toISOString(), name: 'Invitado WXYZ' };
        assert.deepEqual(await takeReport(db, env, { player: member('mara'), body: page, day: DAY, now: NOW + 17 * MINUTE }), { ok: true, kind: 'message' });
        assert.ok(sent[0].text.includes('YA NO ESTABA EN LA SALA'));
        assert.ok(sent[0].text.includes('«Ya no estoy en la sala»'));
        // And of nothing: a message that is gone, and of which the page kept no text, is no report.
        await refuses(takeReport(db, env, { player: member('mara'), body: { kind: 'message', code, id: said.last }, day: DAY, now: NOW + 17 * MINUTE }), 400, 'bad_report');
    });

    it('is counted: three a day by one player, whatever they report; eight by one address; fifty by the site', async () => {
        const { db } = await room();
        const { env, sent } = worker();
        for (let i = 0; i < REPORT.perPlayer; i++) {
            assert.deepEqual(await takeReport(db, env, { player: guest(GUEST_C), body: { kind: 'other', note: `Uno más ${i + 1}` }, day: DAY, now: NOW }), { ok: true, kind: 'other' });
        }
        await refuses(takeReport(db, env, { player: guest(GUEST_C), body: { kind: 'other', note: 'Y otra' }, day: DAY, now: NOW }), 429, 'too_many_reports');
        assert.equal(sent.length, REPORT.perPlayer);
        // A player past their own limit spends nothing of the site's.
        assert.equal(Number(db.rows('SELECT hits FROM smuggle_guest_limits WHERE ip_hash = ? AND limit_date = ?', 'report-site', DAY)[0]?.hits ?? 0), REPORT.perPlayer);
        // The next day, the same player may again.
        assert.deepEqual(await takeReport(db, env, { player: guest(GUEST_C), body: { kind: 'other', note: 'Ayer no pude' }, day: '2026-11-21', now: NOW }), { ok: true, kind: 'other' });

        // Three guests behind one address: eight among them, and no more.
        const { env: second, sent: mailbox } = worker();
        let taken = 0;
        for (const who of [GUEST_A, GUEST_B, GUEST_C]) {
            for (let i = 0; i < REPORT.perPlayer; i++) {
                const answer = await takeReport(db, second, { player: guest(who, 'one-address'), body: { kind: 'other', note: 'Uno más' }, day: '2026-11-22', now: NOW }).catch((/** @type {unknown} */ error) => error);
                if (!(answer instanceof DuelError)) taken++;
            }
        }
        assert.equal(taken, REPORT.perAddress);
        assert.equal(mailbox.length, REPORT.perAddress);

        // The whole site: fifty, and the fifty-first is refused whoever sends it.
        const { env: third, sent: every } = worker();
        let site = 0;
        for (let i = 0; i < REPORT.perDay + 5; i++) {
            const answer = await takeReport(db, third, { player: member(`player-${i % 20}`), body: { kind: 'other', note: 'Uno' }, day: '2026-11-23', now: NOW }).catch((/** @type {unknown} */ error) => error);
            if (!(answer instanceof DuelError)) site++;
        }
        assert.equal(site, REPORT.perDay);
        assert.equal(every.length, REPORT.perDay);
    });

    it('keeps its counts apart from one another and from the games', async () => {
        const { db } = await room();
        const { env } = worker();
        await takeReport(db, env, { player: guest(GUEST_A, 'the-address'), body: { kind: 'other', note: 'Uno' }, day: DAY, now: NOW });
        const keys = db.rows('SELECT ip_hash, hits FROM smuggle_guest_limits WHERE limit_date = ?', DAY).map((row) => String(row.ip_hash));
        assert.equal(keys.length, 3, 'one count for the player, one for the address, one for the site');
        assert.equal(new Set(keys).size, 3);
        assert.equal(keys.includes('report-site'), true);
        assert.equal(keys.includes(await dailyIpHash('the-address', DAY, 'smuggle')), false, 'a report is not a play of Smuggle');
    });

    it('sends nothing where the Worker holds no address to send to', async () => {
        const { db, code } = await room();
        await sayInRoom(db, { userId: GUEST_A, code, text: 'Hola', now: NOW });
        for (const held of [undefined, '', '   ']) {
            const { env, sent } = worker();
            env.REPORT_TO = /** @type {any} */ (held);
            await refuses(takeReport(db, env, { player: member('mara'), body: { kind: 'player', code, userId: GUEST_A }, day: DAY, now: NOW }), 404, 'no_report');
            assert.equal(sent.length, 0);
        }
        await refuses(takeReport(db, /** @type {any} */ ({ ...worker().env, REPORT_TO: undefined }), { player: member('mara'), body: { kind: 'other', note: 'Uno' }, day: DAY, now: NOW }), 404, 'no_report');
    });

    it('that does not go is said in the log alone, once, and nothing is told of why', async () => {
        const { db, code } = await room();
        const { env } = worker();
        env.EMAIL.send = async () => {
            throw new Error('E_DAILY_LIMIT_EXCEEDED');
        };
        const logged = /** @type {unknown[][]} */ ([]);
        const was = console.error;
        console.error = (...words) => void logged.push(words);
        try {
            await refuses(takeReport(db, env, { player: member('mara'), body: { kind: 'player', code, userId: GUEST_A }, day: DAY, now: NOW }), 502, 'report_not_sent');
        } finally {
            console.error = was;
        }
        assert.equal(logged.length, 1);
        assert.equal(logged[0][0], '[report] not sent:');
    });
});

describe('in every room that has a chat', () => {
    it('a report names the game of the room, and its page', async () => {
        const db = new SqliteD1();
        addPrompt(db, DAY, 'en', MAP);
        const siege = await startSiege(db, { userId: GUEST_A, locale: 'en', day: DAY });
        await joinSiege(db, { userId: GUEST_B, code: siege.code, day: DAY });
        const basta = await startBasta(db, { userId: GUEST_A, locale: 'en', day: DAY });
        const { env, sent } = worker();
        await sayInRoom(db, { userId: GUEST_A, code: siege.code, text: 'Ready?', now: NOW });
        await takeReport(db, env, { player: guest(GUEST_B), body: { kind: 'player', code: siege.code, userId: GUEST_A, page: `/siege/${siege.code}` }, day: DAY, now: NOW });
        assert.equal(sent[0].subject, `Reporte · Asedio ${siege.code} · jugador`);
        assert.ok(sent[0].text.includes(`https://oulipo.party/siege/${siege.code}`));
        await takeReport(db, env, { player: guest(GUEST_A), body: { kind: 'player', code: basta.code, userId: 'nadie' }, day: DAY, now: NOW });
        assert.equal(sent[1].subject, `Reporte · Basta ${basta.code} · jugador`);
        assert.ok(sent[1].text.includes(`https://oulipo.party/basta/sala/${basta.code}`));
        assert.ok(sent[1].text.includes('ya no está en la sala'));
    });
});
