// Tests for the daily Neuron ceiling (budget.js), the one-writer lock (once.js),
// concurrent day generation in Smuggle and daily prompts, and the ceiling answer
// in api/_respond.js.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_CEILING, ceilingFrom, estimateOf, spentToday, withinBudget } from '../src/lib/server/budget.js';
import { oneWrites } from '../src/lib/server/once.js';
import { ensurePrompt, PROMPT_MODEL } from '../src/lib/server/daily-prompt.js';
import { ensureSmuggleDay } from '../src/lib/server/smuggle.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { SAPPHO_MODEL } from '../src/lib/server/sappho-persona.js';
import { SNIFF_MODEL } from '../src/lib/server/sniffer.js';
import { fail } from '../src/routes/api/_respond.js';
import { GET as getSitemap } from '../src/routes/sitemap.xml/+server.js';
import { SITEMAP_PAGES } from '../src/lib/server/sitemap.js';
import { SqliteD1, fakeAi } from './helpers.js';

const EN_PROMPT = 'The ferry is delayed by fog, and the only open counter sells lukewarm soup.';
const EN_DRAFT =
    'A damp stillness draped the terminal while travellers lingered beside frosted glass. ' +
    'Behind the aluminum counter, a sympathetic clerk ladled pale broth into paper cups, ' +
    'offering quiet solace to anyone shivering near the turnstile. Somewhere beyond the breakwater, ' +
    'a distant horn echoed through obscuring mist as gulls circled an empty bollard. ' +
    'An elderly violinist approached the bench, tightening a brass clasp on his case before humming ' +
    'a melody shrouded in patience and salt air.';

