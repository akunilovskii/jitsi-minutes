import { t, language, translatePage } from './language.js';
import { estimateAudio, estimateMeeting, addMinutesCost } from './pricing.js';
import { request, setupAccess } from './access.js';
import { defaultInstructions } from './openai.js';
import { draftAddress, recipientsFrom, sendGmail } from './gmail.js';
import { activeAccount, connectGoogle, knownAccounts, profileAccount, checkGoogleAccess, canListCalendars } from './google.js';
import { getInvitation, requestInvitationAccess } from './invitation.js';
import { recentTitles, planMeeting, calendarTitle, meetingEvent, nearbyEvents, guestAddresses, roomLink, listCalendars } from './calendar.js';

const store = chrome.storage.local;
const main = document.querySelector('main');

translatePage(language());
const help = document.querySelector('#help');
document.querySelector('#showHelp').onclick = () => help.showModal();
document.querySelector('#closeHelp').onclick = () => help.close();
await setupAccess();

const account = document.querySelector('#account');
const profile = await profileAccount().catch(() => null);
account.onclick = () => {
    const settings = document.querySelector('#googleSettings');
    settings.open = true;
    settings.querySelector('summary').focus();
    settings.scrollIntoView({ block: 'nearest' });
};
const initialAccountId = knownAccounts()[0]?.id || profile?.id;
const titleField = document.querySelector('#meetingTitle');
const wave = document.createElement('span');
wave.className = 'wave';
wave.setAttribute('aria-hidden', 'true');
for (const height of [8,16,23,12,6,15,31,44,25,11,21,35,19,9,18,32,48,35,14,8,20,29,16,10,17,8]) {
    const bar = document.createElement('i');
    bar.style.height = height + 'px';
    wave.append(bar);
}
document.querySelector('.planner h2').append(wave);
const plan = document.querySelector('#plan');
const dateOption = document.querySelector('#addDate');
const randomOption = document.querySelector('#addRandom');
const meetingDate = document.querySelector('#meetingDate');
const meetingTime = document.querySelector('#meetingTime');
const durations = [...document.querySelectorAll('input[name="duration"]')];
const preview = document.querySelector('#roomLink');
const copy = document.querySelector('#copyRoom');
const planStatus = document.querySelector('#planStatus');
let suffix = '';
let savedRoom = '';
const linkOptions = () => ({
    start: meetingDate.value + 'T' + meetingTime.value,
    duration: Number(durations.find(input => input.checked).value),
    includeDate: dateOption.checked, suffix, savedRoom
});
function updatePreview() {
    planStatus.textContent = '';
    try {
        if (!titleField.value.trim()) throw Error(t('Введи название для ссылки Jitsi'));
        if (!meetingDate.validity.valid || !meetingTime.validity.valid) throw Error(t('Выбери дату и время встречи.'));
        preview.textContent = savedRoom || roomLink(titleField.value, linkOptions());
        copy.disabled = plan.disabled = false;
    } catch (error) {
        preview.textContent = error.message;
        copy.disabled = plan.disabled = true;
    }
    showInvitation(edited ? null : lastMeeting());
    if (scheduling) plan.disabled = true;
}
dateOption.onchange = editPlan;
function editTiming(event) {
    edited = true;
    if (event.target === meetingDate && dateOption.checked) savedRoom = '';
    updatePreview();
}
meetingDate.oninput = meetingTime.oninput = editTiming;
for (const input of durations) {
    input.onchange = event => {
        localStorage.setItem('meetingDuration', input.value);
        editTiming(event);
    };
}
const randomSuffix = () => crypto.randomUUID().slice(0, 8);
randomOption.onchange = () => {
    suffix = randomOption.checked ? randomSuffix() : '';
    editPlan();
};
copy.onclick = async () => {
    try {
        await navigator.clipboard.writeText(preview.textContent);
        planStatus.textContent = t('Ссылка скопирована');
    } catch {
        planStatus.textContent = t('Выдели ссылку и скопируй её вручную.');
    }
};
const google = document.querySelector('#google');
const googleStatus = document.querySelector('#googleStatus');
const googleHint = document.querySelector('#googleHint');
const historyBox = document.querySelector('#recentTitles');
const invitation = document.querySelector('#invitation');
const inviteLink = document.querySelector('#inviteLink');
const copyInvite = document.querySelector('#copyInvite');
const retryInvite = document.querySelector('#retryInvite');
const lastMeeting = () => JSON.parse(localStorage.getItem('lastMeeting:' + activeAccount()?.id) || 'null');
const historyFor = id => JSON.parse(localStorage.getItem('titles:' + id) || '[]');
let edited = false;
let scheduling = false;
let displayedEventId;

