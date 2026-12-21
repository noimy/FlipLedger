// Opens the panel next to the page when the FlipLedger button is clicked. That click is also what lets
// the panel see the title and link of a page that is not eBay or Amazon.
chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.runtime.sendMessage('clicked').catch(() => {});   // nobody listens yet if the panel was closed: it looks by itself when it opens
});