describe('budget: daily Neuron ceiling', () => {
    it('reads a positive setting and falls back to DEFAULT_CEILING otherwise', () => {
        assert.equal(DEFAULT_CEILING, 15000);
        assert.equal(ceilingFrom('100000'), 100000);
        assert.equal(ceilingFrom('12345.6'), 12346);
        assert.equal(ceilingFrom('0'), DEFAULT_CEILING);
        assert.equal(ceilingFrom('-50'), DEFAULT_CEILING);
        assert.equal(ceilingFrom('not-a-number'), DEFAULT_CEILING);
        assert.equal(ceilingFrom(undefined), DEFAULT_CEILING);
    });

    it('counts calls into ai_budget and refuses once the ceiling would be passed', async () => {
        const db = new SqliteD1();
        let realCalls = 0;
        const underlying = {
            async run() {
                realCalls++;
                return { response: 'ok' };
            }
        };

        // A ceiling of 48: Gulliver's draft (20) and the day's prompt (8); a
        // second draft lands exactly on 48 and is still made; the next would pass it.
        const engine = withinBudget(db, underlying, '2026-12-08', 48);
        assert.equal(engine.refused(), false);

        await engine.run(SAPPHO_MODEL, {});
        assert.equal(await spentToday(db, '2026-12-08'), 20);
        await engine.run(PROMPT_MODEL, {});
        assert.equal(await spentToday(db, '2026-12-08'), 28);
        await engine.run(SAPPHO_MODEL, {});
        assert.equal(await spentToday(db, '2026-12-08'), 48);
        assert.equal(realCalls, 3, 'a call that lands exactly on the ceiling is made');

        await assert.rejects(() => engine.run(SAPPHO_MODEL, {}), /past the ceiling/);
        assert.equal(engine.refused(), true);
        assert.equal(realCalls, 3, 'underlying model is never called once refused');
        const afterFirstRefusal = await spentToday(db, '2026-12-08');
        assert.equal(afterFirstRefusal, 68);

        // Further refused calls do not keep inflating the stored counter.
        await assert.rejects(() => engine.run(SAPPHO_MODEL, {}), /past the ceiling/);
        assert.equal(await spentToday(db, '2026-12-08'), afterFirstRefusal);
        assert.equal(realCalls, 3);

        // A fresh day has its own counter, and a fresh engine has not refused.
        const tomorrow = withinBudget(db, underlying, '2026-12-09', 48);
        await tomorrow.run(SAPPHO_MODEL, {});
        assert.equal(await spentToday(db, '2026-12-09'), 20);
        assert.equal(realCalls, 4);
    });

    it('estimates what the site spends: calls of a kind alike, a scan by its size', () => {
        assert.equal(estimateOf(SAPPHO_MODEL, {}), 20);
        assert.equal(estimateOf(PROMPT_MODEL, {}), 8);
        assert.equal(estimateOf('@cf/openai/gpt-oss-120b', {}), 20);
        assert.equal(estimateOf('@cf/some/model-nobody-priced', { text: ['long'] }), 25);

        // Sixty stretches of 500 characters: 30,000, about 8,800 tokens, 9.5 Neurons.
        const piece = Array.from({ length: 60 }, () => 'x'.repeat(500));
        assert.equal(estimateOf(SNIFF_MODEL, { text: piece }), 10);
        assert.equal(estimateOf(SNIFF_MODEL, { text: ['a'] }), 2, 'a scan of next to nothing');
        assert.equal(estimateOf(SNIFF_MODEL, {}), 2);
        assert.equal(estimateOf(SNIFF_MODEL, { text: ['ab', 7, null, 'cdef'] }), 2);
    });

    it('counts a scan by its size into the day', async () => {
        const db = new SqliteD1();
        const underlying = { async run() { return { response: 'ok' }; } };
        const engine = withinBudget(db, underlying, '2026-12-08', 14);
        const piece = { text: Array.from({ length: 60 }, () => 'x'.repeat(500)) };
        await engine.run(SNIFF_MODEL, piece);
        assert.equal(await spentToday(db, '2026-12-08'), 10);
        // A second scan would pass 14.
        await assert.rejects(() => engine.run(SNIFF_MODEL, piece), /past the ceiling/);
        assert.equal(engine.refused(), true);
    });

    it('leaves a missing engine untouched', () => {
        const db = new SqliteD1();
        assert.equal(withinBudget(db, null, '2026-12-08', 48), null);
        assert.equal(withinBudget(db, undefined, '2026-12-08', 48), undefined);
    });

    it('fail() answers 429 ai_ceiling when the engine refused, even over a wrapped DuelError', async () => {
        const res = fail(new DuelError(503, 'draft_failed', 'ceiling'), 'smuggle prepare', { refused: () => true });
        assert.equal(res.status, 429);
        assert.deepEqual(await res.json(), { error: 'ai_ceiling' });

        const normal = fail(new DuelError(503, 'draft_failed', 'blip'), 'smuggle prepare', { refused: () => false });
        assert.equal(normal.status, 503);
        assert.deepEqual(await normal.json(), { error: 'draft_failed', detail: 'blip' });
    });
});

