const DEFAULT_SETTINGS = {
  enabled: true,
  sensitivity: 6,
  dustDuration: 2.2,
  poseDuration: 3,
  dustDirection: 'right',
  autoMute: true,
  audioConfirm: true,
  triggerMode: 'snap',
  vanishAction: 'vanish',
  hotkey: 'Alt+Shift+S',
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(DEFAULT_SETTINGS, (existing) => {
    chrome.storage.local.set(existing);
  });
});

chrome.commands.onCommand.addListener((command) => {
  const msgType = command === 'toggle-loop' ? 'TOGGLE_LOOP' : command === 'toggle-snap' ? 'TOGGLE_SNAP' : null;
  if (!msgType) return;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0] && tabs[0].id) {
      chrome.tabs.sendMessage(tabs[0].id, { type: msgType }).catch(() => {});
    }
  });
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'STATE_UPDATE') return;
  const tabId = sender && sender.tab ? sender.tab.id : undefined;
  if (!tabId) return;

  if (msg.vanished) {
    chrome.action.setBadgeText({ text: 'DUST', tabId }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#9333ea', tabId }).catch(() => {});
  } else if (msg.looping) {
    chrome.action.setBadgeText({ text: 'LOOP', tabId }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#0ea5e9', tabId }).catch(() => {});
  } else if (msg.inCall) {
    chrome.action.setBadgeText({ text: 'ON', tabId }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#10b981', tabId }).catch(() => {});
  } else {
    chrome.action.setBadgeText({ text: '', tabId }).catch(() => {});
  }
});
