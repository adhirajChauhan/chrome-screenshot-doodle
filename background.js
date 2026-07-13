async function captureAndDoodle(tab) {
  if (!tab || !tab.id || !tab.url || !/^https?:/.test(tab.url)) return;

  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (err) {
    console.warn("Screenshot Doodle: capture failed", err);
    return;
  }

  try {
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ["content/overlay.css"]
    });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content/overlay.js"]
    });
  } catch (err) {
    console.warn("Screenshot Doodle: injection failed", err);
    return;
  }

  chrome.tabs.sendMessage(tab.id, { type: "SD_SHOW_OVERLAY", dataUrl });
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "capture-and-doodle") captureAndDoodle(tab);
});

chrome.action.onClicked.addListener((tab) => {
  captureAndDoodle(tab);
});
