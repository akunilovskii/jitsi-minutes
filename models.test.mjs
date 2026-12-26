import test from 'node:test';
import { addMinutesCost, estimateAudio, estimateMeeting, estimateMinutes } from './extension/pricing.js';
import assert from 'node:assert/strict';
import { processRequest, models, defaultInstructions } from './extension/openai.js';

const unavailable = () => Response.json({ error: { code: 'model_not_found' } }, { status: 404 });

test('Replace missing transcription models without changing the audio', async t => {
    const tried = [];
    const changes = [];
    const body = new Blob([Uint8Array.of(26, 69, 223, 163)], { type: 'audio/webm' });
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.ok(url.endsWith('/audio/transcriptions'));
        assert.equal(options.body.get('file').size, body.size);
        tried.push(options.body.get('model'));
        return tried.length === 1 ? unavailable() : Response.json({ text: 'OK' });
    });
    const text = await processRequest({ route: '/audio', body, onReplacement: (...args) => changes.push(args) }, 'example');
    assert.equal(text, 'OK');
    assert.deepEqual(tried, ['gpt-transcribe', 'gpt-4o-transcribe']);
    assert.deepEqual(changes, [['audio', ...tried]]);
});

test('Try compatible summary models once each and keep the transcript', async t => {
    const tried = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const { model, input } = JSON.parse(options.body);
        assert.equal(input, 'test');
        tried.push(model);
        return unavailable();
    });
    await assert.rejects(processRequest({ route: '/minutes', body: 'test' }, 'example'), /404/);
    assert.deepEqual(tried, ['gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.4-mini', 'gpt-4.1-mini', 'gpt-5.4-nano']);
});

test('Respect explicit model choices and custom instructions', async t => {
    const tried = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const body = JSON.parse(options.body);
        tried.push(body.model);
        assert.ok(body.instructions.startsWith('Custom instructions\n\n'));
        assert.equal(body.store, false);
        return unavailable();
    });
    for (const minutes of models.minutes) {
        const preferences = { minutes, automatic: false };
        await assert.rejects(processRequest({ route: '/minutes', preferences, body: 'chat', instructions: 'Custom instructions' }, 'example'), /404/);
    }
    assert.deepEqual(tried, models.minutes);
});

test('Default prompt covers informal, work and mixed calls in both languages', () => {
    assert.match(defaultInstructions('ru'), /дружеская беседа.*Не используй заголовки/);
    assert.match(defaultInstructions('ru'), /только названных исполнителей и сроки/);
    assert.match(defaultInstructions('ru'), /смешанный/);
    assert.match(defaultInstructions('en'), /friendly chat.*Skip headings/);
    assert.match(defaultInstructions('en'), /owners and deadlines only when stated/);
    assert.match(defaultInstructions('en'), /mixed conversation/);
});

test('No retries for other errors or when automatic switching is off', async t => {
    const responses = [401, 403, 404, 429, 500].map(status => new Response('', { status }));
    responses.push(unavailable());
    const api = t.mock.method(globalThis, 'fetch', async () => responses.shift());
    for (const status of [401, 403, 404, 429, 500, 404]) {
        const preferences = { automatic: responses.length > 1 };
        await assert.rejects(processRequest({ route: '/minutes', body: 'test', preferences }, 'example'), new RegExp(status));
    }
    assert.equal(api.mock.callCount(), 6);
});

test('Estimate transcription using the successful model and reported duration', async t => {
    const body = new Blob([Uint8Array.of(26, 69, 223, 163)]);
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => ++calls === 1 ? unavailable()
        : Response.json({ text: 'OK', usage: { seconds: 60 } }));
    const result = await processRequest({ route: '/audio', body, withUsage: true }, 'example');
    assert.equal(result.model, 'gpt-4o-transcribe');
    assert.equal(estimateAudio(result, 90), 0.006);
    for (const model of models.audio) assert.ok(estimateAudio({ model }, 60) > 0);
    assert.equal(estimateAudio({ model: 'whisper-1', duration: 30 }), 0.003);
    assert.equal(estimateAudio({ model: 'gpt-transcribe' }), null);
});

test('Count saved audio once and separate cached input, output and missing usage', () => {
    const usage = { input_tokens: 1000, input_tokens_details: { cached_tokens: 100 }, output_tokens: 20 };
    const summary = { model: 'gpt-6.1-terra', usage };
    const rows = [{ audioCost: 0.003 }, { audioCost: 0.003 }];
    assert.deepEqual(estimateMeeting(rows, summary), { audio: 0.006, minutes: 0.001005 });
    for (const model of models.minutes) assert.ok(estimateMinutes({ model, usage }) > 0);
    assert.equal(estimateMeeting([...rows, {}], summary).audio, null);
    assert.equal(estimateMeeting(rows, {}).minutes, null);
    assert.equal(estimateMinutes({ ...summary, usage: { input_tokens: 300000, output_tokens: 10 } }), 0.600075);
});

test('Regeneration adds only the new summary cost', () => {
    const response = { model: 'gpt-6.1-terra', usage: { input_tokens: 1000, output_tokens: 200 } };
    const cost = addMinutesCost({ audio: 0.25, minutes: 0.002 }, response);
    assert.deepEqual(cost, { audio: 0.25, minutes: 0.004, runs: 2 });
    assert.deepEqual(addMinutesCost(cost, {}), { audio: 0.25, minutes: null, runs: 3 });
});
