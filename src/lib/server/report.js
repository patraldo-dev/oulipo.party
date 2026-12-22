// src/lib/server/report.js
// A report goes to the person who runs the site, by mail: a message of a
// room's chat or a player of a room — whoever is in the room may send these —
// or anything else with a note, which anyone may send. Nothing of it is kept
// here: the mail is the whole of it. Only the day's counts stay, in the table
// that keeps every game's address counters — how many each player sent, each
// address, and the whole site. The mail goes to the address the Worker holds
// as REPORT_TO, set on the Worker and written nowhere else; where it is not
// set the page offers nothing, and nothing is sent. The mail is in Spanish:
// the one who reads it runs the site.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/report-rules.js').ReportKind} ReportKind */
/** @typedef {import('#lib/oulipo/report-rules.js').RoomGame} RoomGame */
/** @typedef {import('./email-sender.js').Env} Env */

import { CHAT } from '#lib/oulipo/chat-rules.js';
import { REPORT, ROOM_GAMES, clip, isReportKind, noteText, roomPath } from '#lib/oulipo/report-rules.js';
import { sendEmail } from './email-sender.js';
import { dailyIpHash, guestLabel, isAnonymousId, overAddressLimit } from './guest.js';
import { DuelError, duelDay } from './oulipo-duel.js';
import { hostOf, roomOf } from './rooms.js';

/**
 * What the mail says of a report.
 * @typedef {{
 *     kind: ReportKind, at: number, page: string, note: string,
 *     reporter: { userId: string, name: string, member: boolean },
 *     room: null | { game: RoomGame, code: string },
 *     message: null | { text: string, at: string, name: string, userId: string, gone: boolean },
 *     player: null | { userId: string, name: string, inRoom: boolean, runs: boolean | null }
 * }} Report
 */

/** The address reports go to, as the Worker holds it; empty where it holds none. @param {Env} env */
export const reportAddress = (env) => String(env?.REPORT_TO ?? '').trim();

/** The name a member goes by; empty for one who has no account, or no account here. @param {Db} db @param {string} userId */
async function memberName(db, userId) {
    if (isAnonymousId(userId)) return '';
    const row = await db.prepare('SELECT name, username FROM "user" WHERE id = ?').bind(userId).first();
    return row ? clip(row.name ?? row.username ?? '', REPORT.nameChars) : '';
}

/**
 * The message that is reported: read from the room while it is still there,
 * with who wrote it. A quiet room's chat goes after a quarter of an hour, and
 * every chat each night, so a message may be gone by the time it is reported;
 * then the mail carries what the page of whoever reports it had, and says so.
 * @param {Db} db @param {Row} room @param {string} userId @param {any} body
 * @returns {Promise<NonNullable<Report['message']>>}
 */
async function messageReported(db, room, userId, body) {
    const id = Math.floor(Number(body?.id));
    const row =
        Number.isFinite(id) && id > 0
            ? await db
                  .prepare(
                      `SELECT c.user_id, c.text, c.created_at, u.name, u.username
                     FROM room_chat c
                     LEFT JOIN "user" u ON u.id = c.user_id
                    WHERE c.game = ? AND c.room_code = ? AND c.id = ?`
                  )
                  .bind(String(room.game), String(room.code), id)
                  .first()
            : null;
    if (row && String(row.user_id) === userId) throw new DuelError(400, 'bad_report');
    if (row) {
        const who = String(row.user_id);
        return {
            text: clip(row.text ?? '', CHAT.maxChars),
            at: String(row.created_at ?? ''),
            name: guestLabel(who, 'es') ?? clip(row.name ?? row.username ?? '', REPORT.nameChars),
            userId: who,
            gone: false
        };
    }
    const text = clip(body?.text, CHAT.maxChars);
    if (!text) throw new DuelError(400, 'bad_report');
    return { text, at: String(body?.at ?? ''), name: clip(body?.name, REPORT.nameChars), userId: '', gone: true };
}

