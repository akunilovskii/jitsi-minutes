import { googleToken } from './extension/google.js';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planMeeting, calendarTitle, findGuests, roomLink } from './extension/calendar.js';

const account = { id: 'account', email: 'me@example.org' };
const meeting = { room: 'https://meet.jit.si/MinutesTest', date: Date.now() };
const event = {
    organizer: { self: true }, location: meeting.room,
    attendees: [{ email: 'Guest@example.org' }, { email: 'guest@example.org' },
        { email: account.email, self: true }, { email: 'room@example.org', resource: true },
        { email: 'away@example.org', responseStatus: 'declined' }]
};

const runtime = { getManifest: () => JSON.parse(readFileSync(new URL('./extension/manifest.json', import.meta.url))) };

test('Build a stable readable room with independent date and random options', () => {
    const title = 'Совет директоров';
    const base = 'https://meet.jit.si/SovetDirektorov';
    const start = '2027-01-04T23:30';
    assert.equal(roomLink(title), base);
    assert.equal(roomLink(title, { start }), base + '-2027-01-04');
    assert.equal(roomLink(title, { suffix: 'abc123' }), base + '-abc123');
    assert.equal(roomLink(title, { start, suffix: 'abc123' }), base + '-2027-01-04-abc123');
    assert.throws(() => roomLink('!!!'));
});

test('Reuse the Jitsi room by default when planning another meeting', async () => {
    const rooms = new Set();
    globalThis.chrome = {
        identity: { getProfileUserInfo: async () => account },
        tabs: { create: async ({ url }) => {
            const { origin, searchParams } = new URL(url);
            assert.equal(origin, 'https://calendar.google.com');
            assert.equal(searchParams.get('authuser'), account.email);
            assert.equal(searchParams.get('text'), 'План A & B');
            const room = searchParams.get('location');
            assert.equal(room, 'https://meet.jit.si/PlanAB');
            assert.ok(searchParams.get('details').includes(room));
            rooms.add(room);
        } }
    };
    await planMeeting(' План A & B ');
    await planMeeting(' План A & B ');
    assert.equal(rooms.size, 1);
});

test('Read only owned calendar events and reject ambiguous or unrelated rooms', async t => {
    const modes = [];
    globalThis.chrome = { runtime, identity: {
        getProfileUserInfo: async () => account,
        getAuthToken: async options => {
            assert.equal(options.account.id, account.id);
            assert.deepEqual(options.scopes, ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/calendar.events.owned.readonly']);
            modes.push(options.interactive);
            return { token: 'test' };
        }
    } };
    let matches = [{ ...event, location: '', description: '<a href="' + meeting.room + '#test">Join</a>' }];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const { pathname, searchParams } = new URL(url);
        assert.equal(pathname, '/calendar/v3/calendars/primary/events');
        assert.equal(options.headers.Authorization, 'Bearer test');
        if (searchParams.has('q')) {
            assert.equal(searchParams.get('q'), 'MinutesTest');
            return Response.json({ items: [{ ...event, summary: 'Новое название' }] });
        }
        assert.equal(new Date(searchParams.get('timeMin')).getTime(), meeting.date - 3600000);
        if (searchParams.has('pageToken')) return Response.json({ items: matches });
        return Response.json({ nextPageToken: 'more', items: [
            { ...event, location: meeting.room + '2' }, { ...event, organizer: {} }, { ...event, status: 'cancelled' }
        ] });
    });
    await googleToken(true);
    assert.deepEqual(await findGuests(meeting), ['guest@example.org']);
    assert.deepEqual(modes, [true, false]);
    assert.equal(await calendarTitle(meeting.room), 'Новое название');
    matches = [event, event];
    await assert.rejects(findGuests(meeting), /несколько встреч/);
    matches = [];
    await assert.rejects(findGuests(meeting), /не найдено/);
});
