(() => {
  if (window !== window.top) return;
  if (window.__SNAP_VANISH_HUD__) return;
  window.__SNAP_VANISH_HUD__ = true;

  const MEETING_HOSTS = [
    'meet.google.com',
    'teams.microsoft.com',
    'teams.live.com',
    'teams.cloud.microsoft',
    'zoom.us',
    'discord.com',
    'jit.si',
    'whereby.com',
    'app.slack.com',
    'webex.com',
    'chime.aws',
    'gather.town',
    'riverside.fm',
    'streamyard.com',
    'daily.co',
    '8x8.vc',
    'talky.io',
    'around.co',
    'livekit.io',
    'ringcentral.com',
    'goto.com',
    'bluejeans.com',
  ];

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
    hudTheme: 'solid',
    autoSendChat: false,
  };

  let hostEl = null;
  let shadow = null;
  let pipWin = null;
  let isMounted = false;
  let hasCallActivity = false;
  let isScreenSharing = false;
  let isStealthHidden = false;
  let isTempCaptureHidden = false;
  let currentCfg = Object.assign({}, DEFAULT_SETTINGS);
  let latestState = {
    state: 'idle',
    vanished: false,
    looping: false,
    inCall: false,
    cleanCaptureActive: false,
    cleanCaptureProgress: 0,
    cleanRemainingSec: 0,
    hasCleanPlate: false,
    audioLevel: 0,
    handDetected: false,
  };

  function isMeetingSite() {
    const h = location.hostname;
    return MEETING_HOSTS.some((d) => h === d || h.endsWith('.' + d));
  }

  function postCmd(type) {
    window.postMessage({ source: 'SNAP_VANISH_BRIDGE', type }, '*');
  }

  function savePatch(patch) {
    Object.assign(currentCfg, patch);
    try {
      if (chrome && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set(patch);
      }
    } catch (_) {}
  }

  function mountHud() {
    if (isMounted && hostEl && hostEl.isConnected) return;
    isMounted = false;
    const parent = document.body || document.documentElement;
    if (!parent) return;
    isMounted = true;

    const smoochUrl = chrome.runtime.getURL('assets/fonts/smooch-sans-latin.woff2');
    const publicUrl = chrome.runtime.getURL('assets/fonts/public-sans-latin.woff2');
    const iconUrl = chrome.runtime.getURL('icons/icon48.png');

    hostEl = document.createElement('div');
    hostEl.id = `_m_${Math.random().toString(36).slice(2, 9)}`;
    hostEl.style.cssText = 'position:fixed;bottom:108px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;flex-direction:column;align-items:center;';
    hostEl.addEventListener('contextmenu', (e) => e.preventDefault());
    shadow = hostEl.attachShadow({ mode: 'closed' });

    shadow.innerHTML = `
      <style>
        @font-face {
          font-family: "Smooch Sans";
          src: url("${smoochUrl}") format("woff2");
          font-weight: 700 900;
          font-style: normal;
        }
        @font-face {
          font-family: "Public Sans";
          src: url("${publicUrl}") format("woff2");
          font-weight: 400 800;
          font-style: normal;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        .wrap {
          color: #0b0b12;
          font-family: "Public Sans", -apple-system, BlinkMacSystemFont, sans-serif;
          font-size: 12px;
          user-select: none;
          display: flex;
          flex-direction: column;
          align-items: center;
        }
        .pill {
          display: flex; align-items: center; justify-content: center; gap: 6px;
          background: #ffffff;
          border: 1.5px solid #0b0b12;
          border-radius: 999px; padding: 5px 10px;
          box-shadow: 2px 3px 0 #0b0b12;
          animation: popIn 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
        }
        @keyframes popIn {
          from { opacity: 0; transform: translateY(8px) scale(0.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .drag {
          cursor: grab; display: flex; align-items: center; gap: 6px;
          padding: 2px 6px 2px 2px; font-weight: 800; font-size: 11.5px; color: #0b0b12;
        }
        .drag:active { cursor: grabbing; }
        .logo-mini {
          width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid #0b0b12;
          object-fit: cover;
        }
        .dot { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid #0b0b12; background: #cbd5e1; flex-shrink: 0; }
        #hudHandText { display: inline-block; min-width: 64px; white-space: nowrap; }
        #hudStatus { display: inline-block; min-width: 68px; text-align: left; white-space: nowrap; }
        .notice { max-width: 380px; margin: 0 auto 6px; padding: 7px 11px; border-radius: 12px; background: #1f2937; color: #fff; border: 1px solid #f59e0b; font-size: 11.5px; font-weight: 600; line-height: 1.4; box-shadow: 0 6px 20px rgba(0,0,0,.35); }
        .pose-help { background: #0f172a !important; border: 1px solid #3b5bdb; border-radius: 10px; padding: 8px 10px; margin: 2px 0 6px; color: #f8fafc !important; }
        .pose-help * { color: #f8fafc !important; text-shadow: none !important; }
        .pose-help .pose-help-title, .pose-help b { color: #d9ff4e !important; font-weight: 800; }
        .pose-help-title { font-size: 11.5px; margin-bottom: 4px; }
        .pose-help ol { margin: 0 0 6px 16px; padding: 0; font-size: 11px; line-height: 1.5; }
        .pose-help li { opacity: 1 !important; }
        .pose-hint { font-size: 11px; font-weight: 700; background: #1e293b !important; border-radius: 7px; padding: 5px 8px; min-height: 28px; }
        .dot.active { background: #d9ff4e; }
        .dot.vanished { background: #ec4899; }
        .dot.looping { background: #1d4ed8; }
        .btn {
          border: 1.5px solid #0b0b12; border-radius: 999px; padding: 5px 11px;
          font-family: "Public Sans", sans-serif;
          font-size: 11px; font-weight: 800; letter-spacing: 0.03em; cursor: pointer;
          display: flex; align-items: center; gap: 4px;
          box-shadow: 1px 2px 0 #0b0b12;
          transition: transform 0.14s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.14s;
        }
        .btn:hover { transform: translate(-1px, -1px); box-shadow: 2px 3px 0 #0b0b12; }
        .btn:active { transform: translate(1px, 1px); box-shadow: 0 0 0 #0b0b12; }
        .btn-snap { background: #0b0b12; color: #ffffff; }
        .btn-snap.vanished { background: #d9ff4e; color: #0b0b12; }
        .btn-pose { background: #1d4ed8; color: #ffffff; }
        .btn-pose.looping { background: #ec4899; color: #ffffff; }
        .btn-icon {
          width: 27px; height: 27px; border-radius: 50%; border: 1.5px solid #0b0b12;
          background: #eef0ff; color: #0b0b12; cursor: pointer;
          display: grid; place-items: center; font-size: 12px; font-weight: 800;
          box-shadow: 1px 2px 0 #0b0b12; transition: background 0.14s;
        }
        .btn-icon:hover { background: #d9ff4e; }
        .drawer {
          display: none; margin-bottom: 10px; width: min(326px, calc(100vw - 24px));
          max-width: calc(100vw - 24px); max-height: calc(100vh - 76px); box-sizing: border-box;
          background: #eef0ff;
          border: 1.5px solid #0b0b12;
          border-radius: 18px; overflow: hidden;
          box-shadow: 3px 4px 0 #0b0b12;
          flex-direction: column;
          animation: popIn 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
        }
        .drawer.open { display: flex; }
        .ticker {
          background: #d9ff4e; border-bottom: 1.5px solid #0b0b12;
          overflow: hidden; white-space: nowrap; padding: 4px 0;
        }
        .ticker-track {
          display: inline-flex; gap: 9px; font-size: 9.5px; font-weight: 800;
          letter-spacing: 0.06em; color: #0b0b12;
          animation: marquee 13s linear infinite;
        }
        @keyframes marquee {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        .d-body { padding: 12px; display: flex; flex-direction: column; gap: 9px; overflow-y: auto; max-height: calc(100vh - 104px); }
        .d-head { display: flex; justify-content: space-between; align-items: center; }
        .d-title { font-family: "Smooch Sans", sans-serif; font-weight: 900; font-size: 22px; line-height: 0.9; display: flex; align-items: center; gap: 7px; }
        .badge {
          font-family: "Public Sans", sans-serif;
          font-size: 9.5px; padding: 2px 8px; border-radius: 99px; font-weight: 800;
          background: #ffffff; border: 1.5px solid #0b0b12; color: #0b0b12;
        }
        .badge.ok { background: #d9ff4e; }
        .sensors {
          display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
          background: #ffffff; border: 1.5px solid #0b0b12;
          border-radius: 12px; padding: 7px 9px; box-shadow: 1px 2px 0 #0b0b12;
        }
        .sensor-item { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; color: #0b0b12; }
        .mic-bar-bg { flex: 1; height: 6px; background: #e2e8f0; border: 1px solid #0b0b12; border-radius: 99px; overflow: hidden; }
        .mic-bar { height: 100%; width: 0%; background: linear-gradient(90deg, #1d4ed8, #d9ff4e); transition: width 0.08s; }
        .mode-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
        .mode-card {
          padding: 6px 4px; border-radius: 12px; border: 1.5px solid #0b0b12;
          background: #ffffff; color: #0b0b12; font-size: 10.5px; font-weight: 700;
          cursor: pointer; text-align: center; display: flex; flex-direction: column; gap: 2px;
          transition: all 0.14s;
        }
        .mode-card.active {
          background: #d9ff4e; box-shadow: 1px 2px 0 #0b0b12; font-weight: 800;
        }
        .row2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
        .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
        .lbl { font-size: 10.5px; font-weight: 700; color: #525866; display: flex; justify-content: space-between; align-items: center; }
        .lbl b { color: #0b0b12; background: #d9ff4e; border: 1px solid #0b0b12; border-radius: 999px; padding: 0 6px; font-size: 10px; }
        select {
          width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
          background: #ffffff; color: #0b0b12; border: 1.5px solid #0b0b12;
          border-radius: 999px; padding: 5px 8px; font-family: "Public Sans", sans-serif;
          font-size: 11px; font-weight: 700; outline: none; cursor: pointer;
        }
        input[type="range"] { width: 100%; accent-color: #1d4ed8; cursor: pointer; }
        .dirs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
        .dir {
          padding: 5px; border-radius: 999px; border: 1.5px solid #0b0b12;
          background: #ffffff; color: #0b0b12; font-size: 10.5px; font-weight: 700; cursor: pointer;
        }
        .dir.active { background: #d9ff4e; box-shadow: 1px 2px 0 #0b0b12; font-weight: 800; }
        .room-box {
          display: flex; flex-direction: column; gap: 5px;
          background: #ffffff; border: 1.5px solid #0b0b12;
          border-radius: 12px; padding: 8px 10px; box-shadow: 1px 2px 0 #0b0b12;
        }
        .room-btn {
          width: 100%; padding: 7px; border-radius: 999px; border: 1.5px solid #0b0b12;
          background: #1d4ed8; color: #ffffff; font-family: "Public Sans", sans-serif;
          font-size: 11px; font-weight: 800; cursor: pointer; box-shadow: 1px 2px 0 #0b0b12;
        }
        .room-btn:hover { filter: brightness(1.1); }
        .trow { display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 700; color: #0b0b12; }
        .minimized .pill > :not(.drag):not(.btn-min) { display: none; }
        .copilot-card {
          display: none;
          margin-bottom: 8px;
          width: min(820px, calc(100vw - 24px));
          max-width: calc(100vw - 24px);
          box-sizing: border-box;
          background: #eef0ff;
          color: #0b0b12;
          border: 1.5px solid #0b0b12;
          border-radius: 18px;
          padding: 8px 10px;
          box-shadow: 3px 4px 0 #0b0b12;
          flex-direction: column;
          gap: 6px;
        }
        .two-col-grid {
          display: grid;
          grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
          gap: 7px;
          align-items: stretch;
        }
        @media (max-width: 640px) { .two-col-grid { grid-template-columns: 1fr; } }
        .copilot-card .feat-card,
        .copilot-card .sensors,
        .copilot-card .room-box,
        .copilot-card .tx-pane,
        .copilot-card .ai-pane,
        .copilot-card .att-wrap {
          background: #ffffff;
          border: 1.5px solid #0b0b12;
          color: #0b0b12;
          box-shadow: 1px 2px 0 #0b0b12;
        }
        .copilot-card .feat-title,
        .copilot-card .trow,
        .copilot-card .sensor-item,
        .copilot-card .lbl,
        .copilot-card .copilot-q,
        .copilot-card .copilot-a,
        .copilot-card .att-table td { color: #0b0b12; }
        .copilot-card .sub-title,
        .copilot-card .tx-pane-title,
        .copilot-card .att-table th { color: #525866; }
        .copilot-card .tx-line { background: #f1f5f9; color: #0b0b12; border-left: 2px solid #1d4ed8; }
        .copilot-card .tx-line:hover { background: #e2e8f0; }
        .copilot-card .tx-meta { color: #1d4ed8; }
        .copilot-card .copilot-head { color: #0b0b12; }
        .copilot-card .hub-tabs { background: #ffffff; border: 1.5px solid #0b0b12; }
        .copilot-card .hub-tab { color: #525866; }
        .copilot-card .hub-tab.active { background: #d9ff4e; color: #0b0b12; }
        .copilot-card .copilot-chip { background: #ffffff; color: #0b0b12; border: 1.5px solid #0b0b12; }
        .copilot-card .copilot-chip:hover { background: #d9ff4e; color: #0b0b12; }
        .copilot-card .copilot-ask-row input { background: #ffffff; color: #0b0b12; border: 1.5px solid #0b0b12; }
        .copilot-card .copilot-ask-row button { background: #1d4ed8; color: #ffffff; border: 1.5px solid #0b0b12; }
        .copilot-card .mode-card,
        .copilot-card .dir,
        .copilot-card select,
        .copilot-card input[type="text"],
        .copilot-card input[type="password"] {
          background: #ffffff;
          color: #0b0b12;
          border: 1.5px solid #0b0b12;
        }
        .copilot-card .mode-card.active,
        .copilot-card .dir.active {
          background: #d9ff4e;
          color: #0b0b12;
          border-color: #0b0b12;
        }
        .copilot-card .badge {
          background: #ffffff;
          color: #0b0b12;
          border: 1.5px solid #0b0b12;
        }
        .copilot-card .badge.ok { background: #d9ff4e; color: #0b0b12; }
        .copilot-card .key-btn { background: #0b0b12; color: #d9ff4e; }
        .copilot-card .lbl b { background: #d9ff4e; color: #0b0b12; border-color: #0b0b12; }
        .copilot-card.open { display: flex; }
        .glass-ui .pill {
          background: linear-gradient(135deg, rgba(15, 23, 42, 0.88), rgba(30, 41, 59, 0.92));
          color: #f8fafc;
          backdrop-filter: blur(36px) saturate(195%);
          -webkit-backdrop-filter: blur(36px) saturate(195%);
          border: 1.5px solid rgba(255, 255, 255, 0.38);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.38), 0 10px 34px rgba(0, 0, 0, 0.26);
        }
        .glass-ui .drag,
        .glass-ui .btn-icon {
          color: #f8fafc;
        }
        .glass-ui .btn-icon {
          background: rgba(255, 255, 255, 0.14);
          border-color: rgba(255, 255, 255, 0.34);
          backdrop-filter: blur(12px);
        }
        .glass-ui .btn-icon:hover {
          background: #d9ff4e;
          color: #0b0b12;
        }
        .glass-ui .copilot-card {
          background: linear-gradient(160deg, rgba(15, 23, 42, 0.9), rgba(15, 23, 42, 0.94));
          color: #f8fafc;
          text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
          backdrop-filter: blur(40px) saturate(200%);
          -webkit-backdrop-filter: blur(40px) saturate(200%);
          border: 1.5px solid rgba(255, 255, 255, 0.38);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.36), 0 20px 52px rgba(0, 0, 0, 0.32);
        }
        .glass-ui .copilot-card .copilot-head,
        .glass-ui .copilot-card .feat-title,
        .glass-ui .copilot-card .trow,
        .glass-ui .copilot-card .sensor-item,
        .glass-ui .copilot-card .lbl,
        .glass-ui .copilot-card .copilot-q,
        .glass-ui .copilot-card .copilot-a,
        .glass-ui .copilot-card .att-table td { color: #f8fafc; }
        .glass-ui .copilot-card .sub-title,
        .glass-ui .copilot-card .tx-pane-title,
        .glass-ui .copilot-card .att-table th { color: #e2e8f0; }
        .glass-ui .copilot-card .feat-card,
        .glass-ui .copilot-card .sensors,
        .glass-ui .copilot-card .room-box,
        .glass-ui .copilot-card .tx-pane,
        .glass-ui .copilot-card .ai-pane,
        .glass-ui .copilot-card .att-wrap {
          background: rgba(2, 6, 23, 0.45);
          border: 1px solid rgba(255, 255, 255, 0.24);
          backdrop-filter: blur(18px);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16);
        }
        .glass-ui .copilot-card .tx-line { background: rgba(255, 255, 255, 0.1); color: #f8fafc; border-left-color: #38bdf8; }
        .glass-ui .copilot-card .tx-meta { color: #38bdf8; }
        .glass-ui .copilot-card .hub-tabs { background: rgba(15, 23, 42, 0.56); border-color: rgba(255, 255, 255, 0.26); }
        .glass-ui .copilot-card .hub-tab { color: #e2e8f0; }
        .glass-ui .copilot-card .hub-tab.active { background: #38bdf8; color: #0b0b12; }
        .glass-ui .copilot-card .copilot-chip,
        .glass-ui .copilot-card .mode-card,
        .glass-ui .copilot-card .dir,
        .glass-ui .copilot-card select,
        .glass-ui .copilot-card input[type="text"],
        .glass-ui .copilot-card input[type="password"] {
          background: rgba(255, 255, 255, 0.12);
          color: #f8fafc;
          border-color: rgba(255, 255, 255, 0.26);
          backdrop-filter: blur(10px);
        }
        .glass-ui .copilot-card .mode-card.active,
        .glass-ui .copilot-card .dir.active {
          background: rgba(217, 255, 78, 0.9);
          color: #0b0b12;
        }
        .glass-ui .copilot-card select option { background: #0f172a; color: #f8fafc; }
        .glass-ui .copilot-card input::placeholder { color: #cbd5e1; }
        .glass-ui .copilot-card .badge { background: rgba(255, 255, 255, 0.16); color: #f8fafc; border-color: rgba(255, 255, 255, 0.28); }
        .glass-ui .copilot-card .badge:not(.ok) { background: #422006; color: #fde68a; border-color: #f59e0b; font-weight: 800; }
        .glass-ui .copilot-card .badge.ok { background: #d9ff4e; color: #0b0b12; }
        .glass-ui .copilot-card .lbl { text-shadow: none; font-weight: 800; }
        .glass-ui .copilot-card, .glass-ui .copilot-card * { text-shadow: none; }
        .glass-ui .copilot-card .badge.ok { background: #d9ff4e; color: #0b0b12; }
        .glass-ui .copilot-card .key-btn { background: #d9ff4e; color: #0b0b12; }
        .feat-card {
          display: flex; flex-direction: column; gap: 5px;
          background: #ffffff; border: 1.5px solid #0b0b12;
          border-radius: 12px; padding: 6px 8px; box-shadow: 1px 2px 0 #0b0b12;
        }
        .feat-head { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px dashed rgba(148,163,184,0.45); padding-bottom: 4px; }
        .feat-title { font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #0b0b12; }
        .sub-title { font-size: 9.5px; font-weight: 700; color: #64748b; }
        .copilot-head { display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 800; color: #38bdf8; cursor: grab; touch-action: none; user-select: none; gap: 6px; }
        .copilot-head:active { cursor: grabbing; }
        .hub-tabs { display: inline-flex; gap: 4px; background: #1e293b; padding: 2px; border-radius: 8px; border: 1px solid #334155; }
        .hub-tab { background: transparent; color: #94a3b8; border: 0; border-radius: 6px; padding: 3px 8px; font-size: 10px; font-weight: 800; cursor: pointer; }
        .hub-tab.active { background: #38bdf8; color: #0b0b12; }
        .hub-panel { display: none; flex-direction: column; gap: 8px; min-height: 305px; }
        .hub-panel.active { display: flex; }
        .copilot-split { display: grid; grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.25fr); gap: 8px; }
        @media (max-width: 540px) { .copilot-split { grid-template-columns: 1fr; } }
        .tx-pane { background: #0f172a; border: 1px solid #1e293b; border-radius: 10px; padding: 7px; display: flex; flex-direction: column; gap: 5px; height: 225px; overflow-y: auto; overscroll-behavior: contain; }
        .tx-pane-title { font-size: 9.5px; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.04em; }
        .tx-line { font-size: 11px; line-height: 1.35; color: #cbd5e1; padding: 4px 6px; border-radius: 6px; background: rgba(30, 41, 59, 0.55); cursor: pointer; border-left: 2px solid #475569; }
        .tx-line:hover { border-left-color: #38bdf8; background: rgba(30, 41, 59, 0.95); }
        .tx-meta { font-size: 9.5px; font-weight: 800; color: #38bdf8; display: flex; justify-content: space-between; gap: 4px; }
        .ai-pane { background: #0f172a; border: 1px solid #1e293b; border-radius: 10px; padding: 8px; display: flex; flex-direction: column; gap: 6px; height: 225px; overflow-y: auto; overscroll-behavior: contain; }
        .att-table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
        .att-table th { text-align: left; color: #94a3b8; font-weight: 800; padding: 4px 5px; border-bottom: 1px solid #334155; font-size: 9.5px; text-transform: uppercase; }
        .att-table td { padding: 5px; border-bottom: 1px solid #1e293b; color: #e2e8f0; vertical-align: middle; }
        .att-badge { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 9.5px; font-weight: 800; }
        .att-badge.in { background: rgba(74, 222, 128, 0.16); color: #4ade80; }
        .att-badge.out { background: rgba(248, 113, 113, 0.16); color: #f87171; }
        .copilot-actions { display: flex; gap: 5px; flex-wrap: wrap; }
        .copilot-chip { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; border-radius: 6px; padding: 3px 7px; font-size: 10px; font-weight: 800; cursor: pointer; }
        .copilot-chip:hover { border-color: #38bdf8; color: #38bdf8; }
        .d-head { display: flex; justify-content: space-between; align-items: center; cursor: grab; touch-action: none; user-select: none; }
        .d-head:active { cursor: grabbing; }
        .drag {
          cursor: grab; display: flex; align-items: center; gap: 6px;
          padding: 2px 6px 2px 2px; font-weight: 800; font-size: 11.5px; color: #0b0b12;
          touch-action: none; user-select: none;
        }
        .copilot-q { font-size: 11.5px; color: #cbd5e1; font-weight: 600; border-left: 2px solid #c7fb03; padding-left: 8px; }
        .copilot-a { font-size: 12.5px; line-height: 1.45; color: #ffffff; white-space: pre-wrap; }
        .copilot-ask-row { display: flex; gap: 6px; }
        .copilot-ask-row input { flex: 1; min-width: 0; background: #1e293b; color: #fff; border: 1px solid #334155; border-radius: 8px; padding: 6px 8px; font-size: 11.5px; outline: none; }
        .copilot-ask-row button { background: #c7fb03; color: #0b0b12; border: 0; border-radius: 8px; padding: 6px 10px; font-size: 11px; font-weight: 800; cursor: pointer; }
        .key-row { display: flex; gap: 5px; align-items: center; }
        .key-row input { flex: 1; min-width: 0; background: #fff; color: #0b0b12; border: 1.5px solid #0b0b12; border-radius: 8px; padding: 5px 7px; font-size: 11px; }
        .key-btn { background: #0b0b12; color: #d9ff4e; border: 0; border-radius: 8px; padding: 5px 8px; font-size: 10.5px; font-weight: 800; cursor: pointer; }
        .hud-tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; }
        .hud-tab { padding: 5px 4px; border-radius: 999px; border: 1.5px solid #0b0b12; background: #fff; color: #0b0b12; font-size: 10.5px; font-weight: 800; cursor: pointer; }
        .hud-tab.active { background: #d9ff4e; box-shadow: 1px 2px 0 #0b0b12; }
        .hud-panel { display: none; flex-direction: column; gap: 8px; }
        .hud-panel.active { display: flex; }
      </style>
      <div class="wrap" id="wrap">
        <div class="copilot-card" id="copilotCard">
          <div class="copilot-head" id="copilotDragHead" title="Drag Vanish FX Hub">
            <span>🤖 VANISH FX <small id="copilotTranscriptCount" style="color:#94a3b8;font-weight:600;margin-left:4px;">🎙️ 0</small> <small id="copilotLangBadge" style="color:#fbbf24;font-weight:700;margin-left:4px;">🌐 Auto</small> <small id="attCountBadge" style="color:#4ade80;font-weight:700;margin-left:4px;">👥 0</small></span>
            <div class="hub-tabs">
              <button type="button" class="hub-tab active" data-hubtab="cam">🫰 Camera &amp; FX</button>
              <button type="button" class="hub-tab" data-hubtab="ai">🧠 Live AI</button>
              <button type="button" class="hub-tab" data-hubtab="att">👥 Attendance</button>
              <button type="button" class="hub-tab" data-hubtab="cfg">⚙ Settings</button>
            </div>
            <div style="display:flex;align-items:center;gap:4px;">
              <button type="button" class="copilot-chip" id="hudQuickSnapBtn" title="Quick Snap Vanish / Return from any tab" style="padding:2px 7px;">🫰 Snap</button>
              <button type="button" id="copilotClose" style="background:transparent;border:0;color:#94a3b8;font-weight:800;cursor:pointer;font-size:13px;">✕</button>
            </div>
          </div>
          <div class="hub-panel" data-hubpanel="ai">
            <div class="copilot-actions" style="justify-content:space-between;align-items:center;">
              <span style="font-size:10px;font-weight:800;color:#4ade80;">● AUTO LIVE AI</span>
              <div style="display:flex;gap:4px;align-items:center;">
                <button type="button" class="copilot-chip" id="copilotCcBtn" title="Toggle meeting live captions">💬 CC</button>
                <select id="hubListenLang" class="copilot-chip" title="Spoken language" style="padding:2px 5px;background:#1e293b;color:#fbbf24;border:1px solid #334155;border-radius:6px;font-size:10px;font-weight:800;width:auto;">
                  <option value="auto">🎙️ Auto</option>
                  <option value="en-US">🎙️ English</option>
                  <option value="bn-BD">🎙️ বাংলা</option>
                  <option value="hi-IN">🎙️ हिन्दी</option>
                  <option value="ar-SA">🎙️ العربية</option>
                </select>
                <button type="button" class="copilot-chip" id="copilotSendChatBtn" title="Send AI answer/resource to meeting chat">📨 Send Chat</button>
                <button type="button" class="copilot-chip" id="copilotCopyBtn" title="Copy AI output">📋 Copy</button>
              </div>
            </div>
            <div class="copilot-split">
              <div class="tx-pane" id="txPane">
                <div class="tx-pane-title">Live Speakers</div>
                <div id="txList" style="display:flex;flex-direction:column;gap:4px;"><span style="font-size:10.5px;color:#64748b;">Listening automatically in meeting...</span></div>
              </div>
              <div class="ai-pane">
                <div class="copilot-q" id="copilotQ">Auto-detecting questions &amp; suggestions...</div>
                <div class="copilot-a" id="copilotA"></div>
              </div>
            </div>
            <button type="button" id="copilotSwitchFree" style="display:none;background:#38bdf8;color:#0b0b12;border:0;border-radius:8px;padding:6px 10px;font-size:11px;font-weight:800;cursor:pointer;">⚡ Switch to Free ChatGPT &amp; Retry</button>
            <form class="copilot-ask-row" id="copilotForm">
              <input type="text" id="copilotManualInput" placeholder="Optional: ask privately (or Alt+Shift+C for Screen AI)..." />
              <button type="submit">Ask</button>
            </form>
          </div>
          <div class="hub-panel" data-hubpanel="att">
            <div class="copilot-actions" style="justify-content:space-between;align-items:center;">
              <span id="attSummaryLine" style="font-size:10.5px;font-weight:700;color:#cbd5e1;">Tracking participants...</span>
              <div style="display:flex;gap:5px;align-items:center;">
                <button type="button" class="copilot-chip" id="attPrevBtn">◀</button>
                <span id="attPageLabel" style="font-size:10px;font-weight:800;">1/1</span>
                <button type="button" class="copilot-chip" id="attNextBtn">▶</button>
                <button type="button" class="copilot-chip" id="attCopyBtn">📋 Copy</button>
                <button type="button" class="copilot-chip" id="attCsvBtn" style="color:#4ade80;">📥 Export CSV</button>
              </div>
            </div>
            <div class="att-wrap" style="height:265px;overflow-y:auto;border-radius:10px;padding:4px;">
              <table class="att-table">
                <thead>
                  <tr><th>Participant</th><th>Status</th><th>Joined</th><th>Left</th><th>Rejoins</th><th>Total</th></tr>
                </thead>
                <tbody id="attTableBody">
                  <tr><td colspan="6" style="color:#64748b;text-align:center;padding:10px;">Join a call to track attendance</td></tr>
                </tbody>
              </table>
            </div>
          </div>
          <div class="hub-panel active" data-hubpanel="cam">
            <div class="d-head" style="cursor:default;">
              <div style="font-weight:800;font-size:12px;display:flex;align-items:center;gap:6px;">
                Camera &amp; Studio FX <span class="badge" id="hudRoomBadge">Auto Room</span>
                <button type="button" class="btn btn-snap" id="hudSnapBtn" style="padding:3px 9px;font-size:10px;">🫰 <span>Snap</span></button>
                <button type="button" class="btn btn-pose" id="hudPoseBtn" title="Record a few natural seconds that replay while you step away. Press again to stop." style="padding:3px 9px;font-size:10px;">∞ <span>Pose</span></button>
              </div>
              <div class="sensors" style="padding:4px 8px;gap:8px;flex:1;max-width:220px;margin:0 8px;">
                <div class="sensor-item">
                  <span id="hudHandIcon">✋</span>
                  <span id="hudHandText">No hand</span>
                </div>
                <div class="sensor-item" style="flex:1;">
                  <span>🎙️</span>
                  <div class="mic-bar-bg"><div class="mic-bar" id="hudMicBar"></div></div>
                </div>
              </div>
              <label style="display:flex;align-items:center;gap:5px;font-size:11px;font-weight:800;cursor:pointer;">
                <input type="checkbox" id="hudEnabled" checked /> Enabled
              </label>
            </div>
            <div class="two-col-grid">
            <div class="feat-card">
              <div class="feat-head">
                <span class="feat-title">Main · Vanish &amp; Pose</span>
                <span class="sub-title">Trigger &amp; Action</span>
              </div>
              <div class="mode-grid" id="hudTriggerGrid">
                <button type="button" class="mode-card active" data-mode="snap">🫰<span>Finger Snap</span></button>
                <button type="button" class="mode-card" data-mode="sound">👏<span>Clap / Sound</span></button>
                <button type="button" class="mode-card" data-mode="wave">👋<span>Hand Wave</span></button>
                <button type="button" class="mode-card" data-mode="manual">⌨️<span>Manual / Hotkey</span></button>
              </div>
              <div class="row2">
                <div class="field">
                  <span class="lbl" title="What your snap / clap / wave / hotkey does">Snap / hotkey does</span>
                  <select id="hudAction">
                    <option value="vanish">Vanish (Empty Room)</option>
                    <option value="loop">Start / stop Pose (AFK)</option>
                  </select>
                </div>
                <div class="field">
                  <span class="lbl">Dust direction</span>
                  <div class="dirs" id="hudDirs">
                    <button type="button" class="dir active" data-dir="right">R</button>
                    <button type="button" class="dir" data-dir="left">L</button>
                    <button type="button" class="dir" data-dir="up">U</button>
                    <button type="button" class="dir" data-dir="swirl">S</button>
                  </div>
                </div>
              </div>
              <div class="row2">
                <div class="field">
                  <span class="lbl"><span>Trigger sensitivity</span><b id="hudSensVal">6</b></span>
                  <input type="range" id="hudSens" min="1" max="10" step="1" value="6" />
                </div>
                <div class="field">
                  <span class="lbl"><span>Disappear speed</span><b id="hudDurVal">2.2s</b></span>
                  <input type="range" id="hudDur" min="1.0" max="4.0" step="0.2" value="2.2" />
                </div>
              </div>
              <div class="pose-help">
                <div class="pose-help-title">∞ Pose · look present while you step away</div>
                <ol>
                  <li>Press <b>POSE</b> (top bar) to record</li>
                  <li>Sit naturally, look at the camera for <b id="hudPoseHelpSecs">3</b>s</li>
                  <li>When it says <b>Pose on</b>, you can step away</li>
                  <li>Press <b>STOP</b> to come back smoothly</li>
                </ol>
                <div class="pose-hint" id="hudPoseHint">Press POSE, then sit naturally for 3s.</div>
              </div>
              <div class="row2">
                <div class="field">
                  <span class="lbl" title="How many seconds of you sitting naturally get recorded and replayed"><span>Recording length</span><b id="hudPoseDurVal">3s</b></span>
                  <input type="range" id="hudPoseDur" min="3" max="10" step="1" value="3" />
                </div>
                <div class="field">
                  <span class="lbl" title="Which part of the picture is replayed">What to loop</span>
                  <select id="hudPosePart">
                    <option value="full">Whole picture (best)</option>
                    <option value="upper">Face &amp; upper body</option>
                  </select>
                </div>
              </div>
              <div class="row2">
                <div class="field">
                  <span class="lbl"><span>Empty room time</span><b id="hudCleanDurVal">3s</b></span>
                  <input type="range" id="hudCleanDur" min="2" max="10" step="1" value="3" />
                </div>
                <div class="field" style="justify-content:flex-end;">
                  <button type="button" class="room-btn" id="hudCaptureRoom">📸 Save Empty Room</button>
                </div>
              </div>
              <div class="lbl" id="hudCaptureStatus">Step out of view to save your real empty room</div>
            </div>
            <div class="feat-card">
              <div class="feat-head">
                <span class="feat-title">Main · Studio FX</span>
                <span class="sub-title">Shaders &amp; Overlays</span>
              </div>
              <div class="row2">
                <div class="field">
                  <span class="lbl">Camera Mode</span>
                  <select id="hudFxMode">
                    <option value="none">Normal Camera</option>
                    <option value="privacyBlur">Privacy Room Blur</option>
                    <option value="privacyDark">Privacy Dark Studio</option>
                    <option value="cinema">Cinema Studio Light</option>
                    <option value="hologram">Hologram Mode</option>
                    <option value="cyberpunk">Cyberpunk Neon</option>
                    <option value="echo">Motion Echo Trails</option>
                  </select>
                </div>
                <div class="field">
                  <span class="lbl">Presenter Badge</span>
                  <input type="text" id="hudPresenterName" placeholder="e.g. Alex · Host" maxlength="36" style="padding:5px 8px;border-radius:8px;font-size:11px;" />
                </div>
              </div>
              <div class="row2">
                <label class="trow"><span>Auto-Framing</span><input type="checkbox" id="hudAutoFrame" /></label>
                <label class="trow"><span>Gesture Laser</span><input type="checkbox" id="hudLaserPointer" /></label>
              </div>
              <div class="row2">
                <label class="trow"><span>Hand Energy Orb</span><input type="checkbox" id="hudArOrb" /></label>
                <label class="trow"><span>Voice Aura</span><input type="checkbox" id="hudVoiceAura" /></label>
              </div>
              </div>
            </div>
          </div>
          <div class="hub-panel" data-hubpanel="cfg">
            <div class="two-col-grid">
            <div class="feat-card">
              <div class="feat-head">
                <span class="feat-title">AI Copilot &amp; API Keys</span>
                <span class="sub-title">Auto-Fallback Ready</span>
              </div>
              <label class="trow"><span>🤖 Auto Live AI (Questions + Coach)</span><input type="checkbox" id="hudCopilotEnabled" /></label>
              <label class="trow"><span>📨 Auto-Send Resource Links to Chat</span><input type="checkbox" id="hudAutoSendChat" /></label>
              <div class="row2">
                <div class="field">
                  <span class="lbl">Primary AI Engine</span>
                  <select id="hudAiProvider">
                    <option value="gemini">Google Gemini</option>
                    <option value="openai_api">ChatGPT / OpenAI</option>
                    <option value="grok">xAI Grok</option>
                  </select>
                </div>
                <div class="field">
                  <span class="lbl">Answer Language</span>
                  <select id="hudAnswerLang">
                    <option value="auto">Same Language</option>
                    <option value="English">English</option>
                    <option value="Bengali (বাংলা)">Bengali (বাংলা)</option>
                    <option value="Arabic (العربية)">Arabic (العربية)</option>
                    <option value="Hindi (हिन्दी)">Hindi (हिन्दी)</option>
                    <option value="Urdu (اردو)">Urdu (اردو)</option>
                    <option value="Spanish">Spanish</option>
                    <option value="French">French</option>
                    <option value="German">German</option>
                    <option value="Japanese">Japanese</option>
                    <option value="Chinese">Chinese</option>
                  </select>
                </div>
              </div>
              <div class="field">
                <span class="lbl">Voice Listen Language</span>
                <select id="hudListenLang">
                  <option value="auto">Auto (English / Bangla / Hindi)</option>
                  <option value="en-US">English (en-US)</option>
                  <option value="bn-BD">Bengali (bn-BD)</option>
                  <option value="ar-SA">Arabic (ar-SA)</option>
                  <option value="hi-IN">Hindi (hi-IN)</option>
                  <option value="ur-PK">Urdu (ur-PK)</option>
                  <option value="es-ES">Spanish (es-ES)</option>
                  <option value="fr-FR">French (fr-FR)</option>
                  <option value="de-DE">German (de-DE)</option>
                  <option value="ja-JP">Japanese (ja-JP)</option>
                  <option value="zh-CN">Chinese (zh-CN)</option>
                </select>
              </div>
              <div class="key-row" id="hudApiKeyRow">
                <input type="password" id="hudOpenaiKey" placeholder="sk-... OpenAI API Key" />
                <button type="button" class="key-btn" id="hudTestKeyBtn">Test</button>
              </div>
              <div class="key-row" id="hudGeminiKeyRow" style="display:none;">
                <input type="password" id="hudGeminiKey" placeholder="AIza... / AQ... Gemini Key" />
                <button type="button" class="key-btn" id="hudTestGeminiBtn">Test</button>
              </div>
              <div class="key-row" id="hudGrokKeyRow" style="display:none;">
                <input type="password" id="hudGrokKey" placeholder="xai-... Grok API Key" />
                <button type="button" class="key-btn" id="hudTestGrokBtn">Test</button>
              </div>
              <input type="text" id="hudCopilotRole" placeholder="Your Role Context (e.g. Senior QA Lead)" maxlength="80" style="width:100%;padding:5px 7px;border-radius:8px;font-size:11px;" />
              <div class="lbl" id="hudKeyStatus">API key required (OpenAI, Gemini, or Grok)</div>
            </div>
            <div class="feat-card">
              <div class="feat-head">
                <span class="feat-title">UI &amp; Controls</span>
                <span class="sub-title">Theme &amp; Shortcuts</span>
              </div>
              <div class="row2">
                <div class="field">
                  <span class="lbl">UI Appearance</span>
                  <select id="hudThemeSelect">
                    <option value="solid">Solid</option>
                    <option value="glass">Glassy Screen (Default)</option>
                  </select>
                </div>
                <div class="field">
                  <span class="lbl">Shortcut</span>
                  <select id="hudHotkey">
                    <option value="Alt+Shift+S">Alt+Shift+S</option>
                    <option value="Alt+Shift+V">Alt+Shift+V</option>
                    <option value="Alt+Shift+X">Alt+Shift+X</option>
                    <option value="Ctrl+Shift+S">Ctrl+Shift+S</option>
                  </select>
                </div>
              </div>
              <div class="row2">
                <label class="trow"><span>Auto-mute extension audio</span><input type="checkbox" id="hudAutoMute" checked /></label>
                <label class="trow"><span>Require mic snap click</span><input type="checkbox" id="hudAudioConfirm" checked /></label>
              </div>
            </div>
            </div>
          </div>
        </div>

        <div class="notice" id="hudNotice" style="display:none"></div>
        <div class="pill">
          <div class="drag" id="dragHandle" title="Drag VANISH bar">
            <img src="${iconUrl}" class="logo-mini" alt="" />
            <span class="dot" id="hudDot"></span>
            <span id="hudStatus">VANISH</span>
          </div>
          <button type="button" class="btn btn-snap" id="hudCamBtn" title="Open Camera &amp; FX">🫰 <span>Camera &amp; FX</span></button>
          <button type="button" class="btn btn-pose" id="hudCopilotBtn" title="Open Live AI">🧠 <span>Live AI</span></button>
          <button type="button" class="btn" id="hudAttBtn" title="Open Attendance" style="background:#0ea5e9;color:#fff;">👥 <span>Attendance</span></button>
          <button type="button" class="btn-icon" id="hudGearBtn" title="Open Setting" style="width:auto;padding:0 9px;border-radius:999px;font-size:10.5px;display:inline-flex;gap:3px;">⚙ <span>Setting</span></button>
          <a class="btn-icon" id="hudHomeBtn" href="https://vanish.sqatesting.com/" target="_blank" rel="noopener noreferrer" title="Visit Vanish FX Website" style="text-decoration:none;">🏠</a>
          <button type="button" class="btn-icon btn-min" id="hudMinBtn" title="Minimize">_</button>
        </div>
      </div>
    `;

    parent.appendChild(hostEl);
    bindEvents();
    hydrateUI();
    renderState();
  }

  function triggerSnapSmart() {
    if (latestState.inCall) {
      postCmd('TOGGLE_SNAP');
      return;
    }
    const camBtn = document.querySelector(
      'button[aria-label*="Turn on camera" i], button[data-tid="toggle-video"][aria-pressed="false"]'
    );
    if (camBtn) {
      camBtn.click();
      setTimeout(() => postCmd('TOGGLE_SNAP'), 1400);
    } else if (shadow) {
      const st = shadow.getElementById('hudStatus');
      if (st) {
        st.textContent = 'Cam Off';
        setTimeout(renderState, 1800);
      }
    }
  }

  // Typing in a HUD text field must not reach Meet's global shortcuts (e.g. "c" toggles captions).
  // Registered once, in the window capture phase (content scripts run at document_start, ahead of Meet).
  function guardHudKeys() {
    if (window.__vanishKeyGuard) return;
    window.__vanishKeyGuard = true;
    const block = (e) => {
      if (!hostEl || !shadow || !e.composedPath().includes(hostEl)) return;
      const a = shadow.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)) {
        e.stopImmediatePropagation(); // keep default so the character is still typed
      }
    };
    ['keydown', 'keyup', 'keypress'].forEach((t) => window.addEventListener(t, block, true));
  }

  function bindEvents() {
    guardHudKeys();
    const q = (id) => shadow.getElementById(id);
    q('hudSnapBtn').addEventListener('click', triggerSnapSmart);
    if (q('hudQuickSnapBtn')) q('hudQuickSnapBtn').addEventListener('click', triggerSnapSmart);
    q('hudPoseBtn').addEventListener('click', () => postCmd('TOGGLE_LOOP'));
    if (q('hudPipBtn')) q('hudPipBtn').addEventListener('click', togglePipController);
    q('hudCaptureRoom').addEventListener('click', () => postCmd('CAPTURE_CLEAN_ROOM'));
    function openHubTab(tabName) {
      q('copilotCard').classList.add('open');
      shadow.querySelectorAll('.hub-tab').forEach((b) => b.classList.toggle('active', b.dataset.hubtab === tabName));
      shadow.querySelectorAll('.hub-panel').forEach((p) => p.classList.toggle('active', p.dataset.hubpanel === tabName));
      keepHostInViewport();
    }
    function toggleHubTab(tabName) {
      const isOpen = q('copilotCard').classList.contains('open');
      const isSame = shadow.querySelector(`.hub-tab[data-hubtab="${tabName}"]`)?.classList.contains('active');
      if (isOpen && isSame) q('copilotCard').classList.remove('open');
      else openHubTab(tabName);
    }
    if (q('hudCamBtn')) q('hudCamBtn').addEventListener('click', () => toggleHubTab('cam'));
    if (q('hudAttBtn')) q('hudAttBtn').addEventListener('click', () => toggleHubTab('att'));
    q('hudGearBtn').addEventListener('click', () => toggleHubTab('cfg'));
    q('hudMinBtn').addEventListener('click', () => {
      const isMin = q('wrap').classList.toggle('minimized');
      q('hudMinBtn').textContent = isMin ? '⤢' : '_';
      q('hudMinBtn').title = isMin ? 'Expand' : 'Minimize';
      if (isMin) q('copilotCard').classList.remove('open');
    });

    q('hudEnabled').addEventListener('change', (e) => savePatch({ enabled: e.target.checked }));
    q('hudThemeSelect').addEventListener('change', (e) => {
      savePatch({ hudTheme: e.target.value });
      q('wrap').classList.toggle('glass-ui', e.target.value === 'glass');
    });
    q('hudAction').addEventListener('change', (e) => savePatch({ vanishAction: e.target.value }));
    q('hudHotkey').addEventListener('change', (e) => savePatch({ hotkey: e.target.value }));
    q('hudFxMode').addEventListener('change', (e) => savePatch({ fxMode: e.target.value }));
    q('hudPresenterName').addEventListener('input', (e) => savePatch({ presenterName: e.target.value }));
    q('hudAutoFrame').addEventListener('change', (e) => savePatch({ autoFrame: e.target.checked }));
    q('hudLaserPointer').addEventListener('change', (e) => savePatch({ laserPointer: e.target.checked }));
    q('hudArOrb').addEventListener('change', (e) => savePatch({ arOrb: e.target.checked }));
    q('hudVoiceAura').addEventListener('change', (e) => savePatch({ voiceAura: e.target.checked }));
    q('hudAutoMute').addEventListener('change', (e) => savePatch({ autoMute: e.target.checked }));
    q('hudAudioConfirm').addEventListener('change', (e) => savePatch({ audioConfirm: e.target.checked }));

    q('hudCopilotBtn').addEventListener('click', () => {
      const isOpen = q('copilotCard').classList.contains('open');
      const isAi = shadow.querySelector('.hub-tab[data-hubtab="ai"]')?.classList.contains('active');
      if (isOpen && isAi) {
        q('copilotCard').classList.remove('open');
      } else {
        openHubTab('ai');
      }
    });
    q('copilotClose').addEventListener('click', () => {
      q('copilotCard').classList.remove('open');
      keepHostInViewport();
    });
    shadow.querySelectorAll('.hub-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.hubtab;
        shadow.querySelectorAll('.hub-tab').forEach((b) => b.classList.toggle('active', b === btn));
        shadow.querySelectorAll('.hub-panel').forEach((p) => p.classList.toggle('active', p.dataset.hubpanel === t));
        keepHostInViewport();
      });
    });
    q('attPrevBtn').addEventListener('click', () => {
      if (attPage > 0) {
        attPage -= 1;
        if (attendanceTracker) renderAttendance(attendanceTracker.getSummary());
      }
    });
    q('attNextBtn').addEventListener('click', () => {
      attPage += 1;
      if (attendanceTracker) renderAttendance(attendanceTracker.getSummary());
    });
    q('attCopyBtn').addEventListener('click', () => {
      if (!attendanceTracker) return;
      const summary = attendanceTracker.getSummary();
      const lines = summary.list.map(
        (r) => `${r.name} | ${r.present ? 'Present' : 'Left'} | Joined: ${r.joinedStr} | Left: ${r.leftStr} | Rejoins: ${r.rejoinCount} | Total: ${r.totalStr}`
      );
      navigator.clipboard.writeText(lines.join('\n')).then(() => {
        q('attCopyBtn').textContent = '✓ Copied';
        setTimeout(() => { q('attCopyBtn').textContent = '📋 Copy'; }, 1400);
      }).catch(() => {});
    });
    q('attCsvBtn').addEventListener('click', () => {
      if (!attendanceTracker) return;
      const csv = attendanceTracker.exportCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meeting-attendance-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    });
    q('copilotCcBtn').addEventListener('click', () => {
      const ccBtn =
        document.querySelector('button[aria-label*="Turn on captions" i], button[aria-label*="Turn off captions" i], button[data-tid="toggle-captions-button"]') ||
        document.querySelector('button[aria-label*="Captions and translation" i], button[aria-label*="subtitle" i]');
      if (ccBtn) {
        ccBtn.click();
        setTimeout(syncCcChip, 350);
      }
    });
    q('copilotCopyBtn').addEventListener('click', () => {
      const txt = (q('copilotA').textContent || '').trim();
      if (!txt) return;
      navigator.clipboard.writeText(txt).then(() => {
        q('copilotCopyBtn').textContent = '✓ Copied';
        setTimeout(() => { q('copilotCopyBtn').textContent = '📋 Copy'; }, 1400);
      }).catch(() => {});
    });
    if (q('copilotSendChatBtn')) {
      q('copilotSendChatBtn').addEventListener('click', () => {
        const txt = (q('copilotA').textContent || '').trim();
        if (!txt) return;
        const ok = sendToMeetingChat(txt);
        q('copilotSendChatBtn').textContent = ok ? '✓ Sent!' : '⚠ Open Chat';
        setTimeout(() => { q('copilotSendChatBtn').textContent = '📨 Send Chat'; }, 1600);
      });
    }
    if (q('hudAutoSendChat')) {
      q('hudAutoSendChat').addEventListener('change', (e) => savePatch({ autoSendChat: e.target.checked }));
    }
    q('copilotForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = (q('copilotManualInput').value || '').trim();
      if (!val) return;
      q('copilotManualInput').value = '';
      askCopilot(val);
    });
    q('hudCopilotEnabled').addEventListener('change', (e) => {
      savePatch({ aiCopilotEnabled: e.target.checked });
      syncCopilotListener();
    });
    q('hudAiProvider').addEventListener('change', (e) => {
      savePatch({ aiProvider: e.target.value });
      hydrateUI();
      syncCopilotListener();
    });
    q('hudAnswerLang').addEventListener('change', (e) => savePatch({ answerLang: e.target.value }));
    q('hudListenLang').addEventListener('change', (e) => {
      savePatch({ listenLang: e.target.value });
      if (q('hubListenLang')) q('hubListenLang').value = e.target.value;
      syncCopilotListener();
    });
    if (q('hubListenLang')) {
      q('hubListenLang').addEventListener('change', (e) => {
        savePatch({ listenLang: e.target.value });
        if (q('hudListenLang')) q('hudListenLang').value = e.target.value;
        syncCopilotListener();
      });
    }
    q('hudOpenaiKey').addEventListener('input', (e) => {
      savePatch({ openaiApiKey: e.target.value.replace(/^\s*bearer\s+/i, '').replace(/["'`\s]+/g, '') });
      syncCopilotListener();
    });
    q('hudGeminiKey').addEventListener('input', (e) => {
      savePatch({ geminiApiKey: e.target.value.replace(/^\s*bearer\s+/i, '').replace(/["'`\s]+/g, '') });
      syncCopilotListener();
    });
    q('hudGrokKey').addEventListener('input', (e) => {
      savePatch({ grokApiKey: e.target.value.replace(/^\s*bearer\s+/i, '').replace(/["'`\s]+/g, '') });
      syncCopilotListener();
    });
    q('hudCopilotRole').addEventListener('input', (e) => savePatch({ copilotRole: e.target.value }));
    q('hudTestKeyBtn').addEventListener('click', () => {
      const key = (q('hudOpenaiKey').value || '').trim();
      q('hudKeyStatus').textContent = 'Checking OpenAI key...';
      chrome.runtime.sendMessage({ type: 'VALIDATE_OPENAI_KEY', apiKey: key }, (res) => {
        q('hudKeyStatus').textContent = res && res.ok ? '✓ Valid OpenAI API key' : `✕ ${(res && res.error) || 'Invalid key'}`;
      });
    });
    q('hudTestGeminiBtn').addEventListener('click', () => {
      const key = (q('hudGeminiKey').value || '').trim();
      q('hudKeyStatus').textContent = 'Checking Gemini key...';
      chrome.runtime.sendMessage({ type: 'VALIDATE_GEMINI_KEY', apiKey: key }, (res) => {
        q('hudKeyStatus').textContent = res && res.ok ? '✓ Valid Gemini API key' : `✕ ${(res && res.error) || 'Invalid key'}`;
      });
    });
    q('hudTestGrokBtn').addEventListener('click', () => {
      const key = (q('hudGrokKey').value || '').trim();
      q('hudKeyStatus').textContent = 'Checking Grok key...';
      chrome.runtime.sendMessage({ type: 'VALIDATE_GROK_KEY', apiKey: key }, (res) => {
        q('hudKeyStatus').textContent = res && res.ok ? '✓ Valid Grok API key' : `✕ ${(res && res.error) || 'Invalid key'}`;
      });
    });

    shadow.querySelectorAll('.mode-card').forEach((card) => {
      card.addEventListener('click', () => {
        const mode = card.dataset.mode;
        shadow.querySelectorAll('.mode-card').forEach((c) => c.classList.toggle('active', c === card));
        savePatch({ triggerMode: mode });
      });
    });

    q('hudSens').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      q('hudSensVal').textContent = v;
      savePatch({ sensitivity: v });
    });
    q('hudDur').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      q('hudDurVal').textContent = `${v.toFixed(1)}s`;
      savePatch({ dustDuration: v });
    });
    q('hudPoseDur').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      q('hudPoseDurVal').textContent = `${v}s`;
      q('hudPoseHelpSecs').textContent = String(v);
      savePatch({ poseDuration: v });
    });
    q('hudCleanDur').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      q('hudCleanDurVal').textContent = `${v}s`;
      savePatch({ cleanRoomDuration: v });
      if (!latestState.cleanCaptureActive) {
        q('hudCaptureRoom').textContent = `📸 Save Empty Room (${v}s)`;
      }
    });
    q('hudPosePart').addEventListener('change', (e) => savePatch({ posePart: e.target.value }));

    shadow.querySelectorAll('.dir').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.dir;
        shadow.querySelectorAll('.dir').forEach((b) => b.classList.toggle('active', b === btn));
        savePatch({ dustDirection: dir });
      });
    });

    function getSafeBottomY() {
      let limit = window.innerHeight - 108;
      try {
        const btns = document.querySelectorAll(
          'button[jsname="hw0c9"], button[aria-label*="microphone" i], button[aria-label*="camera" i], button[aria-label*="Leave" i]'
        );
        for (const b of btns) {
          const r = b.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && r.top > window.innerHeight - 180) {
            limit = Math.min(limit, r.top - 14);
          }
        }
      } catch (_) {}
      return Math.max(80, limit);
    }

    function clampHostPos(nx, ny) {
      const rect = hostEl.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - Math.max(rect.width, 160) - 8);
      const safeBottom = getSafeBottomY();
      const maxY = Math.max(8, safeBottom - Math.max(rect.height, 48));
      return {
        x: Math.max(8, Math.min(maxX, nx)),
        y: Math.max(8, Math.min(maxY, ny)),
      };
    }

    let dragging = false, activePointerId = null, startX = 0, startY = 0, origLeft = 20, origTop = 0;
    function startDrag(e) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target && e.target.closest('button, input, select, a, label')) return;
      dragging = true;
      activePointerId = e.pointerId;
      const rect = hostEl.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      startX = e.clientX;
      startY = e.clientY;
      hostEl.style.bottom = 'auto';
      hostEl.style.right = 'auto';
      hostEl.style.transform = 'none';
      hostEl.style.left = `${origLeft}px`;
      hostEl.style.top = `${origTop}px`;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    }
    function moveDrag(e) {
      if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
      const pos = clampHostPos(origLeft + (e.clientX - startX), origTop + (e.clientY - startY));
      hostEl.style.left = `${pos.x}px`;
      hostEl.style.top = `${pos.y}px`;
    }
    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      try { if (e && e.currentTarget && activePointerId !== null) e.currentTarget.releasePointerCapture(activePointerId); } catch (_) {}
      activePointerId = null;
    }

    const dragTargets = [
      q('dragHandle'),
      shadow.querySelector('.pill'),
      shadow.querySelector('.d-head'),
      q('copilotDragHead'),
    ].filter(Boolean);
    for (const el of dragTargets) {
      el.addEventListener('pointerdown', startDrag);
      el.addEventListener('pointermove', moveDrag);
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
    }
    window.addEventListener('resize', keepHostInViewport);
  }

  function keepHostInViewport() {
    if (!hostEl) return;
    requestAnimationFrame(() => {
      if (!hostEl) return;
      const rect = hostEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      let safeBottom = window.innerHeight - 108;
      try {
        const btns = document.querySelectorAll(
          'button[jsname="hw0c9"], button[aria-label*="microphone" i], button[aria-label*="camera" i], button[aria-label*="Leave" i]'
        );
        for (const b of btns) {
          const r = b.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && r.top > window.innerHeight - 180) {
            safeBottom = Math.min(safeBottom, r.top - 14);
          }
        }
      } catch (_) {}
      safeBottom = Math.max(80, safeBottom);
      const outX = rect.left < 8 || rect.right > window.innerWidth - 8;
      const outY = rect.top < 8 || rect.bottom > safeBottom;
      if (!outX && !outY) return;
      const maxX = Math.max(8, window.innerWidth - rect.width - 8);
      const maxY = Math.max(8, safeBottom - rect.height);
      const nx = Math.max(8, Math.min(maxX, rect.left));
      const ny = Math.max(8, Math.min(maxY, rect.top));
      hostEl.style.bottom = 'auto';
      hostEl.style.right = 'auto';
      hostEl.style.transform = 'none';
      hostEl.style.left = `${nx}px`;
      hostEl.style.top = `${ny}px`;
    });
  }

  function hydrateUI() {
    if (!shadow) return;
    const q = (id) => shadow.getElementById(id);
    q('hudEnabled').checked = Boolean(currentCfg.enabled);
    if (q('hudThemeSelect')) q('hudThemeSelect').value = currentCfg.hudTheme === 'glass' ? 'glass' : 'solid';
    if (q('wrap')) q('wrap').classList.toggle('glass-ui', currentCfg.hudTheme === 'glass');
    q('hudAction').value = currentCfg.vanishAction || 'vanish';
    q('hudHotkey').value = currentCfg.hotkey || 'Alt+Shift+S';
    q('hudSens').value = currentCfg.sensitivity;
    q('hudSensVal').textContent = currentCfg.sensitivity;
    q('hudDur').value = currentCfg.dustDuration;
    q('hudDurVal').textContent = `${Number(currentCfg.dustDuration).toFixed(1)}s`;
    q('hudPoseDur').value = currentCfg.poseDuration || 3;
    q('hudPoseDurVal').textContent = `${Number(currentCfg.poseDuration || 3)}s`;
    q('hudPoseHelpSecs').textContent = String(Number(currentCfg.poseDuration || 3));
    q('hudCleanDur').value = currentCfg.cleanRoomDuration || 3;
    q('hudCleanDurVal').textContent = `${Number(currentCfg.cleanRoomDuration || 3)}s`;
    if (!latestState.cleanCaptureActive) {
      q('hudCaptureRoom').textContent = `📸 Save Empty Room (${Number(currentCfg.cleanRoomDuration || 3)}s)`;
    }
    q('hudPosePart').value = currentCfg.posePart === 'upper' ? 'upper' : 'full';
    q('hudFxMode').value = currentCfg.fxMode || 'none';
    q('hudPresenterName').value = currentCfg.presenterName || '';
    q('hudAutoFrame').checked = Boolean(currentCfg.autoFrame);
    q('hudLaserPointer').checked = Boolean(currentCfg.laserPointer);
    q('hudArOrb').checked = Boolean(currentCfg.arOrb);
    q('hudVoiceAura').checked = Boolean(currentCfg.voiceAura);
    q('hudAutoMute').checked = Boolean(currentCfg.autoMute);
    q('hudAudioConfirm').checked = Boolean(currentCfg.audioConfirm);
    q('hudCopilotEnabled').checked = Boolean(currentCfg.aiCopilotEnabled);
    if (q('hudAutoSendChat')) q('hudAutoSendChat').checked = Boolean(currentCfg.autoSendChat);
    const prov = currentCfg.aiProvider === 'gemini' || currentCfg.aiProvider === 'grok' ? currentCfg.aiProvider : 'openai_api';
    q('hudAiProvider').value = prov;
    q('hudAnswerLang').value = currentCfg.answerLang || 'auto';
    q('hudListenLang').value = currentCfg.listenLang || 'auto';
    if (q('hubListenLang')) q('hubListenLang').value = currentCfg.listenLang || 'auto';
    q('hudApiKeyRow').style.display = prov === 'openai_api' ? 'flex' : 'none';
    q('hudGeminiKeyRow').style.display = prov === 'gemini' ? 'flex' : 'none';
    q('hudGrokKeyRow').style.display = prov === 'grok' ? 'flex' : 'none';
    q('hudKeyStatus').textContent =
      prov === 'gemini'
        ? 'Gemini API Key required (Gemini Flash)'
        : prov === 'grok'
          ? 'xAI Grok API Key required (grok-3-mini)'
          : 'OpenAI / ChatGPT API Key required (gpt-4o-mini)';
    if (document.activeElement !== q('hudOpenaiKey')) q('hudOpenaiKey').value = currentCfg.openaiApiKey || '';
    if (document.activeElement !== q('hudGeminiKey')) q('hudGeminiKey').value = currentCfg.geminiApiKey || '';
    if (document.activeElement !== q('hudGrokKey')) q('hudGrokKey').value = currentCfg.grokApiKey || '';
    if (document.activeElement !== q('hudCopilotRole')) q('hudCopilotRole').value = currentCfg.copilotRole || '';
    syncCopilotListener();

    const mode = currentCfg.triggerMode || 'snap';
    shadow.querySelectorAll('.mode-card').forEach((c) => c.classList.toggle('active', c.dataset.mode === mode));
    shadow.querySelectorAll('.dir').forEach((b) => b.classList.toggle('active', b.dataset.dir === currentCfg.dustDirection));
  }

  function renderState() {
    if (!shadow) return;
    const q = (id) => shadow.getElementById(id);
    const dot = q('hudDot');
    const st = q('hudStatus');
    const snapBtn = q('hudSnapBtn');
    const quickSnapBtn = q('hudQuickSnapBtn');
    const poseBtn = q('hudPoseBtn');

    q('hudMicBar').style.width = `${Math.round((latestState.audioLevel || 0) * 100)}%`;
    q('hudHandText').textContent = latestState.handDetected ? 'Hand ready' : 'No hand';
    q('hudHandIcon').style.opacity = latestState.handDetected ? '1' : '0.45';

    const roomBadge = q('hudRoomBadge');
    const capStatus = q('hudCaptureStatus');
    const capBtn = q('hudCaptureRoom');
    const cleanSec = Number(currentCfg.cleanRoomDuration || 3);
    if (latestState.cleanCaptureActive) {
      const pct = Math.round((latestState.cleanCaptureProgress || 0) * 100);
      const rem = typeof latestState.cleanRemainingSec === 'number' ? latestState.cleanRemainingSec : cleanSec;
      roomBadge.textContent = `Capturing ${rem}s...`;
      roomBadge.className = 'badge';
      capBtn.textContent = `⏳ Capturing Empty Room (${rem}s)...`;
      capStatus.textContent = `Step out of camera view... (${pct}%)`;
    } else if (latestState.hasCleanPlate) {
      roomBadge.textContent = 'Clean Room ✓';
      roomBadge.className = 'badge ok';
      capBtn.textContent = `📸 Re-Save Empty Room (${cleanSec}s)`;
      capStatus.textContent = '100% real empty room saved!';
    } else {
      roomBadge.textContent = 'No room photo';
      roomBadge.className = 'badge';
      capBtn.textContent = `📸 Save Empty Room (${cleanSec}s)`;
      capStatus.textContent = latestState.plateStale
        ? 'Your saved room photo no longer matches the camera view (camera or room moved), so it was not used. Save it again (step out of view).'
        : 'Save your empty room once (step out of view) so vanish is invisible. It is remembered next time.';
    }

    if (latestState.state === 'recording_loop') {
      const rem = typeof latestState.poseRemainingSec === 'number' ? latestState.poseRemainingSec : Number(currentCfg.poseDuration || 3);
      dot.className = 'dot looping';
      st.textContent = `Rec ${rem}s`;
      poseBtn.classList.add('looping');
      poseBtn.querySelector('span').textContent = `REC ${rem}s`;
      snapBtn.classList.remove('vanished');
      snapBtn.querySelector('span').textContent = 'SNAP';
    } else if (latestState.looping || latestState.state === 'looping') {
      dot.className = 'dot looping';
      st.textContent = 'Pose on';
      poseBtn.classList.add('looping');
      poseBtn.querySelector('span').textContent = 'STOP';
      snapBtn.classList.remove('vanished');
      snapBtn.querySelector('span').textContent = 'SNAP';
    } else if (latestState.vanished) {
      dot.className = 'dot vanished';
      st.textContent = 'Vanished';
      snapBtn.classList.add('vanished');
      snapBtn.querySelector('span').textContent = 'RETURN';
      if (quickSnapBtn) quickSnapBtn.textContent = '🫰 Return';
      poseBtn.classList.remove('looping');
      poseBtn.querySelector('span').textContent = 'POSE';
    } else if (latestState.inCall) {
      dot.className = 'dot active';
      st.textContent = latestState.vanishWarning ? '⚠️ Check note' : 'Active';
      st.title = latestState.vanishWarning || '';
      snapBtn.classList.remove('vanished');
      snapBtn.querySelector('span').textContent = 'SNAP';
      if (quickSnapBtn) quickSnapBtn.textContent = '🫰 Snap';
      poseBtn.classList.remove('looping');
      poseBtn.querySelector('span').textContent = 'POSE';
    } else {
      dot.className = 'dot';
      st.textContent = 'Ready';
    }
    const poseHint = q('hudPoseHint');
    if (poseHint) {
      const secs = Number(currentCfg.poseDuration || 3);
      let t = `Press POSE, then sit naturally for ${secs}s.`;
      if (latestState.state === 'recording_loop') {
        const rem = typeof latestState.poseRemainingSec === 'number' ? latestState.poseRemainingSec : secs;
        t = `● Recording… sit naturally and look at the camera. ${rem}s left. Do not leave yet.`;
      } else if (latestState.looping || latestState.state === 'looping') {
        t = '✓ Pose is on. You can step away now. Press STOP to come back.';
      } else if (latestState.vanished) {
        t = 'You are vanished. Press RETURN first, then you can record a pose.';
      }
      poseHint.textContent = t;
    }
    const notice = q('hudNotice');
    if (notice) {
      const w = (latestState.inCall && !latestState.vanished && latestState.vanishWarning) || '';
      notice.style.display = w ? 'block' : 'none';
      if (w) notice.textContent = '⚠️ ' + w;
    }
    syncPipState();
  }

  let copilotPort = null;
  let copilotListener = null;
  let attendanceTracker = null;
  let lastCopilotQuestion = '';
  let autoCcAttempted = false;
  const copilotHistory = [];

  let lastTxSig = '';
  let hasAutoScrolledTx = false;
  let attPage = 0;
  const ATT_PAGE_SIZE = 10;

  function renderTranscriptPane(lines) {
    if (!shadow) return;
    const txList = shadow.getElementById('txList');
    if (!txList) return;
    const recent = (lines || []).slice(-18);
    if (recent.length === 0) return;
    const last = recent[recent.length - 1];
    const sig = `${recent.length}|${last.time}|${last.speaker}|${last.text}|${last.avatar || ''}`;
    if (sig === lastTxSig) return;
    lastTxSig = sig;
    const pane = shadow.getElementById('txPane');
    const prevTop = pane ? pane.scrollTop : 0;
    const nearBottom = pane ? pane.scrollHeight - pane.scrollTop - pane.clientHeight < 48 : true;
    txList.innerHTML = '';
    for (const item of recent) {
      const row = document.createElement('div');
      row.className = 'tx-line';
      const meta = document.createElement('div');
      meta.className = 'tx-meta';
      const leftMeta = document.createElement('span');
      leftMeta.style.cssText = 'display:inline-flex;align-items:center;gap:5px;min-width:0;';
      const avatarUrl =
        item.avatar ||
        (attendanceTracker && typeof attendanceTracker.getAvatarForName === 'function'
          ? attendanceTracker.getAvatarForName(item.speaker)
          : '');
      if (avatarUrl) {
        const img = document.createElement('img');
        img.src = avatarUrl;
        img.alt = '';
        img.style.cssText = 'width:16px;height:16px;border-radius:999px;object-fit:cover;flex-shrink:0;';
        leftMeta.appendChild(img);
      } else {
        const av = document.createElement('span');
        av.style.cssText = 'width:16px;height:16px;border-radius:999px;background:#334155;color:#e2e8f0;font-size:8px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;';
        av.textContent = (item.speaker || 'S').slice(0, 2).toUpperCase();
        leftMeta.appendChild(av);
      }
      const sp = document.createElement('span');
      sp.textContent = `${item.speaker || 'Speaker'}${item.lang ? ` · ${item.lang}` : ''}`;
      leftMeta.appendChild(sp);
      const tm = document.createElement('span');
      tm.style.color = '#64748b';
      tm.textContent = item.time || '';
      meta.appendChild(leftMeta);
      meta.appendChild(tm);
      const txt = document.createElement('div');
      txt.textContent = item.text || '';
      row.appendChild(meta);
      row.appendChild(txt);
      row.addEventListener('click', () => {
        askCopilot(`${item.speaker || 'Speaker'} asked: "${item.text}". Give me the best answer or follow-up question.`, 'ASK');
      });
      txList.appendChild(row);
    }
    if (pane) {
      if (!hasAutoScrolledTx || nearBottom) {
        pane.scrollTop = pane.scrollHeight;
        hasAutoScrolledTx = true;
      } else {
        pane.scrollTop = prevTop;
      }
    }
  }

  function renderAttendance(summary) {
    if (!shadow || !summary) return;
    const badge = shadow.getElementById('attCountBadge');
    const sumLine = shadow.getElementById('attSummaryLine');
    const tbody = shadow.getElementById('attTableBody');
    const pageLabel = shadow.getElementById('attPageLabel');
    const prevBtn = shadow.getElementById('attPrevBtn');
    const nextBtn = shadow.getElementById('attNextBtn');
    if (badge) badge.textContent = `👥 ${summary.presentCount}/${summary.totalCount}`;
    if (sumLine) sumLine.textContent = `${summary.presentCount} in call · ${summary.totalCount} total tracked`;
    const totalPages = Math.max(1, Math.ceil(summary.list.length / ATT_PAGE_SIZE));
    if (attPage >= totalPages) attPage = totalPages - 1;
    if (attPage < 0) attPage = 0;
    if (pageLabel) pageLabel.textContent = `${attPage + 1}/${totalPages}`;
    if (prevBtn) prevBtn.disabled = attPage === 0;
    if (nextBtn) nextBtn.disabled = attPage >= totalPages - 1;
    if (!tbody) return;
    if (summary.list.length === 0) return;
    const pageItems = summary.list.slice(attPage * ATT_PAGE_SIZE, (attPage + 1) * ATT_PAGE_SIZE);
    tbody.innerHTML = '';
    for (const r of pageItems) {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      tdName.style.fontWeight = '700';
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;align-items:center;gap:6px;';
      if (r.avatar) {
        const img = document.createElement('img');
        img.src = r.avatar;
        img.alt = '';
        img.style.cssText = 'width:20px;height:20px;border-radius:999px;object-fit:cover;flex-shrink:0;';
        wrap.appendChild(img);
      } else {
        const av = document.createElement('span');
        av.style.cssText = 'width:20px;height:20px;border-radius:999px;background:#334155;color:#e2e8f0;font-size:9px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;';
        av.textContent = (r.name || '?').slice(0, 2).toUpperCase();
        wrap.appendChild(av);
      }
      const infoDiv = document.createElement('div');
      const nm = document.createElement('div');
      nm.textContent = r.name;
      infoDiv.appendChild(nm);
      if (r.email) {
        const em = document.createElement('div');
        em.style.cssText = 'font-size:9px;color:#94a3b8;font-weight:600;';
        em.textContent = r.email;
        infoDiv.appendChild(em);
      }
      wrap.appendChild(infoDiv);
      tdName.appendChild(wrap);
      const tdSt = document.createElement('td');
      const sp = document.createElement('span');
      sp.className = `att-badge ${r.present ? 'in' : 'out'}`;
      sp.textContent = r.present ? 'In Call' : 'Left';
      tdSt.appendChild(sp);
      const tdJoin = document.createElement('td');
      tdJoin.textContent = r.joinedStr;
      const tdLeft = document.createElement('td');
      tdLeft.textContent = r.leftStr;
      const tdRe = document.createElement('td');
      tdRe.textContent = `${r.rejoinCount}/${r.leaveCount}`;
      const tdTot = document.createElement('td');
      tdTot.style.fontWeight = '700';
      tdTot.textContent = r.totalStr;
      tr.append(tdName, tdSt, tdJoin, tdLeft, tdRe, tdTot);
      tbody.appendChild(tr);
    }
    if (copilotListener && copilotListener.transcript && copilotListener.transcript.length > 0) {
      renderTranscriptPane(copilotListener.transcript);
    }
  }

  function syncAttendanceTracker() {
    if (!attendanceTracker && typeof window.__VanishAttendanceTracker === 'function') {
      attendanceTracker = new window.__VanishAttendanceTracker((summary) => renderAttendance(summary));
    }
    if (attendanceTracker && (isMeetingSite() || hasCallActivity)) {
      attendanceTracker.start();
    }
  }

  function isInActiveMeeting() {
    return (
      latestState.inCall ||
      hasCallActivity ||
      Boolean(
        document.querySelector(
          'button[aria-label*="Leave call" i], button[data-tid="hangup-button"], button[aria-label*="Leave meeting" i]'
        )
      )
    );
  }

  function getCaptionToggleButton() {
    return (
      document.querySelector(
        'button[aria-label*="Turn on captions" i], button[aria-label*="Turn off captions" i], button[data-tid="toggle-captions-button"]'
      ) ||
      document.querySelector(
        'button[aria-label*="Captions and translation" i], button[aria-label*="subtitle" i]'
      )
    );
  }

  function autoEnableCaptions() {
    if (autoCcAttempted || !currentCfg.aiCopilotEnabled || !isMeetingSite()) return;
    if (!isInActiveMeeting()) return;
    const ccBtn = getCaptionToggleButton();
    if (!ccBtn) return;
    const label = ccBtn.getAttribute('aria-label') || '';
    const isAlreadyOn =
      ccBtn.getAttribute('aria-pressed') === 'true' || /turn off captions/i.test(label);
    if (isAlreadyOn) {
      autoCcAttempted = true;
      return;
    }
    autoCcAttempted = true;
    ccBtn.click();
    setTimeout(() => {
      const turnOn = document.querySelector('button[aria-label*="Turn on captions" i]');
      if (turnOn) turnOn.click();
      setTimeout(() => {
        const stillOff =
          !document.querySelector('.a4cQT, .iOzk7, [role="region"][aria-label*="caption" i]') &&
          ccBtn.getAttribute('aria-pressed') === 'false';
        if (stillOff && document.body) {
          document.body.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', keyCode: 67, which: 67, bubbles: true })
          );
          document.body.dispatchEvent(
            new KeyboardEvent('keyup', { key: 'c', code: 'KeyC', keyCode: 67, which: 67, bubbles: true })
          );
        }
        syncCcChip();
      }, 450);
    }, 350);
  }

  function syncCcChip() {
    if (!shadow) return;
    const ccChip = shadow.getElementById('copilotCcBtn');
    if (!ccChip) return;
    const ccBtn = getCaptionToggleButton();
    if (!ccBtn) {
      ccChip.style.display = 'none';
      return;
    }
    ccChip.style.display = '';
    const label = ccBtn.getAttribute('aria-label') || '';
    const isOn = ccBtn.getAttribute('aria-pressed') === 'true' || /turn off captions/i.test(label);
    ccChip.textContent = isOn ? '💬 CC On' : '💬 Enable CC';
    ccChip.style.color = isOn ? '#4ade80' : '#fbbf24';
  }

  function isResourceQuestion(qText) {
    return /\b(pricing|price|cost|plan|link|url|website|docs|documentation|github|download|share|send me|where can i|how much)\b/i.test(
      qText || ''
    );
  }

  function sendToMeetingChat(rawText) {
    const clean = (rawText || '').replace(/\*\*/g, '').trim();
    if (!clean) return false;

    const findInput = () =>
      document.querySelector(
        'textarea[aria-label*="Send a message" i], textarea[placeholder*="Send a message" i], [data-tid="chat-pane-compose-message-field"] [contenteditable="true"], textarea[class*="chat-box" i]'
      );

    const deliver = (inputEl) => {
      if (!inputEl) return false;
      inputEl.focus();
      if (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) setter.call(inputEl, clean);
        else inputEl.value = clean;
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        inputEl.textContent = clean;
        inputEl.dispatchEvent(new InputEvent('input', { bubbles: true, data: clean }));
      }
      setTimeout(() => {
        const sendBtn = document.querySelector(
          'button[aria-label*="Send a message" i]:not([disabled]), button[data-tid="sendMessageButton"]:not([disabled])'
        );
        if (sendBtn) {
          sendBtn.click();
        } else {
          inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        }
      }, 150);
      return true;
    };

    const existing = findInput();
    if (existing) return deliver(existing);

    const chatBtn = document.querySelector(
      'button[aria-label*="Chat with everyone" i], button[aria-label*="Open chat" i], button[data-tid="chat-button"]'
    );
    if (!chatBtn) return false;
    chatBtn.click();
    setTimeout(() => {
      deliver(findInput());
    }, 550);
    return true;
  }

  function hasActiveApiKey() {
    const provider = currentCfg.aiProvider === 'gemini' || currentCfg.aiProvider === 'grok' ? currentCfg.aiProvider : 'openai_api';
    if (provider === 'gemini') return Boolean((currentCfg.geminiApiKey || '').trim());
    if (provider === 'grok') return Boolean((currentCfg.grokApiKey || '').trim());
    return Boolean((currentCfg.openaiApiKey || '').trim());
  }

  const ANSWER_TO_SPEECH_LANG = {
    'Bengali (বাংলা)': 'bn-BD',
    'Hindi (हिन्दी)': 'hi-IN',
    'Arabic (العربية)': 'ar-SA',
    'Urdu (اردو)': 'ur-PK',
    Spanish: 'es-ES',
    French: 'fr-FR',
    German: 'de-DE',
    Japanese: 'ja-JP',
    Chinese: 'zh-CN',
    English: 'en-US',
  };

  function syncCopilotListener() {
    syncAttendanceTracker();
    if (!copilotListener && typeof window.__VanishCopilotListener === 'function') {
      copilotListener = new window.__VanishCopilotListener(
        (qText, speaker) => askCopilot(speaker && speaker !== 'Speaker' ? `${speaker} asked: ${qText}` : qText, 'ASK', true),
        (lines, detectedLang) => {
          const badge = shadow && shadow.getElementById('copilotTranscriptCount');
          if (badge) badge.textContent = `🎙️ ${lines.length}`;
          const langBadge = shadow && shadow.getElementById('copilotLangBadge');
          if (langBadge && detectedLang) langBadge.textContent = `🌐 ${detectedLang}`;
          renderTranscriptPane(lines);
        },
        (tx, detectedLang) => {
          askCopilot(
            `Based on what others said in this meeting${detectedLang ? ` (speaking ${detectedLang})` : ''}, suggest smart questions I can ask them and a strong answer/talking point I can give:\n\n${tx}`,
            'ASK_COACH',
            true
          );
        }
      );
    }
    if (copilotListener) {
      const effectiveListen =
        currentCfg.listenLang && currentCfg.listenLang !== 'auto'
          ? currentCfg.listenLang
          : ANSWER_TO_SPEECH_LANG[currentCfg.answerLang] || 'auto';
      copilotListener.configure({
        enabled: Boolean(currentCfg.aiCopilotEnabled) && isInActiveMeeting(),
        canAsk: hasActiveApiKey(),
        listenLang: effectiveListen,
      });
    }
  }

  function renderFormattedAi(el, rawText) {
    if (!el) return;
    const clean = (rawText || '').replace(/\*\*(.*?)\*\*/g, '<b>$1</b>');
    const lines = clean.split('\n');
    el.innerHTML = '';
    for (const line of lines) {
      const div = document.createElement('div');
      div.style.marginBottom = '3px';
      const trimmed = line.trim();
      if (!trimmed) {
        div.style.height = '4px';
      } else {
        // Safely render only <strong> tags from **...**
        const parts = trimmed.split(/(<b>.*?<\/b>)/g);
        for (const p of parts) {
          if (p.startsWith('<b>') && p.endsWith('</b>')) {
            const st = document.createElement('strong');
            st.style.color = '#d9ff4e';
            st.textContent = p.slice(3, -4);
            div.appendChild(st);
          } else {
            div.appendChild(document.createTextNode(p.replace(/\*\*/g, '')));
          }
        }
      }
      el.appendChild(div);
    }
  }

  function askCopilot(question, msgType = 'ASK', isAuto = false) {
    if (!shadow) return;
    const qEl = shadow.getElementById('copilotQ');
    const aEl = shadow.getElementById('copilotA');
    const swBtn = shadow.getElementById('copilotSwitchFree');
    const card = shadow.getElementById('copilotCard');
    const drawer = shadow.getElementById('drawer');
    if (drawer) drawer.classList.remove('open');
    lastCopilotQuestion = question;
    card.classList.add('open');
    keepHostInViewport();
    if (swBtn) swBtn.style.display = 'none';
    qEl.textContent =
      msgType === 'ASK_SCREEN'
        ? '📸 Screen AI Analysis'
        : msgType === 'ASK_NOTES'
          ? '📝 Bot-Free Meeting Notes'
          : msgType === 'ASK_COACH'
            ? '❓ Suggested Questions & Answer'
            : `Q: ${question}`;

    if (!hasActiveApiKey()) {
      aEl.textContent = '⚠️ API key required. Add your OpenAI (ChatGPT), Gemini, or Grok API key in ⚙ Settings.';
      return;
    }

    aEl.textContent = 'Thinking...';

    if (pipWin && !pipWin.closed) {
      const pAns = pipWin.document.getElementById('pipCopilotA');
      if (pAns) pAns.textContent = `Q: ${question}\n...`;
    }

    try {
      if (copilotPort) copilotPort.disconnect();
    } catch (_) {}

    let full = '';
    let settled = false; // DONE or ERROR received
    let watchdog = null;
    const finish = () => { settled = true; if (watchdog) { clearTimeout(watchdog); watchdog = null; } };
    const showFriendly = (text) => {
      // keep whatever part of the answer already streamed in; add the note underneath
      if (full.trim()) { renderFormattedAi(aEl, `${full}\n\n⚠️ ${text}`); } else { aEl.textContent = `⚠️ ${text}`; }
    };
    const tx = copilotListener && typeof copilotListener.getTranscriptText === 'function'
      ? copilotListener.getTranscriptText().slice(-1800)
      : '';
    try {
      copilotPort = chrome.runtime.connect({ name: 'AI_COPILOT_STREAM' });
    } catch (_) {
      // happens after the extension was reloaded/updated while this tab stayed open
      aEl.textContent = '⚠️ Vanish FX was just updated. Please refresh this page to use AI again.';
      return;
    }
    // If nothing at all arrives for 40 s the request is stuck: say so instead of "Thinking..." forever
    watchdog = setTimeout(() => {
      if (!settled) { finish(); showFriendly('The AI is taking too long to answer. Please try again.'); try { copilotPort.disconnect(); } catch (_) {} }
    }, 40000);
    copilotPort.onDisconnect.addListener(() => {
      if (settled) return;
      finish();
      if (chrome.runtime.lastError || !full.trim()) showFriendly('Lost connection to the AI. Please try again.');
    });
    copilotPort.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === 'DELTA' || msg.type === 'REPLACE') {
        full = msg.type === 'REPLACE' ? msg.text : full + msg.text;
        const aiPane = aEl.parentElement;
        const prevTop = aiPane ? aiPane.scrollTop : 0;
        renderFormattedAi(aEl, full);
        if (aiPane) aiPane.scrollTop = prevTop;
        if (pipWin && !pipWin.closed) {
          const pAns = pipWin.document.getElementById('pipCopilotA');
          if (pAns) pAns.textContent = full.replace(/\*\*/g, '');
        }
      } else if (msg.type === 'DONE') {
        finish();
        if (!full.trim()) showFriendly('The AI sent back an empty answer. Please try again.');
        if (msgType === 'ASK' && full.trim()) {
          copilotHistory.push({ q: question, a: full.trim() });
          if (copilotHistory.length > 4) copilotHistory.shift();
          if (currentCfg.autoSendChat && isResourceQuestion(question)) {
            sendToMeetingChat(full.trim());
          }
        }
      } else if (msg.type === 'ERROR') {
        finish();
        showFriendly(msg.error || 'The AI could not answer right now. Please try again.');
      }
    });
    copilotPort.postMessage({
      type: msgType,
      question,
      transcript: tx,
      detectedLang: copilotListener && copilotListener.detectedLang ? copilotListener.detectedLang : '',
      history: msgType === 'ASK' ? copilotHistory.slice(-3) : [],
      auto: Boolean(isAuto),
    });
  }

  function syncPipState() {
    if (!pipWin || pipWin.closed) return;
    const doc = pipWin.document;
    const pSt = doc.getElementById('pipStatus');
    const pSnap = doc.getElementById('pipSnap');
    const pPose = doc.getElementById('pipPose');
    if (!pSt || !pSnap || !pPose) return;
    if (latestState.state === 'recording_loop') {
      const rem = typeof latestState.poseRemainingSec === 'number' ? latestState.poseRemainingSec : Number(currentCfg.poseDuration || 3);
      dot.className = 'dot looping';
      st.textContent = `Rec ${rem}s`;
      poseBtn.classList.add('looping');
      poseBtn.querySelector('span').textContent = `REC ${rem}s`;
      snapBtn.classList.remove('vanished');
      snapBtn.querySelector('span').textContent = 'SNAP';
    } else if (latestState.looping || latestState.state === 'looping') {
      pSt.textContent = 'In Pose Loop';
      pSnap.textContent = '🫰 SNAP';
      pPose.textContent = '∞ STOP';
    } else if (latestState.vanished) {
      pSt.textContent = 'Vanished';
      pSnap.textContent = '🫰 RETURN';
      pPose.textContent = '∞ POSE';
    } else {
      pSt.textContent = 'Active';
      pSnap.textContent = '🫰 SNAP';
      pPose.textContent = '∞ POSE';
    }
  }

  async function togglePipController() {
    if (pipWin && !pipWin.closed) {
      pipWin.close();
      pipWin = null;
      return;
    }
    if (!('documentPictureInPicture' in window)) return;
    try {
      pipWin = await window.documentPictureInPicture.requestWindow({ width: 320, height: 185 });
      const doc = pipWin.document;
      doc.body.style.cssText = 'margin:0;padding:10px;background:#0f172a;color:#fff;font-family:system-ui,sans-serif;display:flex;flex-direction:column;gap:8px;';
      doc.body.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:700;">
          <span>VANISH FX · <span id="pipStatus">Active</span></span>
          <span style="opacity:.65;font-size:11px;">Private Controller</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button id="pipSnap" style="flex:1;padding:9px;border-radius:10px;border:0;background:#c7fb03;color:#111;font-weight:800;cursor:pointer;">🫰 SNAP</button>
          <button id="pipPose" style="flex:1;padding:9px;border-radius:10px;border:0;background:#1d4ed8;color:#fff;font-weight:800;cursor:pointer;">∞ POSE</button>
        </div>
        <div id="pipCopilotA" style="font-size:11.5px;line-height:1.35;color:#e2e8f0;background:#1e293b;border-radius:8px;padding:6px 8px;max-height:70px;overflow-y:auto;">AI Copilot ready...</div>
      `;
      doc.getElementById('pipSnap').addEventListener('click', () => postCmd('TOGGLE_SNAP'));
      doc.getElementById('pipPose').addEventListener('click', () => postCmd('TOGGLE_LOOP'));
      pipWin.addEventListener('pagehide', () => { pipWin = null; });
      syncPipState();
    } catch (_) {}
  }

  chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
    currentCfg = Object.assign({}, DEFAULT_SETTINGS, items);
    hydrateUI();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const k of Object.keys(changes)) currentCfg[k] = changes[k].newValue;
    hydrateUI();
  });

  function updateHudVisibility() {
    if (!hostEl) return;
    const domPresenting = Boolean(
      document.querySelector(
        'button[aria-label*="Stop presenting" i], button[aria-label*="Stop sharing" i], button[aria-label*="Stop share" i]'
      )
    );
    hostEl.style.display = isTempCaptureHidden || isStealthHidden || isScreenSharing || domPresenting ? 'none' : '';
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'TOGGLE_HUD_STEALTH') {
      isStealthHidden = !isStealthHidden;
      updateHudVisibility();
    } else if (msg.type === 'SET_HUD_TEMP_HIDE') {
      isTempCaptureHidden = Boolean(msg.hidden);
      updateHudVisibility();
      sendResponse({ ok: true });
    } else if (msg.type === 'TRIGGER_SCREEN_AI') {
      if (!isMounted) mountHud();
      askCopilot('Analyze visible screen and provide solution.', 'ASK_SCREEN');
    } else if (msg.type === 'POPUP_SNAPSHOT') {
      // Lets the toolbar popup show the same Live AI / Attendance data as the in-meeting panel.
      const g = (id) => (shadow && shadow.getElementById(id) ? shadow.getElementById(id).textContent.trim() : '');
      sendResponse({
        ok: true,
        mounted: isMounted,
        att: attendanceTracker ? attendanceTracker.getSummary() : null,
        tx: copilotListener && copilotListener.transcript ? copilotListener.transcript.slice(-12).map((x) => ({ speaker: x.speaker, text: x.text, lang: x.lang, time: x.time })) : [],
        q: g('copilotQ'),
        a: g('copilotA'),
      });
    } else if (msg.type === 'POPUP_ASK') {
      if (!isMounted) mountHud();
      if (msg.question) askCopilot(String(msg.question).slice(0, 600));
      sendResponse({ ok: true });
    } else if (msg.type === 'POPUP_CC' || msg.type === 'POPUP_SEND_CHAT') {
      const el = shadow && shadow.getElementById(msg.type === 'POPUP_CC' ? 'copilotCcBtn' : 'copilotSendChatBtn');
      if (el) el.click();
      sendResponse({ ok: Boolean(el) });
    } else if (msg.type === 'POPUP_ATT_CSV') {
      sendResponse({ ok: Boolean(attendanceTracker), csv: attendanceTracker ? attendanceTracker.exportCsv() : '' });
    }
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'SNAP_VANISH_MAIN') return;
    if (event.data.type === 'STATE_UPDATE') {
      latestState = event.data;
      if (latestState.inCall) hasCallActivity = true;
      if (latestState.inCall) mountHud();
      renderState();
      updateHudVisibility();
    } else if (event.data.type === 'AUDIO_CALL_ACTIVE') {
      hasCallActivity = true;
      mountHud();
      syncCopilotListener();
      updateHudVisibility();
    } else if (event.data.type === 'AUDIO_CHUNK') {
      if (!currentCfg.aiCopilotEnabled || !hasActiveApiKey() || !isInActiveMeeting()) return;
      const prevCtx = copilotListener && copilotListener.transcript.length
        ? copilotListener.transcript.slice(-2).map((x) => x.text).join(' ')
        : '';
      chrome.runtime.sendMessage(
        {
          type: 'TRANSCRIBE_AUDIO',
          mimeType: event.data.mimeType || 'audio/webm',
          base64: event.data.base64,
          prevContext: prevCtx,
        },
        (res) => {
          if (res && res.ok && res.text && copilotListener) {
            const active = typeof copilotListener.getActiveSpeaker === 'function'
              ? copilotListener.getActiveSpeaker()
              : { speaker: 'Meeting Audio', avatar: '' };
            copilotListener._recordLine(res.text, active.speaker, active.avatar);
            if (copilotListener._isQuestion(res.text)) {
              copilotListener._submitQuestion(res.text, active.speaker);
            }
          }
        }
      );
    } else if (event.data.type === 'SCREEN_SHARE_STATE') {
      isScreenSharing = Boolean(event.data.active);
      updateHudVisibility();
    }
  });

  function ensureHud() {
    if (isMeetingSite() || hasCallActivity) {
      if (!hostEl || !hostEl.isConnected) mountHud();
      syncAttendanceTracker();
      syncCopilotListener();
      updateHudVisibility();
      autoEnableCaptions();
      syncCcChip();
    }
  }

  setInterval(ensureHud, 1500);

  if (isMeetingSite()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mountHud, { once: true });
    } else {
      mountHud();
    }
  }
})();
