import { googleToken } from './extension/google.js';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { draftAddress, messageFor, recipientsFrom, sendGmail } from './extension/gmail.js';

const runtime = { getManifest: () => JSON.parse(readFileSync(new URL('./extension/manifest.json', import.meta.url))) };

test('Reject header injection and deduplicate attendees', () => {
    assert.deepEqual(recipientsFrom('a@example.org, A@example.org'), ['a@example.org']);
    assert.throws(() => recipientsFrom('a@example.org\r\nCc: b@example.org'));
    assert.throws(() => recipientsFrom(''));
});

test('Check the Google address silently without opening consent or sending mail', async t => {
    const api = t.mock.method(globalThis, 'fetch', async url => {
        assert.equal(url, 'https://www.googleapis.com/oauth2/v2/userinfo');
        return Response.json({ id: 'account', email: 'me@example.org', verified_email: true });
    });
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
    assert.equal(api.mock.callCount(), 1);
});

test('Send one Bcc-only message through Gmail with combined Google access', async t => {
    globalThis.chrome = {
        runtime,
        identity: { getProfileUserInfo: async () => ({ id: 'account', email: 'me@example.org' }), getAuthToken: async options => {
            assert.equal(options.account.id, 'account');
            assert.ok(options.scopes.includes('https://www.googleapis.com/auth/gmail.send'));
            return { token: 'sender' };
        } }
    };
    const api = t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (url.endsWith('/userinfo')) return Response.json({ id: 'account', email: 'me@example.org', verified_email: true });
        assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
        assert.equal(options.headers.Authorization, 'Bearer sender');
        const raw = Buffer.from(JSON.parse(options.body).raw, 'base64url').toString();
        const [headers, body] = raw.split('\r\n\r\n');
        assert.doesNotMatch(headers, /^(?:To|Cc):/im);
        assert.ok(headers.includes('Bcc: a@example.org,\r\n b@example.org'));
        assert.equal(Buffer.from(body, 'base64').toString(), 'Итог встречи');
        return Response.json({ id: 'accepted' });
    });
    await googleToken();
    assert.equal(api.mock.callCount(), 1);
    await sendGmail(['a@example.org', 'b@example.org'], Date.now(), 'Итог встречи');
    assert.equal(api.mock.callCount(), 2);
});

test('Use visible copy only when selected in Gmail and mailto drafts', () => {
    const addresses = ['one+test@example.org', 'two@example.org'];
    for (const mode of [undefined, 'cc', 'bcc', 'unknown']) {
        const field = mode === 'cc' ? 'cc' : 'bcc';
        const raw = messageFor(addresses, Date.now(), 'Note', mode);
        const headers = Buffer.from(raw, 'base64url').toString().split('\r\n\r\n')[0];
        assert.equal(headers.match(/^(?:Cc|Bcc|To):/gim).length, 1);
        assert.ok(headers.toLowerCase().startsWith(field + ': ' + addresses.join(',\r\n ')));
        const url = new URL(draftAddress(addresses.join(', '), Date.now(), mode));
        assert.equal(url.searchParams.get(field), addresses.join(','));
        assert.equal(url.searchParams.has(field === 'cc' ? 'bcc' : 'cc'), false);
    }
    assert.throws(() => draftAddress('bad@example.org\r\nCc: recipient@example.org', Date.now(), 'cc'));
});
