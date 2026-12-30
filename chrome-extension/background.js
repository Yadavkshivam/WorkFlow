// Runs in the background, only while there is something to do.

// open() has to be called right here, in the click itself. Clicking the icon
// also gives the extension access to the page in front (activeTab), which
// Chrome's own "open the panel on click" setting would not.
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => console.error('Could not open the panel', error));
});
