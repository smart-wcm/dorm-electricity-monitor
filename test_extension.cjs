const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const file = n => fs.readFileSync(path.join(__dirname, 'extension', n), 'utf8');
const entry = 'https://ssn.xjtu.edu.cn/cems/index/mobile/pay';
const period = 6 * 3600 * 1000;
const keepAlivePeriod = 25 * 60 * 1000;

function fixture(opts = {}) {
  const events = {}, alarms = new Map(), storage = opts.storage || {}, session = {}, tabs = new Map(), calls = [], notifications = [];
  let now = opts.now || 1700000000000, seq = 0;
  const event = k => ({ addListener: fn => events[k] = fn });
  const area = o => ({ get: async () => ({ ...o }), set: async x => Object.assign(o, x), remove: async k => delete o[k] });
  const chrome = {
    storage: { local: area(storage), session: area(session) },
    runtime: {
      onInstalled: event('install'),
      onStartup: event('startup'),
      onMessage: event('msg'),
      getURL: p => 'chrome-extension://test/' + p,
    },
    alarms: {
      onAlarm: event('alarm'),
      clear: async n => alarms.delete(n),
      create: async (n, x) => alarms.set(n, x.when),
    },
    tabs: {
      create: async tabOpts => { const tab = { ...tabOpts, id: ++seq }; tabs.set(seq, tab); return tab; },
      update: async (id, v) => Object.assign(tabs.get(id), v),
      get: async i => tabs.get(i),
      remove: async i => tabs.delete(i),
      onRemoved: event('close'),
    },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    notifications: {
      create: (id, options) => notifications.push({ id, ...options }),
      onClicked: event('notifClick'),
    },
    scripting: {
      executeScript: async ({ func, args }) => {
        const w = { loginUrl: '', cid: 'a'.repeat(32) };
        const balance = await vm.runInNewContext('(' + func.toString() + ')(room)', {
          room: args[0], window: w, location: new URL(entry), URL, URLSearchParams, AbortSignal,
          fetch: async (url, options) => {
            calls.push({ url, options });
            return { ok: true, json: async () => ({ code: 0, data: 7.20 }) };
          },
        });
        return [{ result: balance }];
      },
    },
  };
  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const sandbox = {
    chrome,
    URL,
    URLSearchParams,
    AbortSignal,
    Date: MockDate,
    importScripts: (...names) => names.forEach(n => vm.runInContext(file(n), ctx)),
  };
  if (opts.fetch) sandbox.fetch = opts.fetch;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(file('worker.js'), ctx);
  const send = (type, extra = {}, sender = { url: chrome.runtime.getURL('panel.html') }) =>
    new Promise(r => events.msg({ type, room: '123', threshold: 10, ...extra }, sender, r));
  const ready = (id = session.job.tab, url = entry + '?code=fake') =>
    send('ready', {}, { url, tab: { id }, frameId: 0, documentId: 'doc' });
  const advance = async n => {
    now += n;
    for (const [name, t] of [...alarms]) {
      if (t <= now) {
        alarms.delete(name);
        await events.alarm({ name });
      }
    }
  };
  return { events, send, ready, advance, session, storage, alarms, tabs, calls, notifications, ctx, now: () => now };
}

test('manual, 35s alarm, 6h alarm, no credentials stored', async () => {
  const f = fixture();
  assert.ok(await f.send('query'));
  await f.ready();
  assert.equal(f.tabs.size, 0);
  assert.equal(f.storage.history[0].value, 7.2);
  assert.equal(f.alarms.get('balance'), f.now() + period);
  await f.send('trial');
  await f.advance(35000);
  await f.ready();
  assert.equal(f.storage.history[1].source, 'test');
  await f.advance(period - 2000);
  assert.equal(f.tabs.size, 0);
  await f.advance(2000);
  assert.equal(f.tabs.size, 1);
  await f.ready();
  assert.equal(f.storage.history[2].source, 'alarm');
  assert.equal(f.calls.length, 3);
  for (const { url, options } of f.calls) {
    assert.equal(url.origin + url.pathname, 'https://ssn.xjtu.edu.cn/cems/mobile/meterAccount/electricity');
    assert.equal(url.searchParams.get('roomId'), '123');
    assert.equal(options.redirect, 'error');
  }
  assert.ok(!JSON.stringify(f.storage).includes('a'.repeat(32)));
});

test('startup catch-up once and paused state', async () => {
  const f = fixture();
  await f.send('query');
  await f.ready();
  f.alarms.clear();
  await f.advance(2 * period);
  await f.events.startup();
  await f.events.startup();
  assert.equal(f.tabs.size, 1);
  await f.ready();
  assert.equal(f.storage.history[1].source, 'startup');
  await f.send('pause');
  assert.equal(f.alarms.has('keepalive'), false);
  await f.advance(period);
  await f.events.startup();
  assert.equal(f.tabs.size, 0);
});

