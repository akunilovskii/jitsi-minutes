import { t } from './language.js';
import { calendarWriteToken, googleToken } from './google.js';

export const defaultTitle = t('Встреча в Jitsi');

const transliteration = {
    а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'yo', ж:'zh', з:'z', и:'i', й:'y',
    к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f',
    х:'kh', ц:'ts', ч:'ch', ш:'sh', щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya',
    і:'i', ї:'yi', є:'ye', ґ:'g', ў:'u'
};

export function roomLink(title, { start = '', suffix = '', includeDate = true } = {}) {
    const words = (title.trim() || defaultTitle).replace(/[а-яёіїєґў]/gi, letter => {
        const latin = transliteration[letter.toLowerCase()];
        return letter === letter.toUpperCase() ? latin.charAt(0).toUpperCase() + latin.slice(1) : latin;
    }).normalize('NFKD').replace(/\p{M}/gu, '').match(/[a-z0-9]+/gi);
    if (!words) throw Error(t('Добавь в название буквы латиницы, кириллицы или цифры.'));
    const name = words.map(word => word[0].toUpperCase() + word.slice(1)).join('');
    if (name.length > 120) throw Error(t('Сократи название для ссылки Jitsi.'));
    return 'https://meet.jit.si/' + [name, includeDate ? start.slice(0, 10) : '', suffix].filter(Boolean).join('-');
}

export function recentTitles(title, history) {
    const clean = title.trim();
    return [clean, ...history.filter(item => item.toLowerCase() !== clean.toLowerCase())].slice(0, 3);
}

export async function planMeeting(title, options) {
    title = title.trim();
    const start = new Date(options.start);
    if (!title || !Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) {
        throw Error(t('Выбери время в будущем.'));
    }
    const room = options.savedRoom || roomLink(title, options);
    if (!roomKey(room)) throw Error(t('У записи нет ссылки на комнату.'));
    const { accountId, eventId, duration = 90 } = options;
    if (![15, 30, 60, 90].includes(duration)) throw Error(t('Проверь данные встречи.'));
    if (!/^[a-v0-9]{32}$/.test(eventId)) throw Error(t('Проверь данные встречи.'));
    const token = await calendarWriteToken(accountId);
    const event = {
        id: eventId, summary: title, location: room,
        description: t('Присоединиться к встрече в Jitsi:') + '\n' + room,
        start: { dateTime: start.toISOString() },
        end: { dateTime: new Date(start.getTime() + duration * 60000).toISOString() },
        guestsCanModify: false, guestsCanSeeOtherGuests: true
    };
    const path = eventsPath('primary');
    const response = await fetch('https://www.googleapis.com/calendar/v3/' + path + '?sendUpdates=none', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(event), credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000)
    });
    if (response.status === 401) await chrome.identity.removeCachedAuthToken({ token });
    if (!response.ok && response.status !== 409) throw Error(t('Google Календарь HTTP') + ' ' + response.status);
    // A retry after a lost response must resolve the original event.
    const saved = response.status === 409
        ? await calendarRequest(token, new URLSearchParams({ fields: eventFields + ',end' }), path + '/' + eventId)
        : await response.json();
    if (saved.id !== eventId || saved.status === 'cancelled' || saved.location !== room ||
        Date.parse(saved.start?.dateTime) !== start.getTime() ||
        Date.parse(saved.end?.dateTime) !== Date.parse(event.end.dateTime) || saved.summary !== title) {
        throw Error(t('Проверь данные встречи.'));
    }
    return { accountId, eventId, calendarId: 'primary', room, title, start: options.start, duration,
        suffix: options.suffix || '', includeDate: options.includeDate ?? true };
}

function roomKey(value) {
    try {
        const url = new URL(value);
        if (!['https://meet.jit.si', 'https://meet.ffmuc.net'].includes(url.origin)) return null;
        if (url.pathname === '/') return null;
        return url.origin + url.pathname.replace(/\/$/, '').toLowerCase();
    } catch {
        return null;
    }
}

