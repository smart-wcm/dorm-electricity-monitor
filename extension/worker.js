importScripts('read.js', 'helpers.js');

const ENTRY = 'https://ssn.xjtu.edu.cn/cems/index/mobile/pay';
const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:8765/api/balance';
const timer = 'balance', watchdog = 'timeout', trial = 'test', keepalive = 'keepalive';
const db = chrome.storage.local, temp = chrome.storage.session;

const CONFIG_KEYS = [
  'room', 'history', 'status', 'via', 'next', 'checked', 'testAt', 'testPassed', 'auto',
  'threshold', 'pricePerKwh', 'intervalHours', 'keepAliveEnabled', 'keepAliveMinutes',
  'reportCycleDays', 'monthlyCycleDays', 'retentionDays',
  'anomalyMinSamples', 'anomalyMultiple', 'anomalyMinUsage', 'anomalyCooldownDays',
  'rechargeCapMult', 'failAlertHours', 'lowCooldownHours', 'rechargeMinAmount',
  'sessionAlive', 'lastKeepAlive', 'keepAliveCount',
  'bridgeEnabled', 'bridgeUrl', 'bridgeToken', 'bridgeStatus', 'bridgeMsg', 'bridgeAt',
  'desktopNotifyEnabled', 'webhookEnabled', 'webhookChannel', 'webhookUrl', 'webhookToken',
  'notifyLow', 'notifyRecharge', 'notifyAnomaly', 'notifyExpired', 'notifyFail',
  'notifyWeekly', 'notifyMonthly', 'notifyDaily',
  'lastLowNotifyAt', 'lastAnomalyAt', 'lastExpiredNotifyAt', 'lastFailNotifyAt',
  'lastWeeklyAt', 'lastMonthlyAt', 'lastDailyAt', 'firstFailAt',
  'webhookStatus', 'webhookMsg', 'webhookAt', 'pushLog', 'theme',
];

function withDefaults(raw) {
  const out = { ...raw };
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (out[k] === undefined || out[k] === null) out[k] = v;
  }
  return out;
}

const state = async () => withDefaults(await db.get(CONFIG_KEYS));
const current = async () => (await temp.get('job')).job;

const queryPeriodMs = s => Math.max(0.5, Number(s.intervalHours ?? DEFAULT_SETTINGS.intervalHours)) * 3600000;
const keepAlivePeriodMs = s => Math.max(5, Number(s.keepAliveMinutes ?? DEFAULT_SETTINGS.keepAliveMinutes)) * 60000;

let chain = Promise.resolve();
function queue(task) {
  const result = chain.then(task);
  chain = result.catch(() => {});
  return result;
}

async function mark(text, color = '#1d4ed8') {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
}

async function schedule(when) {
  await db.set({ next: when });
  await chrome.alarms.create(timer, { when });
}

async function scheduleKeepAlive(s) {
  if (s.auto && s.keepAliveEnabled !== false) {
    await chrome.alarms.create(keepalive, { when: Date.now() + keepAlivePeriodMs(s) });
  } else {
    await chrome.alarms.clear(keepalive);
  }
}

function getNotifIconUrl() {
  try {
    if (chrome.runtime && typeof chrome.runtime.getURL === 'function') {
      return chrome.runtime.getURL('icons/icon128.png');
    }
  } catch {}
  return '';
}

function sendDesktopNotification(s, id, title, message) {
  if (s.desktopNotifyEnabled === false) return;
  try {
    if (chrome.notifications && typeof chrome.notifications.create === 'function') {
      chrome.notifications.create(id, {
        type: 'basic',
        iconUrl: getNotifIconUrl(),
        title,
        message,
      });
    }
  } catch {}
}

async function appendPushLog(entry) {
  try {
    const raw = await db.get(['pushLog']);
    const list = Array.isArray(raw.pushLog) ? raw.pushLog : [];
    const next = [...list, entry].slice(-20);
    await db.set({ pushLog: next });
  } catch {}
}