test('foreign tab, redirect timeout and previous history', async () => {
  const f = fixture();
  await f.send('query');
  await f.ready();
  await f.advance(period);
  await f.ready(99);
  await f.ready(f.session.job.tab, 'https://example.org/');
  assert.equal(f.calls.length, 1);
  await f.advance(60001);
  assert.equal(f.storage.status, 'login');
  assert.equal(f.storage.history.length, 1);
});

test('bad data never recorded as zero', async () => {
  for (const data of [null, '', false, NaN, 'wrong']) {
    const ctx = {
      room: '12', location: new URL(entry), window: { loginUrl: '', cid: 'b'.repeat(32) },
      URL, URLSearchParams, AbortSignal,
      fetch: async () => ({ ok: true, json: async () => ({ code: 0, data }) }),
    };
    assert.equal((await vm.runInNewContext(file('read.js') + '\nreadBalance(room)', ctx)).error, 'response');
  }
});

test('parsePayPage handles logged in and login redirect pages', () => {
  const ctx = vm.createContext({ URL, URLSearchParams });
  vm.runInContext(file('helpers.js'), ctx);
  const cid = '0123456789abcdef0123456789abcdef';
  const okHtml = `<script>var loginUrl="";\nvar cid = "${cid}";</script>`;
  const parsedOk = ctx.parsePayPage(okHtml);
  assert.equal(parsedOk.loggedIn, true);
  assert.equal(parsedOk.cid, cid);
  const redirHtml = `<script>var loginUrl="https://org.xjtu.edu.cn/openplatform/oauth/authorize?appId=1759";\nvar cid = "${cid}";</script>`;
  const r = ctx.parsePayPage(redirHtml);
  assert.equal(r.loggedIn, false);
  assert.ok(r.loginUrl.includes('org.xjtu.edu.cn'));
});

test('silentFetchBalance skips tabs when logged in and falls back on redirect', async () => {
  const cid = 'c'.repeat(32);
  const okHtml = `var loginUrl=""; var cid = "${cid}";`;
  const redirHtml = `var loginUrl="https://org.xjtu.edu.cn/oauth"; var cid = "${cid}";`;
  let htmlMode = 'ok';
  const f = fixture({
    fetch: async url => {
      const s = String(url);
      if (s.includes('/cems/index/mobile/pay')) {
        return { ok: true, text: async () => (htmlMode === 'ok' ? okHtml : redirHtml) };
      }
      if (s.includes('/cems/mobile/meterAccount/electricity')) {
        return { ok: true, json: async () => ({ code: 0, data: 18.65 }) };
      }
      throw new Error('unexpected url: ' + s);
    },
  });

  // Silent fetch succeeds with ZERO tabs opened
  await f.send('query');
  assert.equal(f.tabs.size, 0);
  assert.equal(f.storage.status, 'ok');
  assert.equal(f.storage.via, 'fetch');
  assert.equal(f.storage.history[0].value, 18.65);
  assert.ok(!JSON.stringify(f.storage).includes(cid));

  // Keepalive alarm updates sessionAlive & count without adding history
  await f.advance(keepAlivePeriod);
  assert.equal(f.tabs.size, 0);
  assert.equal(f.storage.sessionAlive, true);
  assert.equal(f.storage.keepAliveCount, 1);
  assert.equal(f.storage.history.length, 1);

  // When loginUrl becomes non-empty, fallback opens a tab
  htmlMode = 'redir';
  await f.advance(period);
  assert.equal(f.tabs.size, 1);
});

