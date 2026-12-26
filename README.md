# Jitsi Minutes

A Chrome extension that records Jitsi meetings and drafts minutes in English or Russian. Guests join with a normal meeting link. Only the host needs the extension.

[Install Jitsi Minutes from the Chrome Web Store](https://chromewebstore.google.com/detail/jitsi-minutes/bheibjhmgmlhalbjhkampgnlbkkhdlgb)

## First meeting

1. Open the extension and enter your own OpenAI API key. API usage is billed to your OpenAI project.
2. Join a room on meet.jit.si or meet.ffmuc.net. Ask everyone for permission to record and process the audio with OpenAI. Ask late arrivals too.
3. Start recording. Stop when the meeting ends and open the queue to process it.
4. Check names, decisions and tasks before sharing the minutes. To generate a new draft from the saved transcript, update your instructions and choose **Regenerate minutes**. This incurs a new text processing charge. Removing the meeting from the queue deletes its transcript. Speaker names depend on the tracks and names Jitsi provides.
5. Copy the result or connect Google. Select guests from Calendar or enter their email addresses. Bcc hides the addresses by default. Cc shows the addresses to all recipients. A calendar invitation does not prove attendance.

Google access is optional. Open **Google Calendar and Gmail** to check the sender address and switch accounts. Chrome may select the same account again. In that case, sign in to another Google account from the settings panel and return to connect it. The extension searches your primary calendar by default. Choose **Connect all calendars** to include shared calendars or select a specific calendar. Gmail sends the minutes after you confirm. Google authorization for the store version is pending verification.

Schedule creates a 15, 30, 60 or 90 minute event in the connected account's primary calendar. The first use requests calendar.events.owned separately from read access and asks for optional scripting access on calendar.google.com. Google only offers Invite via link for eligible personal calendars. An inactive Calendar tab retrieves the invitation by event ID in English or Russian. If the Calendar interface changes or the link is unavailable, Get invitation link retries without creating another event. The last three distinct titles are stored per account.

The planner keeps the last Jitsi link, including its date and random suffix. To generate a new suffix, turn the option off and on again. Each recording shows its own room. The extension saves the matched calendar and event IDs for each account so later lookups follow changes to the event. Use **Choose event** to link a recording to a timed event within 24 hours of the recording, including an invitation from someone else.

[Privacy policy](https://akunilovskii.github.io/jitsi-minutes/privacy.html) · [Project website](https://akunilovskii.github.io/jitsi-minutes/)

## Models and instructions

Version 0.9.4 uses GPT-6.1 Terra for meeting recaps by default. You can also choose Luna, Sol, Astra or an older model. Speech recognition has its own setting. Automatic switching tries a compatible replacement only when OpenAI returns HTTP 404 with model_not_found. The extension saves the first working choice. Prices can differ.

A friendly conversation gets a short note. For work meetings, the recap lists decisions and tasks with names and dates only when people mention them. You can edit the instructions and save them in Chrome. To follow the interface language again, restore the default instructions and save.

## Run from source

Open chrome://extensions, turn on Developer mode, click Load unpacked and select the extension folder. No build step is required. Reload any meeting tabs you already had open.

For Google integration in a local build, enable Gmail API and Google Calendar API in your own Google Cloud project. Configure the OAuth consent screen with the scopes in extension/manifest.json. Add your test account if the project is in Testing. Create a Chrome Extension OAuth client for the ID shown in chrome://extensions. Replace the placeholder client_id in the manifest and reload the extension. Keep API keys out of source control.

## Weekly Chrome Web Store releases

The Chrome Web Store workflow runs on Saturdays at 09:00 in America/New_York. It tests the main branch and compares the tracked extension files with the last cws-submitted tag. Changes to documentation, tests or automation alone do not trigger a submission. A manual workflow run checks access and packaging by default. Enter the exact candidate version in submit_version to submit a changed build immediately with the same store checks.

The workflow uses a higher manifest version if one is set. Otherwise it increments the last component of the previous submission's version in the ZIP. GitHub Actions supplies the store OAuth client ID from JITSI_OAUTH_CLIENT_ID. Keep the placeholder in Git. A short-lived Google access token comes from Workload Identity Federation for this workflow on main.

If a previous release is still in review or staged, the next scheduled run checks again. Google publishes approved submissions automatically. Each successful submission creates a cws-submitted/VERSION tag on the source commit. If a manual release or a failed tag write leaves the store ahead of the tags, verify the submitted source and tag that commit before resuming uploads.

The project website is served by GitHub Pages from the main branch. Keep the verification meta tag in the page head.

## Tests

Use Node.js 22.12 or later. Run the following from the repository root.

    node --test calendar.test.mjs google.test.mjs gmail.test.mjs models.test.mjs
    python -B -m unittest discover -s .github/scripts -p 'test_*.py'

The optional browser test requires Chrome and playwright-core.

    npm install --no-save --no-package-lock playwright-core@1.66.0
    node --test prompt.test.cjs