function eventRooms(event) {
    const links = [event.location, event.description, ...(event.conferenceData?.entryPoints || []).map(p => p.uri)]
        .join(' ').match(/https:\/\/[^\s<>"']+/gi) || [];
    return [...new Set(links.filter(roomKey).map(link => {
        const url = new URL(link);
        return url.origin + url.pathname;
    }))];
}

const eventFields = 'id,status,location,description,conferenceData(entryPoints(uri)),organizer(self,email),summary,start';
const guestFields = eventFields + ',attendees(email,self,organizer,resource,responseStatus)';

async function calendarRequest(token, params, path) {
    const response = await fetch('https://www.googleapis.com/calendar/v3/' + path + '?' + params, {
        headers: { Authorization: 'Bearer ' + token }, redirect: 'error', credentials: 'omit',
        cache: 'no-store', signal: AbortSignal.timeout(20000)
    });
    if (response.status === 401) await chrome.identity.removeCachedAuthToken({ token });
    if (!response.ok) throw Error(t('Google Календарь HTTP') + ' ' + response.status);
    return response.json();
}

async function listItems(token, path, filters, fields) {
    const params = new URLSearchParams({ ...filters, fields: 'nextPageToken,items(' + fields + ')' });
    const matches = [];
    do {
        const result = await calendarRequest(token, params, path);
        matches.push(...(result.items || []));
        if (!result.nextPageToken) break;
        params.set('pageToken', result.nextPageToken);
    } while (true);
    return matches;
}

export async function listCalendars() {
    const items = await listItems(await googleToken(), 'users/me/calendarList',
        { minAccessRole: 'reader', showHidden: 'true' }, 'id,summary,summaryOverride,primary,accessRole');
    return items.filter(c => c.id && c.accessRole !== 'freeBusyReader').map(c => ({
        id: c.id, name: c.summaryOverride || c.summary || c.id, primary: Boolean(c.primary)
    })).sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

const eventsPath = id => 'calendars/' + encodeURIComponent(id) + '/events';
const primary = [{ id: 'primary' }];

async function calendarEvents(calendars, filters, fields = eventFields, includeInvitations = false) {
    const token = await googleToken();
    const results = [];
    // Limit simultaneous requests for accounts with many subscriptions.
    for (let i = 0; i < calendars.length; i += 4) {
        const batch = await Promise.all(calendars.slice(i, i + 4).map(async calendar => {
            const items = await listItems(token, eventsPath(calendar.id), filters, fields);
            return items.filter(event => event.status !== 'cancelled' && (event.organizer?.self || (includeInvitations && event.organizer?.email)))
                .map(event => ({ ...event, calendarId: calendar.id, calendarName: calendar.name }));
        }));
        results.push(...batch.flat());
    }
    return results;
}

async function matchingEvents(room, filters, fields, calendars) {
    const key = roomKey(room);
    if (!key) throw Error(t('У записи нет ссылки на комнату.'));
    const events = await calendarEvents(calendars, filters, fields);
    return events.filter(event => eventRooms(event).some(link => roomKey(link) === key));
}

export async function calendarTitle(room, calendars = primary) {
    const matches = await matchingEvents(room, { q: new URL(room).pathname.slice(1) }, eventFields, calendars);
    return matches.length === 1 ? matches[0].summary?.trim() : undefined;
}

function timeWindow(date, hours) {
    const margin = hours * 3600000;
    return {
        singleEvents: 'true', timeMin: new Date(date - margin).toISOString(),
        timeMax: new Date(date + margin).toISOString()
    };
}

export async function nearbyEvents(date, calendars = primary) {
    const events = await calendarEvents(calendars, { ...timeWindow(date, 24), orderBy: 'startTime' }, eventFields, true);
    return events.filter(event => event.id && event.start?.dateTime)
        .map(event => ({ id: event.id, calendarId: event.calendarId, calendarName: event.calendarName,
            title: event.summary, start: event.start.dateTime, rooms: eventRooms(event) }))
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

export async function meetingEvent({ room, date, eventId, calendarId = 'primary' }, calendars = primary) {
    if (eventId) {
        const calendar = calendars.find(item => item.id === calendarId);
        if (!calendar) throw Error(t('Событие недоступно. Выбери другое событие.'));
        const event = await calendarRequest(await googleToken(), new URLSearchParams({ fields: guestFields }),
            eventsPath(calendarId) + '/' + encodeURIComponent(eventId));
        if (event.id !== eventId || !(event.organizer?.self || event.organizer?.email) || event.status === 'cancelled') {
            throw Error(t('Событие недоступно. Выбери другое событие.'));
        }
        return { ...event, calendarId, calendarName: calendar.name };
    }
    // Generated room suffixes allow a delayed start without widening matches for shared rooms.
    const hours = /-[0-9a-f]{8}$/i.test(roomKey(room)) ? 24 : 1;
    const matches = await matchingEvents(room, timeWindow(date, hours), guestFields, calendars);
    if (!matches.length) throw Error(t('В выбранных календарях не найдено событие с этой ссылкой и временем.'));
    if (matches.length > 1) throw Error(t('Найдено несколько встреч в этой комнате. Выбери событие.'));
    return matches[0];
}

export function guestAddresses(event) {
    const guests = (event.attendees || []).filter(a => !a.self && !a.organizer && !a.resource
        && a.responseStatus !== 'declined' && /^[^\s,;@<>]+@[^\s,;@<>]+\.[^\s,;@<>]+$/.test(a.email));
    return [...new Set(guests.map(a => a.email.toLowerCase()))];
}

export async function findGuests(meeting) {
    return guestAddresses(await meetingEvent(meeting));
}
