import { t } from './language.js';
import { googleAccount, googleToken } from './google.js';

export const defaultTitle = t('Встреча в Jitsi');

const transliteration = {
    а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'yo', ж:'zh', з:'z', и:'i', й:'y',
    к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f',
    х:'kh', ц:'ts', ч:'ch', ш:'sh', щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya',
    і:'i', ї:'yi', є:'ye', ґ:'g', ў:'u'
};

export function roomLink(title, { start = '', suffix = '' } = {}) {
    const words = (title.trim() || defaultTitle).replace(/[а-яёіїєґў]/gi, letter => {
        const latin = transliteration[letter.toLowerCase()];
        return letter === letter.toUpperCase() ? latin.charAt(0).toUpperCase() + latin.slice(1) : latin;
    }).normalize('NFKD').replace(/\p{M}/gu, '').match(/[a-z0-9]+/gi);
    if (!words) throw Error(t('Добавь в название буквы латиницы, кириллицы или цифры.'));
    const name = words.map(word => word[0].toUpperCase() + word.slice(1)).join('');
    if (name.length > 120) throw Error(t('Сократи название для ссылки Jitsi.'));
    return 'https://meet.jit.si/' + [name, start.slice(0, 10), suffix].filter(Boolean).join('-');
}

export async function planMeeting(title = defaultTitle, options = {}) {
    title = title.trim() || defaultTitle;
    const { email } = await googleAccount();
    const room = roomLink(title, options);
    const params = new URLSearchParams({
        action: 'TEMPLATE', authuser: email, text: title,
        location: room, details: t('Присоединиться к встрече в Jitsi:') + '\n' + room
    });
    if (options.start) {
        const start = new Date(options.start);
        const compact = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
        params.set('dates', compact(start) + '/' + compact(new Date(start.getTime() + 90 * 60000)));
    }
    await chrome.tabs.create({ url: 'https://calendar.google.com/calendar/render?' + params });
    return { room, title };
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

async function matchingEvents(room, filters, fields) {
    const key = roomKey(room);
    if (!key) throw Error(t('У записи нет ссылки на комнату.'));
    const token = await googleToken();
    const params = new URLSearchParams({
        ...filters, fields: 'nextPageToken,items(status,location,description,organizer(self),' + fields + ')'
    });
    const matches = [];
    do {
        const response = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + params, {
            headers: { Authorization: 'Bearer ' + token }, redirect: 'error', credentials: 'omit',
            cache: 'no-store', signal: AbortSignal.timeout(20000)
        });
        if (response.status === 401) await chrome.identity.removeCachedAuthToken({ token });
        if (!response.ok) throw Error(t('Google Календарь HTTP') + ' ' + response.status);
        const result = await response.json();
        for (const event of result.items || []) {
            if (!event.organizer?.self || event.status === 'cancelled') continue;
            const links = (event.description || '').match(/https:\/\/[^\s<>"']+/gi) || [];
            if ([event.location, ...links].some(link => roomKey(link) === key)) matches.push(event);
        }
        if (!result.nextPageToken) break;
        params.set('pageToken', result.nextPageToken);
    } while (true);
    return matches;
}

export async function calendarTitle(room) {
    const matches = await matchingEvents(room, { q: new URL(room).pathname.slice(1) }, 'summary');
    return matches.length === 1 ? matches[0].summary?.trim() : undefined;
}

export async function findGuests({ room, date }) {
    const margin = 60 * 60 * 1000;
    const matches = await matchingEvents(room, {
        singleEvents: 'true', timeMin: new Date(date - margin).toISOString(),
        timeMax: new Date(date + margin).toISOString()
    }, 'attendees(email,self,organizer,resource,responseStatus)');
    if (!matches.length) throw Error(t('В основном календаре не найдено твоё событие с этой ссылкой и временем.'));
    if (matches.length > 1) throw Error(t('Найдено несколько встреч в этой комнате. Введи адреса вручную.'));
    const guests = (matches[0].attendees || []).filter(a => !a.self && !a.organizer && !a.resource
        && a.responseStatus !== 'declined' && /^[^\s,;@<>]+@[^\s,;@<>]+\.[^\s,;@<>]+$/.test(a.email));
    return [...new Set(guests.map(a => a.email.toLowerCase()))];
}
