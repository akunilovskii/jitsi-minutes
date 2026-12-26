export function requestInvitationAccess() {
    return chrome.permissions.request({ permissions: ['scripting'], origins: ['https://calendar.google.com/*'] });
}

function readInvitation(eventId, email) {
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
                return id === eventId && [email, email.replace(/@gmail\.com$/, '@m')].includes(calendar);
            } catch { return false; }
        }
        function inspect() {
            const account = [...document.querySelectorAll('a[aria-label][href*="accounts.google.com"]')]
                .some(node => node.ariaLabel?.toLowerCase().includes('(' + email + ')'));
            if (!account) return;
            const dialogs = [...document.querySelectorAll('[role="dialog"]')];
            if (stage === 'event') {
                const event = [...document.querySelectorAll('[role="button"][data-eventid]')].find(matches);
                if (!event || dialogs.length) return;
                stage = 'share';
                event.click();
            } else if (stage === 'share') {
                const button = dialogs.flatMap(dialog => [...dialog.querySelectorAll('button')]).find(node => {
                    const parent = node.closest('[data-eventid]');
                    return parent && matches(parent) && /^(Invite via link|Отправить ссылку|Пригласить по ссылке|Пригласить по ссылке на мероприятие)$/i.test(node.innerText.trim());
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
        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
        inspect();
    });
}

function waitForCalendar(tabId) {
    return new Promise((resolve, reject) => {
        function done(ready) {
            chrome.tabs.onUpdated.removeListener(updated);
            chrome.tabs.onRemoved.removeListener(removed);
            clearTimeout(timer);
            if (ready) resolve();
            else reject(Error('Calendar unavailable'));
        }
        function updated(id, change, tab) {
            if (id === tabId && change.status === 'complete' && tab.url?.startsWith('https://calendar.google.com/')) done(true);
        }
        function removed(id) {
            if (id === tabId) done(false);
        }
        const timer = setTimeout(() => done(false), 20000);
        chrome.tabs.onUpdated.addListener(updated);
        chrome.tabs.onRemoved.addListener(removed);
        chrome.tabs.get(tabId).then(tab => updated(tabId, tab, tab), () => done(false));
    });
}

export async function getInvitation(meeting, email) {
    const day = meeting.start.slice(0, 10).split('-').map(Number).join('/');
    const url = 'https://calendar.google.com/calendar/r/day/' + day + '?authuser=' + encodeURIComponent(email);
    const browser = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    const tab = await chrome.tabs.create({ windowId: browser.id, url, active: false });
    try {
        await waitForCalendar(tab.id);
        const [frame] = await chrome.scripting.executeScript({
            target: { tabId: tab.id }, func: readInvitation, args: [meeting.eventId, email.toLowerCase()]
        });
        return frame.result;
    } finally {
        const current = await chrome.tabs.get(tab.id).catch(() => null);
        if (current && !current.active && current.url?.startsWith('https://calendar.google.com/')) {
            await chrome.tabs.remove(tab.id).catch(() => {});
        }
    }
}
