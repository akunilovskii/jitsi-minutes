import { googleToken } from './extension/google.js';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { recipientsFrom, sendGmail } from './extension/gmail.js';

const runtime = { getManifest: () => JSON.parse(readFileSync(new URL('./extension/manifest.json', import.meta.url))) };

test('Reject header injection and deduplicate attendees', () => {
    assert.deepEqual(recipientsFrom('a@example.org, A@example.org'), ['a@example.org']);
    assert.throws(() => recipientsFrom('a@example.org\r\nCc: b@example.org'));
    assert.throws(() => recipientsFrom(''));
});

test('Check Gmail silently without opening consent or sending mail', async t => {
    const api = t.mock.method(globalThis, 'fetch', async () => {});
    globalThis.chrome = {
        runtime,
        identity: { getProfileUserInfo: async () => ({ id: 'account', email: 'me@example.org' }), getAuthToken: async options => {
            assert.equal(options.account.id, 'account');
            assert.equal(options.interactive, false);
            return { token: 'example', grantedScopes: options.scopes };
        } }
    };
    await googleToken(false);
    chrome.identity.getAuthToken = async () => ({ token: 'example', grantedScopes: ['https://www.googleapis.com/auth/gmail.send'] });
    await assert.rejects(googleToken(false), /Нет разрешения/);
    assert.equal(api.mock.callCount(), 0);
});

test('Send one Bcc-only message through Gmail with combined Google access', async t => {
    globalThis.chrome = {
        runtime,
        identity: { getProfileUserInfo: async () => ({ id: 'account', email: 'me@example.org' }), getAuthToken: async options => {
            assert.equal(options.account.id, 'account');
            assert.deepEqual(options.scopes, ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/calendar.events.owned.readonly']);
            return { token: 'example' };
        } }
    };
    const api = t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
        assert.equal(options.headers.Authorization, 'Bearer example');
        const raw = Buffer.from(JSON.parse(options.body).raw, 'base64url').toString();
        const [headers, body] = raw.split('\r\n\r\n');
        assert.doesNotMatch(headers, /^(?:To|Cc):/im);
        assert.ok(headers.includes('Bcc: a@example.org,\r\n b@example.org'));
        assert.equal(Buffer.from(body, 'base64').toString(), 'Итог встречи');
        return Response.json({ id: 'accepted' });
    });
    await googleToken();
    assert.equal(api.mock.callCount(), 0);
    await sendGmail(['a@example.org', 'b@example.org'], Date.now(), 'Итог встречи');
    assert.equal(api.mock.callCount(), 1);
});
