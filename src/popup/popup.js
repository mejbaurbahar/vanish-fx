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
  hudTheme: 'glass',
  autoSendChat: false,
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
  hudThemeSelect: document.getElementById('hudThemeSelect'),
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
  autoSendChatToggle: document.getElementById('autoSendChatToggle'),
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

let noticeTimer = null;
// Short message in the status card (e.g. when a button cannot do anything), restored by the next state update
function notify(text) {
  els.statusDot.className = 'dot';
  els.statusText.textContent = '⚠️ ' + text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { if (els.statusText.textContent.startsWith('⚠️')) els.statusText.textContent = 'Ready · Open Meet, Teams, Zoom or any call'; }, 5000);
}

function sendToActiveTab(message, cb) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (!tabs[0] || !tabs[0].id) return notify('Open your meeting tab first, then try again.');
    chrome.tabs.sendMessage(tabs[0].id, message, (res) => {
      if (chrome.runtime.lastError) {
        // no Vanish FX on this tab (not a call page, or the page was opened before the extension was reloaded)
        return notify('Vanish FX is not running on this tab. Open your call and refresh the page once.');
      }
      if (cb) cb(res);
    });
  });
}

// API keys: strip quotes/spaces/"Bearer " that sneak in when pasting, and warn when the key is for another provider
function cleanKey(v) { return String(v || '').replace(/^\s*bearer\s+/i, '').replace(/["'`\s]+/g, ''); }
const KEY_RULES = {
  openai: { re: /^sk-[A-Za-z0-9_\-]{20,}$/, name: 'OpenAI', start: 'sk-' },
  gemini: { re: /^AIza[0-9A-Za-z_\-]{30,}$/, name: 'Gemini', start: 'AIza' },
  grok: { re: /^xai-[A-Za-z0-9_\-]{20,}$/, name: 'Grok', start: 'xai-' },
};
function keyProblem(provider, key) {
  if (!key) return '';
  if (KEY_RULES[provider].re.test(key)) return '';
  const other = Object.keys(KEY_RULES).find((k) => k !== provider && KEY_RULES[k].re.test(key));
  if (other) return `This looks like a ${KEY_RULES[other].name} key, not a ${KEY_RULES[provider].name} key.`;
  return `A ${KEY_RULES[provider].name} key normally starts with "${KEY_RULES[provider].start}" and is longer. Check you copied all of it.`;
}
function onKeyInput(provider, el, field) {
  const key = cleanKey(el.value);
  const bad = keyProblem(provider, key);
  els.apiKeyStatus.textContent = bad ? '⚠️ ' + bad : key ? 'Key saved. Press Test Key to check it works.' : 'API key required';
  els.apiKeyStatus.style.color = bad ? '#fbbf24' : '#cbd5e1';
  saveSetting({ [field]: key });
}

const clampNum = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

function updatePoseHelp(st) {
  const secs = Number((els.poseDuration && els.poseDuration.value) || 3);
  const sEl = document.getElementById('poseHelpSecs'), hEl = document.getElementById('poseHint');
  if (sEl) sEl.textContent = String(secs);
  if (!hEl) return;
  let t = `Press Record Pose, then sit naturally for ${secs}s.`;
  if (st && st.state === 'recording_loop') {
    const rem = typeof st.poseRemainingSec === 'number' ? st.poseRemainingSec : secs;
    t = `● Recording… sit naturally and look at the camera. ${rem}s left. Do not leave yet.`;
  } else if (st && (st.looping || st.state === 'looping')) {
    t = '✓ Pose is playing. You can step away now. Press Stop Pose to come back.';
  } else if (st && st.vanished) {
    t = 'You are vanished. Press Return first, then you can record a pose.';
  }
  hEl.textContent = t;
}

function renderState(st) {
  updatePoseHelp(st && st.inCall ? st : null);
  if (!st || !st.inCall) {
    els.statusDot.className = 'dot';
    els.statusText.textContent = 'Ready · Open Meet, Teams, Zoom or any call';
    els.learnWrap.classList.remove('visible');
    els.snapBtn.classList.remove('is-vanished');
    els.snapBtnLabel.textContent = 'Snap now';
    els.loopBtn.classList.remove('is-looping');
    els.loopBtnLabel.textContent = 'Record Pose';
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
    els.statusText.textContent = `● Recording pose · sit naturally · ${rem}s`;
    els.learnWrap.classList.add('visible');
    els.learnBar.style.width = `${pct}%`;
    els.loopBtn.classList.add('is-looping');
    els.loopBtnLabel.textContent = `Recording ${rem}s`;
  } else if (st.looping || st.state === 'looping') {
    els.statusDot.className = 'dot looping';
    els.statusText.textContent = '✓ Pose playing · you can step away';
    els.learnWrap.classList.remove('visible');
    els.loopBtn.classList.add('is-looping');
    els.loopBtnLabel.textContent = 'Stop Pose';
    els.snapBtn.classList.remove('is-vanished');
    els.snapBtnLabel.textContent = 'Snap now';
  } else if (st.vanished) {
    els.statusDot.className = 'dot vanished';
    els.statusText.textContent = 'Vanished · Empty room & mic muted';
    els.learnWrap.classList.remove('visible');
    els.snapBtn.classList.add('is-vanished');
    els.snapBtnLabel.textContent = 'Return now';
    els.loopBtn.classList.remove('is-looping');
    els.loopBtnLabel.textContent = 'Record Pose';
  } else if (st.vanishWarning) {
    els.statusDot.className = 'dot';
    els.statusText.textContent = '⚠️ ' + st.vanishWarning;
    els.learnWrap.classList.remove('visible');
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
    els.loopBtnLabel.textContent = 'Record Pose';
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
    gemini: 'Google Gemini API Key required (Gemini Flash + Vision)',
    grok: 'xAI Grok API Key required (grok-3-mini + Vision)',
  };
  els.apiKeyStatus.textContent = statusMap[provider] || statusMap.openai_api;
}

chrome.storage.local.get(DEFAULT_SETTINGS, (cfg) => {
  els.enabledToggle.checked = Boolean(cfg.enabled);
  els.triggerMode.value = cfg.triggerMode || 'snap';
  els.vanishAction.value = cfg.vanishAction || 'vanish';
  els.hotkeySelect.value = cfg.hotkey || 'Alt+Shift+S';
  els.hudThemeSelect.value = cfg.hudTheme || 'glass';
  els.hotkeyBadge.textContent = cfg.hotkey || 'Alt+Shift+S';
  cfg.sensitivity = clampNum(cfg.sensitivity, 1, 10, 6);
  cfg.dustDuration = clampNum(cfg.dustDuration, 1, 4, 2.2);
  cfg.poseDuration = clampNum(cfg.poseDuration, 3, 10, 3);
  cfg.cleanRoomDuration = clampNum(cfg.cleanRoomDuration, 2, 10, 3);
  els.sensitivity.value = cfg.sensitivity;
  els.sensitivityVal.textContent = cfg.sensitivity;
  els.dustDuration.value = cfg.dustDuration;
  els.dustDurationVal.textContent = `${Number(cfg.dustDuration).toFixed(1)}s`;
  els.poseDuration.value = cfg.poseDuration || 3;
  els.poseDurationVal.textContent = `${Number(cfg.poseDuration || 3)}s`;
  els.cleanRoomDuration.value = cfg.cleanRoomDuration || 3;
  els.cleanRoomDurationVal.textContent = `${Number(cfg.cleanRoomDuration || 3)}s`;
  els.captureRoomBtn.textContent = `📸 Save Empty Room (${Number(cfg.cleanRoomDuration || 3)}s)`;
  els.posePart.value = cfg.posePart === 'upper' ? 'upper' : 'full'; // old 'person' option was identical to full
  updatePoseHelp(null);
  els.fxMode.value = cfg.fxMode || 'none';
  els.presenterName.value = cfg.presenterName || '';
  els.autoFrameToggle.checked = Boolean(cfg.autoFrame);
  els.laserPointerToggle.checked = Boolean(cfg.laserPointer);
  els.arOrbToggle.checked = Boolean(cfg.arOrb);
  els.voiceAuraToggle.checked = Boolean(cfg.voiceAura);
  els.autoMuteToggle.checked = Boolean(cfg.autoMute);
  els.audioConfirmToggle.checked = Boolean(cfg.audioConfirm);
  els.autoSendChatToggle.checked = Boolean(cfg.autoSendChat);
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
els.hudThemeSelect.addEventListener('change', () => saveSetting({ hudTheme: els.hudThemeSelect.value }));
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
  updatePoseHelp(null);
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
els.presenterName.addEventListener('input', () => saveSetting({ presenterName: els.presenterName.value.slice(0, 40) }));
els.autoFrameToggle.addEventListener('change', () => saveSetting({ autoFrame: els.autoFrameToggle.checked }));
els.laserPointerToggle.addEventListener('change', () => saveSetting({ laserPointer: els.laserPointerToggle.checked }));
els.arOrbToggle.addEventListener('change', () => saveSetting({ arOrb: els.arOrbToggle.checked }));
els.voiceAuraToggle.addEventListener('change', () => saveSetting({ voiceAura: els.voiceAuraToggle.checked }));
els.autoMuteToggle.addEventListener('change', () => saveSetting({ autoMute: els.autoMuteToggle.checked }));
els.autoSendChatToggle.addEventListener('change', () => saveSetting({ autoSendChat: els.autoSendChatToggle.checked }));
els.audioConfirmToggle.addEventListener('change', () => saveSetting({ audioConfirm: els.audioConfirmToggle.checked }));
els.aiCopilotToggle.addEventListener('change', () => saveSetting({ aiCopilotEnabled: els.aiCopilotToggle.checked }));
els.aiProvider.addEventListener('change', () => {
  syncProviderUI(els.aiProvider.value);
  saveSetting({ aiProvider: els.aiProvider.value });
});
els.answerLang.addEventListener('change', () => saveSetting({ answerLang: els.answerLang.value }));
els.listenLang.addEventListener('change', () => saveSetting({ listenLang: els.listenLang.value }));
els.openaiApiKey.addEventListener('input', () => onKeyInput('openai', els.openaiApiKey, 'openaiApiKey'));
els.geminiApiKey.addEventListener('input', () => onKeyInput('gemini', els.geminiApiKey, 'geminiApiKey'));
els.grokApiKey.addEventListener('input', () => onKeyInput('grok', els.grokApiKey, 'grokApiKey'));
els.copilotRole.addEventListener('input', () => saveSetting({ copilotRole: els.copilotRole.value.slice(0, 200) }));
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === tab));
  });
});

