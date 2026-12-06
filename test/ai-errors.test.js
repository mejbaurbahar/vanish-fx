// Run: node test/ai-errors.test.js  — drives the real src/background.js with a fake chrome + fake network.
const fs = require('fs'), vm = require('vm'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf8');
const res = []; const check = (n, ok, x = '') => res.push((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : ''));

function boot(store, fetchImpl) {
  const listeners = { connect: [], message: [] }; const mem = Object.assign({}, store);
  const noop = new Proxy(function () {}, { get: () => noop, apply: () => Promise.resolve() });
  const chrome = {
    runtime: { onMessage: { addListener: (f) => listeners.message.push(f) }, onConnect: { addListener: (f) => listeners.connect.push(f) }, onInstalled: noop, onStartup: noop, lastError: null },
    storage: { local: { get: async (d) => Object.assign({}, d, mem), set: async (o) => { Object.assign(mem, o); } }, onChanged: noop, session: noop },
    action: noop, tabs: noop, commands: noop, scripting: noop, alarms: noop, sidePanel: noop,
  };
  const ctx = vm.createContext({ chrome, fetch: fetchImpl, console, setTimeout: (f) => setTimeout(f, 0), clearTimeout, URL, TextDecoder, TextEncoder, AbortController, Uint8Array, atob, FormData: class {}, Blob: class {}, Date, Promise, JSON, Math, Set, Array, Number, String, Object, Error, parseFloat, encodeURIComponent });
  vm.runInContext(src, ctx);
  return { listeners, mem };
}
const jsonRes = (status, body, headers = {}) => ({ ok: status < 300, status, headers: { get: (k) => headers[k] || null }, json: async () => body });
const sse = (chunks) => { const enc = new TextEncoder(); const data = chunks.map((c) => enc.encode(c)); let i = 0; return { ok: true, status: 200, headers: { get: () => null }, body: { getReader: () => ({ read: async () => (i < data.length ? { value: data[i++], done: false } : { done: true }) }) } }; };
const gemChunk = (t) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] })}\n`;
const models = { models: ['models/gemini-2.5-flash', 'models/gemini-2.0-flash', 'models/gemini-2.0-flash-lite', 'models/gemini-3-flash-preview', 'models/gemini-2.5-pro', 'models/embedding-001'].map((name) => ({ name, supportedGenerationMethods: ['generateContent'] })) };

async function ask(store, fetchImpl) {
  const { listeners } = boot(store, fetchImpl); const out = []; let onMsg;
  const port = { name: 'AI_COPILOT_STREAM', postMessage: (m) => out.push(m), onDisconnect: { addListener() {} }, onMessage: { addListener: (f) => (onMsg = f) }, sender: {} };
  listeners.connect.forEach((f) => f(port));
  await onMsg({ type: 'ASK', question: 'What is a closure?' });
  return out;
}
const errText = (o) => (o.find((m) => m.type === 'ERROR') || {}).error || '';
const gem = (extra = {}) => Object.assign({ aiProvider: 'gemini', geminiApiKey: 'AIza-test' }, extra);

(async () => {
  let urls = [];
  let o = await ask(gem(), async (u) => { urls.push(u); if (u.includes('/models?')) return jsonRes(200, models); return sse([gemChunk('Hello '), gemChunk('world')]); });
  check('answers stream normally', o.filter((m) => m.type === 'DELTA').map((m) => m.text).join('') === 'Hello world' && o.some((m) => m.type === 'DONE'));
  check('picks a real stable Flash model from the API list (not a made-up id)', urls.some((u) => u.includes('/models/gemini-2.5-flash:streamGenerateContent')), urls.filter(u => u.includes('stream')).map(u => u.split('?')[0].split('/').pop()).join());

  o = await ask(gem(), async (u) => (u.includes('/models?') ? jsonRes(200, models) : jsonRes(429, { error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).' } })));
  check('429 shows a friendly message', /busy right now/i.test(errText(o)) && !/429|exhausted|HTTP|quota/i.test(errText(o)), JSON.stringify(errText(o)));

  o = await ask(gem(), async (u) => (u.includes('/models?') ? jsonRes(200, models) : jsonRes(400, { error: { message: 'API key not valid. Please pass a valid API key.' } })));
  check('bad key shows a friendly message', /did not accept your API key/i.test(errText(o)) && !/400|API key not valid/.test(errText(o)), JSON.stringify(errText(o)));

  o = await ask(gem(), async (u) => { if (u.includes('/models?')) return jsonRes(200, models); throw new TypeError('Failed to fetch'); });
  check('network failure shows a friendly message', /cannot reach gemini/i.test(errText(o)) && !/TypeError|Failed to fetch/.test(errText(o)), JSON.stringify(errText(o)));

  o = await ask(gem(), async (u) => (u.includes('/models?') ? jsonRes(200, models) : jsonRes(503, { error: { message: 'The model is overloaded.' } })));
  check('server overload is friendly', /busy right now|temporarily unavailable/i.test(errText(o)) && !/503|overloaded/.test(errText(o)), JSON.stringify(errText(o)));

  o = await ask(gem({ openaiApiKey: 'sk-test' }), async (u) => {
    if (u.includes('/models?')) return jsonRes(200, models);
    if (u.includes('generativelanguage')) return jsonRes(429, { error: { message: 'quota' } });
    return sse(['data: ' + JSON.stringify({ choices: [{ delta: { content: 'from openai' } }] }) + '\n', 'data: [DONE]\n']);
  });
  check('Gemini rate-limited -> automatically answers via OpenAI backup', o.some((m) => m.type === 'DELTA' && m.text === 'from openai') && !errText(o));

  o = await ask(gem({ openaiApiKey: 'sk-test' }), async (u) => { if (u.includes('/models?')) return jsonRes(200, models); if (u.includes('generativelanguage')) throw new TypeError('Failed to fetch'); return sse(['data: ' + JSON.stringify({ choices: [{ delta: { content: 'backup ok' } }] }) + '\n', 'data: [DONE]\n']); });
  check('network error on first provider no longer aborts the fallback chain', o.some((m) => m.text === 'backup ok'));

  o = await ask({ aiProvider: 'openai_api', openaiApiKey: 'sk-test' }, async () => jsonRes(429, { error: { message: 'You exceeded your current quota, please check your plan and billing details.' } }));
  check('OpenAI out of credit gives a plain explanation', /usage limit or credit has run out/i.test(errText(o)) && !/429|exceeded/.test(errText(o)), JSON.stringify(errText(o)));

  let n = 0;
  o = await ask(gem(), async (u) => { if (u.includes('/models?')) return jsonRes(200, models); n++; return n === 1 ? jsonRes(404, { error: { message: 'models/x is not found' } }) : sse([gemChunk('recovered')]); });
  check('retired model id (404) is re-looked-up and the question still gets answered', o.some((m) => m.text === 'recovered'), 'calls=' + n);

  // live bug: newest model had no free quota (429) while an older one worked
  let tried = [];
  o = await ask(gem(), async (u) => { if (u.includes('/models?')) return jsonRes(200, models); const m = u.match(/models\/([^:]+):/)[1]; tried.push(m); return /3-flash/.test(m) ? jsonRes(429, { error: { message: 'quota' } }) : sse([gemChunk('worked on ' + m)]); });
  check('model out of quota (429) -> automatically uses the next model', o.some((m) => /worked on/.test(m.text || '')) && !errText(o), tried.join('>'));

  o = await ask(gem(), async (u) => (u.includes('/models?') ? jsonRes(200, models) : sse([`data: ${JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } })}\n`])));
  check('blocked / empty answer is explained', /rephras|empty/i.test(errText(o)), JSON.stringify(errText(o)));

  o = await ask({ aiProvider: 'gemini' }, async () => { throw new Error('should not be called'); });
  check('no key gives a clear instruction', /API key required/i.test(errText(o)));

  console.log(res.join('\n') + '\n' + (res.some((r) => r.startsWith('FAIL')) ? 'RESULT: FAIL' : 'RESULT: ALL PASS'));
})().catch((e) => { console.log('HARNESS ERROR', e); process.exit(1); });