test('Option A bridge push and Option B webhook + desktop alerts with cooldown', async () => {
  const cid = 'd'.repeat(32);
  const okHtml = `var loginUrl=""; var cid = "${cid}";`;
  const posted = [];
  const baseNow = 1700000000000;
  // Seed 25 records of slow 0.1 usage so next drop of 6.0 triggers anomaly
  const seeded = [];
  let bal = 100;
  for (let i = 0; i < 25; i++) {
    seeded.push({ at: baseNow - (25 - i) * 3600000, value: bal, source: 'alarm' });
    bal -= 0.1;
  }
  const f = fixture({
    now: baseNow,
    storage: {
      room: '1234',
      auto: true,
      threshold: 95,
      history: seeded,
      bridgeEnabled: true,
      bridgeUrl: 'http://127.0.0.1:8765/api/balance',
      bridgeToken: 'secret-bridge-token',
      webhookEnabled: true,
      webhookChannel: 'feishu',
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/test',
      notifyLow: true,
      notifyAnomaly: true,
      notifyExpired: true,
    },
    fetch: async (url, init) => {
      const s = String(url);
      if (s.includes('/cems/index/mobile/pay')) return { ok: true, text: async () => okHtml };
      if (s.includes('/cems/mobile/meterAccount/electricity')) {
        // Sudden drop from ~97.5 to 90.0 -> triggers both low (<=95) and anomaly!
        return { ok: true, json: async () => ({ code: 0, data: 90.0 }) };
      }
      posted.push({ url: s, headers: init.headers, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });

  await f.send('query', { room: '1234', threshold: 95 });
  assert.equal(f.storage.bridgeStatus, 'ok');
  assert.equal(f.storage.webhookStatus, 'ok');

  const bridgeReq = posted.find(p => p.url === 'http://127.0.0.1:8765/api/balance');
  assert.ok(bridgeReq);
  assert.equal(bridgeReq.headers['X-Bridge-Token'], 'secret-bridge-token');
  assert.equal(bridgeReq.body.balance, 90.0);
  assert.equal(bridgeReq.body.roomId, '1234');

  const webhookReqs = posted.filter(p => p.url.includes('open.feishu.cn'));
  assert.equal(webhookReqs.length, 2); // low + anomaly
  assert.ok(webhookReqs.some(w => w.body.content.text.includes('仅剩')));
  assert.ok(webhookReqs.some(w => w.body.content.text.includes('异常')));
  assert.equal(f.notifications.length, 2);
});

test('helpers computeStats, detectAnomaly, normalizeImportedHistory, buildWebhookRequest', () => {
  const ctx = vm.createContext({ URL, URLSearchParams });
  vm.runInContext(file('helpers.js'), ctx);
  const now = 1700000000000;
  const imported = ctx.normalizeImportedHistory({
    history: [
      { t: Math.floor((now - 3 * 86400000) / 1000), b: 50 },
      { t: Math.floor((now - 2 * 86400000) / 1000), b: 48 },
      { t: Math.floor((now - 12 * 3600000) / 1000), b: 46 },
      { t: Math.floor(now / 1000), b: 44 },
    ],
  }, now);
  assert.equal(imported.length, 4);
  const stats = ctx.computeStats(imported, now);
  assert.equal(stats.last, 44);
  assert.equal(stats.last24, 4);
  assert.ok(stats.avgDay > 0);
  assert.ok(stats.estDaysLeft > 0);

  const bark = ctx.buildWebhookRequest('bark', { token: 'mykey' }, { title: 'T', body: 'B' });
  assert.equal(bark.url, 'https://api.day.app/mykey');
  const feishu = ctx.buildWebhookRequest('feishu', { url: 'https://open.feishu.cn/hook' }, { title: 'T', body: 'B' });
  assert.equal(JSON.parse(feishu.init.body).msg_type, 'text');
  const wecom = ctx.buildWebhookRequest('wecom', { url: 'https://qyapi.weixin.qq.com/hook' }, { title: 'T', body: 'B' });
  assert.equal(JSON.parse(wecom.init.body).msgtype, 'text');
  const ding = ctx.buildWebhookRequest('dingtalk', { url: 'https://oapi.dingtalk.com/hook' }, { title: 'T', body: 'B' });
  assert.equal(JSON.parse(ding.init.body).msgtype, 'text');
  const pp = ctx.buildWebhookRequest('pushplus', { token: 'tok' }, { title: 'T', body: 'B' });
  assert.equal(pp.url, 'https://www.pushplus.plus/send');
  const sc = ctx.buildWebhookRequest('serverchan', { token: 'skey' }, { title: 'T', body: 'B' });
  assert.ok(sc.url.includes('sctapi.ftqq.com'));
  const custom = ctx.buildWebhookRequest('custom', { url: 'https://example.com/wh' }, { title: 'T', body: 'B', balance: 12.3 });
  assert.equal(JSON.parse(custom.init.body).balance, 12.3);
});

test('recharge alert, low-balance cooldown reset, and ServerChan markdown', async () => {
  const cid = 'e'.repeat(32);
  const okHtml = `var loginUrl=""; var cid = "${cid}";`;
  let bal = 8.0;
  const posted = [];
  const f = fixture({
    storage: {
      room: '1234',
      auto: true,
      threshold: 10,
      lowCooldownHours: 24,
      rechargeMinAmount: 1.0,
      history: [{ at: 1700000000000 - 3600000, value: 9.0, source: 'alarm' }],
      webhookEnabled: true,
      webhookChannel: 'serverchan',
      webhookToken: 'SCT123456',
      notifyLow: true,
      notifyRecharge: true,
    },
    fetch: async (url, init) => {
      const s = String(url);
      if (s.includes('/cems/index/mobile/pay')) return { ok: true, text: async () => okHtml };
      if (s.includes('/cems/mobile/meterAccount/electricity')) return { ok: true, json: async () => ({ code: 0, data: bal }) };
      posted.push({ url: s, body: init.body });
      return { ok: true, status: 200, text: async () => '{"code":0}' };
    },
  });

  // 1st low balance triggers low alert
  await f.send('query', { room: '1234', threshold: 10 });
  assert.equal(posted.length, 1);
  assert.ok(posted[0].url.includes('sctapi.ftqq.com'));
  assert.ok(decodeURIComponent(posted[0].body.replace(/\+/g, ' ')).includes('低余额'));

  // 2nd low balance inside 24h cooldown does NOT spam
  bal = 7.0;
  await f.advance(period);
  assert.equal(posted.length, 1);

  // Recharge to 57.0 triggers recharge alert AND resets low-balance cooldown
  bal = 57.0;
  await f.advance(period);
  assert.equal(posted.length, 2);
  assert.ok(decodeURIComponent(posted[1].body.replace(/\+/g, ' ')).includes('已充值'));
  assert.equal(f.storage.lastLowNotifyAt, 0);

  // Dropping back below threshold triggers low alert immediately
  bal = 6.0;
  await f.advance(period);
  assert.equal(posted.length, 3);
  assert.ok(decodeURIComponent(posted[2].body.replace(/\+/g, ' ')).includes('低余额'));
});

test('pricePerKwh kWh conversion, period reports, and persistent failure alert', async () => {
  const ctx = vm.createContext({ URL, URLSearchParams });
  vm.runInContext(file('helpers.js'), ctx);
  const now = 1700000000000;
  const hist = [];
  let b = 80;
  for (let i = 10; i >= 0; i--) {
    hist.push({ at: now - i * 86400000, value: b, source: 'alarm' });
    b -= 2.5;
  }
  const stats = ctx.computeStats(hist, now, { ndays: 7, pricePerKwh: 0.5 });
  assert.ok(stats.periodKwh > 0);
  const wk = ctx.buildPeriodReport('weekly', stats, stats.last, { days: 7, pricePerKwh: 0.5 });
  assert.ok(wk.title.includes('宿舍电费周报'));
  assert.ok(wk.markdown.includes('度'));
  assert.ok(wk.markdown.includes('| **当前余额** |'));

  // Persistent failure alert after failAlertHours
  const f = fixture({
    now,
    storage: {
      room: '1234',
      auto: true,
      threshold: 10,
      failAlertHours: 2,
      intervalHours: 1,
      webhookEnabled: true,
      webhookChannel: 'serverchan',
      webhookToken: 'SCT123',
      notifyFail: true,
      history: [{ at: now - 3600000, value: 30, source: 'alarm' }],
    },
    fetch: async () => { throw new Error('network down'); },
  });
  // Initial failure records firstFailAt without alerting yet
  await f.send('query', { room: '1234', threshold: 10 });
  assert.equal(f.notifications.length, 0);
  // After 3 hours (> failAlertHours=2), triggers persistent fail alert
  await f.advance(3 * 3600000);
  assert.equal(f.notifications.length, 1);
  assert.ok(f.notifications[0].title.includes('连续查询失败'));
});

test('saveConfig updates dynamic interval and resetAdvanced preserves room and history', async () => {
  const f = fixture({
    storage: {
      room: '1234',
      auto: true,
      threshold: 10,
      history: [{ at: 1700000000000, value: 25.5, source: 'manual' }],
      webhookToken: 'SCT_KEEP',
    },
  });
  await f.send('saveConfig', { config: { intervalHours: 2, keepAliveMinutes: 15, pricePerKwh: 0.55 } });
  assert.equal(f.storage.intervalHours, 2);
  assert.equal(f.storage.keepAliveMinutes, 15);
  assert.equal(f.storage.pricePerKwh, 0.55);
  assert.equal(f.alarms.get('balance'), f.now() + 2 * 3600000);
  assert.equal(f.alarms.get('keepalive'), f.now() + 15 * 60000);

  await f.send('resetAdvanced');
  assert.equal(f.storage.intervalHours, 6);
  assert.equal(f.storage.pricePerKwh, 0);
  assert.equal(f.storage.room, '1234');
  assert.equal(f.storage.history.length, 1);
  assert.equal(f.storage.webhookToken, 'SCT_KEEP');
});
