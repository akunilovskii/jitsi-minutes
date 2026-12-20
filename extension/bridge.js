// Only this isolated world assigns storage keys. No archive content goes back to Jitsi.
(() => {
    let session;
    let sequence = 0;
    let failed = false;
    let queue = Promise.resolve();
    const store = chrome.storage.local;
    const sendLanguage = language => window.postMessage({ channel: 'jitsi-minutes:language', language }, location.origin);
    store.get('settings:language').then(data => sendLanguage(data['settings:language']));
    store.onChanged.addListener(changes => {
        if (changes['settings:language']) sendLanguage(changes['settings:language'].newValue);
    });
    window.addEventListener('message', event => {
        if (event.source !== window || event.origin !== location.origin) return;
        const msg = event.data;
        if (msg?.channel === 'jitsi-minutes:ready') {
            store.get('settings:language').then(data => sendLanguage(data['settings:language']));
        }
        if (msg?.channel !== 'jitsi-probe:write') return;
        queue = queue.then(async () => {
            if (msg.type === 'start' && !session) {
                session = crypto.randomUUID();
                sequence = 0;
                failed = false;
                await store.set({ [session]: { date: Date.now(), complete: false, room: location.origin + location.pathname } });
            } else if (msg.type === 'participants' && session && Array.isArray(msg.roster)) {
                const meta = (await store.get(session))[session];
                const participants = new Map((meta.participants || []).map(p => [p.id, p]));
                for (const p of msg.roster) {
                    if (typeof p?.id !== 'string' || typeof p.name !== 'string') continue;
                    const email = typeof p.email === 'string' && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(p.email)
                        ? p.email : '';
                    participants.set(p.id, { id: p.id, name: p.name.slice(0, 120), email });
                }
                await store.set({ [session]: { ...meta, participants: [...participants.values()] } });
            } else if (msg.type === 'chunk' && session) {
                if (!(msg.blob instanceof Blob) || !msg.blob.size) throw Error();
                const reader = new FileReader();
                const data = await new Promise((resolve, reject) => {
                    reader.onload = () => resolve(reader.result.split(',')[1]);
                    reader.onerror = reject;
                    reader.readAsDataURL(msg.blob);
                });
                const { name, owner, offset, stream } = msg;
                if (!/^[a-f0-9-]{36}$/.test(stream)) throw Error();
                const key = session + ':audio:' + stream + ':' + String(sequence++).padStart(9, '0');
                await store.set({ [key]: { name, owner, offset, stream, seconds: msg.seconds, data } });
            } else if (msg.type === 'finish' && session) {
                const key = session;
                session = null;
                const meta = (await store.get(key))[key];
                await store.set({ [key]: { ...meta, complete: !failed && !msg.error && sequence > 0 } });
                window.postMessage({ channel: 'jitsi-probe:done', ok: !failed && !msg.error && sequence > 0 }, location.origin);
                await chrome.runtime.sendMessage({ ready: key });
            }
        }).catch(() => {
            failed = true;
            window.postMessage({ channel: 'jitsi-probe:error' }, location.origin);
        });
    });
})();
