import { t } from './language.js';

const accountsKey = 'googleAccounts';
let verified;
let active;
let legacyProfile;
let allCalendars = false;
export const canListCalendars = () => allCalendars;
export const activeAccount = () => active;
export const knownAccounts = () => JSON.parse(globalThis.localStorage?.getItem(accountsKey) || '[]');

export async function profileAccount() {
    const { id, email } = await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' });
    return id && email ? { id, email } : null;
}

export async function googleAccount() {
    const account = active || knownAccounts()[0] || await profileAccount();
    if (!account) throw Error(t('Войди в аккаунт Google в этом профиле Chrome.'));
    return account;
}

async function identify(token) {
    // The selected Google account can differ from the Chrome profile.
    if (verified?.token === token) return verified.account;
    const response = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: 'Bearer ' + token }, redirect: 'error', credentials: 'omit',
        cache: 'no-store', signal: AbortSignal.timeout(15000)
    });
    if (response.status === 401) await chrome.identity.removeCachedAuthToken({ token });
    if (!response.ok) throw Error(t('Не удалось проверить аккаунт Google.') + ' HTTP ' + response.status);
    const { id, email, verified_email } = await response.json();
    if (!id || !email || !verified_email) throw Error(t('Не удалось проверить аккаунт Google.'));
    const account = { id, email };
    verified = { token, account };
    return account;
}

async function authorize(interactive, id, expanded = false, profile = null) {
    const requested = chrome.runtime.getManifest().oauth2.scopes;
    const scopes = expanded ? requested : [
        'https://www.googleapis.com/auth/gmail.send',
        'https://www.googleapis.com/auth/calendar.events.owned.readonly'
    ];
    if (!expanded && !profile) scopes.push('https://www.googleapis.com/auth/userinfo.email');
    const options = { interactive, scopes };
    if (id) options.account = { id };
    const { token, grantedScopes } = await chrome.identity.getAuthToken(options);
    if (!token || (grantedScopes && !scopes.every(scope => grantedScopes.includes(scope)))) {
        throw Error(t('Нет разрешения на отправку Gmail или чтение календаря. Подключи Google повторно.'));
    }
    const account = profile || await identify(token);
    if (id && account.id !== id) throw Error(t('Google вернул другой аккаунт. Подключись заново.'));
    return { token, account };
}

export async function calendarWriteToken(accountId) {
    if (!accountId || active?.id !== accountId) throw Error(t('Сначала подключи Google в настройках.'));
    const scopes = ['https://www.googleapis.com/auth/calendar.events.owned',
        'https://www.googleapis.com/auth/userinfo.email'];
    const { token, grantedScopes } = await chrome.identity.getAuthToken({
        account: { id: accountId }, interactive: true, scopes
    });
    if (!token || (grantedScopes && !scopes.every(scope => grantedScopes.includes(scope)))) {
        throw Error(t('Разреши создание встреч в Google Календаре.'));
    }
    if ((await identify(token)).id !== accountId || active?.id !== accountId) {
        throw Error(t('Google вернул другой аккаунт. Подключись заново.'));
    }
    return token;
}

export async function connectGoogle(interactive, id, expanded = false) {
    if (interactive && !id) {
        // Reset Chrome's remembered account choice only on explicit reconnect.
        await chrome.identity.clearAllCachedAuthTokens();
        verified = undefined;
    }
    // Preserve the existing 0.9.3 grant until the profile owner opts into new scopes.
    const previous = knownAccounts().find(item => item.id === id);
    const useAll = expanded || Boolean(id && localStorage.getItem('allCalendars:' + id));
    const keepGrant = !previous || localStorage.getItem('legacyProfile:' + id);
    const profile = !interactive && !useAll && keepGrant ? await profileAccount() : null;
    const legacy = profile && profile.id === id ? profile : null;
    const { account } = await authorize(interactive, id, useAll, legacy);
    const others = knownAccounts().filter(item => item.id !== account.id);
    localStorage.setItem(accountsKey, JSON.stringify([account, ...others]));
    if (useAll) localStorage.setItem('allCalendars:' + account.id, 'on');
    if (legacy) localStorage.setItem('legacyProfile:' + account.id, 'on');
    else localStorage.removeItem('legacyProfile:' + account.id);
    legacyProfile = legacy;
    allCalendars = useAll;
    active = account;
    return account;
}

export async function checkGoogleAccess(id) {
    try {
        await authorize(false, id, Boolean(localStorage.getItem('allCalendars:' + id)));
        return true;
    } catch {
        return false;
    }
}

export async function googleToken(interactive = false, expectedId) {
    const { id } = await googleAccount();
    if (expectedId && id !== expectedId) throw Error(t('Аккаунт изменился. Проверь получателей.'));
    const { token } = await authorize(interactive, id, allCalendars, legacyProfile);
    return token;
}
