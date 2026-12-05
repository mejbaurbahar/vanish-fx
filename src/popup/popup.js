const DEFAULT_SETTINGS = {
  enabled: true,
  sensitivity: 6,
  dustDuration: 2.2,
  cleanRoomDuration: 3,
  poseDuration: 3,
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
  aiProvider: 'openai_api',
  listenLang: 'auto',
  answerLang: 'auto',
  openaiApiKey: '',
  geminiApiKey: '',
  grokApiKey: '',
  copilotRole: '',
};

const els = {
  enabledToggle: document.getElementById('enabledToggle'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  learnWrap: document.getElementById('learnWrap'),
  learnBar: document.getElementById('learnBar'),
  snapBtn: document.getElementById('snapBtn'),
  snapBtnLabel: document.getElementById('snapBtnLabel'),
  loopBtn: document.getElementById('loopBtn'),
  loopBtnLabel: document.getElementById('loopBtnLabel'),
  captureRoomBtn: document.getElementById('captureRoomBtn'),
  resetBgBtn: document.getElementById('resetBgBtn'),
  hotkeyBadge: document.getElementById('hotkeyBadge'),
  triggerMode: document.getElementById('triggerMode'),
  vanishAction: document.getElementById('vanishAction'),
  hotkeySelect: document.getElementById('hotkeySelect'),
  sensitivity: document.getElementById('sensitivity'),
  sensitivityVal: document.getElementById('sensitivityVal'),
  dustDuration: document.getElementById('dustDuration'),
  dustDurationVal: document.getElementById('dustDurationVal'),
  poseDuration: document.getElementById('poseDuration'),
  poseDurationVal: document.getElementById('poseDurationVal'),
  cleanRoomDuration: document.getElementById('cleanRoomDuration'),
  cleanRoomDurationVal: document.getElementById('cleanRoomDurationVal'),
  posePart: document.getElementById('posePart'),
  dirButtons: document.querySelectorAll('.dir-btn'),
  fxMode: document.getElementById('fxMode'),
  presenterName: document.getElementById('presenterName'),
  autoFrameToggle: document.getElementById('autoFrameToggle'),
  laserPointerToggle: document.getElementById('laserPointerToggle'),
  arOrbToggle: document.getElementById('arOrbToggle'),
  voiceAuraToggle: document.getElementById('voiceAuraToggle'),
  autoMuteToggle: document.getElementById('autoMuteToggle'),
  audioConfirmToggle: document.getElementById('audioConfirmToggle'),
  aiCopilotToggle: document.getElementById('aiCopilotToggle'),
  aiProvider: document.getElementById('aiProvider'),
  answerLang: document.getElementById('answerLang'),
  listenLang: document.getElementById('listenLang'),
  apiKeyHead: document.getElementById('apiKeyHead'),
  openaiApiKey: document.getElementById('openaiApiKey'),
  geminiKeyHead: document.getElementById('geminiKeyHead'),
  geminiApiKey: document.getElementById('geminiApiKey'),
  testGeminiKeyBtn: document.getElementById('testGeminiKeyBtn'),
  grokKeyHead: document.getElementById('grokKeyHead'),
  grokApiKey: document.getElementById('grokApiKey'),
  testGrokKeyBtn: document.getElementById('testGrokKeyBtn'),
  copilotRole: document.getElementById('copilotRole'),
  testApiKeyBtn: document.getElementById('testApiKeyBtn'),
  apiKeyStatus: document.getElementById('apiKeyStatus'),
};

function saveSetting(patch) {
  chrome.storage.local.set(patch);
}

function sendToActiveTab(message, cb) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (!tabs[0] || !tabs[0].id) return;
    chrome.tabs.sendMessage(tabs[0].id, message, (res) => {
      if (chrome.runtime.lastError) return;
      if (cb) cb(res);
    });
  });
}

