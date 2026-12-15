import { t } from './language.js';
export async function googleAccount() {
    const { id, email } = await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' });
    if (!id || !email) throw Error(t('Войди в аккаунт Google в этом профиле Chrome.'));
    return { id, email };
}

export async function googleToken(interactive = false) {
    const { scopes } = chrome.runtime.getManifest().oauth2;
    const { id } = await googleAccount();
    const { token, grantedScopes } = await chrome.identity.getAuthToken({
        account: { id }, interactive, scopes
    });
    if (!token || (grantedScopes && !scopes.every(scope => grantedScopes.includes(scope)))) {
        throw Error(t('Нет разрешения на отправку Gmail или чтение календаря. Подключи Google повторно.'));
    }
    return token;
}