async function pushBridge(s, balance, source, now) {
  if (!s.bridgeEnabled || !s.bridgeUrl || !s.bridgeToken || typeof fetch !== 'function') return;
  try {
    const res = await fetch(s.bridgeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': s.bridgeToken,
      },
      body: JSON.stringify({
        balance,
        roomId: s.room,
        source,
        timestamp: now,
      }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
    });
    if (res && res.ok) {
      await db.set({ bridgeStatus: 'ok', bridgeMsg: `已同步 ¥${balance.toFixed(2)}`, bridgeAt: now });
    } else {
      const code = res ? res.status : '?';
      await db.set({ bridgeStatus: 'error', bridgeMsg: `同步失败（HTTP ${code}）`, bridgeAt: now });
    }
  } catch {
    await db.set({ bridgeStatus: 'error', bridgeMsg: '无法连接桌面端', bridgeAt: now });
  }
}

async function sendWebhook(s, event, recordStatus = true) {
  if (!s.webhookEnabled || typeof fetch !== 'function') return { ok: false, error: 'Webhook 未启用' };
  let req;
  try {
    req = buildWebhookRequest(
      s.webhookChannel,
      { url: s.webhookUrl, token: s.webhookToken },
      event
    );
  } catch (err) {
    const msg = err && err.message ? err.message : '推送配置无效';
    if (recordStatus) {
      await db.set({ webhookStatus: 'error', webhookMsg: msg, webhookAt: Date.now() });
      await appendPushLog({ at: Date.now(), type: event?.type || 'notice', channel: s.webhookChannel, ok: false, message: msg });
    }
    return { ok: false, error: msg };
  }
  try {
    const init = {
      ...req.init,
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
    };
    const res = await fetch(req.url, init);
    if (res && res.ok) {
      if (recordStatus) {
        await db.set({ webhookStatus: 'ok', webhookMsg: '推送成功', webhookAt: Date.now() });
        await appendPushLog({ at: Date.now(), type: event?.type || 'notice', channel: s.webhookChannel, ok: true, message: event?.title || '推送成功' });
      }
      return { ok: true };
    }
    const msg = `推送失败（HTTP ${res ? res.status : '?'}）`;
    if (recordStatus) {
      await db.set({ webhookStatus: 'error', webhookMsg: msg, webhookAt: Date.now() });
      await appendPushLog({ at: Date.now(), type: event?.type || 'notice', channel: s.webhookChannel, ok: false, message: msg });
    }
    return { ok: false, error: msg };
  } catch {
    const msg = '推送请求失败（网络或权限未授予）';
    if (recordStatus) {
      await db.set({ webhookStatus: 'error', webhookMsg: msg, webhookAt: Date.now() });
      await appendPushLog({ at: Date.now(), type: event?.type || 'notice', channel: s.webhookChannel, ok: false, message: msg });
    }
    return { ok: false, error: msg };
  }
}

function trimHistory(history, now, retentionDays = DEFAULT_SETTINGS.retentionDays) {
  const days = Math.max(1, Number(retentionDays || DEFAULT_SETTINGS.retentionDays));
  const maxPoints = Math.max(MAX_HISTORY_POINTS, Math.round(days * 6));
  const cutoff = now - days * 86400000;
  return history.filter(x => x && x.at >= cutoff).slice(-maxPoints);
}

