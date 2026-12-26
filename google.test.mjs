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
    let created;
    let requested;
    globalThis.chrome = {
        runtime: { getManifest: () => manifest },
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
        if (url.includes('/calendars/primary/events')) {
            assert.equal(options.headers.Authorization, 'Bearer token-second');
            if (options.method === 'POST') {
                if (created) return Response.json({}, { status: 409 });
                created = JSON.parse(options.body);
            } else assert.ok(url.includes('/events/' + created.id));
            return Response.json(created);
        }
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
    const options = { start: '2099-01-01T20:00', accountId: second.id, eventId: 'a'.repeat(32), includeDate: false };
    const meeting = await planMeeting('Team', options);
    assert.ok(requested.includes('https://www.googleapis.com/auth/calendar.events.owned'));
    assert.equal(meeting.eventId, created.id);
    assert.equal(created.location, 'https://meet.jit.si/Team');
    assert.ok(created.description.includes(created.location));
    assert.equal(Date.parse(created.end.dateTime) - Date.parse(created.start.dateTime), 5400000);
    assert.deepEqual(await planMeeting('Team', options), meeting);
    await assert.rejects(planMeeting('Team', { ...options, duration: 15 }), /Проверь данные/);
    await assert.rejects(planMeeting('Team', { ...options, duration: 45 }), /Проверь данные/);
    for (const duration of [15, 30, 60, 90]) {
        created = null;
        const scheduled = await planMeeting('Team', { ...options, duration, start: '2099-01-01T23:50' });
        assert.equal(scheduled.duration, duration);
        assert.equal(scheduled.room, meeting.room);
        assert.equal(Date.parse(created.end.dateTime) - Date.parse(created.start.dateTime), duration * 60000);
    }
    await assert.rejects(planMeeting('Other', options), /Проверь данные/);
    await assert.rejects(planMeeting('Team', { ...options, accountId: first.id }), /подключи Google/);
    await assert.rejects(planMeeting('Team', { ...options, start: '2000-01-01T10:00' }), /будущем/);
    await assert.rejects(sendGmail(['a@example.org'], Date.now(), 'minutes', first.id), /Аккаунт изменился/);
    override = first.id;
    await assert.rejects(googleToken(), /другой аккаунт/);
    await connectGoogle(true, first.id);
    assert.equal(canListCalendars(), true);
    assert.deepEqual(activeAccount(), first);
    assert.equal(resets, 1);
    assert.ok(!JSON.stringify([...data.values()]).includes('token-'));
});