function showHistory(id) {
    historyBox.replaceChildren();
    for (const title of historyFor(id)) {
        const item = button(historyBox, title, () => {
            titleField.value = title;
            if (randomOption.checked) suffix = randomSuffix();
            editPlan();
            titleField.focus();
        });
        item.className = 'secondary';
        item.title = title;
    }
    historyBox.hidden = !historyBox.childElementCount;
}

function showInvitation(meeting) {
    if (meeting && (meeting.room !== preview.textContent || meeting.start !== linkOptions().start ||
        (meeting.duration ?? 90) !== linkOptions().duration || meeting.title !== titleField.value.trim())) meeting = null;
    displayedEventId = meeting?.eventId;
    const link = meeting?.invite || '';
    invitation.hidden = !meeting?.eventId;
    inviteLink.textContent = link;
    if (link) inviteLink.href = link;
    else inviteLink.removeAttribute('href');
    copyInvite.hidden = !link;
    retryInvite.hidden = Boolean(link) || scheduling;
    if (meeting?.eventId) plan.disabled = true;
}

function editPlan() {
    edited = true;
    savedRoom = '';
    updatePreview();
}
function restorePlan(meeting) {
    titleField.value = meeting?.title || '';
    savedRoom = meeting?.room || '';
    const next = new Date();
    next.setHours(next.getHours() + 1, 0, 0, 0);
    const localStart = meeting?.start || new Date(next.getTime() - next.getTimezoneOffset() * 60000).toISOString();
    meetingDate.value = localStart.slice(0, 10);
    meetingTime.value = localStart.slice(11, 16);
    const preferred = Number(localStorage.getItem('meetingDuration') ?? meeting?.duration);
    const selected = durations.find(input => Number(input.value) === preferred);
    (selected || durations.find(input => input.defaultChecked)).checked = true;
    dateOption.checked = meeting?.includeDate ?? Boolean(meeting?.start);
    suffix = meeting?.suffix || '';
    randomOption.checked = Boolean(suffix);
    edited = false;
    updatePreview();
}
titleField.oninput = editPlan;
restorePlan(null);

function loadPlanner(selected, previous) {
    const key = 'lastMeeting:' + selected.id;
    const legacy = localStorage.getItem('lastMeeting');
    if (legacy && !localStorage.getItem(key) && selected.id === initialAccountId) {
        const meeting = JSON.parse(legacy);
        localStorage.setItem(key, legacy);
        if (meeting.title) localStorage.setItem('titles:' + selected.id, JSON.stringify([meeting.title]));
        localStorage.removeItem('lastMeeting');
    }
    showHistory(selected.id);
    if (!edited || previous) restorePlan(lastMeeting());
}

async function refreshTitle() {
    const previous = lastMeeting();
    if (edited || !previous || scheduling || !activeAccount() || !calendars.length) return;
    const revision = accountRevision;
    const title = previous.eventId
        ? await meetingEvent(previous).then(event => event.summary?.trim()).catch(() => null)
        : await calendarTitle(previous.room, selectedCalendars()).catch(() => null);
    const current = lastMeeting();
    if (!title || edited || scheduling || revision !== accountRevision ||
        current?.room !== previous.room || current.eventId !== previous.eventId) return;
    if (title !== previous.title) {
        const id = activeAccount().id;
        localStorage.setItem('lastMeeting:' + id, JSON.stringify({ ...current, title }));
        localStorage.setItem('titles:' + id, JSON.stringify(recentTitles(title, historyFor(id))));
        showHistory(id);
        titleField.value = title;
        updatePreview();
    }
}

function setBusy(value) {
    scheduling = value;
    for (const el of document.querySelectorAll('.planner input, #recentTitles button, #plan, #retryInvite, #googleSettings button')) {
        el.disabled = value;
    }
}

function saveMeeting(meeting) {
    localStorage.setItem('lastMeeting:' + meeting.accountId, JSON.stringify(meeting));
}

