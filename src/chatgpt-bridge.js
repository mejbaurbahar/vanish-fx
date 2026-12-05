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

  function getTurnInfo() {
    const msgs = document.querySelectorAll('[data-message-author-role="assistant"]');
    if (msgs.length > 0) {
      return {
        count: msgs.length,
        text: (msgs[msgs.length - 1].innerText || '').trim(),
      };
    }
    const main = document.querySelector('main');
    if (!main) return { count: 0, text: '' };
    const raw = main.innerText || '';
    const parts = raw.split('ChatGPT said:');
    if (parts.length <= 1) return { count: 0, text: '' };
    let ans = parts[parts.length - 1].trim();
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
    // Strip transient "Thinking..." / "Thought for ..." prefix if present
    ans = ans.replace(/^(Thinking\.{0,3}|Thought for [^\n]+)\s*/i, '').trim();
    return { count: parts.length - 1, text: ans };
  }

  function isStreaming() {
    return Boolean(
      document.querySelector('button[data-testid="stop-button"], button[aria-label*="Stop streaming" i]')
    );
  }

  function setComposerText(composer, text) {
    composer.focus();
    if (composer.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(composer, text);
      else composer.value = text;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }

    let ok = false;
    try {
      document.execCommand('selectAll', false, null);
      ok = document.execCommand('insertText', false, text);
    } catch (_) {}

    if (!ok || !(composer.innerText || '').trim()) {
      composer.innerHTML = '';
      const p = document.createElement('p');
      p.textContent = text;
      composer.appendChild(p);
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'CHATGPT_ASK') return;
    const runId = ++activeRunId;
    const composer = findComposer();
    if (!composer) {
      sendResponse({ ok: false, error: 'Open chatgpt.com and log in first.' });
      return;
    }

    const prevTurn = getTurnInfo();
    setComposerText(composer, msg.prompt);

    setTimeout(() => {
      const btn = findSendButton();
      if (btn && !btn.disabled) {
        btn.click();
      } else {
        composer.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })
        );
      }
    }, 80);

    sendResponse({ ok: true });

    let lastSent = '';
    let finished = false;
    let observer = null;
    let safetyTimer = null;
    let doneTimer = null;

    const cleanup = () => {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (safetyTimer) clearTimeout(safetyTimer);
      if (doneTimer) clearTimeout(doneTimer);
    };

    const emitUpdate = () => {
      if (finished || runId !== activeRunId) {
        cleanup();
        return;
      }
      const cur = getTurnInfo();
      if (cur.count <= prevTurn.count) return;
      if (cur.text && cur.text !== lastSent) {
        lastSent = cur.text;
        chrome.runtime.sendMessage({
          type: 'CHATGPT_WEB_STREAM',
          requestId: msg.requestId,
          fullText: cur.text,
          done: false,
        }).catch(() => {});
      }

      if (lastSent && !isStreaming()) {
        clearTimeout(doneTimer);
        doneTimer = setTimeout(() => {
          if (finished || runId !== activeRunId) return;
          if (!isStreaming()) {
            finished = true;
            cleanup();
            chrome.runtime.sendMessage({
              type: 'CHATGPT_WEB_STREAM',
              requestId: msg.requestId,
              fullText: lastSent,
              done: true,
            }).catch(() => {});
          }
        }, 280);
      } else {
        clearTimeout(doneTimer);
      }
    };

    const target = document.querySelector('main') || document.body;
    observer = new MutationObserver(emitUpdate);
    observer.observe(target, { childList: true, subtree: true, characterData: true });

    // Backup lightweight check in case streaming ends without DOM mutation
    const backupInterval = setInterval(() => {
      if (finished || runId !== activeRunId) {
        clearInterval(backupInterval);
        return;
      }
      emitUpdate();
    }, 350);

    safetyTimer = setTimeout(() => {
      clearInterval(backupInterval);
      if (finished || runId !== activeRunId) return;
      finished = true;
      cleanup();
      chrome.runtime.sendMessage({
        type: 'CHATGPT_WEB_STREAM',
        requestId: msg.requestId,
        fullText: lastSent || '⚠️ ChatGPT took too long. Keep chatgpt.com open or switch to OpenAI API Key.',
        done: true,
      }).catch(() => {});
    }, 25000);

    return true;
  });
})();
