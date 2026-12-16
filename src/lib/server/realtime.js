// src/lib/server/realtime.js
// Cloudflare's Realtime SFU, as the Worker speaks to it: the Connection API
// over HTTPS, with the app's secret, which never leaves the Worker. One
// function for each call the voice of a room needs; each hands back what a
// page needs and nothing more, and throws a RealtimeError when the SFU
// refuses. A session is one peer connection of one page; what belongs to one
// session is asked of it one call at a time, as Cloudflare asks (the pages
// keep that order: a session's offer is answered before anything else is
// asked of it). The servers that carry the voice between a browser and the
// SFU — STUN and TURN — are had here too: short-lived, and never the key.
/** @typedef {{ REALTIME_SFU_APP_ID?: string, REALTIME_SFU_BEARER_TOKEN?: string, TURN_KEY_ID?: string, TURN_KEY_API_TOKEN?: string, REALTIME_SFU_ORIGIN?: string }} RealtimeEnv */

import { VOICE } from '#lib/oulipo/voice-rules.js';

/** The SFU of Cloudflare. Another origin is only for the walks, which stand one up of their own. */
const SFU = 'https://rtc.live.cloudflare.com';
/** What every track of the voice is called in the SFU: one room, one voice, one name. */
export const TRACK = 'audio';
/** Cloudflare's STUN, for when no TURN key is set: it finds the way, it does not carry. */
const STUN_ONLY = Object.freeze([{ urls: ['stun:stun.cloudflare.com:3478'] }]);

/** The SFU refused, or could not be reached. `status` is 0 when the call did not arrive. */
export class RealtimeError extends Error {
    /**
     * @param {number} status
     * @param {string} code
     * @param {string} description
     */
    constructor(status, code, description) {
        super(`${status} ${code}: ${description}`);
        this.name = 'RealtimeError';
        this.status = status;
        this.code = code;
    }
}

/** Whether the voice of the rooms is of this Worker: the app of the SFU and its secret are set. @param {RealtimeEnv} env */
export const voiceReady = (env) => Boolean(env.REALTIME_SFU_APP_ID && env.REALTIME_SFU_BEARER_TOKEN);

/**
 * One call to the SFU. The answer of a call that succeeded may still name
 * a failure of the whole request, and is read as one.
 * @param {RealtimeEnv} env @param {string} method @param {string} path @param {unknown} [body]
 * @returns {Promise<any>}
 */
