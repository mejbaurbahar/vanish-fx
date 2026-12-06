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
let lastAudioTxAt = 0;
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'TRANSCRIBE_AUDIO') {
    const now = Date.now();
    if (now - lastAudioTxAt < 7500 || providerCooldownUntil.gemini > now) {
      sendResponse({ ok: false, skipped: true });
      return true;
    }
    lastAudioTxAt = now;
    chrome.storage.local.get(
      { geminiApiKey: '', openaiApiKey: '', listenLang: 'auto' },
      async ({ geminiApiKey, openaiApiKey, listenLang }) => {
        const gKey = (geminiApiKey || '').trim();
        const oKey = (openaiApiKey || '').trim();
        const explicitHint =
          listenLang && listenLang !== 'auto'
            ? `Primary expected language: ${listenLang}, but always preserve the exact language actually spoken.`
            : 'Auto-detect the exact spoken language.';
        const ctxHint = msg.prevContext ? ` Recent conversation context (for spelling/names only): "${String(msg.prevContext).slice(-220)}".` : '';

        if (gKey) {
          try {
            const res = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(gKey)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `Transcribe this meeting audio verbatim in the EXACT language spoken. ${explicitHint}${ctxHint} If the speaker talks in Bangla/Bengali, output Bengali script (বাংলা). If the speaker talks in English, output English. If mixed, keep each word/phrase in its original spoken language. NEVER translate into another language. If there is no clear human speech, reply strictly: SILENCE`,
                        },
                        { inline_data: { mime_type: msg.mimeType || 'audio/webm', data: msg.base64 } },
                      ],
                    },
                  ],
                  generationConfig: { temperature: 0.1, maxOutputTokens: 180 },
                }),
              }
            );
            if (res.ok) {
              const data = await res.json();
              const text = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
              if (!text || /^SILENCE\.?$/i.test(text)) {
                sendResponse({ ok: true, text: '' });
              } else {
                sendResponse({ ok: true, text });
              }
              return;
            }
          } catch (_) {}
        }

        if (oKey) {
          try {
            const bin = Uint8Array.from(atob(msg.base64), (c) => c.charCodeAt(0));
            const fd = new FormData();
            fd.append('file', new Blob([bin], { type: msg.mimeType || 'audio/webm' }), 'audio.webm');
            fd.append('model', 'whisper-1');
            if (listenLang && listenLang !== 'auto') {
              fd.append('language', listenLang.split('-')[0]);
            }
            const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
              method: 'POST',
              headers: { Authorization: `Bearer ${oKey}` },
              body: fd,
            });
            if (res.ok) {
              const data = await res.json();
              sendResponse({ ok: true, text: (data.text || '').trim() });
              return;
            }
          } catch (_) {}
        }

        sendResponse({ ok: false });
      }
    );
    return true;
  }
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

// Ultra-fast streaming AI answers over Extension Port with free-tier rate-limit retry & multi-provider fallback
const providerCooldownUntil = { gemini: 0, openai_api: 0, grok: 0 };
const lastAutoCallAt = { gemini: 0, openai_api: 0, grok: 0 };

