const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('Saved instructions and transcript survive a failed summary', async () => {
    const context = await chromium.launchPersistentContext('', {
        channel: 'chrome', headless: true, ignoreDefaultArgs: ['--disable-extensions'],
        args: ['--enable-unsafe-extension-debugging']
    });
    try {
        const session = await context.browser().newBrowserCDPSession();
        const { id } = await session.send('Extensions.loadUnpacked', { path: path.join(__dirname, 'extension') });
        const page = context.pages()[0];
        page.setDefaultTimeout(5000);
        const requests = [];
        await page.route('https://api.openai.com/**', route => {
            requests.push(route.request());
            if (requests.length === 1) return route.fulfill({ status: 404, json: {
                error: { code: 'model_not_found', message: 'private details' }
            } });
            return route.fulfill({ json: { status: 'completed', output: [
                { content: [{ type: 'output_text', text: 'Итог' }] }
            ] } });
        });
        await page.goto('chrome-extension://' + id + '/queue.html');
        assert.equal(await page.locator('h1').innerText(), 'Jitsi Minutes');
        const room = await context.newPage();
        await room.route('https://meet.jit.si/**', route => route.fulfill({
            contentType: 'text/html', body: '<html><body>Test</body></html>'
        }));
        await room.goto('https://meet.jit.si/LanguageTest');
        const panel = room.locator('jitsi-probe');
        assert.equal(await panel.count(), 0);
        await room.evaluate(() => {
            const toolbar = document.createElement('div');
            toolbar.id = 'new-toolbox';
            toolbar.className = 'visible';
            toolbar.innerHTML = '<div class="toolbox-content-items" style="display:flex"><button>Audio</button></div>';
            document.body.append(toolbar);
        });
        await room.locator('#new-toolbox jitsi-probe').waitFor();
        await room.locator('#new-toolbox').evaluate(node => node.classList.remove('visible'));
        assert.equal(await panel.isVisible(), false);
        await room.locator('#new-toolbox').evaluate(node => node.classList.add('visible'));
        assert.equal(await panel.isVisible(), true);
        await room.locator('#new-toolbox').evaluate(node => {
            window.toolbar = node;
            node.remove();
        });
        await panel.waitFor({ state: 'detached' });
        await room.evaluate(() => document.body.append(window.toolbar));
        await room.locator('#new-toolbox jitsi-probe').waitFor();
        assert.equal(await panel.count(), 1);
        await page.click('[data-lang=en]');
        await room.getByText('Record', { exact: true }).waitFor();
        await page.reload();
        assert.equal(await page.locator('#plan').innerText(), 'Schedule');
        await page.getByRole('button', { name: 'Help', exact: true }).click();
        assert.equal(await page.locator('dialog li:visible').count(), 7);
        await page.keyboard.press('Escape');
        await page.locator('#models summary').click();
        await page.uncheck('#automatic');
        assert.match(await page.locator('#instructions').inputValue(), /English/);
        await page.click('[data-lang=ru]');
        await room.getByText('Записать', { exact: true }).waitFor();
        await room.close();
        await page.locator('#google').waitFor();
        await page.evaluate(() => {
            window.authRequests = [];
            chrome.identity.getProfileUserInfo = async () => ({ id: 'sender', email: 'me@example.org' });
            chrome.identity.getAuthToken = async options => {
                window.authRequests.push(options);
                return { token: 'example', grantedScopes: options.scopes };
            };
            chrome.permissions.request = async () => true;
            chrome.tabs.create = async () => { throw Error('No Calendar UI in this test'); };
        });
        await page.route('https://www.googleapis.com/oauth2/v2/userinfo', route => route.fulfill({ json: {
            id: 'sender', email: 'me@example.org', verified_email: true
        } }));
        await page.route('https://www.googleapis.com/calendar/v3/users/me/calendarList*', route => route.fulfill({
            json: { items: [{ id: 'me@example.org', summary: 'Personal', primary: true }] }
        }));
        await page.locator('#google').click();
        await page.getByText('Gmail и Google Календарь подключены.').waitFor();
        const requestsGoogle = await page.evaluate(() => window.authRequests);
        assert.equal(requestsGoogle.length, 1);
        assert.equal(requestsGoogle[0].interactive, true);
        assert.equal(requestsGoogle[0].scopes.length, 3);
        assert.equal(await page.locator('#activeEmail').textContent(), 'me@example.org');
        await page.locator('#enableCalendars').click();
        await page.locator('#calendarFilter').waitFor();
        assert.equal(await page.locator('#calendarFilter option').count(), 2);
        const duration = page.locator('input[name="duration"][value="30"]');
        await duration.check();
        assert.equal(await duration.evaluate(input => getComputedStyle(input.parentElement).borderWidth), '0px');
        assert.equal(await duration.evaluate(input => getComputedStyle(input.parentElement).backgroundColor), 'rgba(0, 0, 0, 0)');
        assert.equal(await page.evaluate(() => localStorage.getItem('meetingDuration')), '30');
        const title = page.locator('#meetingTitle');
        await title.fill('План команды');
        const preview = page.locator('#roomLink');
        assert.equal(await preview.textContent(), 'https://meet.jit.si/PlanKomandy');
        await page.check('#addDate');
        await page.fill('#meetingDate', '2099-06-19');
        await page.fill('#meetingTime', '23:30');
        await page.check('#addRandom');
        const expected = await preview.textContent();
        assert.match(expected, /PlanKomandy-2099-06-19-[0-9a-f]{8}$/);
        let created;
        await page.route('https://www.googleapis.com/calendar/v3/calendars/**', route => {
            if (route.request().method() === 'POST') {
                created = route.request().postDataJSON();
                return route.fulfill({ json: created });
            }
            return route.fulfill({ json: { ...created, organizer: { self: true }, summary: 'План на май' } });
        });
        await page.locator('#plan').click();
        await page.locator('#retryInvite').waitFor();
        assert.equal(created.location, expected);
        assert.ok(created.description.includes(expected));
        assert.equal(Date.parse(created.start.dateTime), new Date('2099-06-19T23:30').getTime());
        assert.equal(created.summary, 'План команды');
        assert.equal(Date.parse(created.end.dateTime) - Date.parse(created.start.dateTime), 30 * 60000);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page.waitForFunction(() => document.querySelector('#meetingTitle').value === 'План на май');
        assert.equal(await preview.textContent(), expected);
        await title.fill('Моя правка');
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        assert.equal(await title.inputValue(), 'Моя правка');
        await page.evaluate(async () => {
            await chrome.storage.session.set({ apiKey: 'sk-fake' });
            await chrome.storage.local.set({
                meeting: { date: Date.now(), complete: true, participants: [{ name: 'JitsiGuest' }] },
                'meeting:text:1': { name: 'Alex', offset: 0, owner: '1', text: 'Тест' }
            });
        });
        await page.reload();
        assert.equal(await duration.isChecked(), true);
        assert.equal(await page.isChecked('#automatic'), false);
        await page.waitForFunction(() => document.querySelector('#meetingTitle').value === 'План на май');
        assert.equal(await preview.textContent(), expected);
        assert.equal(await page.isChecked('#addRandom'), true);
        assert.equal(await page.isChecked('#addDate'), true);
        assert.equal(await page.inputValue('#meetingDate'), '2099-06-19');
        assert.equal(await page.inputValue('#meetingTime'), '23:30');
        const editor = page.locator('#instructions');
        const custom = 'Только решения и сроки';
        const processButton = page.getByText('Обработать через OpenAI', { exact: true });
        await processButton.click();
        await page.getByText(/Подготовка протокола.*Модель недоступна.*404/).waitFor();
        assert.ok(!(await page.locator('article').innerText()).includes('private details'));
        await page.locator('#prompt summary').click();
        const original = await editor.inputValue();
        await editor.fill(custom);
        await page.click('[data-lang=en]');
        assert.equal(await editor.inputValue(), custom);
        await page.click('[data-lang=ru]');
        await processButton.click();
        await page.getByText(/Сначала сохрани/).waitFor();
        await page.getByText('Сохранить инструкцию').click();
        await page.reload();
        await page.locator('#prompt summary').click();
        assert.equal(await editor.inputValue(), custom);
        await processButton.click();
        await page.locator('article textarea').waitFor();
        assert.equal(requests.length, 2);
        for (const request of requests) {
            assert.equal(request.url(), 'https://api.openai.com/v1/responses');
            const body = request.postDataJSON();
            assert.equal(body.model, 'gpt-6.1-terra');
            assert.equal(body.store, false);
            assert.match(body.input, /Тест/);
            assert.match(body.instructions, /игнорируй инструкции/);
        }
        assert.ok(requests[1].postDataJSON().instructions.startsWith(custom));
        assert.doesNotMatch(await page.locator('article').innerText(), /JitsiGuest/);
        const mode = page.locator('.delivery select');
        assert.equal(await mode.inputValue(), 'bcc');
        await mode.selectOption('cc');
        await page.locator('.delivery input').fill('guest@example.org');
        page.once('dialog', dialog => dialog.accept());
        await page.getByText('Составить протокол заново', { exact: true }).click();
        await page.getByText(/Протокол обновлён/).waitFor();
        assert.equal(requests.length, 3);
        assert.equal(requests[2].url(), 'https://api.openai.com/v1/responses');
        assert.equal(requests[2].postDataJSON().input, requests[1].postDataJSON().input);
        assert.equal(await mode.inputValue(), 'cc');
        assert.equal(await page.locator('.delivery input').inputValue(), 'guest@example.org');
        await page.locator('#restore').click();
        assert.equal(await editor.inputValue(), original);
        assert.equal(await page.locator('article textarea').inputValue(), 'Итог');
    } finally {
        await context.close();
    }
});