function renderState(st) {
  if (!st || !st.inCall) {
    els.statusDot.className = 'dot';
    els.statusText.textContent = 'Ready · Open Meet, Teams, Zoom or any call';
    els.learnWrap.classList.remove('visible');
    els.snapBtn.classList.remove('is-vanished');
    els.snapBtnLabel.textContent = 'Snap now';
    els.loopBtn.classList.remove('is-looping');
    els.loopBtnLabel.textContent = 'Set Pose';
    return;
  }

  if (st.cleanCaptureActive) {
    const rem = typeof st.cleanRemainingSec === 'number' ? st.cleanRemainingSec : Number(els.cleanRoomDuration.value || 3);
    els.captureRoomBtn.textContent = `⏳ Capturing (${rem}s)...`;
  } else {
    els.captureRoomBtn.textContent = st.hasCleanPlate
      ? `📸 Re-Save Room (${Number(els.cleanRoomDuration.value || 3)}s)`
      : `📸 Save Empty Room (${Number(els.cleanRoomDuration.value || 3)}s)`;
  }

  if (st.state === 'recording_loop') {
    els.statusDot.className = 'dot looping';
    const pct = Math.round((st.loopProgress || 0) * 100);
    const rem = typeof st.poseRemainingSec === 'number' ? st.poseRemainingSec : Number(els.poseDuration.value || 3);
    els.statusText.textContent = `Hold pose · ${rem}s left (${pct}%)`;
    els.learnWrap.classList.add('visible');
    els.learnBar.style.width = `${pct}%`;
    els.loopBtn.classList.add('is-looping');
    els.loopBtnLabel.textContent = `Rec ${rem}s`;
  } else if (st.looping || st.state === 'looping') {
    els.statusDot.className = 'dot looping';
    els.statusText.textContent = 'Pose Loop Active · You can step away';
    els.learnWrap.classList.remove('visible');
    els.loopBtn.classList.add('is-looping');
    els.loopBtnLabel.textContent = 'Stop Loop';
    els.snapBtn.classList.remove('is-vanished');
    els.snapBtnLabel.textContent = 'Snap now';
  } else if (st.vanished) {
    els.statusDot.className = 'dot vanished';
    els.statusText.textContent = 'Vanished · Empty room & mic muted';
    els.learnWrap.classList.remove('visible');
    els.snapBtn.classList.add('is-vanished');
    els.snapBtnLabel.textContent = 'Return now';
    els.loopBtn.classList.remove('is-looping');
    els.loopBtnLabel.textContent = 'Set Pose';
  } else {
    els.statusDot.className = 'dot active';
    const pct = Math.round((st.learningProgress || 0) * 100);
    if (pct < 100) {
      els.statusText.textContent = `Learning room background (${pct}%)`;
      els.learnWrap.classList.add('visible');
      els.learnBar.style.width = `${pct}%`;
    } else {
      els.statusText.textContent = 'Active · Ready for trigger';
      els.learnWrap.classList.remove('visible');
    }
    els.snapBtn.classList.remove('is-vanished');
    els.snapBtnLabel.textContent = 'Snap now';
    els.loopBtn.classList.remove('is-looping');
    els.loopBtnLabel.textContent = 'Set Pose';
  }
}

function syncProviderUI(provider) {
  const isApi = provider === 'openai_api';
  const isGemini = provider === 'gemini';
  const isGrok = provider === 'grok';
  els.apiKeyHead.style.display = isApi ? 'flex' : 'none';
  els.openaiApiKey.style.display = isApi ? 'block' : 'none';
  els.geminiKeyHead.style.display = isGemini ? 'flex' : 'none';
  els.geminiApiKey.style.display = isGemini ? 'block' : 'none';
  els.grokKeyHead.style.display = isGrok ? 'flex' : 'none';
  els.grokApiKey.style.display = isGrok ? 'block' : 'none';

  const statusMap = {
    openai_api: 'OpenAI / ChatGPT API Key required (gpt-4o-mini + Vision)',
    gemini: 'Google Gemini API Key required (gemini-2.0-flash + Vision)',
    grok: 'xAI Grok API Key required (grok-3-mini + Vision)',
  };
  els.apiKeyStatus.textContent = statusMap[provider] || statusMap.openai_api;
}