async function schedule(retry) {
    const account = activeAccount();
    if (scheduling || google.disabled) return;
    if (!account) {
        document.querySelector('#googleSettings').open = true;
        planStatus.textContent = t('Сначала подключи Google в настройках.');
        return;
    }
    const options = linkOptions();
    const title = titleField.value.trim();
    if (!retry && !(Date.parse(options.start) > Date.now())) {
        planStatus.textContent = t('Выбери время в будущем.');
        return;
    }
    const requestedEvent = displayedEventId;
    const access = requestInvitationAccess().catch(() => false);
    setBusy(true);
    let meeting;
    let message;
    try {
        const granted = await access;
        if (!granted) {
            message = t('Разреши доступ к сайту календаря для получения ссылки.');
            return;
        }
        const id = account.id;
        meeting = lastMeeting();
        if (retry && requestedEvent !== meeting?.eventId) {
            restorePlan(meeting);
            message = t('Запись изменилась. Обнови страницу.');
            return;
        }
        if (!retry) {
            planStatus.textContent = t('Создаю встречу…');
            const room = preview.textContent;
            const pendingKey = 'pendingMeeting:' + id;
            // Preserve the existing retry key for 90-minute events from version 0.9.7.
            const fingerprint = JSON.stringify(options.duration === 90
                ? [title, options.start, room] : [title, options.start, room, options.duration]);
            const pending = JSON.parse(localStorage.getItem(pendingKey) || 'null');
            if (meeting?.eventId && meeting.start === options.start && meeting.room === room &&
                (meeting.duration ?? 90) === options.duration && meeting.title === title) {
                edited = false;
            } else {
                const eventId = pending?.fingerprint === fingerprint ? pending.eventId : crypto.randomUUID().replaceAll('-', '');
                localStorage.setItem(pendingKey, JSON.stringify({ eventId, fingerprint }));
                meeting = await planMeeting(title, { ...options, accountId: id, eventId });
                saveMeeting(meeting);
                localStorage.removeItem(pendingKey);
                localStorage.setItem('titles:' + id, JSON.stringify(recentTitles(title, historyFor(id))));
                showHistory(id);
                restorePlan(meeting);
            }
        }
        if (!meeting?.eventId || meeting.accountId !== id) return;
        planStatus.textContent = t('Встреча создана. Получаю ссылку…');
        if (!meeting.invite) {
            const invite = await getInvitation(meeting, account.email, () => {
                planStatus.textContent = t('Встреча создана. Повторно запрашиваю ссылку…');
            }).catch(() => null);
            if (invite && lastMeeting()?.eventId === meeting.eventId) {
                meeting.invite = invite;
                saveMeeting(meeting);
            }
        }
        message = meeting.invite ? t('Встреча создана. Отправь приглашение гостям.')
            : t('Встреча создана. Ссылка пока недоступна. Повтори получение ссылки.');
    } catch (error) {
        message = error.name === 'TimeoutError' || error.name === 'TypeError'
            ? t('Google не подтвердил создание встречи. Повтори с теми же данными.') : error.message;
    } finally {
        setBusy(false);
        updatePreview();
        planStatus.textContent = message || '';
    }
}

plan.onclick = () => schedule(false);
retryInvite.onclick = () => schedule(true);
copyInvite.onclick = async () => {
    try {
        await navigator.clipboard.writeText(inviteLink.textContent);
        planStatus.textContent = t('Ссылка скопирована');
    } catch {
        planStatus.textContent = t('Выдели ссылку и скопируй её вручную.');
    }
};
window.addEventListener('focus', refreshTitle);

const switchGoogle = document.querySelector('#switchGoogle');
const enableCalendars = document.querySelector('#enableCalendars');
const otherAccounts = document.querySelector('#otherAccounts');
const activeEmail = document.querySelector('#activeEmail');
const signedIn = new Set();
let accountRevision = 0;
let calendars = [];
const calendarFilter = document.querySelector('#calendarFilter');
const selectedCalendars = () => calendars.filter(c => !calendarFilter.value || calendarFilter.value === c.id);

function refreshMeetings() {
    accountRevision++;
    refreshTitle();
    document.querySelectorAll('.guest-search, .link-recording').forEach(node => node.dispatchEvent(new Event('refresh')));
}

calendarFilter.onchange = () => {
    const key = 'calendar:' + activeAccount().id;
    const addresses = [...document.querySelectorAll('article input[type=email]')];
    if (addresses.some(input => input.value) && !confirm(t('При смене календаря список получателей будет очищен. Продолжить?'))) {
        calendarFilter.value = localStorage.getItem(key) || '';
        return;
    }
    clearAddresses(addresses);
    localStorage.setItem(key, calendarFilter.value);
    refreshMeetings();
};

function clearAddresses(addresses) {
    for (const input of addresses) {
        input.value = '';
        input.dispatchEvent(new Event('input'));
    }
}