function getRetryDelayMs(res, fallbackMs = 1600) {
  const ra = res.headers && res.headers.get ? res.headers.get('Retry-After') : null;
  if (!ra) return fallbackMs;
  const sec = Number(ra);
  if (Number.isFinite(sec) && sec > 0) return Math.min(4000, Math.max(800, sec * 1000));
  return fallbackMs;
}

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

    const primary = aiProvider === 'gemini' || aiProvider === 'grok' ? aiProvider : 'openai_api';
    const keyMap = {
      gemini: (geminiApiKey || '').trim(),
      openai_api: (openaiApiKey || '').trim(),
      grok: (grokApiKey || '').trim(),
    };
    const candidates = [primary, ...['gemini', 'openai_api', 'grok'].filter((p) => p !== primary)]
      .filter((p) => Boolean(keyMap[p]))
      .map((p) => ({ provider: p, key: keyMap[p] }));

    if (candidates.length === 0) {
      port.postMessage({
        type: 'ERROR',
        error: 'API key required. Add your OpenAI (ChatGPT), Gemini, or Grok API key in Settings to use AI Copilot.',
      });
      return;
    }

    const langRule =
      answerLang && answerLang !== 'auto'
        ? `Reply strictly in ${answerLang}.`
        : msg.detectedLang
          ? `Detected meeting language: ${msg.detectedLang}. Reply in the exact same language as the speaker (${msg.detectedLang}).`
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
      ? `Private Screen AI assistant. Analyze the visible screen/problem/question and give a crisp, accurate solution or talking points in 3-4 short bullets. Never use ** markdown asterisks; use plain text labels. ${langRule}${copilotRole ? ` Role: ${copilotRole}` : ''}`
      : isNotes
        ? `Bot-free meeting note taker. From the meeting transcript, write crisp notes with 3 short sections: Summary, Action Items, and Follow-Up Email Draft. Never use ** markdown asterisks. ${langRule}${copilotRole ? ` Role: ${copilotRole}` : ''}`
        : isCoach
          ? `Private live meeting coach. Based on what others said in the meeting, provide two crisp sections:\n1) Questions to Ask Them (2-3 sharp, relevant follow-up questions to ask right now)\n2) Suggested Answer / Talking Points (2-3 ready-to-speak bullets you can say).\nZero filler. Never use ** markdown asterisks. ${langRule}${copilotRole ? ` Role: ${copilotRole}` : ''}`
          : 'Private live meeting copilot. Give a direct, accurate, ready-to-speak answer in 2-4 crisp bullet points (concise, natural, zero intro/filler, never cut off mid-thought). Never use ** markdown asterisks. Use meeting context if provided. ' +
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

    async function tryProviderStream(provider, activeKey) {
      const now = Date.now();
      if (msg.auto && providerCooldownUntil[provider] > now) {
        return { retryable: true, error: `${provider} cooling down from rate limit` };
      }
      const minGap = provider === 'openai_api' ? 21000 : 4500;
      if (msg.auto && now - lastAutoCallAt[provider] < minGap) {
        await new Promise((r) => setTimeout(r, minGap - (now - lastAutoCallAt[provider])));
      }
      if (msg.auto) lastAutoCallAt[provider] = Date.now();

      if (provider === 'gemini') {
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
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse&key=${encodeURIComponent(activeKey)}`,
          {
            method: 'POST',
            signal: activeController.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents,
              generationConfig: { temperature: 0.25, maxOutputTokens: isNotes ? 650 : isScreen ? 460 : isCoach ? 440 : 340 },
            }),
          }
        );
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          const rawMsg = (errBody.error && errBody.error.message) || `Gemini HTTP ${res.status}`;
          if (res.status === 429 || res.status === 503) {
            providerCooldownUntil.gemini = Date.now() + 15000;
            return { retryable: true, status: res.status, delayMs: getRetryDelayMs(res), error: `Gemini rate limit (${res.status}).` };
          }
          return { retryable: res.status >= 500 || res.status === 404, error: rawMsg };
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
        return { ok: true };
      }

      const isGrok = provider === 'grok';
      const endpoint = isGrok ? 'https://api.x.ai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
      const model = isGrok ? (isScreen ? 'grok-2-vision-1212' : 'grok-3-mini') : 'gpt-4o-mini';
      const providerLabel = isGrok ? 'Grok' : 'OpenAI';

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
          if (res.status === 429 || res.status === 503) {
            providerCooldownUntil[provider] = Date.now() + 22000;
            return {
              retryable: true,
              status: res.status,
              delayMs: getRetryDelayMs(res),
              error: `${providerLabel} rate limit reached.`,
            };
          }
        const friendly = res.status === 401 ? `Invalid ${providerLabel} API key. Check your key in Settings.` : rawMsg;
        return { retryable: false, error: friendly };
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
            return { ok: true };
          }
          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices && parsed.choices[0] && parsed.choices[0].delta && parsed.choices[0].delta.content;
            if (delta) port.postMessage({ type: 'DELTA', text: delta });
          } catch (_) {}
        }
      }
      port.postMessage({ type: 'DONE' });
      return { ok: true };
    }

    let lastError = 'AI request failed.';
    try {
      for (const { provider, key } of candidates) {
        let attempt = await tryProviderStream(provider, key);
        if (attempt.ok) return;
        lastError = attempt.error || lastError;
        if (attempt.retryable && (!msg.auto || candidates.length === 1)) {
          await new Promise((r) => setTimeout(r, attempt.delayMs || 1500));
          attempt = await tryProviderStream(provider, key);
          if (attempt.ok) return;
          lastError = attempt.error || lastError;
        }
      }
      port.postMessage({
        type: 'ERROR',
        error: `${lastError} Try again in a few seconds or add a backup key in ⚙ Settings.`,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      port.postMessage({ type: 'ERROR', error: String(err) });
    }
  });
});