async function persistResult(source, result) {
  const s = await state();
  const now = Date.now();
  const ok = Number.isFinite(result?.balance);
  const oldHistory = Array.isArray(s.history) ? s.history : [];
  const prevBalance = oldHistory.length ? oldHistory[oldHistory.length - 1].value : null;

  const update = {
    checked: now,
    status: ok ? 'ok' : (result?.error || 'page'),
    via: ok ? (result.via || 'tab') : '',
  };

  let nextHistory = oldHistory;
  if (ok) {
    nextHistory = trimHistory(
      [...oldHistory, { at: now, value: result.balance, source }],
      now,
      s.retentionDays
    );
    update.history = nextHistory;
    update.sessionAlive = true;
    update.firstFailAt = 0;
    if (source === 'test') update.testPassed = now;
  } else {
    update.firstFailAt = s.firstFailAt || now;
    if (result?.error === 'login' || result?.error === 'rejected') {
      update.sessionAlive = false;
    }
  }
  if (source === 'test') update.testAt = 0;

  await db.set(update);
  const period = queryPeriodMs(s);
  if (ok && s.auto) await schedule(now + period);
  if (!ok && s.auto && (!s.next || s.next <= now)) await schedule(now + period);
  await scheduleKeepAlive(s);

  const low = ok && result.balance <= s.threshold;
  await mark(
    ok ? (low ? '低' : String(Math.floor(result.balance)).slice(0, 4)) : '!',
    low || !ok ? '#dc2626' : '#1d4ed8'
  );

  if (ok) {
    const stats = computeStats(nextHistory, now, {
      ndays: 30,
      pricePerKwh: s.pricePerKwh,
      anomalyMultiple: s.anomalyMultiple,
    });
    await pushBridge(s, result.balance, source, now);

    const alertUpdates = {};
    const kwh24 = formatKwh(stats.last24, s.pricePerKwh);
    const kwhAvg = formatKwh(stats.avgDay, s.pricePerKwh);

    // 1. 充值到账提醒
    const recharge = detectRecharge(prevBalance, result.balance, s.rechargeMinAmount);
    if (recharge.isRecharge) {
      const title = `宿舍电费已充值 +¥${recharge.amount.toFixed(2)}`;
      const body = `余额从 ¥${recharge.prev.toFixed(2)} 升至 ¥${recharge.current.toFixed(2)}。`;
      const markdown = `### 宿舍电费已到账\n\n- **充值金额**：+¥${recharge.amount.toFixed(2)}\n- **原余额**：¥${recharge.prev.toFixed(2)}\n- **当前余额**：**¥${recharge.current.toFixed(2)}**`;
      sendDesktopNotification(s, `dorm-recharge-${now}`, title, body);
      if (s.webhookEnabled && s.notifyRecharge !== false) {
        await sendWebhook(s, { type: 'recharge', title, body, markdown, balance: result.balance, timestamp: now });
      }
    }

    // 2. 低余额智能冷却 + 充值自动复位
    if (result.balance > s.threshold) {
      if (s.lastLowNotifyAt) alertUpdates.lastLowNotifyAt = 0;
    } else {
      const lowCooldownMs = Math.max(0, Number(s.lowCooldownHours ?? DEFAULT_SETTINGS.lowCooldownHours)) * 3600000;
      if (!s.lastLowNotifyAt || now - s.lastLowNotifyAt >= lowCooldownMs) {
        const title = `宿舍电费仅剩 ¥${result.balance.toFixed(2)}`;
        const body = `低于提醒线 ¥${Number(s.threshold).toFixed(0)}，近24h用电 ¥${stats.last24.toFixed(2)}${kwh24 ? `（${kwh24}）` : ''}，日均约 ¥${stats.avgDay.toFixed(2)}${kwhAvg ? `（${kwhAvg}）` : ''}。`;
        const markdown = `### 宿舍电费低余额预警\n\n- **当前余额**：**¥${result.balance.toFixed(2)}**（低于提醒线 ¥${Number(s.threshold).toFixed(0)}）\n- **近24h用电**：¥${stats.last24.toFixed(2)}${kwh24 ? ` (${kwh24})` : ''}\n- **日均用电**：¥${stats.avgDay.toFixed(2)}${kwhAvg ? ` (${kwhAvg})` : ''}\n\n请及时充值，充值后冷却会自动重置。`;
        sendDesktopNotification(s, `dorm-low-${now}`, title, body);
        if (s.webhookEnabled && s.notifyLow !== false) {
          await sendWebhook(s, { type: 'low', title, body, markdown, balance: result.balance, timestamp: now });
        }
        alertUpdates.lastLowNotifyAt = now;
      }
    }

    // 3. 异常用电提醒（可配置参数）
    const anom = detectAnomaly(nextHistory, now, {
      minSamples: s.anomalyMinSamples,
      multiple: s.anomalyMultiple,
      minUsage: s.anomalyMinUsage,
    });
    const anomCooldownMs = Math.max(0, Number(s.anomalyCooldownDays ?? DEFAULT_SETTINGS.anomalyCooldownDays)) * 86400000;
    if (anom.isAnomaly && now - (s.lastAnomalyAt || 0) >= anomCooldownMs) {
      const title = '宿舍用电异常提醒';
      const ratio = anom.baseline > 1e-6 ? `${(anom.lastRate / anom.baseline).toFixed(1)} 倍` : '明显偏高';
      const body = `本次消耗 ¥${anom.lastUsage.toFixed(2)}（约 ¥${anom.lastRate.toFixed(2)}/天），平时约 ¥${anom.baseline.toFixed(2)}/天（${ratio}）。`;
      const markdown = `### 宿舍用电异常提醒\n\n- **本次消耗**：¥${anom.lastUsage.toFixed(2)}\n- **当前折算**：约 ¥${anom.lastRate.toFixed(2)}/天\n- **历史基线**：约 ¥${anom.baseline.toFixed(2)}/天（**${ratio}**）`;
      sendDesktopNotification(s, `dorm-anom-${now}`, title, body);
      if (s.webhookEnabled && s.notifyAnomaly !== false) {
        await sendWebhook(s, { type: 'anomaly', title, body, markdown, balance: result.balance, timestamp: now });
      }
      alertUpdates.lastAnomalyAt = now;
    }

    // 4. 周报 & 月报（Markdown）
    const dataSpan = nextHistory.length > 1 ? (now - nextHistory[0].at) : 0;
    const weeklyDays = Math.max(1, Number(s.reportCycleDays ?? DEFAULT_SETTINGS.reportCycleDays));
    if (s.webhookEnabled && s.notifyWeekly && dataSpan >= weeklyDays * 86400000 && now - (s.lastWeeklyAt || 0) >= weeklyDays * 86400000) {
      const wkStats = computeStats(nextHistory, now, { ndays: weeklyDays, pricePerKwh: s.pricePerKwh, anomalyMultiple: s.anomalyMultiple });
      const rep = buildPeriodReport('weekly', wkStats, result.balance, { days: weeklyDays, pricePerKwh: s.pricePerKwh });
      const res = await sendWebhook(s, { type: 'weekly', ...rep, balance: result.balance, timestamp: now });
      if (res.ok) alertUpdates.lastWeeklyAt = now;
    }

    const monthlyDays = Math.max(1, Number(s.monthlyCycleDays ?? DEFAULT_SETTINGS.monthlyCycleDays));
    if (s.webhookEnabled && s.notifyMonthly && dataSpan >= monthlyDays * 86400000 && now - (s.lastMonthlyAt || 0) >= monthlyDays * 86400000) {
      const moStats = computeStats(nextHistory, now, { ndays: monthlyDays, pricePerKwh: s.pricePerKwh, anomalyMultiple: s.anomalyMultiple });
      const rep = buildPeriodReport('monthly', moStats, result.balance, { days: monthlyDays, pricePerKwh: s.pricePerKwh });
      const res = await sendWebhook(s, { type: 'monthly', ...rep, balance: result.balance, timestamp: now });
      if (res.ok) alertUpdates.lastMonthlyAt = now;
    }

    // 5. 可选日报
    if (s.webhookEnabled && s.notifyDaily && now - (s.lastDailyAt || 0) >= 86400000) {
      const est = stats.estDaysLeft !== null ? `预计可用 ${Math.floor(stats.estDaysLeft)} 天` : '暂无预测';
      const title = `宿舍电费日报 · ¥${result.balance.toFixed(2)}`;
      const body = `近24h用电 ¥${stats.last24.toFixed(2)}${kwh24 ? `（${kwh24}）` : ''}，日均 ¥${stats.avgDay.toFixed(2)}${kwhAvg ? `（${kwhAvg}）` : ''}，${est}。`;
      const res = await sendWebhook(s, { type: 'daily', title, body, markdown: `### ${title}\n\n${body}`, balance: result.balance, timestamp: now });
      if (res.ok) alertUpdates.lastDailyAt = now;
    }

    if (Object.keys(alertUpdates).length) await db.set(alertUpdates);
  } else {
    const firstFailAt = update.firstFailAt;
    if (result?.error === 'login' || result?.error === 'rejected') {
      if (now - (s.lastExpiredNotifyAt || 0) >= 6 * 3600000) {
        const title = '交大宿舍电费需要重新登录';
        const body = '学校登录会话已失效，请点击浏览器右上角插件图标重新登录。';
        sendDesktopNotification(s, `dorm-expired-${now}`, title, body);
        if (s.webhookEnabled && s.notifyExpired !== false) {
          await sendWebhook(s, { type: 'expired', title, body, markdown: `### ${title}\n\n${body}`, balance: null, timestamp: now });
        }
        await db.set({ lastExpiredNotifyAt: now });
      }
    } else {
      const failMs = Math.max(1, Number(s.failAlertHours ?? DEFAULT_SETTINGS.failAlertHours)) * 3600000;
      if (now - firstFailAt >= failMs && now - (s.lastFailNotifyAt || 0) >= 24 * 3600000) {
        const hoursFailed = Math.floor((now - firstFailAt) / 3600000);
        const title = '宿舍电费连续查询失败提醒';
        const body = `已连续失败约 ${hoursFailed} 小时（原因：${result?.error || '未知'}），请检查校园网或学校服务状态。`;
        sendDesktopNotification(s, `dorm-fail-${now}`, title, body);
        if (s.webhookEnabled && s.notifyFail !== false) {
          await sendWebhook(s, { type: 'fail', title, body, markdown: `### ${title}\n\n${body}`, balance: null, timestamp: now });
        }
        await db.set({ lastFailNotifyAt: now });
      }
    }
  }
}

