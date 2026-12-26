import { t, language } from './language.js';
import { googleToken } from './google.js';

export function recipientsFrom(value) {
    const emails = [...new Set(value.split(',').map(email => email.trim().toLowerCase()))];
    for (const email of emails) {
        if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email) || email.length > 254) {
            throw Error(t('Проверь адреса получателей'));
        }
    }
    return emails;
}

function base64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
}

export function meetingSubject(date) {
    return t('Итоги встречи') + ' ' + new Date(date).toLocaleDateString(language());
}

export function draftAddress(value, date, mode = 'bcc') {
    const field = mode === 'cc' ? 'cc' : 'bcc';
    const addresses = recipientsFrom(value).map(encodeURIComponent).join(',');
    return 'mailto:?' + field + '=' + addresses + '&subject=' + encodeURIComponent(meetingSubject(date));
}

export function messageFor(emails, date, text, mode = 'bcc') {
    if (!text.trim()) throw Error(t('Письмо пустое'));
    const subject = meetingSubject(date);
    const message = [
        (mode === 'cc' ? 'Cc: ' : 'Bcc: ') + recipientsFrom(emails.join(',')).join(',\r\n '),
        'Subject: =?UTF-8?B?' + base64(subject) + '?=',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64', '',
        base64(text).match(/.{1,76}/g).join('\r\n')
    ].join('\r\n');
    return base64(message).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function sendGmail(emails, date, text, senderId, mode = 'bcc') {
    const raw = messageFor(emails, date, text, mode);
    const token = await googleToken(false, senderId);
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST', redirect: 'error', credentials: 'omit',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw })
    });
    if (response.status === 401) await chrome.identity.removeCachedAuthToken({ token });
    if (!response.ok) throw Error('Gmail HTTP ' + response.status);
    if (!(await response.json()).id) throw Error(t('Gmail не подтвердил отправку'));
}
