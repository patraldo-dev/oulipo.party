// src/lib/server/budget.js
// A ceiling on what Gulliver writes in a day. Workers AI bills by the Neuron,
// the day's free allowance is small, and a crowd can spend it in an hour. Each
// call made through the engine given back here adds what a call of that kind
// usually costs to the day's count before it is made, and is not made once the
// count has passed the ceiling. The figures are estimates: this is a brake,
// not a meter.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */

import { duelDay } from './oulipo-duel.js';
import { SNIFF_MODEL } from './sniffer.js';

/**
 * What a call usually costs in Neurons: the account's own Workers AI analytics
 * over the first week of December 2026, days of ordinary play only, rounded
 * up to the dearest of them.
 */
const USUAL = Object.freeze({
    // Gulliver's own writing, guesses and remarks: 13.6 to 18.7 a call.
    '@cf/meta/llama-4-scout-17b-16e-instruct': 20,
    // The day's prompt: 6.2 to 8.5 a call.
    '@cf/mistralai/mistral-small-3.1-24b-instruct': 8,
    // The proofreader: 12.9 to 19.1 a call.
    '@cf/openai/gpt-oss-120b': 20
});
/** A model not named above. */
const UNSURE = 25;
/** The customs scanner is the one call that grows with the piece it reads. */
const SCAN = Object.freeze({
    /** Billed by the token: a scan of 6,707 of them cost 7.21. */
    perThousandTokens: 1.075,
    /** Prose runs a little better than three characters to a token. */
    charsPerToken: 3.4,
    /** A scan of next to nothing is not free. */
    least: 2
});

/** Neurons Gulliver may write in a day unless the Worker's settings say otherwise. */
export const DEFAULT_CEILING = 15000;

/**
 * What a call will cost, in Neurons. Calls of a kind cost much the same
 * whatever they say; a scan is sized by what it is given.
 * @param {string} model
 * @param {unknown} input
 * @returns {number}
 */
export function estimateOf(model, input) {
    const usual = USUAL[/** @type {keyof typeof USUAL} */ (model)];
    if (usual !== undefined) return usual;
    if (model === SNIFF_MODEL) {
        const texts = /** @type {any} */ (input)?.text;
        const chars = Array.isArray(texts)
            ? texts.reduce(/** @param {number} sum @param {unknown} one */ (sum, one) => sum + (typeof one === 'string' ? one.length : 0), 0)
            : 0;
        return Math.max(SCAN.least, Math.ceil((chars / SCAN.charsPerToken / 1000) * SCAN.perThousandTokens));
    }
    return UNSURE;
}

/** The ceiling a setting names, or the default when it names none. @param {unknown} setting */
export function ceilingFrom(setting) {
    const number = Number(setting);
    return Number.isFinite(number) && number > 0 ? Math.round(number) : DEFAULT_CEILING;
}

/**
 * The model, counting the day. A call that would pass the ceiling is not made:
 * the engine remembers that it refused, and the endpoint that handed it out
 * says so to the player (`fail` in api/_respond.js), whatever error the game
 * wrapped the refusal in. A game that can finish without the call still does.
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {string} day
 * @param {number} ceiling
 * @returns {Engine & { refused(): boolean }}
 */
export function withinBudget(db, ai, day, ceiling = DEFAULT_CEILING) {
    if (!ai) return /** @type {any} */ (ai);
    let refused = false;
    const engine = {
        refused: () => refused,
        /** @param {string} model @param {Parameters<Engine['run']>[1]} input */
        async run(model, input) {
            const spent = await spend(db, day, estimateOf(model, input), ceiling);
            if (spent > ceiling) {
                refused = true;
                throw new Error(`Gulliver has written ${spent} Neurons today, past the ceiling of ${ceiling}`);
            }
            return ai.run(model, input);
        }
    };
    return /** @type {Engine & { refused(): boolean }} */ (engine);
}

/**
 * The model as an endpoint hands it to a game: counting today, and held to the
 * ceiling the Worker names in `AI_DAILY_CEILING`.
 * @param {{ db: Db }} locals
 * @param {Engine | null | undefined} ai
 * @param {{ AI_DAILY_CEILING?: string }} env
 */
export function gulliver(locals, ai, env) {
    return withinBudget(locals.db, ai, duelDay(), ceilingFrom(env.AI_DAILY_CEILING));
}

/**
 * Add to the day's count and return it. Once past `ceiling`, leave the stored
 * number where it is so refused calls do not inflate the day's count. A count
 * that cannot be kept stops nothing: the game goes on, and the log says why.
 * @param {Db} db @param {string} day @param {number} neurons @param {number} ceiling
 * @returns {Promise<number>}
 */
async function spend(db, day, neurons, ceiling) {
    try {
        const { results } = await db
            .prepare(
                'INSERT INTO ai_budget (day, neurons) VALUES (?, ?) ' +
                    'ON CONFLICT(day) DO UPDATE SET neurons = CASE WHEN ai_budget.neurons > ? THEN ai_budget.neurons ELSE ai_budget.neurons + excluded.neurons END ' +
                    'RETURNING neurons'
            )
            .bind(day, neurons, ceiling)
            .all();
        const total = Number(results?.[0]?.neurons);
        return Number.isFinite(total) ? total : 0;
    } catch (error) {
        console.error('[budget] not counted:', error instanceof Error ? error.message : error);
        return 0;
    }
}

/** What has been counted so far on a day. @param {Db} db @param {string} day @returns {Promise<number>} */
export async function spentToday(db, day = duelDay()) {
    try {
        const row = await db.prepare('SELECT neurons FROM ai_budget WHERE day = ?').bind(day).first();
        return Number(row?.neurons) || 0;
    } catch {
        return 0;
    }
}
