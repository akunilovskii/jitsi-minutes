export function requestInvitationAccess() {
    return chrome.permissions.request({ permissions: ['scripting'], origins: ['https://calendar.google.com/*'] });
}

function readInvitation(eventId, email, occurrenceId) {
    // This function runs in an isolated world in the temporary Calendar tab.
    return new Promise(resolve => {
        let stage = 'event';
        const observer = new MutationObserver(inspect);
        const timer = setTimeout(() => finish(null), 15000);
        function finish(value) {
            clearTimeout(timer);
            observer.disconnect();
            resolve(value);
        }
        function matches(node) {
            try {
                const [id, calendar] = atob(node.dataset.eventid.replace(/-/g, '+').replace(/_/g, '/')).split(' ');
                return (id === eventId || id === occurrenceId) && [email, email.replace(/@gmail\.com$/, '@m')].includes(calendar);
            } catch { return false; }
        }
        function ready(node) {
            return !node.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]') &&
                node.getClientRects().length > 0;
        }
        function inspect() {
            const account = [...document.querySelectorAll('a[aria-label][href*="accounts.google.com"]')]
                .some(node => node.ariaLabel?.toLowerCase().includes('(' + email + ')'));
            if (!account) return;
            const dialogs = [...document.querySelectorAll('[role="dialog"]')];
            if (stage === 'event') {
                const event = [...document.querySelectorAll('[role="button"][data-eventid]')].find(node => matches(node) && ready(node));
                if (!event || dialogs.length) return;
                stage = 'share';
                event.click();
            } else if (stage === 'share') {
                const button = dialogs.flatMap(dialog => [...dialog.querySelectorAll('button')]).find(node => {
                    const parent = node.closest('[data-eventid]');
                    return parent && matches(parent) && ready(node) && /^(Invite via link|Отправить ссылку|Пригласить по ссылке|Пригласить по ссылке на мероприятие)$/i.test(node.innerText.trim());
                });
                if (!button) return;
                stage = 'link';
                button.click();
            } else {
                const dialog = dialogs.at(-1);
                if (dialogs.length < 2 || dialog.querySelector('[data-eventid]')) return;
                const link = dialog.querySelector('a[href^="https://calendar.app.google/"]');
                if (link && /^https:\/\/calendar\.app\.google\/[a-zA-Z0-9_-]+$/.test(link.href)) finish(link.href);
            }
        }
        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
        inspect();
    });
}

function waitForCalendar(tabId) {
    return new Promise((resolve, reject) => {
        function done(ready, error) {
            chrome.tabs.onUpdated.removeListener(updated);
            chrome.tabs.onRemoved.removeListener(removed);
            clearTimeout(timer);
            if (error) reject(error);
            else resolve(ready);
        }
        function updated(id, change, tab) {
            if (id === tabId && change.status === 'complete' && tab.url?.startsWith('https://calendar.google.com/')) done(true);
        }
        function removed(id) {
            if (id === tabId) done(false, Error('Calendar tab closed'));
        }
        const timer = setTimeout(() => done(false), 20000);
        chrome.tabs.onUpdated.addListener(updated);
        chrome.tabs.onRemoved.addListener(removed);
        chrome.tabs.get(tabId).then(tab => updated(tabId, tab, tab), error => done(false, error));
    });
}

export async function getInvitation(meeting, email, onRetry) {
    // Calendar may render a cached day before the newly inserted event is visible.
    // Only retry the read in a fresh tab, never the event insertion.
    const link = await readCalendarTab(meeting, email);
    if (link) return link;
    onRetry?.();
    return readCalendarTab(meeting, email);
}

async function readCalendarTab(meeting, email) {
    const day = meeting.start.slice(0, 10).split('-').map(Number).join('/');
    const url = 'https://calendar.google.com/calendar/r/day/' + day + '?authuser=' + encodeURIComponent(email);
    const browser = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    const tab = await chrome.tabs.create({ windowId: browser.id, url, active: false });
    try {
        if (!await waitForCalendar(tab.id)) return null;
        // Calendar identifies a recurring instance by its original UTC start.
        const stamp = new Date(meeting.start).toISOString().replace(/[-:]/g, '').replace('.000Z', 'Z');
        const [frame] = await chrome.scripting.executeScript({
            target: { tabId: tab.id }, func: readInvitation, args: [meeting.eventId, email.toLowerCase(), meeting.eventId + '_' + stamp]
        });
        return frame?.result;
    } catch (error) {
        // Calendar can redirect after Chrome reports the initial document as complete.
        if (/frame .*removed|execution context was destroyed|frame was detached|no frame with id/i.test(error.message)) {
            return null;
        }
        throw error;
    } finally {
        const current = await chrome.tabs.get(tab.id).catch(() => null);
        if (current && !current.active && current.url?.startsWith('https://calendar.google.com/')) {
            await chrome.tabs.remove(tab.id).catch(() => {});
        }
    }
}
