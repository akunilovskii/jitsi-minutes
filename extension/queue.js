import { t, language, translatePage } from './language.js';
import { request, setupAccess } from './access.js';
import { defaultInstructions } from './openai.js';
import { meetingSubject, recipientsFrom, sendGmail } from './gmail.js';
import { googleAccount, googleToken } from './google.js';
import { planMeeting, calendarTitle, findGuests, roomLink } from './calendar.js';

const store = chrome.storage.local;
const main = document.querySelector('main');

translatePage(language());
const help = document.querySelector('#help');
document.querySelector('#showHelp').onclick = () => help.showModal();
document.querySelector('#closeHelp').onclick = () => help.close();
await setupAccess();

const account = document.querySelector('#account');
googleAccount().then(({ email }) => {
    account.textContent = email;
}).catch(error => { account.textContent = error.message; });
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
const start = document.querySelector('#meetingStart');
const preview = document.querySelector('#roomLink');
const copy = document.querySelector('#copyRoom');
const planStatus = document.querySelector('#planStatus');
let suffix = '';
const linkOptions = () => ({ start: dateOption.checked ? start.value : '', suffix });
function updatePreview() {
    planStatus.textContent = '';
    try {
        if (!titleField.value.trim()) throw Error(t('Введи название для ссылки Jitsi'));
        if (dateOption.checked && !start.validity.valid) throw Error(t('Выбери дату и время встречи.'));
        preview.textContent = roomLink(titleField.value, linkOptions());
        copy.disabled = plan.disabled = false;
    } catch (error) {
        preview.textContent = error.message;
        copy.disabled = plan.disabled = true;
    }
}
dateOption.onchange = () => {
    start.parentElement.hidden = !dateOption.checked;
    if (dateOption.checked && !start.value) {
        const next = new Date();
        next.setHours(next.getHours() + 1, 0, 0, 0);
        start.value = new Date(next.getTime() - next.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
    updatePreview();
};
start.oninput = updatePreview;
const randomSuffix = () => crypto.randomUUID().slice(0, 8);
randomOption.onchange = () => {
    suffix = randomOption.checked ? randomSuffix() : '';
    updatePreview();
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
const lastMeeting = () => JSON.parse(localStorage.getItem('lastMeeting') || 'null');
titleField.value = lastMeeting()?.title || '';
let edited = false;
titleField.oninput = () => { edited = true; updatePreview(); };
updatePreview();

async function refreshTitle() {
    const previous = lastMeeting();
    if (edited || !previous || plan.disabled) return;
    titleField.value = previous.title;
    updatePreview();
    if (!localStorage.getItem('calendarSearch')) return;
    // Calendar may still have an unsaved draft. Keep the local title in that case.
    const title = await calendarTitle(previous.room).catch(() => null);
    if (!title || edited || plan.disabled || lastMeeting()?.room !== previous.room) return;
    titleField.value = title;
    updatePreview();
    if (title !== previous.title) localStorage.setItem('lastMeeting', JSON.stringify({ ...previous, title }));
}

plan.onclick = async () => {
    plan.disabled = true;
    try {
        const meeting = await planMeeting(titleField.value, linkOptions());
        localStorage.setItem('lastMeeting', JSON.stringify(meeting));
        titleField.value = meeting.title;
        edited = false;
        if (randomOption.checked) suffix = randomSuffix();
        updatePreview();
    } catch (error) {
        planStatus.textContent = error.message;
    } finally {
        plan.disabled = false;
    }
};
window.addEventListener('focus', refreshTitle);

async function updateGoogle(interactive) {
    if (google.disabled) return;
    google.disabled = true;
    googleStatus.textContent = t('Проверяю доступ…');
    try {
        await googleToken(interactive);
        localStorage.setItem('calendarSearch', 'on');
        googleStatus.textContent = t('Gmail и Google Календарь подключены.');
        googleHint.textContent = t('Подключено');
        googleHint.classList.add('ready');
        google.textContent = t('Проверить доступ');
        refreshTitle();
        if (interactive) document.querySelectorAll('.guest-search').forEach(node => node.dispatchEvent(new Event('refresh')));
    } catch (error) {
        document.querySelector('#googleSettings').open = true;
        googleHint.textContent = t('Проверить доступ');
        googleHint.classList.remove('ready');
        google.textContent = t('Подключить Google');
        googleStatus.textContent = interactive ? error.message : t('Нажми «Подключить Google», чтобы разрешить обе операции.');
    } finally {
        google.disabled = false;
    }
}
google.onclick = () => updateGoogle(true);
updateGoogle(false);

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

async function processMeeting(id, status) {
    const prompt = savedInstructions();
    if (instructions.value.trim() !== prompt) {
        document.querySelector('#prompt').open = true;
        instructions.focus();
        throw Error(t('Сначала сохрани инструкцию для протокола.'));
    }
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
            const text = await request('/audio', audio);
            // Persist first so a failed summary never requires re-uploading audio.
            await store.set({ [key]: { name, owner, offset, text } });
            textKeys.add(key);
        }
        await store.remove(batch);
    }
    status.textContent = t('Готовлю протокол');
    const rows = Object.values(await store.get([...textKeys])).sort((a, b) => a.offset - b.offset);
    const input = rows.filter(r => r.text.trim()).map(r =>
        new Date(r.offset).toISOString().slice(11, 19) + ' ' + r.name + ' [' + r.owner + '] ' + r.text
    ).join('\n');
    if (!input) throw Error(t('Речь не обнаружена'));
    const minutes = await request('/minutes', input, prompt);
    if (!minutes.trim()) throw Error(t('Пустой протокол'));
    await store.set({ [id]: { ...(await store.get(id))[id], minutes } });
    await store.remove([...textKeys]);
}

function recipientCheckbox(recipients, email) {
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.disabled = !email;
    if (!email) return check;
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

function calendarGuests(row, meta, recipients) {
    const result = document.createElement('div');
    const search = button(row, t('Найти гостей в календаре'), () => lookup(true));
    search.className = 'secondary guest-search';
    search.addEventListener('refresh', () => lookup(false));
    row.append(result);
    async function lookup(interactive) {
        search.disabled = true;
        result.textContent = t('Ищу встречу в календаре…');
        try {
            const guests = await findGuests(meta);
            result.textContent = guests.length ? t('Приглашённые могли не присутствовать. Отметь получателей.') : t('В событии нет доступных адресов гостей.');
            for (const email of guests) {
                const label = document.createElement('label');
                const check = recipientCheckbox(recipients, email);
                label.append(check, document.createTextNode(' ' + email));
                result.append(document.createElement('br'), label);
            }
        } catch (error) {
            result.textContent = interactive ? error.message : t('Не удалось получить гостей автоматически. Нажми «Найти гостей в календаре» для проверки.');
        } finally {
            search.disabled = false;
        }
    }
    if (localStorage.getItem('calendarSearch')) lookup(false);
}

function button(row, label, action) {
    const node = document.createElement('button');
    node.textContent = label;
    node.onclick = action;
    row.append(node);
    return node;
}

async function show() {
    const keys = await store.getKeys();
    const sessions = await store.get(keys.filter(key => !key.includes(':')));
    main.replaceChildren();
    main.classList.toggle('empty', !Object.keys(sessions).length);
    if (!Object.keys(sessions).length) main.textContent = t('Очередь пуста');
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
        const exclusive = task => navigator.locks.request(id, { ifAvailable: true }, async lock => {
            if (!lock) return;
            row.querySelectorAll('button').forEach(b => b.disabled = true);
            try {
                const current = (await store.get(id))[id];
                if (current && current.minutes === meta.minutes && current.sent === meta.sent) await task();
                await show();
            } catch (error) {
                status.textContent = error.message;
                row.querySelectorAll('button').forEach(b => b.disabled = false);
            }
        });
        if (meta.sent) {
            status.textContent = t('Письмо отправлено через Gmail');
        } else if (!meta.minutes) {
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
            recipients.placeholder = t('Скрытая копия: адреса участников через запятую');
            row.append(draft);
            const participants = meta.participants || [];
            if (participants.length) {
                const legend = document.createElement('p');
                legend.textContent = t('Адреса из Jitsi не проверены. Отметь получателей или введи адреса вручную.');
                row.append(legend);
                for (const person of participants) {
                    const label = document.createElement('label');
                    const check = recipientCheckbox(recipients, person.email);
                    label.append(check, document.createTextNode(person.name + ' · '));
                    if (person.email) label.append(document.createTextNode(person.email));
                    else {
                        const missing = document.createElement('span');
                        missing.textContent = t('нет адреса');
                        label.append(missing);
                    }
                    row.append(label, document.createElement('br'));
                }
            }
            if (meta.room) calendarGuests(row, meta, recipients);
            row.append(recipients);
            button(row, t('Отправить через Gmail'), () => {
                if (!recipients.reportValidity()) return;
                exclusive(async () => {
                    const emails = recipientsFrom(recipients.value);
                    const body = draft.value;
                    if (!confirm(t('Отправить этот протокол через Gmail скрытой копией?') + '\n' + emails.join('\n'))) {
                        throw Error(t('Отправка отменена'));
                    }
                    await sendGmail(emails, meta.date, body);
                    await store.set({ [id]: { ...meta, sent: true, minutes: body } });
                });
            });
            button(row, t('Открыть письмо'), async () => {
                if (!recipients.reportValidity()) return;
                const addresses = recipients.value.split(',').map(s => encodeURIComponent(s.trim())).join(',');
                const subject = meetingSubject(meta.date);
                const base = 'mailto:?bcc=' + addresses + '&subject=' + encodeURIComponent(subject);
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
        button(row, meta.minutes ? t('Завершить и убрать текст') : t('Отменить и удалить'), () => {
            if (!confirm(t('Удалить все данные этой встречи из очереди?'))) return;
            exclusive(async () => store.remove((await store.getKeys()).filter(k => k === id || k.startsWith(id + ':'))));
        }).className = 'secondary';
        main.append(row);
    }
}
show();