/**
 * The player who is reported: their name, whether they are still in the room,
 * and whether they run it (a siege room has nobody who does).
 * @param {Db} db @param {Row} room @param {string} userId @param {any} body
 * @returns {Promise<NonNullable<Report['player']>>}
 */
async function playerReported(db, room, userId, body) {
    const target = String(body?.userId ?? '');
    if (!target || target === userId) throw new DuelError(400, 'bad_report');
    const siege = room.game === 'siege';
    const inRoom = Boolean(
        await db.prepare(`SELECT 1 AS one FROM ${siege ? 'siege_members' : 'sneak_members'} WHERE room_id = ? AND user_id = ?`).bind(room.id, target).first()
    );
    const name = guestLabel(target, 'es') || (await memberName(db, target)) || clip(body?.name, REPORT.nameChars);
    return { userId: target, name, inRoom, runs: siege ? null : (await hostOf(db, String(room.id))) === target };
}

/**
 * Take a report and send it on. Whoever is in the room may report a message
 * of its chat or a player in it, and nobody else may; anyone may report
 * anything else, with a note. A player may send three a day, an address eight,
 * the site fifty; what is refused is refused whole, and nothing is kept of it.
 * @param {Db} db
 * @param {Env} env
 * @param {{
 *     player: { userId: string, anonymous: boolean, addressKey?: (day: string, scope: string) => Promise<string | null> },
 *     body: any,
 *     day?: string,
 *     now?: number
 * }} input
 * @returns {Promise<{ ok: true, kind: ReportKind }>}
 */
export async function takeReport(db, env, { player, body, day, now = Date.now() }) {
    // Where no address is held, the page offered nothing: there is nothing to send to.
    const to = reportAddress(env);
    if (!to) throw new DuelError(404, 'no_report');
    const kind = body?.kind;
    if (!isReportKind(kind)) throw new DuelError(400, 'bad_report');
    const userId = player.userId;
    const note = noteText(body.note);

    /** @type {Report} */
    const report = { kind, at: now, page: clip(body.page, REPORT.pageChars), note, reporter: { userId, name: '', member: !isAnonymousId(userId) }, room: null, message: null, player: null };
    if (kind === 'other') {
        // Anything else is told in the note: a report of nothing is not one.
        if (!note) throw new DuelError(400, 'bad_report');
    } else {
        // Only whoever is in the room may report what is in it.
        const room = await roomOf(db, userId, body.code);
        const game = String(room.game);
        if (!(game in ROOM_GAMES)) throw new DuelError(400, 'bad_report');
        report.room = { game: /** @type {RoomGame} */ (game), code: String(room.code) };
        if (kind === 'message') report.message = await messageReported(db, room, userId, body);
        else report.player = await playerReported(db, room, userId, body);
    }

    // The day's counts, each under a name of its own, so that no two can be matched up.
    const today = day ?? duelDay();
    // Each count is taken in its turn, and the one before it is heard first: a player — or an
    // address — already past its own limit spends nothing of the site's.
    if (await overAddressLimit(db, await dailyIpHash(userId, today, 'report-player'), today, REPORT.perPlayer)) throw new DuelError(429, 'too_many_reports');
    const address = player.addressKey ? await player.addressKey(today, 'report-address') : null;
    if (address && (await overAddressLimit(db, address, today, REPORT.perAddress))) throw new DuelError(429, 'too_many_reports');
    if (await overAddressLimit(db, 'report-site', today, REPORT.perDay)) throw new DuelError(429, 'too_many_reports');

    report.reporter.name = guestLabel(userId, 'es') || (await memberName(db, userId));
    const site = String(env.BETTER_AUTH_URL ?? '').replace(/\/+$/, '');
    try {
        await sendEmail(env, reportMail(report, { to, site }));
    } catch (error) {
        // The mail is the report: what did not go is not kept, and whoever sent it is told only that it did not go.
        console.error('[report] not sent:', error instanceof Error ? error.message : error);
        throw new DuelError(502, 'report_not_sent');
    }
    return { ok: true, kind };
}