async function finish(job, result) {
  if ((await current())?.tab !== job.tab) return;
  await temp.remove('job');
  await chrome.alarms.clear(watchdog);
  await persistResult(job.source, result);
  try {
    const ok = Number.isFinite(result?.balance);
    const tab = await chrome.tabs.get(job.tab);
    if (tab.url?.split('?')[0] === ENTRY && ok) await chrome.tabs.remove(job.tab);
    else if (!job.manual && !tab.active && !tab.url) await chrome.tabs.remove(job.tab);
  } catch {}
}

async function start(source) {
  if (await current()) return;
  const s = await state(), manual = source === 'manual';
  if (!s.room || (!manual && !s.auto)) return;
  if (!manual && source !== 'test' && s.next > Date.now() + 1000) return;
  if (!manual && source !== 'test') await schedule(Date.now() + queryPeriodMs(s));

  if (typeof fetch === 'function') {
    await db.set({ status: 'running' });
    await mark('…');
    const silent = await silentFetchBalance(s.room, fetch);
    if (silent && Number.isFinite(silent.balance)) {
      await persistResult(source, silent);
      return;
    }
    if (silent && silent.error === 'network') {
      await persistResult(source, silent);
      return;
    }
  }

  const tab = await chrome.tabs.create({ url: 'about:blank', active: manual });
  const job = { tab: tab.id, room: s.room, manual, source, until: Date.now() + (manual ? 300000 : 60000) };
  await temp.set({ job });
  await db.set({ status: 'running' });
  await mark('…');
  await chrome.alarms.create(watchdog, { when: job.until });
  try {
    await chrome.tabs.update(tab.id, { url: ENTRY });
  } catch {
    await finish(job, { error: 'network' });
  }
}

