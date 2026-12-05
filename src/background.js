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

// Validate user's OpenAI API key from popup/HUD settings
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'VALIDATE_OPENAI_KEY') return;
  const key = (msg.apiKey || '').trim();
  if (!key) {
    sendResponse({ ok: false, error: 'API key is empty.' });
    return;
  }
  fetch('https://api.openai.com/v1/models', {
    headers: { Authorization: `Bearer ${key}` },
  })
    .then(async (res) => {
      if (res.ok) {
        sendResponse({ ok: true });
      } else {
        const body = await res.json().catch(() => ({}));
        sendResponse({ ok: false, error: (body.error && body.error.message) || `HTTP ${res.status}` });
      }
    })
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true;
});

// Ultra-fast streaming ChatGPT answers over Extension Port (keeps API key isolated from page scripts)
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'AI_COPILOT_STREAM') return;
  let activeController = null;

  port.onDisconnect.addListener(() => {
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
      activeController = null;
    }
  });

  port.onMessage.addListener(async (msg) => {
    if (!msg || msg.type !== 'ASK' || !msg.question) return;
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
    }
    activeController = new AbortController();

    const { openaiApiKey, copilotRole } = await chrome.storage.local.get({
      openaiApiKey: '',
      copilotRole: '',
    });

    const key = (openaiApiKey || '').trim();
    if (!key) {
      port.postMessage({ type: 'ERROR', error: 'No OpenAI API key set. Add your key in Settings (⚙).' });
      return;
    }

    const sysPrompt =
      'You are a private real-time meeting copilot. The user is in a live video call and was just asked a question. ' +
      'Give a crisp, accurate, ready-to-speak answer in 2-4 short sentences or bullet points. No fluff or meta-commentary.' +
      (copilotRole ? ` User context/role: ${copilotRole}` : '');

    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        signal: activeController.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          stream: true,
          temperature: 0.3,
          max_tokens: 180,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: msg.question },
          ],
        }),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const errMsg = (errBody.error && errBody.error.message) || `OpenAI HTTP ${res.status}`;
        port.postMessage({ type: 'ERROR', error: errMsg });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const data = trimmed.slice(5).trim();
          if (data === '[DONE]') {
            port.postMessage({ type: 'DONE' });
            return;
          }
          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices && parsed.choices[0] && parsed.choices[0].delta && parsed.choices[0].delta.content;
            if (delta) port.postMessage({ type: 'DELTA', text: delta });
          } catch (_) {}
        }
      }
      port.postMessage({ type: 'DONE' });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      port.postMessage({ type: 'ERROR', error: String(err) });
    }
  });
});
