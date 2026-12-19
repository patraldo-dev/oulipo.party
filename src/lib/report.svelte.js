// src/lib/report.svelte.js
// How a page sends a report (src/lib/server/report.js is the other end). A
// touch on a message of the chat or on a player of a room asks first, then
// sends, and says at the foot of the page whether it went; the help's box
// sends a note. Nothing of it is kept in the browser, and every refusal is
// one short sentence.
import { get } from 'svelte/store';
import { page } from '$app/state';
import { post } from './api.js';
import { fill, t } from './i18n/index.js';
import { roomOfPath } from './oulipo/report-rules.js';
import { toast } from './toasts.js';

/** Whether this page offers to report: only on a Worker that holds the address reports go to. */
export function reportable() {
    return page.data.reportable === true;
}

/** A sentence of the page's language. @param {string} key */
const said = (key) => get(t)(key);

/**
 * Send a report and say whether it went. The page it comes from goes with it.
 * @param {Record<string, unknown>} body
 * @returns {Promise<boolean>}
 */
async function send(body) {
    const { ok } = await post('/api/report', { ...body, page: page.url.pathname });
    toast(said(ok ? 'report.sent' : 'report.failed'), ok ? 'good' : 'bad');
    return ok;
}

/**
 * Report a message of the room's chat. The message goes as the page has it,
 * for it may be gone by the time the mail is written: a quiet room's chat
 * goes after a quarter of an hour.
 * @param {string} code
 * @param {{ id: number, name: string, text: string, at: string }} line
 */
export async function reportMessage(code, line) {
    if (!window.confirm(said('report.message_confirm'))) return;
    await send({ kind: 'message', code, id: line.id, name: line.name, text: line.text, at: line.at });
}

/** Report a player of the room this page is the page of. @param {{ userId: string, name: string }} who */
export async function reportPlayer(who) {
    if (!window.confirm(fill(said('report.player_confirm'), { name: who.name }))) return;
    await send({ kind: 'player', code: roomOfPath(page.url.pathname)?.code ?? '', userId: who.userId, name: who.name });
}

/** Report anything else, in a note. Says whether it went. @param {string} note */
export async function reportOther(note) {
    return send({ kind: 'other', note });
}