async function runKeepAlive() {
  const s = await state();
  if (!s.room || !s.auto || s.keepAliveEnabled === false) return { alive: false, skipped: true };
  if (typeof fetch !== 'function') return { alive: false, skipped: true };
  const res = await keepAlivePing(fetch);
  const now = Date.now();
  const nextCount = (s.keepAliveCount || 0) + (res.alive ? 1 : 0);
  await db.set({
    sessionAlive: !!res.alive,
    lastKeepAlive: now,
    keepAliveCount: nextCount,
  });
  await scheduleKeepAlive(s);
  return { ok: true, alive: !!res.alive, at: now, count: nextCount };
}

async function ready(sender) {
  const job = await current();
  if (!job || sender.tab?.id !== job.tab || sender.frameId !== 0 || sender.url?.split('?')[0] !== ENTRY) return;
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: job.tab, documentIds: [sender.documentId] },
      world: 'MAIN',
      func: readBalance,
      args: [job.room],
    });
    if (frame?.result && !frame.result.waiting) await finish(job, frame.result);
  } catch { /* An authorization redirect may replace the current document. */ }
}

async function restore() {
  const job = await current(), s = await state();
  if (job) {
    if (job.until <= Date.now()) await finish(job, { error: 'login' });
    else await chrome.alarms.create(watchdog, { when: job.until });
    return;
  }
  if (s.status === 'running') await db.set({ status: 'login' });
  if (!s.room || !s.auto) return;
  await scheduleKeepAlive(s);
  if (!s.next || s.next <= Date.now()) await start('startup');
  else await schedule(s.next);
}

