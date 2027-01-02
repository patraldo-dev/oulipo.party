// src/lib/api.js
// How a page talks to the games' endpoints: a POST when a body is given, a
// GET otherwise. A request that cannot be made or answered at all comes back
// as a failure, never as a thrown error. A page may say how long to wait: a
// request that hangs on the road is let go, and comes back the same way — for a
// road that says nothing must not hold a page’s one busy flag for ever (Ruleta’s
// room asks with ROOM.callMs, since 2027-01-01).

/**
 * @param {string} path
 * @param {unknown} [body]
 * @param {number} [timeoutMs] How long to wait for the answer; not given, as long as the browser waits
 * @returns {Promise<{ ok: boolean, payload: any }>} `payload` is null when nothing came
 */
export async function post(path, body, timeoutMs) {
    const hasBody = body !== undefined;
    try {
        const response = await fetch(path, {
            method: hasBody ? 'POST' : 'GET',
            headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
            body: hasBody ? JSON.stringify(body) : undefined,
            signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined
        });
        let payload = null;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }
        return { ok: response.ok, payload };
    } catch {
        return { ok: false, payload: null };
    }
}
