import { googleToken } from './extension/google.js';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planMeeting, calendarTitle, findGuests, roomLink, meetingEvent, nearbyEvents, listCalendars } from './extension/calendar.js';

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
    assert.equal(roomLink(title, { start, includeDate: false }), base);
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
    const scheduled = await planMeeting(' План A & B ', { start: '2027-06-19T23:30', includeDate: false });
    assert.equal(scheduled.includeDate, false);
    assert.equal(scheduled.start, '2027-06-19T23:30');
    assert.equal(rooms.size, 1);
});

test('Keep the exact planned room across a restart and a Calendar rename', async () => {
    const drafts = [];
    globalThis.chrome = {
        identity: { getProfileUserInfo: async () => account },
        tabs: { create: async ({ url }) => drafts.push(new URL(url).searchParams.get('location')) }
    };
    const planned = await planMeeting('ProjectReview', { suffix: 'a1b2c3d4' });
    const saved = JSON.parse(JSON.stringify(planned));
    await planMeeting('Renamed', { ...saved, savedRoom: saved.room });
    assert.deepEqual(drafts, Array(2).fill('https://meet.jit.si/ProjectReview-a1b2c3d4'));
    assert.equal(saved.suffix, 'a1b2c3d4');
});

test('Follow the linked occurrence after its room and time change and reject invalid links', async t => {
    globalThis.chrome = { runtime, identity: {
        getProfileUserInfo: async () => account, getAuthToken: async () => ({ token: 'test' })
    } };
    const original = { ...event, id: 'instance_20270214T155950Z', location: 'Join: ' + meeting.room + '/?foo=1',
        start: { dateTime: new Date(meeting.date).toISOString() } };
    let linked = { ...original, location: 'https://meet.jit.si/Other', start: { dateTime: '2027-01-02T12:00:00Z' },
        attendees: [{ email: 'updated@example.org' }] };
    t.mock.method(globalThis, 'fetch', async url => {
        const { pathname, searchParams } = new URL(url);
        if (pathname === '/oauth2/v2/userinfo') return Response.json({ ...account, verified_email: true });
        if (pathname.endsWith('/' + original.id)) {
            assert.equal(searchParams.has('timeMin'), false);
            return Response.json(linked);
        }
        assert.ok(pathname.endsWith('/events'));
        const items = [original, { ...original, organizer: {} }, { ...original, status: 'cancelled' }];
        if (searchParams.has('orderBy')) {
            assert.equal(Date.parse(searchParams.get('timeMin')), meeting.date - 86400000);
            items.push({ ...original, id: 'manual', location: '' });
        }
        return Response.json({ items });
    });
    const choices = await nearbyEvents(meeting.date);
    assert.deepEqual(choices.map(e => e.id), [original.id, 'manual']);
    const eventId = (await meetingEvent(meeting)).id;
    assert.equal(eventId, original.id);
    assert.deepEqual(await findGuests({ ...meeting, eventId }), ['updated@example.org']);
    for (const invalid of [{ status: 'cancelled' }, { organizer: {} }, { id: 'different' }]) {
        linked = { ...original, ...invalid };
        await assert.rejects(findGuests({ ...meeting, eventId }), /недоступно/);
    }
});

test('Read organizer events and reject ambiguous or unrelated rooms', async t => {
    const modes = [];
    globalThis.chrome = { runtime, identity: {
        getProfileUserInfo: async () => account,
        getAuthToken: async options => {
            assert.equal(options.account.id, account.id);
            assert.ok(options.scopes.includes('https://www.googleapis.com/auth/calendar.events.owned.readonly'));
            modes.push(options.interactive);
            return { token: 'test' };
        }
    } };
    let matches = [{ ...event, location: '', description: '<a href="' + meeting.room + '#test">Join</a>' }];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const { pathname, searchParams } = new URL(url);
        if (pathname === '/oauth2/v2/userinfo') return Response.json({ ...account, verified_email: true });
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

test('Find a delayed recording across calendars and preserve the calendar of the matching event', async t => {
    globalThis.chrome = { runtime, identity: {
        getProfileUserInfo: async () => account, getAuthToken: async () => ({ token: 'multi' })
    } };
    const recording = { room: 'https://meet.jit.si/ProjectReview-a1b2c3d4', date: Date.parse('2027-02-14T10:59:50-05:00') };
    const delayed = { ...event, id: 'delayed', location: recording.room, start: { dateTime: '2027-02-14T08:30:00-05:00' },
        end: { dateTime: '2027-02-14T09:15:00-05:00' } };
    const secondary = 'team@group.calendar.google.com';
    let duplicate = false;
    t.mock.method(globalThis, 'fetch', async url => {
        const { pathname, searchParams } = new URL(url);
        if (pathname.endsWith('/userinfo')) return Response.json({ ...account, verified_email: true });
        if (pathname.endsWith('/calendarList')) {
            assert.equal(searchParams.get('minAccessRole'), 'reader');
            if (searchParams.has('pageToken')) return Response.json({ items: [
                { id: account.email, summary: 'Personal', primary: true }, { id: 'busy', accessRole: 'freeBusyReader' }
            ] });
            return Response.json({ items: [{ id: secondary, summary: 'Team' }], nextPageToken: 'more' });
        }
        if (pathname.endsWith('/events/delayed')) {
            assert.ok(pathname.includes(encodeURIComponent(secondary)));
            return Response.json(delayed);
        }
        assert.ok(Date.parse(searchParams.get('timeMin')) < Date.parse(delayed.end.dateTime));
        const isTeam = pathname.includes(encodeURIComponent(secondary));
        const invitation = { ...delayed, id: 'invited', organizer: { email: 'other@example.org' } };
        return Response.json({ items: isTeam || duplicate ? [delayed] : [invitation] });
    });
    const calendars = await listCalendars();
    assert.deepEqual(calendars.map(c => c.name), ['Personal', 'Team']);
    const match = await meetingEvent(recording, calendars);
    assert.equal(match.calendarId, secondary);
    const link = { calendarId: match.calendarId, eventId: match.id };
    assert.equal((await meetingEvent(link, calendars)).calendarName, 'Team');
    await assert.rejects(meetingEvent(link, calendars.slice(0, 1)), /недоступно/);
    assert.deepEqual((await nearbyEvents(recording.date, calendars)).map(e => e.id), ['invited', 'delayed']);
    duplicate = true;
    await assert.rejects(meetingEvent(recording, calendars), /несколько встреч/);
    assert.equal((await meetingEvent(recording, calendars.slice(0, 1))).calendarName, 'Personal');
});