chrome.runtime.onStartup.addListener(() => queue(restore));
chrome.runtime.onInstalled.addListener(({ reason }) => queue(async () => {
  await restore();
  if (reason === 'install') await chrome.runtime.openOptionsPage();
}));
chrome.alarms.onAlarm.addListener(({ name }) => queue(async () => {
  if (name === watchdog) {
    const job = await current();
    if (job && Date.now() >= job.until) await finish(job, { error: 'login' });
  } else if (name === timer) {
    await start('alarm');
  } else if (name === trial) {
    await db.set({ testAt: 0 });
    await start('test');
  } else if (name === keepalive) {
    await runKeepAlive();
  }
}));
chrome.tabs.onRemoved.addListener(id => queue(async () => {
  const job = await current();
  if (job?.tab === id) await finish(job, { error: 'closed' });
}));
if (chrome.notifications && chrome.notifications.onClicked) {
  chrome.notifications.onClicked.addListener(id => queue(async () => {
    if (String(id).startsWith('dorm-expired-')) {
      const job = await current();
      if (job) await chrome.tabs.update(job.tab, { active: true });
      else await start('manual');
    } else if (chrome.runtime && typeof chrome.runtime.openOptionsPage === 'function') {
      await chrome.runtime.openOptionsPage();
    }
  }));
}

