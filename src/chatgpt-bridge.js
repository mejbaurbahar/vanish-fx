(() => {
  if (window.__VANISH_CHATGPT_BRIDGE__) return;
  window.__VANISH_CHATGPT_BRIDGE__ = true;

  let activeRunId = 0;

  function findComposer() {
    return (
      document.querySelector('div.ProseMirror[contenteditable="true"]') ||
      document.querySelector('#prompt-textarea') ||
      document.querySelector('div[contenteditable="true"]')
    );
  }

  function findSendButton() {
    return (
      document.querySelector('button[data-testid="send-button"]') ||
      document.querySelector('button[aria-label*="Send" i]') ||
      document.querySelector('form button[type="submit"]')
    );
  }

  function getLastAssistantText() {
    const msgs = document.querySelectorAll('[data-message-author-role="assistant"]');
    if (msgs.length > 0) {
      const txt = (msgs[msgs.length - 1].innerText || '').trim();
      if (txt) return txt;
    }
    const main = document.querySelector('main');
    if (!main) return '';
    const raw = main.innerText || '';
    const idx = raw.lastIndexOf('ChatGPT said:');
    if (idx === -1) return '';
    let ans = raw.slice(idx + 'ChatGPT said:'.length).trim();
    const cutMarkers = [
      "You're using the free version of ChatGPT",
      'Upgrade to Plus',
      'ChatGPT can make mistakes',
      'Latest response',
    ];
    for (const m of cutMarkers) {
      const mi = ans.indexOf(m);
      if (mi !== -1) ans = ans.slice(0, mi).trim();
    }
    return ans;
  }

  function isStreaming() {
    return Boolean(
      document.querySelector('button[data-testid="stop-button"], button[aria-label*="Stop streaming" i]')
    );
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'CHATGPT_ASK') return;
    const runId = ++activeRunId;
    const composer = findComposer();
    if (!composer) {
      sendResponse({ ok: false, error: 'ChatGPT composer not ready. Please log in on chatgpt.com.' });
      return;
    }

    const prevCount = document.querySelectorAll('[data-message-author-role="assistant"]').length;
    const prevLast = getLastAssistantText();

    // Fill ProseMirror / contenteditable composer reliably
    composer.focus();
    if (composer.tagName === 'TEXTAREA') {
      composer.value = msg.prompt;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      try {
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, msg.prompt);
      } catch (_) {
        composer.innerHTML = '';
        const p = document.createElement('p');
        p.textContent = msg.prompt;
        composer.appendChild(p);
        composer.dispatchEvent(new InputEvent('input', { bubbles: true, data: msg.prompt, inputType: 'insertText' }));
      }
    }

    setTimeout(() => {
      const btn = findSendButton();
      if (btn && !btn.disabled) {
        btn.click();
      } else {
        composer.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })
        );
      }
    }, 200);

    sendResponse({ ok: true });

    let lastSent = '';
    let idleTicks = 0;
    const startedAt = Date.now();

    const poll = setInterval(() => {
      if (runId !== activeRunId) {
        clearInterval(poll);
        return;
      }
      const curCount = document.querySelectorAll('[data-message-author-role="assistant"]').length;
      const curText = getLastAssistantText();
      const hasNewMsg = curCount > prevCount || (curText && curText !== prevLast);

      if (hasNewMsg && curText && curText !== lastSent) {
        const delta = curText.startsWith(lastSent) ? curText.slice(lastSent.length) : '';
        lastSent = curText;
        idleTicks = 0;
        chrome.runtime.sendMessage({
          type: 'CHATGPT_WEB_STREAM',
          requestId: msg.requestId,
          fullText: curText,
          delta,
          done: false,
        }).catch(() => {});
      } else if (hasNewMsg && !isStreaming()) {
        idleTicks++;
        if (idleTicks >= 3 && lastSent) {
          clearInterval(poll);
          chrome.runtime.sendMessage({
            type: 'CHATGPT_WEB_STREAM',
            requestId: msg.requestId,
            fullText: lastSent,
            done: true,
          }).catch(() => {});
          return;
        }
      }

      if (Date.now() - startedAt > 35000) {
        clearInterval(poll);
        chrome.runtime.sendMessage({
          type: 'CHATGPT_WEB_STREAM',
          requestId: msg.requestId,
          fullText: lastSent || 'Timed out waiting for ChatGPT response.',
          done: true,
        }).catch(() => {});
      }
    }, 220);

    return true;
  });
})();
