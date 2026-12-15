const openQueue = () => chrome.tabs.create({ url: 'queue.html' });
chrome.action.onClicked.addListener(openQueue);
chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.tab && message.ready) openQueue();
});