function isPanelSender(sender) {
  const panelUrl = chrome.runtime.getURL('panel.html');
  return sender?.url && sender.url.split(/[?#]/)[0] === panelUrl;
}

function sanitizeConfigUpdate(cfg) {
  const update = {};
  const boolKeys = [
    'keepAliveEnabled', 'bridgeEnabled', 'desktopNotifyEnabled', 'webhookEnabled',
    'notifyLow', 'notifyRecharge', 'notifyAnomaly', 'notifyExpired', 'notifyFail',
    'notifyWeekly', 'notifyMonthly', 'notifyDaily',
  ];
  for (const k of boolKeys) {
    if (typeof cfg[k] === 'boolean') update[k] = cfg[k];
  }
  const numRanges = {
    threshold: [0, 100000],
    pricePerKwh: [0, 100],
    intervalHours: [0.5, 168],
    keepAliveMinutes: [5, 240],
    reportCycleDays: [1, 90],
    monthlyCycleDays: [7, 365],
    retentionDays: [7, 1000],
    anomalyMinSamples: [5, 500],
    anomalyMultiple: [1.1, 50],
    anomalyMinUsage: [0, 1000],
    anomalyCooldownDays: [0, 30],
    rechargeCapMult: [1.0, 20.0],
    failAlertHours: [1, 720],
    lowCooldownHours: [0, 720],
    rechargeMinAmount: [0.01, 10000],
  };
  for (const [k, [min, max]] of Object.entries(numRanges)) {
    if (cfg[k] !== undefined && cfg[k] !== null && cfg[k] !== '') {
      const n = Number(cfg[k]);
      if (Number.isFinite(n)) update[k] = Math.min(max, Math.max(min, n));
    }
  }
  if (typeof cfg.bridgeUrl === 'string') update.bridgeUrl = cfg.bridgeUrl.trim() || DEFAULT_BRIDGE_URL;
  if (typeof cfg.bridgeToken === 'string') update.bridgeToken = cfg.bridgeToken.trim();
  if (typeof cfg.webhookChannel === 'string') update.webhookChannel = cfg.webhookChannel.trim();
  if (typeof cfg.webhookUrl === 'string') update.webhookUrl = cfg.webhookUrl.trim();
  if (typeof cfg.webhookToken === 'string') update.webhookToken = cfg.webhookToken.trim();
  if (cfg.theme === 'light' || cfg.theme === 'dark') update.theme = cfg.theme;
  return update;
}

async function handle(m, sender) {
  if (m.type === 'ready') {
    await ready(sender);
    return true;
  }
  if (!isPanelSender(sender)) return true;
  const job = await current();
  if (job && m.type === 'query') {
    await chrome.tabs.update(job.tab, { active: true });
    return true;
  }
  const s = await state();
  if (m.type === 'saveConfig') {
    const update = sanitizeConfigUpdate(m.config || {});
    await db.set(update);
    const merged = { ...s, ...update };
    if (merged.auto && (update.keepAliveEnabled !== undefined || update.keepAliveMinutes !== undefined)) {
      await scheduleKeepAlive(merged);
    }
    if (merged.auto && update.intervalHours !== undefined && update.intervalHours !== s.intervalHours) {
      await schedule(Date.now() + queryPeriodMs(merged));
    }
    return { ok: true };
  }
  if (m.type === 'resetAdvanced') {
    const reset = {};
    for (const k of ADVANCED_KEYS) reset[k] = DEFAULT_SETTINGS[k];
    await db.set(reset);
    const merged = { ...s, ...reset };
    if (merged.auto) {
      await scheduleKeepAlive(merged);
      await schedule(Date.now() + queryPeriodMs(merged));
    }
    return { ok: true };
  }
  if (m.type === 'testBridge') {
    const url = String(m.bridgeUrl || s.bridgeUrl || DEFAULT_BRIDGE_URL).trim();
    const token = String(m.bridgeToken || s.bridgeToken || '').trim();
    if (!token) return { ok: false, error: '请先填写桌面端联动密钥' };
    let healthUrl;
    try {
      const u = new URL(url);
      healthUrl = `${u.origin}/api/health`;
    } catch {
      return { ok: false, error: '桌面端地址格式无效' };
    }
    try {
      const res = await fetch(healthUrl, {
        method: 'GET',
        headers: { 'X-Bridge-Token': token },
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
      });
      if (!res.ok) {
        const err = res.status === 401 ? '密钥不匹配（HTTP 401）' : `连接失败（HTTP ${res.status}）`;
        await db.set({ bridgeStatus: 'error', bridgeMsg: err, bridgeAt: Date.now() });
        return { ok: false, error: err };
      }
      const data = await res.json();
      const msg = `连通成功（模式：${data.mode || 'unknown'}${data.roomId ? '，房间 ' + data.roomId : ''}）`;
      await db.set({ bridgeStatus: 'ok', bridgeMsg: msg, bridgeAt: Date.now() });
      return { ok: true, message: msg, data };
    } catch {
      const err = '无法连接桌面端，请确认程序正在运行';
      await db.set({ bridgeStatus: 'error', bridgeMsg: err, bridgeAt: Date.now() });
      return { ok: false, error: err };
    }
  }
  if (m.type === 'testWebhook') {
    const cfg = m.config || {};
    const merged = {
      ...s,
      webhookEnabled: true,
      webhookChannel: cfg.webhookChannel ?? s.webhookChannel,
      webhookUrl: cfg.webhookUrl ?? s.webhookUrl,
      webhookToken: cfg.webhookToken ?? s.webhookToken,
    };
    return sendWebhook(merged, {
      type: 'test',
      title: '宿舍电费插件测试通知',
      body: `如果你收到这条消息，说明 Webhook 推送配置正常（房间 ${s.room || '未配置'}）。`,
      markdown: `### 宿舍电费插件测试通知\n\n如果你收到这条消息，说明 Webhook 推送配置正常（房间 \`${s.room || '未配置'}\`）。`,
      balance: (s.history && s.history.length) ? s.history[s.history.length - 1].value : null,
      timestamp: Date.now(),
    });
  }
  if (m.type === 'keepAliveNow') {
    if (!s.room) return { ok: false, error: '请先配置 roomId' };
    if (typeof fetch !== 'function') return { ok: false, error: '当前环境不支持 fetch' };
    const res = await keepAlivePing(fetch);
    const now = Date.now();
    await db.set({
      sessionAlive: !!res.alive,
      lastKeepAlive: now,
      keepAliveCount: (s.keepAliveCount || 0) + (res.alive ? 1 : 0),
    });
    return { ok: true, alive: !!res.alive, at: now };
  }
  if (m.type === 'importHistory') {
    try {
      const imported = normalizeImportedHistory(m.data, Date.now(), s.retentionDays);
      const bySec = new Map();
      for (const item of [...(s.history || []), ...imported]) {
        if (item && Number.isFinite(item.at) && Number.isFinite(item.value)) {
          bySec.set(Math.floor(item.at / 1000), item);
        }
      }
      const merged = trimHistory(
        [...bySec.values()].sort((a, b) => a.at - b.at),
        Date.now(),
        s.retentionDays
      );
      await db.set({ history: merged });
      return { ok: true, count: merged.length, imported: imported.length };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '导入失败' };
    }
  }
  if (job) throw Error('busy');
  if (m.type === 'query') {
    if (!/^[1-9]\d{0,11}$/.test(m.room) || !Number.isFinite(m.threshold) || m.threshold < 0) throw Error('input');
    const nextCfg = { room: m.room, auto: true, threshold: m.threshold };
    if (m.pricePerKwh !== undefined && Number.isFinite(Number(m.pricePerKwh)) && Number(m.pricePerKwh) >= 0) {
      nextCfg.pricePerKwh = Number(m.pricePerKwh);
    }
    if (s.room !== m.room) {
      await chrome.alarms.clear(trial);
      await db.set({ history: [], testPassed: 0, testAt: 0, checked: 0, next: 0, lastLowNotifyAt: 0, firstFailAt: 0 });
    }
    await db.set(nextCfg);
    await scheduleKeepAlive({ ...s, ...nextCfg });
    await start('manual');
    return true;
  } else if (m.type === 'trial' && s.auto && s.status === 'ok') {
    const testAt = Date.now() + 35000;
    await db.set({ testAt, testPassed: 0 });
    await chrome.alarms.create(trial, { when: testAt });
    return true;
  } else if (m.type === 'pause') {
    await chrome.alarms.clear(timer);
    await chrome.alarms.clear(trial);
    await chrome.alarms.clear(keepalive);
    await db.set({ auto: false, testAt: 0, next: 0, status: 'paused' });
    await mark('');
    return true;
  }
  return true;
}

chrome.runtime.onMessage.addListener((m, sender, respond) => {
  queue(() => handle(m, sender)).then(res => respond(res), () => respond(false));
  return true;
});