describe('once: one-writer lock for cold-day generation', () => {
    it('lets one caller write while concurrent callers wait for isDone', async () => {
        const db = new SqliteD1();
        let value = null;
        let writes = 0;

        const work = () =>
            oneWrites(db, 'test:day:en', {
                isDone: async () => value,
                write: async () => {
                    writes++;
                    await new Promise((r) => setTimeout(r, 40));
                    value = 'written-once';
                    return value;
                },
                patienceMs: 500,
                firstWaitMs: 15
            });

        const results = await Promise.all([work(), work(), work()]);
        assert.deepEqual(results, ['written-once', 'written-once', 'written-once']);
        assert.equal(writes, 1);
    });

    it('releases the lock if the writer throws so a later caller can write', async () => {
        const db = new SqliteD1();
        await assert.rejects(
            () =>
                oneWrites(db, 'test:fail:en', {
                    isDone: async () => null,
                    write: async () => {
                        throw new Error('boom');
                    },
                    patienceMs: 200,
                    firstWaitMs: 15
                }),
            /boom/
        );

        let writes = 0;
        const result = await oneWrites(db, 'test:fail:en', {
            isDone: async () => null,
            write: async () => {
                writes++;
                return 'recovered';
            },
            patienceMs: 200,
            firstWaitMs: 15
        });
        assert.equal(result, 'recovered');
        assert.equal(writes, 1);
    });

    it('takes over a stale lock after patience runs out', async () => {
        const db = new SqliteD1();
        // Plant an abandoned lock row with no writer behind it.
        await db.prepare('INSERT INTO day_locks (name, token) VALUES (?, ?)').bind('test:stale:en', 'abandoned').run();

        let writes = 0;
        const result = await oneWrites(db, 'test:stale:en', {
            isDone: async () => null,
            write: async () => {
                writes++;
                return 'taken-over';
            },
            patienceMs: 40,
            firstWaitMs: 15
        });
        assert.equal(result, 'taken-over');
        assert.equal(writes, 1);
        const remaining = await db.prepare('SELECT token FROM day_locks WHERE name = ?').bind('test:stale:en').first();
        assert.equal(remaining, null, 'lock row is released after takeover finishes');
    });

    it('runs ensurePrompt and ensureSmuggleDay once under concurrent cold-day calls', async () => {
        const db = new SqliteD1();
        const promptScript = fakeAi([EN_PROMPT]);
        const slowPromptAi = {
            async run(model, input, opts) {
                await new Promise((r) => setTimeout(r, 30));
                return promptScript.run(model, input, opts);
            }
        };

        const prompts = await Promise.all([
            ensurePrompt(db, slowPromptAi, 'en', '2026-12-08'),
            ensurePrompt(db, slowPromptAi, 'en', '2026-12-08')
        ]);
        assert.equal(prompts[0].id, prompts[1].id);
        assert.equal(prompts[0].prompt_text, EN_PROMPT);
        // One prompt write + one proofread = 2 model calls total, not 4.
        assert.equal(promptScript.calls.length, 2);

        const smuggleScript = fakeAi([EN_PROMPT, EN_DRAFT]);
        const slowSmuggleAi = {
            async run(model, input, opts) {
                await new Promise((r) => setTimeout(r, 30));
                return smuggleScript.run(model, input, opts);
            }
        };

        const days = await Promise.all([
            ensureSmuggleDay(db, slowSmuggleAi, '2026-12-08', 'en'),
            ensureSmuggleDay(db, slowSmuggleAi, '2026-12-08', 'en')
        ]);
        assert.equal(days[0].id, days[1].id);
        // One prompt + one proofread + one Gulliver draft = 3 model calls total, not 6.
        assert.equal(smuggleScript.calls.length, 3);
    });
});

describe('sitemap.xml: the canonical public pages on production, 404 on staging', () => {
    it('serves valid XML listing only canonical public pages on oulipo.party', async () => {
        const res = getSitemap(/** @type {any} */ ({ url: new URL('https://oulipo.party/sitemap.xml') }));
        assert.equal(res.status, 200);
        assert.match(res.headers.get('content-type') ?? '', /application\/xml/);
        const xml = await res.text();
        assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        for (const { path } of SITEMAP_PAGES) {
            assert.ok(xml.includes(`<loc>https://oulipo.party${path}</loc>`), `missing ${path}`);
        }
        // Auth, account, staging and ?lang= URLs stay out.
        for (const forbidden of ['sign-in', 'sign-up', 'account', 'reset-password', 'staging.', '?lang=']) {
            assert.ok(!xml.includes(forbidden), `unexpected ${forbidden} in sitemap`);
        }
    });

    it('returns 404 on staging hostnames', () => {
        const s1 = getSitemap(/** @type {any} */ ({ url: new URL('https://staging.oulipo.party/sitemap.xml') }));
        assert.equal(s1.status, 404);
        const s2 = getSitemap(/** @type {any} */ ({ url: new URL('https://oulipo-party-staging.chef-tech.workers.dev/sitemap.xml') }));
        assert.equal(s2.status, 404);
    });
});
