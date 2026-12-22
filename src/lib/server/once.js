// src/lib/server/once.js
// One request writes a piece of the day; the others that arrive while it is
// being written wait for it. Without this, every visitor of a cold day orders
// the same writing, and each waits for their own.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */

/** How long to wait for whoever is writing before writing it oneself. */
const PATIENCE = 45000;

/**
 * `write` makes a piece of the day if nobody has yet, and `isDone` reads it
 * once it exists. The first caller writes. A caller that arrives while the
 * writing is under way waits, reading `isDone` now and then, and returns what
 * it finds; if nothing appears in all that time, it takes the writing over.
 * A lock that cannot be taken is no lock: the caller writes anyway, as before
 * there were any. A writer lets go of its own lock and of nobody else's: one
 * that was taken over, and finished all the same, leaves standing the lock of
 * whoever took it — or a third caller would write over the second.
 * @template T
 * @param {Db} db
 * @param {string} name
 * @param {{ isDone: () => Promise<T | null>, write: () => Promise<T>, patienceMs?: number, firstWaitMs?: number }} work
 * @returns {Promise<T>}
 */
export async function oneWrites(db, name, { isDone, write, patienceMs = PATIENCE, firstWaitMs = 700 }) {
    const mine = await take(db, name);
    if (mine.token) {
        try {
            return await write();
        } finally {
            await release(db, name, mine.token);
        }
    }
    if (!mine.held) return write();
    const until = Date.now() + patienceMs;
    let wait = firstWaitMs;
    while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        wait = Math.min(wait + 200, firstWaitMs * 2 + 400);
        const done = await isDone();
        if (done) return done;
    }
    // Whoever took it has not finished in all that time: most likely they gave up, or were cut off.
    const taken = await takeOver(db, name, await tokenOf(db, name));
    if (taken.token) {
        try {
            return await write();
        } finally {
            await release(db, name, taken.token);
        }
    }
    const late = await isDone();
    return late ?? write();
}

/** What came of trying to take the lock: `token` proves it is this caller's, or is null; `held` says another writer holds it. @typedef {{ token: string | null, held: boolean }} Attempt */

/** @param {Db} db @param {string} name @returns {Promise<Attempt>} */
async function take(db, name) {
    const token = crypto.randomUUID();
    try {
        const { meta } = await db.prepare('INSERT OR IGNORE INTO day_locks (name, token) VALUES (?, ?)').bind(name, token).run();
        return Number(meta?.changes) === 1 ? { token, held: false } : { token: null, held: true };
    } catch {
        return { token: null, held: false };
    }
}

/** Take the lock over from the writer named by `token`. @param {Db} db @param {string} name @param {string | null} token @returns {Promise<Attempt>} */
async function takeOver(db, name, token) {
    if (token === null) return take(db, name);
    const mine = crypto.randomUUID();
    try {
        const { meta } = await db.prepare('UPDATE day_locks SET token = ? WHERE name = ? AND token = ?').bind(mine, name, token).run();
        return Number(meta?.changes) === 1 ? { token: mine, held: false } : { token: null, held: true };
    } catch {
        return { token: null, held: false };
    }
}

/** @param {Db} db @param {string} name @returns {Promise<string | null>} */
async function tokenOf(db, name) {
    try {
        const row = await db.prepare('SELECT token FROM day_locks WHERE name = ?').bind(name).first();
        return typeof row?.token === 'string' ? row.token : null;
    } catch {
        return null;
    }
}

/** Let the lock go: this caller's, and nobody else's. @param {Db} db @param {string} name @param {string | null} token */
async function release(db, name, token) {
    if (!token) return;
    try {
        await db.prepare('DELETE FROM day_locks WHERE name = ? AND token = ?').bind(name, token).run();
    } catch {
        // Nothing to do: the lock is only a courtesy.
    }
}