chrome.storage.local.get(DEFAULT_SETTINGS, (cfg) => {
  els.enabledToggle.checked = Boolean(cfg.enabled);
  els.triggerMode.value = cfg.triggerMode || 'snap';
  els.vanishAction.value = cfg.vanishAction || 'vanish';
  els.hotkeySelect.value = cfg.hotkey || 'Alt+Shift+S';
  els.hotkeyBadge.textContent = cfg.hotkey || 'Alt+Shift+S';
  els.sensitivity.value = cfg.sensitivity;
  els.sensitivityVal.textContent = cfg.sensitivity;
  els.dustDuration.value = cfg.dustDuration;
  els.dustDurationVal.textContent = `${Number(cfg.dustDuration).toFixed(1)}s`;
  els.poseDuration.value = cfg.poseDuration || 3;
  els.poseDurationVal.textContent = `${Number(cfg.poseDuration || 3)}s`;
  els.cleanRoomDuration.value = cfg.cleanRoomDuration || 3;
  els.cleanRoomDurationVal.textContent = `${Number(cfg.cleanRoomDuration || 3)}s`;
  els.captureRoomBtn.textContent = `📸 Save Empty Room (${Number(cfg.cleanRoomDuration || 3)}s)`;
  els.posePart.value = cfg.posePart || 'full';
  els.fxMode.value = cfg.fxMode || 'none';
  els.presenterName.value = cfg.presenterName || '';
  els.autoFrameToggle.checked = Boolean(cfg.autoFrame);
  els.laserPointerToggle.checked = Boolean(cfg.laserPointer);
  els.arOrbToggle.checked = Boolean(cfg.arOrb);
  els.voiceAuraToggle.checked = Boolean(cfg.voiceAura);
  els.autoMuteToggle.checked = Boolean(cfg.autoMute);
  els.audioConfirmToggle.checked = Boolean(cfg.audioConfirm);
  els.aiCopilotToggle.checked = Boolean(cfg.aiCopilotEnabled);

  els.aiProvider.value = cfg.aiProvider === 'gemini' || cfg.aiProvider === 'grok' ? cfg.aiProvider : 'openai_api';
  els.answerLang.value = cfg.answerLang || 'auto';
  els.listenLang.value = cfg.listenLang || 'auto';
  syncProviderUI(els.aiProvider.value);
  els.openaiApiKey.value = cfg.openaiApiKey || '';
  els.geminiApiKey.value = cfg.geminiApiKey || '';
  els.grokApiKey.value = cfg.grokApiKey || '';
  els.copilotRole.value = cfg.copilotRole || '';

  els.dirButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.dir === cfg.dustDirection);
  });
});

sendToActiveTab({ type: 'GET_STATE' }, renderState);
const pollId = setInterval(() => sendToActiveTab({ type: 'GET_STATE' }, renderState), 450);
window.addEventListener('unload', () => clearInterval(pollId));

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'STATE_UPDATE') renderState(msg);
});

els.enabledToggle.addEventListener('change', () => saveSetting({ enabled: els.enabledToggle.checked }));
els.snapBtn.addEventListener('click', () => sendToActiveTab({ type: 'TOGGLE_SNAP' }));
els.loopBtn.addEventListener('click', () => sendToActiveTab({ type: 'TOGGLE_LOOP' }));
els.captureRoomBtn.addEventListener('click', () => sendToActiveTab({ type: 'CAPTURE_CLEAN_ROOM' }));
els.resetBgBtn.addEventListener('click', () => sendToActiveTab({ type: 'RESET_BACKGROUND' }));

els.triggerMode.addEventListener('change', () => saveSetting({ triggerMode: els.triggerMode.value }));
els.vanishAction.addEventListener('change', () => saveSetting({ vanishAction: els.vanishAction.value }));
els.hotkeySelect.addEventListener('change', () => {
  els.hotkeyBadge.textContent = els.hotkeySelect.value;
  saveSetting({ hotkey: els.hotkeySelect.value });
});

els.sensitivity.addEventListener('input', () => {
  const v = Number(els.sensitivity.value);
  els.sensitivityVal.textContent = v;
  saveSetting({ sensitivity: v });
});

els.dustDuration.addEventListener('input', () => {
  const v = Number(els.dustDuration.value);
  els.dustDurationVal.textContent = `${v.toFixed(1)}s`;
  saveSetting({ dustDuration: v });
});

els.poseDuration.addEventListener('input', () => {
  const v = Number(els.poseDuration.value);
  els.poseDurationVal.textContent = `${v}s`;
  saveSetting({ poseDuration: v });
});
els.cleanRoomDuration.addEventListener('input', () => {
  const v = Number(els.cleanRoomDuration.value);
  els.cleanRoomDurationVal.textContent = `${v}s`;
  els.captureRoomBtn.textContent = `📸 Save Empty Room (${v}s)`;
  saveSetting({ cleanRoomDuration: v });
});
els.posePart.addEventListener('change', () => saveSetting({ posePart: els.posePart.value }));

