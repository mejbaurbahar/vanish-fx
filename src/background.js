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
  const msgType =
    command === 'toggle-loop'
      ? 'TOGGLE_LOOP'
      : command === 'toggle-snap'
        ? 'TOGGLE_SNAP'
        : command === 'toggle-hud'
          ? 'TOGGLE_HUD_STEALTH'
          : command === 'screen-ai'
            ? 'TRIGGER_SCREEN_AI'
            : null;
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

function validateBearerKey(url, rawKey, label, sendResponse) {
  const key = (rawKey || '').trim();
  if (!key) {
    sendResponse({ ok: false, error: `${label} API key is empty.` });
    return true;
  }
  fetch(url, { headers: { Authorization: `Bearer ${key}` } })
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
}

// Validate user's OpenAI / Gemini / Grok API key from popup/HUD settings
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'VALIDATE_OPENAI_KEY') {
    return validateBearerKey('https://api.openai.com/v1/models', msg.apiKey, 'OpenAI', sendResponse);
  }
  if (msg.type === 'VALIDATE_GROK_KEY') {
    return validateBearerKey('https://api.x.ai/v1/models', msg.apiKey, 'Grok', sendResponse);
  }
  if (msg.type === 'VALIDATE_GEMINI_KEY') {
    const key = (msg.apiKey || '').trim();
    if (!key) {
      sendResponse({ ok: false, error: 'Gemini API key is empty.' });
      return;
    }
    fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`)
      .then(async (res) => {
        if (res.ok) sendResponse({ ok: true });
        else {
          const body = await res.json().catch(() => ({}));
          sendResponse({ ok: false, error: (body.error && body.error.message) || `HTTP ${res.status}` });
        }
      })
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
});

// Ultra-fast streaming AI answers over Extension Port (API key required: OpenAI, Gemini, or Grok)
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
    if (!msg || (msg.type !== 'ASK' && msg.type !== 'ASK_SCREEN' && msg.type !== 'ASK_NOTES' && msg.type !== 'ASK_COACH')) return;
    if ((msg.type === 'ASK' || msg.type === 'ASK_NOTES' || msg.type === 'ASK_COACH') && !msg.question) return;
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
    }
    activeController = new AbortController();

    const { aiProvider, openaiApiKey, geminiApiKey, grokApiKey, copilotRole, answerLang } =
      await chrome.storage.local.get({
        aiProvider: 'openai_api',
        openaiApiKey: '',
        geminiApiKey: '',
        grokApiKey: '',
        copilotRole: '',
        answerLang: 'auto',
      });

    const provider = aiProvider === 'gemini' || aiProvider === 'grok' ? aiProvider : 'openai_api';
    const activeKey =
      provider === 'gemini'
        ? (geminiApiKey || '').trim()
        : provider === 'grok'
          ? (grokApiKey || '').trim()
          : (openaiApiKey || '').trim();

    if (!activeKey) {
      port.postMessage({
        type: 'ERROR',
        error: 'API key required. Add your OpenAI (ChatGPT), Gemini, or Grok API key in Settings to use AI Copilot.',
      });
      return;
    }

    const langRule =
      answerLang && answerLang !== 'auto'
        ? `Reply strictly in ${answerLang}.`
        : 'Reply in the exact same language as the question.';

    const isScreen = msg.type === 'ASK_SCREEN';
    const isNotes = msg.type === 'ASK_NOTES';
    const isCoach = msg.type === 'ASK_COACH';
    let screenBase64 = '';
    if (isScreen) {
      const senderTabId = port.sender && port.sender.tab ? port.sender.tab.id : null;
      const senderWindowId = port.sender && port.sender.tab ? port.sender.tab.windowId : null;
      if (senderTabId) {
        await chrome.tabs.sendMessage(senderTabId, { type: 'SET_HUD_TEMP_HIDE', hidden: true }).catch(() => {});
        await new Promise((r) => setTimeout(r, 90));
      }
      try {
        const dataUrl = await chrome.tabs.captureVisibleTab(senderWindowId, { format: 'jpeg', quality: 78 });
        screenBase64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
      } catch (err) {
        port.postMessage({ type: 'ERROR', error: `Screen capture failed: ${err && err.message ? err.message : err}` });
        return;
      } finally {
        if (senderTabId) {
          chrome.tabs.sendMessage(senderTabId, { type: 'SET_HUD_TEMP_HIDE', hidden: false }).catch(() => {});
        }
      }
    }

    const sysPrompt = isScreen
      ? `Private Screen AI assistant. Analyze the visible screen/problem/question and give a crisp, accurate solution or talking points in 3-4 short bullets. ${langRule}${copilotRole ? ` Role: ${copilotRole}` : ''}`
      : isNotes
        ? `Bot-free meeting note taker. From the meeting transcript, write crisp notes with 3 short sections: Summary, Action Items, and Follow-Up Email Draft. ${langRule}${copilotRole ? ` Role: ${copilotRole}` : ''}`
        : isCoach
          ? `Private live meeting coach. Based on what others said in the meeting, provide two crisp sections:\n1) Questions to Ask Them (2-3 sharp, relevant follow-up questions to ask right now)\n2) Suggested Answer / Talking Points (2-3 ready-to-speak bullets you can say).\nZero filler. ${langRule}${copilotRole ? ` Role: ${copilotRole}` : ''}`
          : 'Private live meeting copilot. Give a direct, accurate, ready-to-speak answer in 2-4 crisp bullet points (concise, natural, zero intro/filler, never cut off mid-thought). Use meeting context if provided. ' +
            langRule +
            (copilotRole ? ` Role: ${copilotRole}` : '');

    const transcriptCtx =
      !isNotes && !isCoach && msg.transcript && !String(msg.question || '').includes(msg.transcript.slice(0, 80))
        ? `Recent meeting transcript:\n${String(msg.transcript).slice(-1600)}\n\n`
        : '';
    const userPrompt = isScreen
      ? `${transcriptCtx}${msg.question || 'Analyze this screen and provide the solution.'}`
      : `${transcriptCtx}${msg.question}`;
    const historyTurns = Array.isArray(msg.history) ? msg.history.slice(-3) : [];

    if (provider === 'gemini') {
      const gKey = activeKey;
      try {
        const contents = [];
        for (const h of historyTurns) {
          if (h && h.q && h.a) {
            contents.push({ role: 'user', parts: [{ text: String(h.q) }] });
            contents.push({ role: 'model', parts: [{ text: String(h.a) }] });
          }
        }
        const parts = [{ text: `${sysPrompt}\n\n${userPrompt}` }];
        if (isScreen && screenBase64) {
          parts.push({ inline_data: { mime_type: 'image/jpeg', data: screenBase64 } });
        }
        contents.push({ role: 'user', parts });
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse&key=${encodeURIComponent(gKey)}`,
          {
            method: 'POST',
            signal: activeController.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents,
              generationConfig: { temperature: 0.25, maxOutputTokens: isNotes ? 520 : isScreen ? 360 : isCoach ? 340 : 260 },
            }),
          }
        );
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          const rawMsg = (errBody.error && errBody.error.message) || `Gemini HTTP ${res.status}`;
          port.postMessage({ type: 'ERROR', error: rawMsg });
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
            try {
              const obj = JSON.parse(trimmed.slice(5).trim());
              const txt = obj.candidates?.[0]?.content?.parts?.[0]?.text;
              if (txt) port.postMessage({ type: 'DELTA', text: txt });
            } catch (_) {}
          }
        }
        port.postMessage({ type: 'DONE' });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        port.postMessage({ type: 'ERROR', error: String(err) });
      }
      return;
    }

    const isGrok = provider === 'grok';
    const endpoint = isGrok ? 'https://api.x.ai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
    const model = isGrok ? (isScreen ? 'grok-2-vision-1212' : 'grok-3-mini') : 'gpt-4o-mini';
    const providerLabel = isGrok ? 'Grok' : 'OpenAI';

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: activeController.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeKey}`,
        },
        body: JSON.stringify({
          model,
          stream: true,
          temperature: 0.2,
          max_tokens: isNotes ? 520 : isScreen ? 360 : isCoach ? 340 : 260,
          messages: [
            { role: 'system', content: sysPrompt },
            ...historyTurns.flatMap((h) =>
              h && h.q && h.a
                ? [
                    { role: 'user', content: String(h.q) },
                    { role: 'assistant', content: String(h.a) },
                  ]
                : []
            ),
            isScreen
              ? {
                  role: 'user',
                  content: [
                    { type: 'text', text: userPrompt },
                    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${screenBase64}` } },
                  ],
                }
              : { role: 'user', content: userPrompt },
          ],
        }),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const rawMsg = (errBody.error && errBody.error.message) || `${providerLabel} HTTP ${res.status}`;
        const friendly =
          res.status === 401
            ? `Invalid ${providerLabel} API key. Check your key in Settings.`
            : res.status === 429 && /quota|credit|billing/i.test(rawMsg)
              ? `${providerLabel} API key has no credits or hit rate limit.`
              : rawMsg;
        port.postMessage({ type: 'ERROR', error: friendly });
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