function showCalendars(items) {
    calendars = items;
    calendarFilter.replaceChildren(new Option(t('Все доступные календари'), ''));
    for (const item of items) {
        const label = item.name + (item.primary ? ' · ' + t('Основной') : '');
        calendarFilter.add(new Option(label, item.id));
    }
    const saved = localStorage.getItem('calendar:' + activeAccount().id);
    if (items.some(item => item.id === saved)) calendarFilter.value = saved;
    calendarFilter.parentElement.hidden = !items.length || !canListCalendars();
    refreshMeetings();
}

function showAccounts() {
    const selected = activeAccount();
    enableCalendars.hidden = !selected || canListCalendars();
    account.hidden = !selected;
    switchGoogle.hidden = !selected;
    account.textContent = selected?.email || '';
    activeEmail.textContent = selected?.email || t('Нет подключения');
    googleHint.textContent = selected?.email || t('Проверить доступ');
    googleHint.classList.toggle('ready', Boolean(selected));
    google.textContent = selected ? t('Проверить доступ') : t('Подключить Google');
    otherAccounts.replaceChildren();
    const accounts = new Map(knownAccounts().map(item => [item.id, item.email]));
    if (profile) accounts.set(profile.id, profile.email);
    for (const id of signedIn) if (!accounts.has(id)) accounts.set(id, t('Подключить новый аккаунт'));
    accounts.delete(selected?.id);
    if (accounts.size) {
        const label = document.createElement('b');
        label.textContent = t('Другие аккаунты для подключения');
        otherAccounts.append(label);
        for (const [id, email] of accounts) {
            const option = button(otherAccounts, email, () => updateGoogle(true, id));
            option.className = 'secondary';
            if (!google.disabled && !signedIn.has(id)) {
                checkGoogleAccess(id).then(available => {
                    option.textContent = email + ' · ' + (available ? t('Доступ есть') : t('Проверить доступ'));
                });
            }
        }
    }
}

async function updateGoogle(interactive, id, expanded = false) {
    if (google.disabled || scheduling) return;
    const previous = activeAccount();
    const addresses = [...document.querySelectorAll('article input[type=email]')];
    if (interactive && previous && previous.id !== id && addresses.some(input => input.value)
        && !confirm(t('При смене аккаунта список получателей будет очищен. Продолжить?'))) return;
    google.disabled = switchGoogle.disabled = enableCalendars.disabled = true;
    googleStatus.textContent = t('Проверяю доступ…');
    try {
        const selected = await connectGoogle(interactive, id, expanded);
        showAccounts();
        if (selected.id !== previous?.id) {
            loadPlanner(selected, previous);
            showCalendars([]);
            if (previous) clearAddresses(addresses);
        }
        const items = canListCalendars() ? await listCalendars() : [{ id: 'primary', name: t('Основной'), primary: true }];
        showCalendars(items.map(item => item.primary ? { ...item, id: 'primary' } : item));
        googleStatus.textContent = t('Gmail и Google Календарь подключены.');
    } catch (error) {
        document.querySelector('#googleSettings').open = true;
        googleStatus.textContent = interactive || activeAccount() ? error.message : t('Подключи Google, чтобы находить гостей и отправлять письма.');
    } finally {
        google.disabled = switchGoogle.disabled = enableCalendars.disabled = false;
        showAccounts();
    }
}
google.onclick = () => updateGoogle(true, activeAccount()?.id);
enableCalendars.onclick = () => updateGoogle(true, activeAccount()?.id, true);
switchGoogle.onclick = () => updateGoogle(true);
document.querySelector('#addGoogle').onclick = async () => {
    const remember = ({ id }, connected) => {
        if (!connected) return;
        chrome.identity.onSignInChanged.removeListener(remember);
        signedIn.add(id);
        showAccounts();
    };
    chrome.identity.onSignInChanged.addListener(remember);
    setTimeout(() => chrome.identity.onSignInChanged.removeListener(remember), 300000);
    await chrome.tabs.create({ url: 'https://accounts.google.com/AddSession' });
};
updateGoogle(false, knownAccounts()[0]?.id || profile?.id);