const MEXICO = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'full', timeStyle: 'short' });
const UTC = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** A moment in words: the hour of Mexico City, where the site's day turns, and the world's. @param {unknown} value */
function when(value) {
    const date = new Date(String(value ?? ''));
    if (Number.isNaN(date.getTime())) return String(value ?? '') || '—';
    return `${MEXICO.format(date)} (Ciudad de México) · ${UTC.format(date)} UTC`;
}

/** The marks of mark-up as text: nothing in them that a page of mail could take for a tag. */
const MARKS = /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
/** Text for a page of mail, with every mark of mark-up written as text. @param {unknown} value */
const escaped = (value) => String(value ?? '').replace(/[&<>"']/g, (one) => MARKS[one]);

const SAID = { message: 'un mensaje del chat', player: 'un jugador', other: 'otra cosa' };
// The subject's last word, short as a subject is.
const SHORT = { message: 'mensaje', player: 'jugador', other: 'otra cosa' };

/**
 * The mail of a report: what, where, what was said or who it is, who reports
 * it and from where, the note, and when.
 * @param {Report} report
 * @param {{ to: string, site: string }} where
 * @returns {{ to: string, subject: string, html: string, text: string }}
 */
export function reportMail(report, { to, site }) {
    const room = report.room ? `${ROOM_GAMES[report.room.game]} ${report.room.code}` : '';
    const subject = room ? `Reporte · ${room} · ${SHORT[report.kind]}` : `Reporte · ${SAID.other}`;
    /** @type {[string, string][]} */
    const rows = [['Qué', SAID[report.kind]]];
    if (report.room) rows.push(['Dónde', `${room} · ${site}${roomPath(report.room.game, report.room.code)}`]);
    if (report.message) {
        const said = report.message.gone ? 'Mensaje (ya no estaba en la sala: es el texto que tenía la página de quien reporta)' : 'Mensaje';
        const who = report.message.userId ? `${report.message.name} (${report.message.userId})` : report.message.name;
        rows.push([said, `${when(report.message.at)}\n«${report.message.text}»\nDe: ${who || '—'}`]);
    }
    if (report.player) {
        const standing = [report.player.runs === null ? '' : report.player.runs ? 'lleva la sala' : '', report.player.inRoom ? '' : 'ya no está en la sala'].filter(Boolean).join(', ');
        rows.push(['Jugador', `${report.player.name || '—'} (${report.player.userId})${standing ? ` · ${standing}` : ''}`]);
    }
    rows.push(['Quién reporta', `${report.reporter.name || '—'} (${report.reporter.userId}) · ${report.reporter.member ? 'con cuenta' : 'invitado'}`]);
    rows.push(['Desde', report.page || '—']);
    if (report.note) rows.push(['Nota', report.note]);
    rows.push(['Cuándo', when(new Date(report.at).toISOString())]);

    const html = `
        <div style="max-width:560px;margin:0 auto;padding:1.6rem;font-family:Georgia,serif;color:#1d2b24;background:#f0f5f1;border-radius:12px;">
            <h1 style="margin:0 0 1.4rem;text-align:center;font-size:1.3rem;font-weight:600;color:#5a6e65;">oulipo.party</h1>
            <h2 style="margin:0 0 1rem;font-size:1.15rem;">${escaped(subject)}</h2>
            <table style="width:100%;border-collapse:collapse;font-size:0.95rem;">
                ${rows
                    .map(
                        ([name, value]) => `<tr><td style="padding:0.15rem 0;"><strong style="color:#45544c;">${escaped(name)}</strong></td></tr><tr><td style="padding:0 0 0.7rem;white-space:pre-wrap;overflow-wrap:anywhere;">${escaped(value)}</td></tr>`
                    )
                    .join('')}
            </table>
        </div>
    `;
    const text = `${subject}\n\n${rows.map(([name, value]) => `${name.toUpperCase()}: ${value}`).join('\n\n')}`;
    return { to, subject, html, text };
}
