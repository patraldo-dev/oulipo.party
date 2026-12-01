// The day's prompt: node --test tests/prompt.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

import { ensurePrompt, PROOF_KEEPS, PROOF_MODEL, PROMPT_CHARS, PROMPT_MODEL, PROMPT_TRIES, PromptError, readPrompt, writePrompt } from '../src/lib/server/daily-prompt.js';
import { prepareDuel } from '../src/lib/server/oulipo-duel.js';
import { fakeAi, SqliteD1 } from './helpers.js';

const DAY = '2026-11-24';
const PROMPT = 'Write about a door left open on the last night of winter.';
// The same invitation in the other two languages: a stimulus is now checked
// against the language it was asked in.
const PROMPT_ES = 'Escribe sobre una puerta dejada abierta en la última noche de invierno, y lo que entra por ella.';
const PROMPT_FR = 'Écris sur une porte restée ouverte, la dernière nuit de l’hiver, et ce qui entre par elle.';
const isRefused = (code) => (error) => error instanceof PromptError && error.code === code;

test('the first to ask has the model write the prompt, in the language asked for', async () => {
    const db = new SqliteD1();
    const ai = fakeAi([PROMPT_FR]);
    const prompt = await ensurePrompt(db, ai, 'fr', DAY);
    assert.equal(prompt.prompt_text, PROMPT_FR);
    assert.equal(typeof prompt.id, 'string');
    assert.equal(ai.calls.length, 2, 'one to write it, one to proofread it');
    assert.equal(ai.calls[0].model, PROMPT_MODEL);
    const [system, user] = ai.calls[0].input.messages;
    assert.ok(system.content.includes('French'), 'asked for French');
    assert.ok(system.content.includes('Output the prompt and nothing else'), 'asked for the prompt alone');
    assert.ok(system.content.includes('Proofread it'), 'asked to proofread it and finish every sentence');
    assert.equal(ai.calls[0].input.temperature, 0.6, 'less chance in it than there was');
    assert.ok(/Theme: .+\. Tone: .+\. Form: .+\./.test(user.content), 'given a theme, a tone and a form');
    assert.equal((await readPrompt(db, DAY, 'fr')).prompt_text, PROMPT_FR);
});

test("a prompt already written is everyone's, and the model is not asked again", async () => {
    const db = new SqliteD1();
    const first = await ensurePrompt(db, fakeAi([PROMPT_ES]), 'es', DAY);
    const ai = fakeAi([]);
    const second = await ensurePrompt(db, ai, 'es', DAY);
    assert.deepEqual(second, first);
    assert.equal(ai.calls.length, 0);
    const silent = await ensurePrompt(db, null, 'es', DAY);
    assert.deepEqual(silent, first, 'even with no model at all');
});

test('a day has one prompt per language', async () => {
    const db = new SqliteD1();
    const en = await ensurePrompt(db, fakeAi([PROMPT]), 'en', DAY);
    const fr = await ensurePrompt(db, fakeAi(['Écris sur une porte restée ouverte, la dernière nuit de l’hiver.']), 'fr', DAY);
    assert.notEqual(en.prompt_text, fr.prompt_text);
    assert.equal((await ensurePrompt(db, fakeAi([]), 'fr', DAY)).prompt_text, fr.prompt_text);
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM daily_prompts')[0].n, 2);
});

test('anything the model wraps around the prompt is taken off', async () => {
    const ai = fakeAi(['  "Écris sur une porte restée ouverte, la dernière nuit de l’hiver." (Write about a door.)  ']);
    assert.equal(await writePrompt(ai, 'fr'), 'Écris sur une porte restée ouverte, la dernière nuit de l’hiver.');
});

test('a prompt that is a fragment, an essay, or in another script is refused and never stored', async () => {
    const refused = [
        'Too short.',
        'x'.repeat(PROMPT_CHARS.max + 1),
        'Пишите о двери, которая осталась открытой в последнюю ночь зимы, долго и подробно.',
        ''
    ];
    for (const bad of refused) {
        const db = new SqliteD1();
        await assert.rejects(ensurePrompt(db, fakeAi([bad]), 'fr', DAY), isRefused('bad_prompt'));
        assert.equal(await readPrompt(db, DAY, 'fr'), null, 'nothing is stored');
    }
});

test('a stimulus that stops mid-sentence is asked for again, and the whole one is kept', async () => {
    const ai = fakeAi([
        'As you sit in the bustling café, you overhear a stranger whispering, "I think they moved my',
        PROMPT,
        'Never asked for.'
    ]);
    assert.equal(await writePrompt(ai, 'en'), PROMPT);
    assert.equal(ai.calls.length, 3, 'one cut off, one asked for again, one to proofread it');
    // A quotation opened and closed is whole, and stays as written.
    assert.equal(
        await writePrompt(fakeAi(['As you sit in the café, someone asks, "What makes you think that?"']), 'en'),
        'As you sit in the café, someone asks, "What makes you think that?"'
    );
});

test('a trailing ellipsis or an open quotation is not an end either', async () => {
    const trailing = 'Estás en una cafetería y escuchas a alguien decir que movieron tu medicación, otra vez';
    for (const cut of [`${trailing}...`, `${trailing}…`, `${trailing}. "¿Qué te hace pensar`, `${trailing}. “¿Qué te hace pensar`]) {
        await assert.rejects(writePrompt(fakeAi([cut]), 'es'), isRefused('bad_prompt'), cut.slice(-20));
    }
    // A quotation opened and closed is whole, and stays as written.
    assert.equal(
        await writePrompt(fakeAi([`${trailing}. "¿Qué te hace pensar eso?"`]), 'es'),
        `${trailing}. "¿Qué te hace pensar eso?"`
    );
});