const instructions = document.querySelector('#instructions');
const promptStatus = document.querySelector('#promptStatus');
// A default saved by an older build should follow future language changes.
if (localStorage.getItem('minutesInstructions') === defaultInstructions()) {
    localStorage.removeItem('minutesInstructions');
}
const savedInstructions = () => localStorage.getItem('minutesInstructions') || defaultInstructions();
instructions.value = savedInstructions();
function setLanguage(locale) {
    const useDefault = instructions.value === defaultInstructions() && !localStorage.getItem('minutesInstructions');
    translatePage(locale);
    for (const el of document.querySelectorAll('[data-cost]')) showCost(el, JSON.parse(el.dataset.cost));
    if (useDefault) instructions.value = defaultInstructions();
    document.querySelectorAll('[data-date]').forEach(el => {
        el.textContent = new Date(Number(el.dataset.date)).toLocaleString(language());
    });
    updatePreview();
}
for (const button of document.querySelectorAll('[data-lang]')) {
    button.onclick = async () => {
        setLanguage(button.dataset.lang);
        localStorage.setItem('language', language());
        await store.set({ 'settings:language': language() });
    };
}
instructions.oninput = () => {
    promptStatus.textContent = instructions.value.trim() === savedInstructions() ? '' : t('Изменения не сохранены');
};
document.querySelector('#restore').onclick = () => {
    instructions.value = defaultInstructions();
    instructions.oninput();
};
document.querySelector('#promptForm').onsubmit = event => {
    event.preventDefault();
    const value = instructions.value.trim();
    if (!value) {
        promptStatus.textContent = t('Введи инструкцию или верни стандартную.');
        return;
    }
    try {
        if (value === defaultInstructions()) localStorage.removeItem('minutesInstructions');
        else localStorage.setItem('minutesInstructions', value);
        instructions.value = value;
        promptStatus.textContent = t('Инструкция сохранена');
    } catch {
        promptStatus.textContent = t('Не удалось сохранить инструкцию в Chrome.');
    }
};
window.addEventListener('storage', event => {
    if (event.key === 'language') setLanguage(event.newValue);
    if (event.key !== 'minutesInstructions') return;
    if (instructions.value === (event.oldValue || defaultInstructions())) instructions.value = savedInstructions();
    instructions.oninput();
});

function minutesInstructions() {
    const prompt = savedInstructions();
    if (instructions.value.trim() !== prompt) {
        document.querySelector('#prompt').open = true;
        instructions.focus();
        throw Error(t('Сначала сохрани инструкцию для протокола.'));
    }
    return prompt;
}

async function processMeeting(id, status) {
    const prompt = minutesInstructions();
    const keys = (await store.getKeys()).filter(k => k.startsWith(id + ':')).sort();
    const streams = new Map();
    for (const key of keys.filter(k => k.startsWith(id + ':audio:'))) {
        const stream = key.split(':')[2];
        if (!streams.has(stream)) streams.set(stream, []);
        streams.get(stream).push(key);
    }
    const textKeys = new Set(keys.filter(k => k.startsWith(id + ':text:')));
    let count = 0;
    for (const [stream, batch] of streams) {
        status.textContent = t('Распознавание') + ' ' + (++count) + ' ' + t('из') + ' ' + streams.size;
        const key = id + ':text:' + stream;
        if (!textKeys.has(key)) {
            const parts = await store.get(batch);
            const { name, owner, offset } = parts[batch[0]];
            const audio = new Blob(batch.map(k => Uint8Array.from(atob(parts[k].data), c => c.charCodeAt(0))),
                { type: 'audio/webm' });
            const response = await request('/audio', audio);
            const audioCost = estimateAudio(response, parts[batch.at(-1)].seconds);
            // Persist first so a failed summary never requires re-uploading audio.
            await store.set({ [key]: { name, owner, offset, text: response.text, audioCost } });
            textKeys.add(key);
        }
        await store.remove(batch);
    }
    status.textContent = t('Готовлю протокол');
    const rows = Object.values(await store.get([...textKeys])).sort((a, b) => a.offset - b.offset);
    const input = rows.filter(r => r.text.trim()).map(r =>
        new Date(r.offset).toISOString().slice(11, 19) + ' ' + r.name + ' [' + r.owner + '] ' + r.text
    ).join('\n');
    if (!input) throw Error(t('Не удалось распознать речь. Перед следующей записью проверь звук.'));
    const summary = await request('/minutes', input, prompt);
    const minutes = summary.text;
    const cost = estimateMeeting(rows, summary);
    if (!minutes.trim()) throw Error(t('Пустой протокол'));
    // Save the source with the draft before removing individual transcript fragments.
    await store.set({ [id]: { ...(await store.get(id))[id], minutes, cost }, [id + ':transcript']: input });
    await store.remove([...textKeys]);
}