async function ask(env, method, path, body) {
    const origin = env.REALTIME_SFU_ORIGIN || SFU;
    const url = `${origin}/v1/apps/${encodeURIComponent(String(env.REALTIME_SFU_APP_ID))}${path}`;
    let response;
    try {
        response = await fetch(url, {
            method,
            headers: { Authorization: `Bearer ${env.REALTIME_SFU_BEARER_TOKEN}`, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(8000)
        });
    } catch (error) {
        throw new RealtimeError(0, 'unreachable', error instanceof Error ? error.message : String(error));
    }
    /** @type {any} */
    let data = {};
    try {
        data = await response.json();
    } catch {
        data = {};
    }
    if (!response.ok || data?.errorCode) {
        throw new RealtimeError(response.status, String(data?.errorCode ?? 'failed'), String(data?.errorDescription ?? response.status));
    }
    return data;
}

/** A new session in the SFU: the id a page's peer connection will be known by. @param {RealtimeEnv} env @returns {Promise<string>} */
export async function newSession(env) {
    const data = await ask(env, 'POST', '/sessions/new');
    if (!data?.sessionId) throw new RealtimeError(502, 'no_session', 'the SFU gave no session');
    return String(data.sessionId);
}

/**
 * Publish a page's microphone: the page's offer, with the mid of its track,
 * for the SFU's answer.
 * @param {RealtimeEnv} env @param {string} sessionId @param {{ sdp: string, mid: string }} offer
 * @returns {Promise<{ answer: { type: 'answer', sdp: string }, mid: string }>}
 */
export async function publishTrack(env, sessionId, { sdp, mid }) {
    const data = await ask(env, 'POST', `/sessions/${encodeURIComponent(sessionId)}/tracks/new`, {
        sessionDescription: { type: 'offer', sdp },
        tracks: [{ location: 'local', mid, trackName: TRACK }]
    });
    const track = [data?.tracks ?? []].flat().find((/** @type {any} */ one) => String(one?.mid) === String(mid) && !one.errorCode);
    if (!data?.sessionDescription?.sdp) throw new RealtimeError(502, 'no_answer', 'the SFU gave no answer');
    return { answer: { type: 'answer', sdp: String(data.sessionDescription.sdp) }, mid: String(track?.mid ?? mid) };
}

/**
 * Ask to hear other pages: each by the session it publishes under. The SFU
 * answers with an offer of its own, which the page is to answer; and with
 * the mid under which each asked-for voice arrives.
 * @param {RealtimeEnv} env @param {string} sessionId @param {{ key: string, sessionId: string }[]} wanted
 * @returns {Promise<{ offer: { type: 'offer', sdp: string } | null, tracks: { key: string, mid: string }[] }>}
 */
export async function hearTracks(env, sessionId, wanted) {
    const data = await ask(env, 'POST', `/sessions/${encodeURIComponent(sessionId)}/tracks/new`, {
        tracks: wanted.map((one) => ({ location: 'remote', sessionId: one.sessionId, trackName: TRACK }))
    });
    const tracks = [];
    for (const one of [data?.tracks ?? []].flat()) {
        if (one?.errorCode) continue;
        const whose = wanted.find((it) => it.sessionId === String(one.sessionId));
        if (whose && one.mid !== undefined && one.mid !== null) tracks.push({ key: whose.key, mid: String(one.mid) });
    }
    if (!data?.sessionDescription?.sdp) throw new RealtimeError(502, 'no_offer', 'the SFU gave no offer');
    return { offer: { type: 'offer', sdp: String(data.sessionDescription.sdp) }, tracks };
}

/** A page's answer to the SFU's offer, which finishes the asking to hear. @param {RealtimeEnv} env @param {string} sessionId @param {string} sdp */
export async function answerOffer(env, sessionId, sdp) {
    await ask(env, 'PUT', `/sessions/${encodeURIComponent(sessionId)}/renegotiate`, { sessionDescription: { type: 'answer', sdp } });
}

/** Stop a published track, without a negotiation: the others hear nothing more of it. @param {RealtimeEnv} env @param {string} sessionId @param {string[]} mids */
export async function closeTracks(env, sessionId, mids) {
    if (!mids.length) return;
    await ask(env, 'PUT', `/sessions/${encodeURIComponent(sessionId)}/tracks/close`, { tracks: mids.map((mid) => ({ mid })), force: true });
}

/** The servers of one TURN key, kept a while in this Worker: a page asks for them as it comes in. @type {{ key: string, at: number, list: unknown[] } | null} */
let kept = null;

/**
 * The servers a page is to reach the SFU through: Cloudflare's STUN and
 * TURN while a TURN key is set, with a credential that lasts a call; STUN
 * alone when the key gives none, so that a key that fails keeps the voice
 * possible rather than impossible.
 * @param {RealtimeEnv} env @param {number} [now]
 * @returns {Promise<unknown[]>}
 */
export async function iceServers(env, now = Date.now()) {
    if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return [...STUN_ONLY];
    const fresh = kept && kept.key === env.TURN_KEY_ID && now - kept.at < VOICE.ttlSeconds * 500;
    if (fresh && kept) return kept.list;
    const origin = env.REALTIME_SFU_ORIGIN || SFU;
    try {
        const response = await fetch(`${origin}/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ttl: VOICE.ttlSeconds }),
            signal: AbortSignal.timeout(8000)
        });
        const data = await response.json();
        const list = Array.isArray(data?.iceServers) ? data.iceServers.filter((/** @type {any} */ one) => Array.isArray(one?.urls) || typeof one?.urls === 'string') : [];
        // The SFU always names its servers; a stand-in of the walks may name none, and a page then reaches it directly.
        if (!response.ok || (!list.length && !env.REALTIME_SFU_ORIGIN)) throw new RealtimeError(response.status, String(data?.errorCode ?? 'no_servers'), 'no servers came');
        const all = list.map((/** @type {any} */ one) => ({ urls: one.urls, ...(one.username === undefined ? {} : { username: one.username }), ...(one.credential === undefined ? {} : { credential: one.credential }) }));
        kept = { key: env.TURN_KEY_ID, at: now, list: all };
        return all;
    } catch (error) {
        console.error('[voice] the servers of TURN did not come:', error instanceof Error ? error.message : error);
        return [...STUN_ONLY];
    }
}