els.dirButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const dir = btn.dataset.dir;
    els.dirButtons.forEach((b) => b.classList.toggle('active', b === btn));
    saveSetting({ dustDirection: dir });
  });
});

els.fxMode.addEventListener('change', () => saveSetting({ fxMode: els.fxMode.value }));
els.presenterName.addEventListener('input', () => saveSetting({ presenterName: els.presenterName.value }));
els.autoFrameToggle.addEventListener('change', () => saveSetting({ autoFrame: els.autoFrameToggle.checked }));
els.laserPointerToggle.addEventListener('change', () => saveSetting({ laserPointer: els.laserPointerToggle.checked }));
els.arOrbToggle.addEventListener('change', () => saveSetting({ arOrb: els.arOrbToggle.checked }));
els.voiceAuraToggle.addEventListener('change', () => saveSetting({ voiceAura: els.voiceAuraToggle.checked }));
els.autoMuteToggle.addEventListener('change', () => saveSetting({ autoMute: els.autoMuteToggle.checked }));
els.audioConfirmToggle.addEventListener('change', () => saveSetting({ audioConfirm: els.audioConfirmToggle.checked }));
els.aiCopilotToggle.addEventListener('change', () => saveSetting({ aiCopilotEnabled: els.aiCopilotToggle.checked }));
els.aiProvider.addEventListener('change', () => {
  syncProviderUI(els.aiProvider.value);
  saveSetting({ aiProvider: els.aiProvider.value });
});
els.answerLang.addEventListener('change', () => saveSetting({ answerLang: els.answerLang.value }));
els.listenLang.addEventListener('change', () => saveSetting({ listenLang: els.listenLang.value }));
els.openaiApiKey.addEventListener('input', () => saveSetting({ openaiApiKey: els.openaiApiKey.value.trim() }));
els.geminiApiKey.addEventListener('input', () => saveSetting({ geminiApiKey: els.geminiApiKey.value.trim() }));
els.grokApiKey.addEventListener('input', () => saveSetting({ grokApiKey: els.grokApiKey.value.trim() }));
els.copilotRole.addEventListener('input', () => saveSetting({ copilotRole: els.copilotRole.value }));
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === tab));
  });
});

els.testApiKeyBtn.addEventListener('click', () => {
  const key = (els.openaiApiKey.value || '').trim();
  els.apiKeyStatus.textContent = 'Checking key...';
  chrome.runtime.sendMessage({ type: 'VALIDATE_OPENAI_KEY', apiKey: key }, (res) => {
    els.apiKeyStatus.textContent = res && res.ok ? '✓ Valid OpenAI API key' : `✕ ${(res && res.error) || 'Invalid key'}`;
  });
});

els.testGeminiKeyBtn.addEventListener('click', () => {
  const key = (els.geminiApiKey.value || '').trim();
  els.apiKeyStatus.textContent = 'Checking Gemini key...';
  chrome.runtime.sendMessage({ type: 'VALIDATE_GEMINI_KEY', apiKey: key }, (res) => {
    els.apiKeyStatus.textContent = res && res.ok ? '✓ Valid Gemini API key' : `✕ ${(res && res.error) || 'Invalid key'}`;
  });
});

els.testGrokKeyBtn.addEventListener('click', () => {
  const key = (els.grokApiKey.value || '').trim();
  els.apiKeyStatus.textContent = 'Checking Grok key...';
  chrome.runtime.sendMessage({ type: 'VALIDATE_GROK_KEY', apiKey: key }, (res) => {
    els.apiKeyStatus.textContent = res && res.ok ? '✓ Valid Grok API key' : `✕ ${(res && res.error) || 'Invalid key'}`;
  });
});

document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('keydown', (e) => {
  const k = (e.key || '').toUpperCase();
  if (
    k === 'F12' ||
    ((e.ctrlKey || e.metaKey) && e.shiftKey && (k === 'I' || k === 'J' || k === 'C')) ||
    ((e.ctrlKey || e.metaKey) && k === 'U')
  ) {
    e.preventDefault();
    e.stopPropagation();
  }
});