async function regenerateMinutes(id, current, status) {
    const prompt = minutesInstructions();
    const key = id + ':transcript';
    const transcript = (await store.get(key))[key];
    if (!transcript) throw Error(t('Расшифровка не сохранилась.'));
    status.textContent = t('Готовлю протокол');
    const summary = await request('/minutes', transcript, prompt);
    if (!summary.text.trim()) throw Error(t('Пустой протокол'));
    const updated = { ...current, minutes: summary.text, cost: addMinutesCost(current.cost, summary), sent: false };
    await store.set({ [id]: updated });
    return updated;
}

function recipientCheckbox(recipients, email) {
    const check = document.createElement('input');
    check.type = 'checkbox';
    const address = email.toLowerCase();
    const entries = () => new Set(recipients.value.split(',').map(v => v.trim().toLowerCase()).filter(Boolean));
    check.dataset.address = address;
    check.checked = entries().has(address);
    check.onchange = () => {
        const emails = entries();
        if (check.checked) emails.add(address);
        else emails.delete(address);
        recipients.value = [...emails].join(', ');
        recipients.dispatchEvent(new Event('input'));
    };
    return check;
}

function linkedEvent(meta) {
    const link = meta.calendarEvents?.[activeAccount()?.id];
    return selectedCalendars().some(c => c.id === link?.calendarId) ? link : undefined;
}

function sameLink(a, b) {
    return a?.calendarId === b?.calendarId && a?.eventId === b?.eventId;
}

async function saveEventId(id, meta, event, revision) {
    // A lookup may finish after transcription, deletion or a selection in another tab.
    await navigator.locks.request(id, async () => {
        const current = (await store.get(id))[id];
        if (!current || current.sent || accountRevision !== revision || !sameLink(linkedEvent(current), linkedEvent(meta))) {
            throw Error(t('Запись изменилась. Обнови страницу.'));
        }
        const calendarEvents = { ...current.calendarEvents, [activeAccount().id]: { calendarId: event.calendarId, eventId: event.id } };
        await store.set({ [id]: { ...current, calendarEvents } });
        meta.calendarEvents = calendarEvents;
    });
}

function calendarGuests(row, id, meta, recipients) {
    const result = document.createElement('div');
    const search = button(row, t('Найти гостей в календаре'), () => lookup(true));
    const choose = button(row, t('Выбрать событие'), async () => {
        const revision = accountRevision;
        search.disabled = choose.disabled = true;
        result.textContent = t('Ищу встречу в календаре…');
        try {
            if (!calendars.length) throw Error(t('Сначала подключи Google в настройках.'));
            const events = await nearbyEvents(meta.date, selectedCalendars());
            if (revision !== accountRevision) return;
            result.textContent = events.length ? t('Выбери событие для этой записи.') : t('В выбранных календарях нет встреч в пределах суток от записи.');
            for (const event of events) {
                const label = [event.calendarName, new Date(event.start).toLocaleString(language()), event.title, ...event.rooms].filter(Boolean).join(' · ');
                button(result, label, () => lookup(true, { eventId: event.id, calendarId: event.calendarId })).className = 'secondary';
            }
        } catch (error) {
            if (revision === accountRevision) result.textContent = error.message;
        } finally {
            if (revision === accountRevision) search.disabled = choose.disabled = false;
        }
    });
    choose.className = 'secondary';
    search.className = 'secondary guest-search';
    search.addEventListener('refresh', () => {
        search.disabled = false;
        recipients.readOnly = false;
        result.replaceChildren();
        choose.disabled = false;
        if (calendars.length) lookup(false);
    });
    row.append(result);
    async function lookup(interactive, link = linkedEvent(meta)) {
        if (search.disabled) return;
        const revision = accountRevision;
        const selected = activeAccount();
        const changing = link && !sameLink(link, linkedEvent(meta));
        if (changing && recipients.value && !confirm(t('При смене события список получателей будет очищен. Продолжить?'))) return;
        if (changing) recipients.readOnly = true;
        search.disabled = choose.disabled = true;
        result.textContent = t('Ищу встречу в календаре…');
        try {
            if (!selected || !calendars.length) throw Error(t('Сначала подключи Google в настройках.'));
            const event = await meetingEvent({ room: meta.room, date: meta.date, ...link }, selectedCalendars());
            if (!row.isConnected || revision !== accountRevision) return;
            if (event.id && (!link || changing)) {
                await saveEventId(id, meta, event, revision);
                if (revision !== accountRevision) return;
                if (changing) {
                    recipients.value = '';
                    recipients.dispatchEvent(new Event('input'));
                }
            }
            const guests = guestAddresses(event);
            result.textContent = guests.length ? t('Приглашённые могли не присутствовать. Отметь получателей.') : t('В событии нет доступных адресов гостей.');
            const linked = document.createElement('p');
            linked.textContent = [selected.email, event.calendarName, event.summary, event.start?.dateTime && new Date(event.start.dateTime).toLocaleString(language())].filter(Boolean).join(' · ');
            result.prepend(linked);
            for (const email of guests) {
                const label = document.createElement('label');
                const check = recipientCheckbox(recipients, email);
                label.append(check, document.createTextNode(' ' + email));
                result.append(document.createElement('br'), label);
            }
        } catch (error) {
            if (revision !== accountRevision) return;
            result.textContent = [selected?.email, interactive ? error.message : t('Не удалось получить гостей автоматически. Нажми «Найти гостей в календаре» для проверки.')].filter(Boolean).join(' · ');
        } finally {
            if (revision === accountRevision) {
                recipients.readOnly = false;
                search.disabled = choose.disabled = false;
            }
        }
    }
    if (calendars.length) lookup(false);
}

