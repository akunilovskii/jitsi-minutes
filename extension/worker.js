async function openQueue() {
    const url = chrome.runtime.getURL('queue.html');
    try {
        await chrome.windows.create({ url, type: 'popup', width: 1072, height: 820 });
    } catch {
        await chrome.tabs.create({ url });
    }
}
chrome.action.onClicked.addListener(openQueue);
chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.tab && message.ready) openQueue();
});
