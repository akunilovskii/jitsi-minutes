import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activeAccount, checkGoogleAccess, connectGoogle, googleToken, knownAccounts, canListCalendars } from './extension/google.js';
import { planMeeting } from './extension/calendar.js';
import { sendGmail } from './extension/gmail.js';

test('Select a verified Google identity independently of the Chrome profile', async t => {
    const data = new Map();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true,
        value: { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) } });
    const manifest = JSON.parse(readFileSync(new URL('./extension/manifest.json', import.meta.url)));
    assert.ok(manifest.oauth2.scopes.includes('https://www.googleapis.com/auth/calendar.events.readonly'));
    assert.ok(manifest.oauth2.scopes.includes('https://www.googleapis.com/auth/calendar.calendarlist.readonly'));
    assert.ok(manifest.oauth2.scopes.includes('https://www.googleapis.com/auth/userinfo.email'));
    const first = { id: 'first', email: 'profile@example.org' };
    const second = { id: 'second', email: 'calendar@example.org' };
    let resets = 0;
    let override;
    let draft;
    let requested;
    globalThis.chrome = {
        runtime: { getManifest: () => manifest },
        tabs: { create: async ({ url }) => { draft = new URL(url); } },
        identity: {
            getProfileUserInfo: async () => first,
            clearAllCachedAuthTokens: async () => { resets++; },
            getAuthToken: async ({ account, interactive, scopes }) => {
                requested = scopes;
                if (!account) assert.equal(interactive, true);
                return { token: 'token-' + (override || account?.id || second.id) };
            }
        }
    };
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://www.googleapis.com/oauth2/v2/userinfo');
        const owner = options.headers.Authorization === 'Bearer token-first' ? first : second;
        return Response.json({ ...owner, verified_email: true });
    });
    await connectGoogle(false, first.id);
    await connectGoogle(false, first.id);
    assert.deepEqual(requested, ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/calendar.events.owned.readonly']);
    assert.equal(canListCalendars(), false);
    await connectGoogle(true, first.id, true);
    assert.equal(canListCalendars(), true);
    assert.deepEqual(requested, manifest.oauth2.scopes);
    await connectGoogle(true);
    assert.equal(canListCalendars(), false);
    assert.equal(resets, 1);
    assert.deepEqual(activeAccount(), second);
    assert.deepEqual(knownAccounts(), [second, first]);
    assert.equal(await checkGoogleAccess(first.id), true);
    assert.deepEqual(activeAccount(), second);
    assert.equal(await googleToken(), 'token-second');
    await planMeeting('Team');
    assert.equal(draft.searchParams.get('authuser'), second.email);
    await assert.rejects(sendGmail(['a@example.org'], Date.now(), 'minutes', first.id), /Аккаунт изменился/);
    override = first.id;
    await assert.rejects(googleToken(), /другой аккаунт/);
    await connectGoogle(true, first.id);
    assert.equal(canListCalendars(), true);
    assert.deepEqual(activeAccount(), first);
    assert.equal(resets, 1);
    assert.ok(!JSON.stringify([...data.values()]).includes('token-'));
});