els.testApiKeyBtn.addEventListener('click', () => {
  const key = cleanKey(els.openaiApiKey.value);
  if (!key) { els.apiKeyStatus.textContent = '⚠️ Paste your API key first.'; return; }
  els.apiKeyStatus.textContent = 'Checking key...';
  chrome.runtime.sendMessage({ type: 'VALIDATE_OPENAI_KEY', apiKey: key }, (res) => {
    els.apiKeyStatus.textContent = res && res.ok ? '✓ Valid OpenAI API key' : `✕ ${(res && res.error) || 'Invalid key'}`;
  });
});

els.testGeminiKeyBtn.addEventListener('click', () => {
  const key = cleanKey(els.geminiApiKey.value);
  if (!key) { els.apiKeyStatus.textContent = '⚠️ Paste your API key first.'; return; }
  els.apiKeyStatus.textContent = 'Checking Gemini key...';
  chrome.runtime.sendMessage({ type: 'VALIDATE_GEMINI_KEY', apiKey: key }, (res) => {
    els.apiKeyStatus.textContent = res && res.ok ? '✓ Valid Gemini API key' : `✕ ${(res && res.error) || 'Invalid key'}`;
  });
});

els.testGrokKeyBtn.addEventListener('click', () => {
  const key = cleanKey(els.grokApiKey.value);
  if (!key) { els.apiKeyStatus.textContent = '⚠️ Paste your API key first.'; return; }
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


// ---- Live AI + Attendance tabs: same data as the in-meeting panel, read from the active meeting tab ----
const $ = (id) => document.getElementById(id);
const txt = (t) => document.createTextNode(String(t == null ? '' : t));
function row(cls, ...kids) {
  const d = document.createElement('div');
  d.className = cls;
  kids.forEach((k) => d.appendChild(k));
  return d;
}
function span(cls, t) {
  const e = document.createElement('span');
  if (cls) e.className = cls;
  e.textContent = t;
  return e;
}
let lastSnap = null;
function renderSnapshot(res) {
  const noCall = !res || !res.ok;
  $('liveStatus').textContent = noCall ? 'Open Meet / Teams / Zoom in this window to use Live AI and Attendance.' : '';
  if (noCall) return;
  lastSnap = res;
  const tx = $('liveTx');
  tx.textContent = '';
  if (res.tx.length === 0) tx.textContent = 'Listening… turn captions on (💬 Toggle CC) to see speech here.';
  res.tx.forEach((x) => tx.appendChild(row('row', span('meta', `${x.speaker || 'Speaker'}${x.lang ? ' · ' + x.lang : ''}`), document.createElement('br'), txt(x.text))));
  tx.scrollTop = tx.scrollHeight;
  $('liveQ').textContent = res.q || '';
  $('liveA').textContent = res.a || 'No answer yet.';
  const att = res.att;
  $('attSummary').textContent = att ? `${att.presentCount} in call · ${att.totalCount} total tracked` : 'Join a call to track attendance';
  const list = $('attList');
  list.textContent = '';
  (att ? att.list : []).forEach((r) => {
    const b = span(`badge ${r.present ? 'in' : 'out'}`, r.present ? 'In Call' : 'Left');
    list.appendChild(row('row', span('', r.name + ' '), b, document.createElement('br'),
      span('meta', `Joined ${r.joinedStr} · Left ${r.leftStr} · Rejoins ${r.rejoinCount}/${r.leaveCount} · Total ${r.totalStr}`)));
  });
}
function refreshSnapshot() {
  sendToActiveTab({ type: 'POPUP_SNAPSHOT' }, renderSnapshot);
  // sendToActiveTab stays silent when no listener answers (no meeting tab)
  setTimeout(() => { if (!lastSnap) renderSnapshot(null); }, 600);
}
refreshSnapshot();
setInterval(refreshSnapshot, 2000);

$('liveCcBtn').addEventListener('click', () => sendToActiveTab({ type: 'POPUP_CC' }));
$('liveSendBtn').addEventListener('click', () => sendToActiveTab({ type: 'POPUP_SEND_CHAT' }));
$('liveCopyBtn').addEventListener('click', () => {
  const t = $('liveA').textContent.trim();
  if (t) navigator.clipboard.writeText(t).catch(() => {});
});
$('liveAskForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('liveAskInput').value.trim();
  if (!q) return;
  $('liveA').textContent = 'Thinking...';
  sendToActiveTab({ type: 'POPUP_ASK', question: q });
  $('liveAskInput').value = '';
});
$('attCopyBtn').addEventListener('click', () => {
  if (!lastSnap || !lastSnap.att) return;
  const lines = lastSnap.att.list.map((r) => `${r.name} | ${r.present ? 'Present' : 'Left'} | Joined: ${r.joinedStr} | Left: ${r.leftStr} | Rejoins: ${r.rejoinCount} | Total: ${r.totalStr}`);
  navigator.clipboard.writeText(lines.join('\n')).catch(() => {});
});
$('attCsvBtn').addEventListener('click', () => {
  sendToActiveTab({ type: 'POPUP_ATT_CSV' }, (res) => {
    if (!res || !res.csv) return;
    const url = URL.createObjectURL(new Blob([res.csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `meeting-attendance-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
});
