(() => {
    if (location.pathname === '/' || location.pathname.startsWith('/static/') || document.querySelector('jitsi-probe')) return;

    const host = document.createElement('jitsi-probe');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
        <style>
            :host {
                all: initial; position: fixed; top: 0; left: 12px; z-index: 2147483647;
                display: block; width: max-content; max-width: calc(100vw - 8px);
                color: #1a1c1b; font: 13px/1.4 "Segoe UI", system-ui, sans-serif;
            }
            :host([docked]) { position: relative; inset: auto; flex: none; margin-right: 8px; z-index: 1 }
            * { box-sizing: border-box }
            section, .details {
                background: #fff; border: 1px solid #e5e4e1; border-radius: 12px;
                box-shadow: 0 3px 16px #17182024;
            }
            section { padding: 5px; max-height: 100dvh; overflow: auto }
            :host([docked]) section { overflow: visible; padding: 3px; box-shadow: none }
            .controls { display: flex; align-items: center; gap: 5px }
            button {
                display: inline-flex; justify-content: center; align-items: center; gap: 6px;
                padding: 6px 10px; min-height: 32px; border-radius: 8px; cursor: pointer;
                border: 0; font: inherit; font-weight: 600; background: #f5f5f4; color: #393b41;
            }
            button:hover { background: #eae9e7 }
            button:focus-visible { outline: 2px solid #a70a21; outline-offset: 1px }
            #check::before {
                content: ""; width: 18px; height: 16px; flex: none; --bar: linear-gradient(#ce142b 0 0);
                background: var(--bar) 0 50% / 2px 6px, var(--bar) 4px 50% / 2px 12px,
                    var(--bar) 8px 50% / 2px 16px, var(--bar) 12px 50% / 2px 10px,
                    var(--bar) 16px 50% / 2px 5px;
                background-repeat: no-repeat;
            }
            #record { background: #ce142b; color: white }
            #record:hover { background: #ae091f }
            #record::before { content: ""; flex: none; width: 9px; height: 9px; background: currentColor; border-radius: 50% }
            #record[aria-pressed=true]::before { border-radius: 2px }
            button:disabled { opacity: .58; cursor: default }
            #grip {
                padding: 0; flex: 0 0 18px; color: #98999f; background: none;
                touch-action: none; user-select: none; cursor: grab;
            }
            #grip::before { content: ""; width: 12px; height: 18px; background: radial-gradient(circle, currentColor 1.3px, transparent 1.6px) 0 0 / 6px 6px }
            #grip:hover { color: #393b41; background: #f5f5f4 }
            #grip:active { cursor: grabbing }
            .details { border: 0; box-shadow: none; max-width: min(360px, 92vw); overflow-wrap: anywhere }
            .details:has(small[hidden] + output:empty) { display: none }
            :host([docked]) .details { position: absolute; bottom: calc(100% + 8px); left: 0; width: 100%; padding: 0 5px 5px; box-shadow: 0 3px 16px #17182024 }
            :host([docked]):host-context(#new-toolbox:not(.visible)) { visibility: hidden }
            small, output { display: block; font-size: 12px; color: #52545c; padding: 6px 7px 2px }
            small[hidden], output:empty { display: none }
            section:has([aria-pressed=true]) small { color: #b91027; font-weight: 600 }
            output { max-height: 32vh; overflow: auto; font-variant-numeric: tabular-nums }
            output div { padding: 3px 0; border-top: 1px solid #eee }
            @media (max-width: 420px) {
                button { padding: 5px 6px; font-size: 12px }
                #check::before { display: none }
            }
        </style>
        <section aria-label="Jitsi Minutes">
            <div class="controls">
                <button id="grip" type="button"></button>
                <button id="check" type="button">Проверить звук</button>
                <button id="record" type="button" aria-pressed="false">Записать</button>
            </div>
            <div class="details">
                <small role="status" hidden></small>
                <output aria-live="off"></output>
            </div>
        </section>`;
    document.body.append(host);
    const grip = root.querySelector('#grip');
    const button = root.querySelector('#check');
    const output = root.querySelector('output');
    const meters = new Map();
    let context, timer;
    const record = root.querySelector('#record');
    const status = root.querySelector('small');
    const english = {
        "Сохраняю…": "Saving…",
        "Ошибка записи. Проверь очередь": "Recording failed. Check the queue",
        "Записать": "Record",
        "Сохранено в очереди обработки": "Saved to the processing queue",
        "Запись неполная или пустая": "Recording is incomplete or empty",
        "тихо": "quiet",
        " Гц · ": " Hz · ",
        " дБ": " dB",
        "Без имени": "Unnamed",
        "Вы": "You",
        "нет сигнала": "no signal",
        "владелец не подтверждён": "unconfirmed speaker",
        "выключен": "muted",
        "Жду аудиодорожки": "Waiting for audio tracks",
        "Данные Jitsi недоступны": "Jitsi data unavailable",
        "Проверить звук": "Check audio",
        "Закрыть проверку": "Close audio check",
        "Не удалось прочитать дорожки Jitsi": "Could not read Jitsi audio tracks",
        "Сначала войди в конференцию": "Join the meeting first",
        "Участники согласились на запись и обработку в OpenAI? Предупреди их сам, включая тех, кто присоединится позже.": "Has everyone agreed to recording and processing by OpenAI? Inform everyone, including anyone who joins later.",
        "Завершить запись": "Stop recording",
        "Идёт запись": "Recording",
        "Перетащи панель. Двойной щелчок вернёт её на место.": "Drag to move. Double-click to reset."
    };
    let useEnglish = false;
    const label = value => useEnglish ? english[value] : value;
    function updateGrip() {
        grip.title = label('Перетащи панель. Двойной щелчок вернёт её на место.');
        grip.setAttribute('aria-label', grip.title);
    }
    updateGrip();
    window.addEventListener('message', event => {
        if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'jitsi-minutes:language') return;
        useEnglish = event.data.language === 'en';
        updateGrip();
        for (const element of [button, record, status]) {
            const key = Object.keys(english).find(key => element.textContent === key || element.textContent === english[key]);
            if (key) element.textContent = label(key);
        }
    });
    window.postMessage({ channel: 'jitsi-minutes:ready' }, location.origin);
    const pending = new Set();
    let started = null;
    let conference;
    let lastRoster = '';
    let incomplete = false;
    const send = (type, fields = {}) => window.postMessage({ channel: 'jitsi-probe:write', type, ...fields }, location.origin);

    // Jitsi remounts the toolbar and hides it when the pointer is idle.
    const toolbarSelector = '#new-toolbox .toolbox-content-items';
    let position;
    let drag;
    let toolbar;
    const resize = new ResizeObserver(placePanel);
    resize.observe(host);

    function placePanel() {
        const current = document.querySelector(toolbarSelector);
        if (current !== toolbar) {
            if (toolbar) resize.unobserve(toolbar);
            toolbar = current;
            if (toolbar) resize.observe(toolbar);
        }
        const controlsWidth = toolbar ? Array.from(toolbar.children).reduce((sum, node) =>
            sum + (node === host || !node.offsetWidth ? 0 : node.offsetWidth + 12), 0) : 0;
        const available = toolbar?.closest('.toolbox-content')?.clientWidth || innerWidth;
        // Reserve room for the longer stop label so starting a recording never undocks the panel.
        const dock = !position && toolbar && (controlsWidth
            ? available >= controlsWidth + 440
            : host.parentNode === toolbar);
        if (dock) {
            host.setAttribute('docked', '');
            host.style.removeProperty('left');
            host.style.removeProperty('top');
            if (host.parentNode !== toolbar) toolbar.prepend(host);
        } else {
            host.removeAttribute('docked');
            if (host.parentNode !== document.body) document.body.append(host);
            host.style.left = Math.max(0, Math.min(position?.x ?? 12, innerWidth - host.offsetWidth)) + 'px';
            host.style.top = Math.max(0, Math.min(position?.y ?? 0, innerHeight - host.offsetHeight)) + 'px';
        }
    }

    grip.onpointerdown = event => {
        if (event.button !== 0 || !event.isPrimary) return;
        const rect = host.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
        grip.setPointerCapture(event.pointerId);
    };
    grip.onpointermove = event => {
        if (event.pointerId !== drag?.id) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 4) return;
        drag.moved = true;
        position = { x: drag.left + dx, y: drag.top + dy };
        placePanel();
        // Reparenting from the toolbox releases pointer capture.
        if (!grip.hasPointerCapture(event.pointerId)) grip.setPointerCapture(event.pointerId);
    };
    grip.onpointerup = grip.onpointercancel = () => { drag = null; };
    grip.ondblclick = () => { position = null; placePanel(); };
    grip.onkeydown = event => {
        const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const step = steps[event.key];
        if (!step && !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = host.getBoundingClientRect();
        position = step ? { x: rect.left + step[0] * 12, y: rect.top + step[1] * 12 } : null;
        placePanel();
        grip.focus({ preventScroll: true });
    };
    window.addEventListener('resize', placePanel);
    const layout = new MutationObserver(changes => {
        if (!host.isConnected || (toolbar && !toolbar.isConnected) ||
            changes.some(change => change.target === toolbar) ||
            (!toolbar && document.querySelector(toolbarSelector))) placePanel();
    });
    layout.observe(document.body, { childList: true, subtree: true });
    new MutationObserver(() => {
        status.hidden = !status.textContent;
        placePanel();
    }).observe(status, { childList: true });
    placePanel();

    function capture(track, name, owner, quiet) {
        const meter = meters.get(track);
        const now = performance.now();
        if (!quiet) meter.lastSound = now;
        if (meter.recorder) {
            // Each new recorder creates a self-contained WebM. A timeslice alone cannot be decoded.
            const elapsed = now - meter.since;
            if (elapsed < 30000 && !(elapsed >= 6000 && now - meter.lastSound > 650)) return;
            if (meter.recorder.state === 'recording') meter.recorder.stop();
        }
        meter.since = now;
        meter.lastSound = now;
        const recorder = new MediaRecorder(new MediaStream([track]), {
            mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 48000
        });
        const info = { name, owner, offset: Math.round(performance.now() - started), stream: crypto.randomUUID() };
        const recordingStart = performance.now();
        recorder.ondataavailable = event => {
            if (event.data.size) send('chunk', { ...info, seconds: (performance.now() - recordingStart) / 1000, blob: event.data });
        };
        recorder.onerror = fail;
        recorder.onstop = () => {
            pending.delete(recorder);
            if (started === null && !pending.size) send('finish', { error: incomplete });
        };
        recorder.start(2000);
        pending.add(recorder);
        meter.recorder = recorder;
    }

    function finish() {
        started = null;
        conference = null;
        button.disabled = false;
        record.disabled = true;
        status.textContent = label('Сохраняю…');
        for (const meter of meters.values()) {
            if (meter.recorder?.state === 'recording') meter.recorder.stop();
            meter.recorder = null;
        }
        if (!pending.size) send('finish', { error: incomplete });
    }

    function fail() {
        incomplete = true;
        if (started !== null) finish();
        status.textContent = label('Ошибка записи. Проверь очередь');
    }
    window.addEventListener('message', event => {
        if (event.source !== window || event.origin !== location.origin) return;
        if (event.data?.channel === 'jitsi-probe:error') fail();
        if (event.data?.channel === 'jitsi-probe:done' && started === null) {
            record.disabled = false;
            record.setAttribute('aria-pressed', 'false');
            record.textContent = label('Записать');
            status.textContent = event.data.ok ? label('Сохранено в очереди обработки') : label('Запись неполная или пустая');
        }
    });

    function release(track) {
        const meter = meters.get(track);
        if (meter.recorder?.state === 'recording') meter.recorder.stop();
        meter.source.disconnect();
        meter.analyser.disconnect();
        meters.delete(track);
    }

    function measure(track, owner) {
        if (meters.has(track) && meters.get(track).owner !== owner) release(track);
        if (!meters.has(track)) {
            const source = context.createMediaStreamSource(new MediaStream([track]));
            const analyser = context.createAnalyser();
            analyser.fftSize = 4096;
            analyser.smoothingTimeConstant = 0;
            source.connect(analyser);
            meters.set(track, { owner, source, analyser, bins: new Float32Array(analyser.frequencyBinCount) });
        }
        const { analyser, bins } = meters.get(track);
        analyser.getFloatFrequencyData(bins);
        const peak = Math.max(...bins);
        if (peak < -65) return label('тихо');
        const hz = Math.round(bins.indexOf(peak) * context.sampleRate / analyser.fftSize);
        return hz + label(' Гц · ') + Math.round(peak) + label(' дБ');
    }

    function refresh() {
        const state = window.APP?.store?.getState();
        if (started !== null && state?.['features/base/conference']?.conference !== conference) finish();
        const people = state?.['features/base/participants'];
        if (started !== null && people?.remote?.values) {
            const roster = Array.from(people.remote.values())
                .filter(p => !p.fakeParticipant && !p.isFakeParticipant && p.id)
                .map(p => ({ id: p.id, name: p.name || p.displayName || label('Без имени'), email: p.email || '' }));
            const snapshot = JSON.stringify(roster);
            if (snapshot !== lastRoster) {
                send('participants', { roster });
                lastRoster = snapshot;
            }
        }
        const tracks = state?.['features/base/tracks'];
        const active = new Set();
        const rows = [];
        if (people && Array.isArray(tracks)) {
            for (const entry of tracks) {
                if (entry.mediaType !== 'audio') continue;
                const jitsi = entry.jitsiTrack;
                const owner = entry.participantId;
                const person = entry.local ? people.local : people.remote?.get?.(owner);
                const name = person?.name || person?.displayName || (entry.local ? label('Вы') : label('Без имени'));
                const track = jitsi?.getTrack?.() ?? jitsi?.getOriginalStream?.()?.getAudioTracks()[0];
                let value = label('нет сигнала');
                if (!owner || !person || (!entry.local && jitsi?.getParticipantId?.() !== owner)) {
                    value = label('владелец не подтверждён');
                } else if (entry.muted || jitsi?.isMuted?.() || track?.enabled === false) {
                    value = label('выключен');
                } else if (track?.readyState === 'live') {
                    value = measure(track, owner);
                    if (started !== null) capture(track, name, owner, value === label('тихо'));
                    active.add(track);
                }
                const row = document.createElement('div');
                row.textContent = name + ' [' + owner + '] · ' + value;
                rows.push(row);
            }
        }
        for (const track of meters.keys()) if (!active.has(track)) release(track);
        if (rows.length) output.replaceChildren(...rows);
        else output.textContent = tracks ? label('Жду аудиодорожки') : label('Данные Jitsi недоступны');
    }

    function stop() {
        if (started !== null) finish();
        clearInterval(timer);
        for (const track of meters.keys()) release(track);
        context?.close();
        context = null;
        output.replaceChildren();
        button.textContent = label('Проверить звук');
    }

    function start() {
        context = new AudioContext();
        context.resume();
        button.textContent = label('Закрыть проверку');
        timer = setInterval(() => {
            try { refresh(); }
            catch {
                if (started !== null) fail();
                stop();
                output.textContent = label('Не удалось прочитать дорожки Jitsi');
            }
        }, 250);
    }
    button.onclick = () => context ? stop() : start();
    record.onclick = event => {
        if (!event.isTrusted) return;
        if (started !== null) return finish();
        conference = window.APP?.store?.getState()?.['features/base/conference']?.conference;
        if (!conference) {
            status.textContent = label('Сначала войди в конференцию');
            return;
        }
        if (!confirm(label('Участники согласились на запись и обработку в OpenAI? Предупреди их сам, включая тех, кто присоединится позже.'))) return;
        if (!context) start();
        incomplete = false;
        started = performance.now();
        lastRoster = '';
        send('start');
        button.disabled = true;
        record.setAttribute('aria-pressed', 'true');
        record.textContent = label('Завершить запись');
        status.textContent = label('Идёт запись');
        try { refresh(); } catch { fail(); }
    };
    window.addEventListener('beforeunload', event => {
        if (started !== null || record.disabled) {
            event.preventDefault();
            event.returnValue = true;
        }
    });
    window.addEventListener('pagehide', stop);
})();
