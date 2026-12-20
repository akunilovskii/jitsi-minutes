import { t } from './language.js';
import { models, processRequest } from './openai.js';

const session = chrome.storage.session;
const element = id => document.getElementById(id);
const status = element('access');
const encoder = new TextEncoder();

async function derive(password, salt) {
    const base = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, base,
        { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
}

async function seal(key, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv },
        await derive(password, salt), encoder.encode(key));
    return JSON.stringify({ salt: [...salt], iv: [...iv], data: [...new Uint8Array(ciphertext)] });
}

async function unseal(password) {
    try {
        const { salt, iv, data } = JSON.parse(localStorage.getItem('vault1'));
        const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) },
            await derive(password, new Uint8Array(salt)), new Uint8Array(data));
        return new TextDecoder().decode(bytes);
    } catch {
        throw Error(t('Не удалось разблокировать ключ. Проверь пароль и попробуй ещё раз.'));
    }
}

export async function request(route, body, instructions) {
    const { apiKey } = await session.get('apiKey');
    if (!apiKey) {
        element('settings').open = true;
        const saved = Boolean(localStorage.getItem('vault1'));
        element(saved ? 'pass' : 'secret').focus();
        throw Error(saved ? t('Введи пароль расширения') : t('Вставь ключ OpenAI'));
    }
    return processRequest({ route, body, instructions, withUsage: true, preferences: preferences(), onReplacement }, apiKey);
}

function preferences() {
    return {
        audio: localStorage.getItem('model:audio'),
        minutes: localStorage.getItem('model:minutes'),
        automatic: localStorage.getItem('model:automatic') !== 'false'
    };
}

function renderModels() {
    const settings = preferences();
    for (const task of Object.keys(models)) {
        element(task + 'Model').value = models[task].includes(settings[task]) ? settings[task] : models[task][0];
    }
    element('automatic').checked = settings.automatic;
    element('modelHint').textContent = element('audioModel').value + ' · ' + element('minutesModel').value;
}

function onReplacement(task, selected, model) {
    const current = preferences()[task] || models[task][0];
    if (current === selected) localStorage.setItem('model:' + task, model);
    renderModels();
    element('replacement').textContent = t('Модель заменена') + ' · ' + selected + ' → ' + model;
}

function setupModels() {
    for (const [task, choices] of Object.entries(models)) {
        const select = element(task + 'Model');
        for (const model of choices) select.add(new Option(model, model));
        select.onchange = () => {
            localStorage.setItem('model:' + task, select.value);
            element('replacement').textContent = '';
            renderModels();
        };
    }
    element('automatic').onchange = event => localStorage.setItem('model:automatic', String(event.target.checked));
    window.addEventListener('storage', renderModels);
    renderModels();
}

async function render() {
    const saved = Boolean(localStorage.getItem('vault1'));
    const unlocked = Boolean((await session.get('apiKey')).apiKey);
    element('keyHint').textContent = unlocked ? t('Можно обрабатывать записи') : saved ? t('Нужен пароль') : t('Нужен ключ OpenAI');
    element('keyHint').classList.toggle('ready', unlocked);
    const password = saved || element('remember').checked;
    element('unlock').hidden = element('submit').hidden = unlocked;
    element('keyHelp').hidden = saved || unlocked;
    element('passwordLabel').textContent = saved ? t('Введи пароль расширения') : t('Придумай пароль для ключа');
    element('pass').autocomplete = saved ? 'current-password' : 'new-password';
    element('forget').hidden = !saved;
    element('lock').hidden = !unlocked;
    element('check').hidden = !unlocked;
    element('enter').hidden = element('save').hidden = saved;
    element('secret').disabled = saved;
    element('password').hidden = element('pass').disabled = !password;
    element('pass').required = password;
    element('submit').textContent = saved ? t('Разблокировать') : password ? t('Сохранить и подключить') : t('Подключить до закрытия Chrome');
    status.textContent = '';
    if (!unlocked) element('settings').open = true;
}

export async function setupAccess() {
    setupModels();
    element('remember').onchange = render;
    element('unlock').onsubmit = async event => {
        event.preventDefault();
        element('submit').disabled = true;
        try {
            const saved = Boolean(localStorage.getItem('vault1'));
            const password = element('pass').value;
            const key = saved ? await unseal(password) : element('secret').value.trim();
            if (!/^sk-[a-zA-Z0-9_-]{16,}$/.test(key)) throw Error(t('Вставь ключ целиком. Он начинается с sk-.'));
            if (!saved && element('remember').checked) {
                localStorage.setItem('vault1', await seal(key, password));
            }
            await session.set({ apiKey: key });
            element('unlock').reset();
            await render();
        } catch (error) {
            status.textContent = error.message;
        } finally {
            element('pass').value = '';
            element('submit').disabled = false;
        }
    };
    element('check').onclick = async () => {
        status.textContent = t('Проверяю…');
        try { status.textContent = await request('/check', ''); }
        catch (error) { status.textContent = error.message; }
    };
    element('lock').onclick = () => session.remove('apiKey');
    const dialog = element('forgetDialog');
    element('forget').onclick = () => {
        dialog.returnValue = '';
        dialog.showModal();
    };
    dialog.onclose = async () => {
        if (dialog.returnValue !== 'forget') return;
        localStorage.removeItem('vault1');
        await session.remove('apiKey');
        element('unlock').reset();
        await render();
    };
    session.onChanged.addListener(render);
    window.addEventListener('storage', render);
    await render();
}
