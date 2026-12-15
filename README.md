# Jitsi Minutes

A Chrome extension that records Jitsi meetings and drafts minutes in English or Russian. Guests join with a normal meeting link. Only the host needs the extension.

## First meeting

1. Open the extension and enter your own OpenAI API key. API usage is billed to your OpenAI project.
2. Join a room on meet.jit.si or meet.ffmuc.net. Ask everyone for permission to record and process the audio with OpenAI. Ask late arrivals too.
3. Start recording. Stop when the meeting ends and open the queue to process it.
4. Check names, decisions and tasks before sharing the minutes. Speaker names depend on the tracks and names Jitsi provides.
5. Copy the result or connect Google. Check the recipients before you send. A calendar invitation does not prove attendance.

Google access is optional. The extension reads your primary calendar to match the room and suggest guests. Gmail sends the minutes after you confirm. Google authorization for the store version is pending verification.

[Privacy policy](https://akunilovskii.github.io/jitsi-minutes/privacy.html) · [Project website](https://akunilovskii.github.io/jitsi-minutes/)

## Run from source

Open chrome://extensions, turn on Developer mode, click Load unpacked and select the extension folder. No build step is required. Reload any meeting tabs you already had open.

For Google integration in a local build, enable Gmail API and Google Calendar API in your own Google Cloud project. Configure the OAuth consent screen with the scopes in extension/manifest.json. Add your test account if the project is in Testing. Create a Chrome Extension OAuth client for the ID shown in chrome://extensions. Replace the placeholder client_id in the manifest and reload the extension. Keep API keys out of source control.

## Tests

Use Node.js 22.12 or later. Run the following from the repository root.

    node --test calendar.test.mjs gmail.test.mjs models.test.mjs

The optional browser test requires Chrome and playwright-core.

    npm install --no-save --no-package-lock playwright-core@1.66.0
    node --test prompt.test.cjs