function button(row, label, action) {
    const node = document.createElement('button');
    node.textContent = label;
    node.onclick = action;
    row.append(node);
    return node;
}

function showCost(node, cost) {
    const amount = value => value === null ? t('нет данных') : value > 0 && value < 0.0001
        ? '< $0.0001' : '$' + value.toFixed(4);
    const total = cost.audio !== null && cost.minutes !== null ? ' ≈ ' + amount(cost.audio + cost.minutes) : '';
    node.textContent = t('Оценка расходов') + total + ' · ' + t('Расшифровка') + ' ' + amount(cost.audio)
        + ' · ' + (cost.runs > 1 ? t('Все версии протокола') + ' (' + cost.runs + ')' : t('Протокол'))
        + ' ' + amount(cost.minutes);
}

async function show() {
    const keys = await store.getKeys();
    const sessions = await store.get(keys.filter(key => !key.includes(':')));
    main.replaceChildren();
    const count = Object.keys(sessions).length;
    document.querySelector('#count').textContent = count;
    main.classList.toggle('empty', !count);
    if (!count) {
        const heading = document.createElement('strong');
        heading.textContent = t('Записей пока нет');
        main.append(heading, t('Начни запись в Jitsi. После встречи она появится здесь.'));
    }
    for (const [id, meta] of Object.entries(sessions).sort((a, b) => b[1].date - a[1].date)) {
        const row = document.createElement('article');
        const title = document.createElement('strong');
        const time = document.createElement('time');
        time.dataset.date = meta.date;
        time.textContent = new Date(meta.date).toLocaleString(language());
        title.append(time);
        if (!meta.complete) title.append(document.createTextNode(' ' + t('· не завершена')));
        const status = document.createElement('output');
        row.append(title, status);
        if (meta.cost) {
            const cost = document.createElement('p');
            cost.className = 'cost';
            cost.dataset.cost = JSON.stringify(meta.cost);
            showCost(cost, meta.cost);
            row.append(cost);
        }
        if (meta.room) {
            const room = document.createElement('p');
            room.textContent = meta.room;
            row.append(room);
        }
        const exclusive = (task, refresh = true) => navigator.locks.request(id, { ifAvailable: true }, async lock => {
            if (!lock) return;
            row.querySelectorAll('button').forEach(b => b.disabled = true);
            try {
                const current = (await store.get(id))[id];
                if (!current || current.minutes !== meta.minutes || current.sent !== meta.sent) {
                    throw Error(t('Запись изменилась. Обнови страницу.'));
                }
                await task(current);
                if (refresh) await show();
            } catch (error) {
                status.textContent = error.message;
            } finally {
                row.querySelectorAll('button').forEach(b => b.disabled = false);
            }
        });
        if (meta.minutes && keys.includes(id + ':transcript')) {
            button(row, t('Составить протокол заново'), () => {
                const draft = row.querySelector('textarea');
                if (!confirm(t('OpenAI заново составит протокол по сохранённой расшифровке. Это платно. Новый текст заменит текущий черновик. Продолжить?'))) return;
                exclusive(async current => {
                    if (draft) draft.readOnly = true;
                    try {
                        const updated = await regenerateMinutes(id, current, status);
                        if (!draft) return;
                        Object.assign(meta, updated);
                        draft.value = updated.minutes;
                        const cost = row.querySelector('.cost');
                        if (cost) {
                            cost.dataset.cost = JSON.stringify(updated.cost);
                            showCost(cost, updated.cost);
                        }
                        status.textContent = t('Протокол обновлён. Проверь текст перед отправкой.');
                    } finally {
                        if (draft) draft.readOnly = false;
                    }
                }, Boolean(meta.sent));
            }).className = 'secondary';
        }
        if (meta.sent) {
            status.textContent = t('Письмо отправлено через Gmail');
        } else if (!meta.minutes) {
            const linkRecording = () => {
                if (!meta.complete || !meta.room || linkedEvent(meta) || !calendars.length) return;
                const revision = accountRevision;
                // Try as soon as the recording is ready. The recipient panel retries with visible errors.
                meetingEvent({ room: meta.room, date: meta.date }, selectedCalendars()).then(event => {
                    if (event.id && row.isConnected) return saveEventId(id, meta, event, revision);
                }).catch(() => {});
            };
            row.classList.add('link-recording');
            row.addEventListener('refresh', linkRecording);
            linkRecording();
            button(row, t('Обработать через OpenAI'), () => {
                if (!meta.complete && !confirm(t('Убедись, что вкладка записи закрыта. Обработать неполную запись?'))) return;
                exclusive(() => processMeeting(id, status));
            });
        } else {
            const draft = document.createElement('textarea');
            draft.rows = 12;
            draft.value = meta.minutes;
            const recipients = document.createElement('input');
            recipients.type = 'email';
            recipients.multiple = true;
            recipients.required = true;
            recipients.oninput = () => {
                const emails = new Set(recipients.value.split(',').map(value => value.trim().toLowerCase()));
                row.querySelectorAll('[data-address]').forEach(check => check.checked = emails.has(check.dataset.address));
            };
            recipients.placeholder = t('Адреса получателей через запятую');
            row.append(draft);
            calendarGuests(row, id, meta, recipients);
            const delivery = document.createElement('div');
            delivery.className = 'delivery';
            const mode = document.createElement('select');
            mode.add(new Option(t('Скрытая копия (Bcc)'), 'bcc'));
            mode.add(new Option(t('Обычная копия (Cc)'), 'cc'));
            const modeLabel = document.createElement('label');
            const caption = document.createElement('span');
            caption.textContent = t('Как отправить');
            modeLabel.append(caption, mode);
            const warning = document.createElement('p');
            warning.textContent = t('Получатели увидят адреса друг друга.');
            warning.hidden = true;
            mode.onchange = () => { warning.hidden = mode.value !== 'cc'; };
            delivery.append(modeLabel, recipients);
            row.append(delivery, warning);
            button(row, t('Отправить через Gmail'), () => {
                if (!recipients.reportValidity()) return;
                const method = mode.value;
                exclusive(async current => {
                    const emails = recipientsFrom(recipients.value);
                    const body = draft.value;
                    const sender = activeAccount();
                    if (!sender) throw Error(t('Сначала подключи Google в настройках.'));
                    const question = method === 'cc'
                        ? t('Отправить через Gmail обычной копией? Получатели увидят адреса друг друга.')
                        : t('Отправить этот протокол через Gmail скрытой копией?');
                    if (!confirm(question + '\n' + t('Отправитель') + ' · ' + sender.email + '\n\n' + emails.join('\n'))) {
                        throw Error(t('Отправка отменена'));
                    }
                    await sendGmail(emails, meta.date, body, sender.id, method);
                    await store.set({ [id]: { ...current, sent: true, minutes: body } });
                });
            });
            button(row, t('Открыть письмо'), async () => {
                if (!recipients.reportValidity()) return;
                let base;
                try {
                    base = draftAddress(recipients.value, meta.date, mode.value);
                } catch (error) {
                    status.textContent = error.message;
                    return;
                }
                const link = base + '&body=' + encodeURIComponent(draft.value);
                if (link.length <= 1800) {
                    location.href = link;
                } else {
                    await navigator.clipboard.writeText(draft.value);
                    status.textContent = t('Вставь скопированный текст в письмо с помощью Ctrl+V');
                    location.href = base;
                }
            });
            button(row, t('Скопировать письмо'), async () => {
                await navigator.clipboard.writeText(draft.value);
                status.textContent = t('Скопировано');
            });
        }
        button(row, meta.minutes ? t('Удалить из очереди') : t('Отменить и удалить'), () => {
            if (!confirm(t('Удалить все данные этой встречи из очереди?'))) return;
            exclusive(async () => store.remove((await store.getKeys()).filter(k => k === id || k.startsWith(id + ':'))));
        }).className = 'secondary';
        main.append(row);
    }
}
show();
