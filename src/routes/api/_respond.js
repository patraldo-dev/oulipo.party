// Shared answers for the games' endpoints (api/duel/* and api/siege/*).
import { json } from '@sveltejs/kit';
import { DuelError } from '#lib/server/oulipo-duel.js';

/** The request body, or null when it is not JSON. @param {Request} request */
export async function readJson(request) {
    try {
        return await request.json();
    } catch {
        return null;
    }
}

/**
 * A DuelError answers with its status and code. Anything else is a 500 that
 * says nothing it should not; the detail stays in the logs.
 * A model that refused a call because Gulliver had written all he might
 * today is heard first, whatever the game made of the refusal.
 * @param {unknown} error
 * @param {string} where
 * @param {{ refused?: () => boolean } | null} [ai] the engine the endpoint handed out
 */
export function fail(error, where, ai = null) {
    if (ai?.refused?.()) return json({ error: 'ai_ceiling' }, { status: 429 });
    if (error instanceof DuelError) {
        return json({ error: error.code, detail: error.detail }, { status: error.status });
    }
    console.error(`[${where}] failed:`, error instanceof Error ? error.message : error);
    return json({ error: 'server_error' }, { status: 500 });
}
