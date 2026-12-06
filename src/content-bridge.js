(() => {
  const DEFAULT_SETTINGS = {
    enabled: true,
    sensitivity: 6,
    dustDuration: 2.2,
    poseDuration: 3,
    cleanRoomDuration: 3,
    posePart: 'full',
    dustDirection: 'right',
    autoMute: true,
    audioConfirm: true,
    triggerMode: 'snap',
    vanishAction: 'vanish',
    hotkey: 'Alt+Shift+S',
    fxMode: 'none',
    arOrb: false,
    voiceAura: false,
    autoFrame: false,
    laserPointer: false,
    presenterName: '',
    aiCopilotEnabled: false,
    listenLang: 'auto',
    answerLang: 'auto',
    hudTheme: 'solid',
  };

  let latestState = {
    state: 'idle',
    vanished: false,
    looping: false,
    loopProgress: 0,
    learningProgress: 0,
    inCall: false,
  };

  function postToMain(payload, transfer) {
    window.postMessage(Object.assign({ source: 'SNAP_VANISH_BRIDGE' }, payload), '*', transfer);
  }

  function hasValidContext() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  // Mount hidden MediaPipe segmentation iframe lazily only when a camera stream starts
  let segIframeMounted = false;
  function mountSegIframe() {
    if (segIframeMounted || !hasValidContext()) return;
    if (location.protocol === 'about:' || location.protocol === 'data:') return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    segIframeMounted = true;

    const iframe = document.createElement('iframe');
    iframe.src = chrome.runtime.getURL('src/seg-frame.html');
    iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.onload = () => {
      try {
        const ch = new MessageChannel();
        iframe.contentWindow.postMessage({ type: 'INIT_PORT' }, '*', [ch.port1]);
        postToMain({ type: 'SEG_PORT' }, [ch.port2]);
      } catch (_) {}
    };
    parent.appendChild(iframe);
  }

  // Load initial settings
  chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
    postToMain({ type: 'UPDATE_SETTINGS', settings: items });
  });

  // Sync settings changes
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const updated = {};
    for (const key of Object.keys(changes)) {
      updated[key] = changes[key].newValue;
    }
    postToMain({ type: 'UPDATE_SETTINGS', settings: updated });
  });

  // Handle commands from popup or background service worker
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'TOGGLE_SNAP') {
      postToMain({ type: 'TOGGLE_SNAP' });
      sendResponse({ ok: true });
    } else if (msg.type === 'TOGGLE_LOOP') {
      postToMain({ type: 'TOGGLE_LOOP' });
      sendResponse({ ok: true });
    } else if (msg.type === 'RESET_BACKGROUND') {
      postToMain({ type: 'RESET_BACKGROUND' });
      sendResponse({ ok: true });
    } else if (msg.type === 'CAPTURE_CLEAN_ROOM') {
      postToMain({ type: 'CAPTURE_CLEAN_ROOM' });
      sendResponse({ ok: true });
    } else if (msg.type === 'GET_STATE') {
      postToMain({ type: 'GET_STATE' });
      sendResponse(latestState);
    }
    return true;
  });

  // Listen for state updates from MAIN world
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'SNAP_VANISH_MAIN') {
      return;
    }
    const msg = event.data;
    if (msg.type === 'VIDEO_CALL_ACTIVE') {
      mountSegIframe();
    } else if (msg.type === 'STATE_UPDATE') {
      if (msg.inCall) mountSegIframe();
      latestState = {
        state: msg.state,
        vanished: Boolean(msg.vanished),
        looping: Boolean(msg.looping),
        loopProgress: msg.loopProgress || 0,
        learningProgress: msg.learningProgress || 0,
        inCall: Boolean(msg.inCall),
      };
      if (hasValidContext()) {
        try {
          chrome.runtime.sendMessage({ type: 'STATE_UPDATE', ...latestState }).catch(() => {});
        } catch (_) {}
      }
    }
  });
})();