test('a stimulus answered in another language than the one asked for is asked for again', async () => {
    const english = 'Imagine that you are writing a letter to the family that just bought your childhood home.';
    const ai = fakeAi([english, PROMPT_FR]);
    assert.equal(await writePrompt(ai, 'fr'), PROMPT_FR);
    assert.equal(ai.calls[0].model, PROMPT_MODEL, 'the wrong language counts against the writer, not the proofreader');
    // And in its own language, the same words are fine.
    assert.equal(await writePrompt(fakeAi([english]), 'en'), english);
});

test('and one that never reaches its end is refused rather than stored half-written', async () => {
    const cut = 'As you sit in the bustling café, you overhear a stranger whispering, "I think they moved my';
    const ai = fakeAi([cut, cut, cut, PROMPT]);
    await assert.rejects(writePrompt(ai, 'en'), isRefused('bad_prompt'));
    assert.equal(ai.calls.length, PROMPT_TRIES, 'asked three times, no more');
    const db = new SqliteD1();
    await assert.rejects(ensurePrompt(db, fakeAi([cut]), 'en', DAY), isRefused('bad_prompt'));
    assert.equal(await readPrompt(db, DAY, 'en'), null, 'nothing is stored');
});

// ── The proofreader ────────────────────────────────────────────────────

// The stimulus the user was actually shown on 2026-11-29, and its correction.
const SHOWN = 'El notario te entrega un juego de llaves con una pequeña caja de madera, la cual contienes un diario descolorido por el tiempo.';
const CORRECTED = 'El notario te entrega un juego de llaves con una pequeña caja de madera, la cual contiene un diario descolorido por el tiempo.';

test('a second model proofreads the stimulus before it is kept, in the language asked for', async () => {
    const ai = fakeAi([SHOWN], { proof: [CORRECTED] });
    assert.equal(await writePrompt(ai, 'es'), CORRECTED);
    const proof = ai.calls[1];
    assert.equal(proof.model, PROOF_MODEL);
    assert.equal(proof.input.messages[0].role, 'system');
    assert.ok(proof.input.messages[0].content.includes('not in Spanish'), 'told which language it is correcting');
    assert.deepEqual(proof.input.messages[1], { role: 'user', content: SHOWN }, 'given what was written');
    assert.equal(proof.input.temperature, 0);
});

test('and nothing it cannot answer takes the written text away', async () => {
    const db = new SqliteD1();
    for (const answer of ['', new Error('gateway down'), null, undefined]) {
        assert.equal(await writePrompt(fakeAi([SHOWN], { proof: [answer] }), 'es'), SHOWN, String(answer));
    }
    // Stored like any other prompt, when the proofreader is silent.
    assert.equal((await ensurePrompt(db, fakeAi([SHOWN], { proof: [''] }), 'es', DAY)).prompt_text, SHOWN);
});

test('a proofreader that rewrites, or adds a commentary, is not heard', async () => {
    const elsewhere = 'Te despiertas en un hotel desconocido y un hombre te llama por tu nombre, con una sonrisa.';
    const commentary = `${SHOWN}\n\nDebería ser: contiene, no contienes.`;
    for (const answer of [elsewhere, commentary]) {
        assert.equal(await writePrompt(fakeAi([SHOWN], { proof: [answer] }), 'es'), SHOWN);
    }
    // Nor one padded out or cut away, even with the original's words in it.
    const padded = `${SHOWN} ${SHOWN}`;
    assert.equal(await writePrompt(fakeAi([SHOWN], { proof: [padded] }), 'es'), SHOWN);
    // One word put right keeps nearly all of the text: that is a correction.
    assert.ok(PROOF_KEEPS > 0.5 && PROOF_KEEPS < 0.9);
});

test('a proofreader that answers in the OpenAI style is read the same', async () => {
    const shape = { choices: [{ message: { role: 'assistant', content: CORRECTED, reasoning: 'contienes is not a form of contener; the relative clause needs the third person: contiene.' } }] };
    assert.equal(await writePrompt(fakeAi([SHOWN], { proof: [shape] }), 'es'), CORRECTED);
});

test('a model that fails is reported, and the next request tries again', async () => {
    const db = new SqliteD1();
    await assert.rejects(ensurePrompt(db, fakeAi([new Error('gateway down')]), 'en', DAY), isRefused('engine_failed'));
    assert.equal(await readPrompt(db, DAY, 'en'), null);
    assert.equal((await ensurePrompt(db, fakeAi([PROMPT]), 'en', DAY)).prompt_text, PROMPT);
});

test('with no model, a prompt that exists is served and a missing one is refused', async () => {
    const db = new SqliteD1();
    await ensurePrompt(db, fakeAi([PROMPT]), 'en', DAY);
    assert.equal((await ensurePrompt(db, null, 'en', DAY)).prompt_text, PROMPT);
    await assert.rejects(ensurePrompt(db, null, 'es', DAY), isRefused('no_engine'));
});

test('a prompt that cannot be written is the duel’s own failure, and nothing is drafted', async () => {
    const db = new SqliteD1();
    const original = console.error;
    console.error = () => {};
    try {
        await assert.rejects(
            prepareDuel(db, fakeAi([new Error('gateway down')]), 'player', 'es', DAY),
            (error) => error.code === 'prompt_failed' && error.status === 503 && String(error.detail).startsWith('engine_failed')
        );
        await assert.rejects(prepareDuel(db, fakeAi(['Too short.']), 'player', 'es', DAY), (error) => error.code === 'prompt_failed');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_drafts')[0].n, 0, 'no draft without a prompt');
    } finally {
        console.error = original;
    }
});
