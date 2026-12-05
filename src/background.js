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

// Forward streaming updates from chatgpt.com bridge to active AI Copilot port
const copilotStreams = new Map();

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== 'CHATGPT_WEB_STREAM') return;
  const entry = copilotStreams.get(msg.requestId);
  if (!entry) return;
  try {
    if (msg.fullText) {
      entry.port.postMessage({ type: 'REPLACE', text: msg.fullText });
    }
    if (msg.done) {
      entry.port.postMessage({ type: 'DONE' });
      copilotStreams.delete(msg.requestId);
    }
  } catch (_) {
    copilotStreams.delete(msg.requestId);
  }
});

async function ensureChatGptTab() {
  const tabs = await chrome.tabs.query({ url: 'https://chatgpt.com/*' });
  if (tabs && tabs.length > 0) return tabs[0];
  const created = await chrome.tabs.create({ url: 'https://chatgpt.com/', active: false });
  await new Promise((resolve) => {
    const listener = (tabId, info) => {
      if (tabId === created.id && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        setTimeout(resolve, 1200);
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, 10000);
  });
  return created;
}

// Ultra-fast streaming ChatGPT answers over Extension Port (Free chatgpt.com OR OpenAI API)
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'AI_COPILOT_STREAM') return;
  let activeController = null;

  port.onDisconnect.addListener(() => {
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
      activeController = null;
    }
    for (const [reqId, entry] of copilotStreams.entries()) {
      if (entry.port === port) copilotStreams.delete(reqId);
    }
  });

  port.onMessage.addListener(async (msg) => {
    if (!msg || msg.type !== 'ASK' || !msg.question) return;
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
    }
    activeController = new AbortController();

    const { aiProvider, openaiApiKey, copilotRole, answerLang } = await chrome.storage.local.get({
      aiProvider: 'chatgpt_web',
      openaiApiKey: '',
      copilotRole: '',
      answerLang: 'auto',
    });

    const langRule =
      answerLang && answerLang !== 'auto'
        ? `Reply strictly in ${answerLang}.`
        : 'Reply in the exact same language as the question.';

    const sysPrompt =
      'Private live meeting copilot. Give a direct, accurate, ready-to-speak answer in 2 short bullet points (max 35 words total, zero intro, no thinking). ' +
      langRule +
      (copilotRole ? ` Role: ${copilotRole}` : '');

    if (aiProvider === 'chatgpt_web') {
      try {
        const tab = await ensureChatGptTab();
        const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        copilotStreams.set(requestId, { port });
        const prompt = `${sysPrompt}\n\nQuestion: ${msg.question}`;
        chrome.tabs.sendMessage(tab.id, { type: 'CHATGPT_ASK', requestId, prompt }, (res) => {
          if (chrome.runtime.lastError || !res || !res.ok) {
            copilotStreams.delete(requestId);
            const errText = (res && res.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Open chatgpt.com and log in first.';
            try { port.postMessage({ type: 'ERROR', error: errText }); } catch (_) {}
          }
        });
      } catch (err) {
        try { port.postMessage({ type: 'ERROR', error: String(err) }); } catch (_) {}
      }
      return;
    }

    const key = (openaiApiKey || '').trim();
    if (!key) {
      port.postMessage({ type: 'ERROR', error: 'No OpenAI API key set. Switch to Free ChatGPT Account or add a key in Settings.' });
      return;
    }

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
          temperature: 0.2,
          max_tokens: 110,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: msg.question },
          ],
        }),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const rawMsg = (errBody.error && errBody.error.message) || `OpenAI HTTP ${res.status}`;
        const friendly =
          res.status === 401
            ? 'Invalid OpenAI API key. Check your key or switch to Free ChatGPT.'
            : res.status === 429 && /quota|credit|billing/i.test(rawMsg)
              ? 'OpenAI API key has no credits. Switch to Free ChatGPT or add billing credits.'
              : rawMsg;
        port.postMessage({ type: 'ERROR', error: friendly, canSwitchFree: true });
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
