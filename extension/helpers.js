// Pure helpers shared by worker.js and panel.js.

const DEFAULT_SETTINGS = {
  threshold: 10.0,
  pricePerKwh: 0.0,
  intervalHours: 6.0,
  keepAliveEnabled: true,
  keepAliveMinutes: 25,
  reportCycleDays: 7,
  monthlyCycleDays: 30,
  retentionDays: 100,
  anomalyMinSamples: 20,
  anomalyMultiple: 3.0,
  anomalyMinUsage: 5.0,
  anomalyCooldownDays: 1,
  rechargeCapMult: 2.0,
  failAlertHours: 24,
  lowCooldownHours: 24,
  rechargeMinAmount: 1.0,
  desktopNotifyEnabled: true,
  webhookEnabled: false,
  webhookChannel: 'serverchan',
  notifyLow: true,
  notifyRecharge: true,
  notifyAnomaly: true,
  notifyExpired: true,
  notifyFail: true,
  notifyWeekly: true,
  notifyMonthly: true,
  notifyDaily: false,
  theme: 'light',
};

const ADVANCED_KEYS = [
  'pricePerKwh',
  'intervalHours',
  'keepAliveMinutes',
  'reportCycleDays',
  'monthlyCycleDays',
  'retentionDays',
  'anomalyMinSamples',
  'anomalyMultiple',
  'anomalyMinUsage',
  'anomalyCooldownDays',
  'rechargeCapMult',
  'failAlertHours',
  'lowCooldownHours',
  'rechargeMinAmount',
];

const RETENTION_DAYS = DEFAULT_SETTINGS.retentionDays;
const MAX_HISTORY_POINTS = 600;

function parsePayPage(html) {
  if (typeof html !== 'string' || !html) return { loggedIn: false, loginUrl: '' };
  const loginMatch = html.match(/var\s+loginUrl\s*=\s*(["'])(.*?)\1/);
  const cidMatch = html.match(/var\s+cid\s*=\s*(["'])([a-f\d]{32})\1/i);
  const loginUrl = loginMatch ? loginMatch[2].trim() : '';
  if (loginMatch && loginUrl === '' && cidMatch) {
    return { loggedIn: true, cid: cidMatch[2] };
  }
  return { loggedIn: false, loginUrl };
}

function formatMonthDay(ms) {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}

function formatYearMonthDay(ms) {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatKwh(yuan, pricePerKwh) {
  const price = Number(pricePerKwh || 0);
  const val = Number(yuan || 0);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(val)) return '';
  return `约 ${(val / price).toFixed(2)} 度`;
}

function computeStats(history, now = Date.now(), opts = {}) {
  const ndays = Math.max(1, Number(opts.ndays || 30));
  const pricePerKwh = Number(opts.pricePerKwh || 0);
  const anomalyMultiple = Number(opts.anomalyMultiple || DEFAULT_SETTINGS.anomalyMultiple);

  const list = (Array.isArray(history) ? history : [])
    .filter(x => x && Number.isFinite(Number(x.at)) && Number.isFinite(Number(x.value)))
    .map(x => ({ at: Number(x.at), value: Number(x.value), source: x.source || 'alarm' }))
    .sort((a, b) => a.at - b.at);

  const window30Start = now - 30 * 86400000;
  let last24 = 0;
  let cons = 0;
  let hours = 0;
  for (let i = 1; i < list.length; i++) {
    if (list[i - 1].at < window30Start) continue;
    const dt = (list[i].at - list[i - 1].at) / 3600000;
    const db = list[i - 1].value - list[i].value;
    if (db < 0) continue;
    if (list[i].at >= now - 86400000) last24 += db;
    cons += db;
    hours += dt;
  }
  const avgDay = hours > 0 ? (cons / hours) * 24 : 0;
  const last = list.length ? list[list.length - 1].value : null;
  const estDaysLeft = last !== null && avgDay > 0 ? last / avgDay : null;

  const periodStart = now - ndays * 86400000;
  let pts = list.filter(x => x.at >= periodStart);
  if (pts.length < 2) pts = list;

  const dayMap = new Map();
  for (let i = 0; i < pts.length; i++) {
    const key = formatYearMonthDay(pts[i].at);
    const label = formatMonthDay(pts[i].at);
    if (!dayMap.has(key)) {
      dayMap.set(key, { key, day: label, balance: pts[i].value, usage: 0, recharge: 0 });
    }
    const entry = dayMap.get(key);
    entry.balance = pts[i].value;
    if (i > 0) {
      const db = pts[i - 1].value - pts[i].value;
      if (db > 0) entry.usage += db;
      else if (db < 0) entry.recharge += -db;
    }
  }

  const orderedDays = [...dayMap.values()].sort((a, b) => a.key.localeCompare(b.key));
  const posUsages = orderedDays.map(d => d.usage).filter(u => u > 0).sort((a, b) => a - b);
  const baseline = posUsages.length ? posUsages[Math.floor(posUsages.length / 2)] : 0;

  let periodUsage = 0;
  let periodRecharge = 0;
  let maxUsageDay = null;
  const daily = orderedDays.map(({ day, balance, usage, recharge }) => {
    periodUsage += usage;
    periodRecharge += recharge;
    if (usage > 0 && (!maxUsageDay || usage > maxUsageDay.usage)) {
      maxUsageDay = { day, usage };
    }
    const isAnomaly = baseline > 0 && usage >= anomalyMultiple * baseline;
    return { day, balance, usage, recharge, isAnomaly };
  });

  const kwhOk = Number.isFinite(pricePerKwh) && pricePerKwh > 0;
  return {
    last,
    last24,
    avgDay,
    estDaysLeft,
    periodUsage,
    periodRecharge,
    last24Kwh: kwhOk ? last24 / pricePerKwh : null,
    avgDayKwh: kwhOk ? avgDay / pricePerKwh : null,
    periodKwh: kwhOk ? periodUsage / pricePerKwh : null,
    baseline,
    maxUsageDay,
    daily,
  };
}

function detectAnomaly(history, now = Date.now(), opts = {}) {
  const minSamples = Number(opts.minSamples ?? DEFAULT_SETTINGS.anomalyMinSamples);
  const multiple = Number(opts.multiple ?? DEFAULT_SETTINGS.anomalyMultiple);
  const minUsage = Number(opts.minUsage ?? DEFAULT_SETTINGS.anomalyMinUsage);
  const list = Array.isArray(history) ? history : [];
  const sampleCount = list.length;
  if (sampleCount < minSamples) {
    return { isAnomaly: false, baseline: 0, lastRate: 0, lastUsage: 0, sampleCount, minSamples };
  }
  const windowStart = now - 30 * 86400000;
  const recent = list
    .filter(x => x && Number.isFinite(Number(x.at)) && Number.isFinite(Number(x.value)) && Number(x.at) >= windowStart)
    .sort((a, b) => a.at - b.at);
  if (recent.length < 5) {
    return { isAnomaly: false, baseline: 0, lastRate: 0, lastUsage: 0, sampleCount, minSamples };
  }
  const pairs = [];
  for (let i = 1; i < recent.length; i++) {
    const dt = (recent[i].at - recent[i - 1].at) / 3600000;
    const usage = recent[i - 1].value - recent[i].value;
    if (dt > 0 && usage > 0) pairs.push({ dt, usage });
  }
  if (pairs.length < 5) {
    return { isAnomaly: false, baseline: 0, lastRate: 0, lastUsage: 0, sampleCount, minSamples };
  }
  const rates = pairs.map(p => (p.usage / p.dt) * 24);
  const prevRates = rates.slice(0, -1).sort((a, b) => a - b);
  const baseline = prevRates[Math.floor(prevRates.length / 2)];
  const lastPair = pairs[pairs.length - 1];
  const lastRate = (lastPair.usage / lastPair.dt) * 24;
  const isAnomaly = baseline < 1e-6
    ? lastPair.usage >= minUsage
    : lastPair.usage >= minUsage && lastRate >= multiple * baseline;
  return { isAnomaly, baseline, lastRate, lastUsage: lastPair.usage, sampleCount, minSamples };
}

function detectRecharge(prevBalance, newBalance, minAmount = DEFAULT_SETTINGS.rechargeMinAmount) {
  const prev = Number(prevBalance);
  const curr = Number(newBalance);
  const threshold = Number.isFinite(Number(minAmount)) ? Number(minAmount) : 1.0;
  if (prevBalance === null || prevBalance === undefined || !Number.isFinite(prev) || !Number.isFinite(curr)) {
    return { isRecharge: false, amount: 0, prev: null, current: Number.isFinite(curr) ? curr : null };
  }
  const amount = curr - prev;
  if (amount >= threshold) {
    return { isRecharge: true, amount, prev, current: curr };
  }
  return { isRecharge: false, amount: 0, prev, current: curr };
}

function buildPeriodReport(kind, stats, balance, opts = {}) {
  const isMonthly = kind === 'monthly';
  const label = isMonthly ? '月报' : '周报';
  const days = Number(opts.days || (isMonthly ? DEFAULT_SETTINGS.monthlyCycleDays : DEFAULT_SETTINGS.reportCycleDays));
  const pricePerKwh = Number(opts.pricePerKwh || 0);
  const bal = Number.isFinite(Number(balance)) ? Number(balance) : Number(stats?.last ?? 0);
  const usage = Number(stats?.periodUsage ?? 0);
  const recharge = Number(stats?.periodRecharge ?? 0);
  const avg = Number(stats?.avgDay ?? 0);
  const est = stats?.estDaysLeft !== null && stats?.estDaysLeft !== undefined && Number.isFinite(stats.estDaysLeft)
    ? `${Math.floor(stats.estDaysLeft)} 天`
    : '暂无预测';
  const usageKwh = formatKwh(usage, pricePerKwh);
  const avgKwh = formatKwh(avg, pricePerKwh);
  const maxDayStr = stats?.maxUsageDay
    ? `${stats.maxUsageDay.day}（¥${stats.maxUsageDay.usage.toFixed(2)}）`
    : '暂无';

  const title = `宿舍电费${label}（近${days}天）· ¥${bal.toFixed(2)}`;
  const bodyLines = [
    `当前余额：¥${bal.toFixed(2)}`,
    `近${days}天用电：¥${usage.toFixed(2)}${usageKwh ? `（${usageKwh}）` : ''}`,
    `近${days}天充值：¥${recharge.toFixed(2)}`,
    `日均用电：¥${avg.toFixed(2)}${avgKwh ? `（${avgKwh}）` : ''}`,
    `预计可用：${est}`,
    `最高耗电日：${maxDayStr}`,
  ];
  const body = bodyLines.join('\n');
  const markdown = [
    `### 宿舍电费${label}（近 ${days} 天）`,
    '',
    `| 指标 | 数值 |`,
    `| --- | --- |`,
    `| **当前余额** | ¥${bal.toFixed(2)} |`,
    `| **周期总用电** | ¥${usage.toFixed(2)}${usageKwh ? ` (${usageKwh})` : ''} |`,
    `| **周期总充值** | ¥${recharge.toFixed(2)} |`,
    `| **日均用电** | ¥${avg.toFixed(2)}${avgKwh ? ` (${avgKwh})` : ''} |`,
    `| **预计可用** | ${est} |`,
    `| **最高耗电日** | ${maxDayStr} |`,
  ].join('\n');

  return { title, body, markdown };
}

function assertHttpUrl(raw, label) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${label}格式无效`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label}仅支持 http/https`);
  }
  return parsed.toString();
}

function buildWebhookRequest(channel, cfg, event) {
  const ch = String(channel || '').toLowerCase();
  const rawUrl = String(cfg?.url || '').trim();
  const token = String(cfg?.token || '').trim();
  const title = String(event?.title || '宿舍电费通知');
  const body = String(event?.body || '');
  const fullText = `${title}\n${body}`.trim();

  if (ch === 'serverchan') {
    if (!token) throw new Error('请填写 Server酱 SendKey');
    const target = rawUrl
      ? assertHttpUrl(rawUrl, 'Server酱地址')
      : `https://sctapi.ftqq.com/${encodeURIComponent(token)}.send`;
    return {
      url: target,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
        body: new URLSearchParams({ title, desp: String(event?.markdown || body) }).toString(),
      },
    };
  }

  if (ch === 'bark') {
    const target = rawUrl
      ? assertHttpUrl(rawUrl.replace(/\/+$/, ''), 'Bark 地址')
      : (token ? `https://api.day.app/${encodeURIComponent(token)}` : '');
    if (!target) throw new Error('请填写 Bark 推送地址或设备 Key');
    return {
      url: target,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ title, body, group: '宿舍电费' }),
      },
    };
  }

  if (ch === 'feishu') {
    const target = assertHttpUrl(rawUrl, '飞书 Webhook');
    return {
      url: target,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ msg_type: 'text', content: { text: fullText } }),
      },
    };
  }

  if (ch === 'wecom') {
    const target = assertHttpUrl(rawUrl, '企业微信 Webhook');
    return {
      url: target,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ msgtype: 'text', text: { content: fullText } }),
      },
    };
  }

  if (ch === 'dingtalk') {
    const target = assertHttpUrl(rawUrl, '钉钉 Webhook');
    return {
      url: target,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ msgtype: 'text', text: { content: fullText } }),
      },
    };
  }

  if (ch === 'pushplus') {
    if (!token) throw new Error('请填写 PushPlus Token');
    const target = rawUrl ? assertHttpUrl(rawUrl, 'PushPlus 地址') : 'https://www.pushplus.plus/send';
    return {
      url: target,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ token, title, content: body, template: 'txt' }),
      },
    };
  }

  if (ch === 'custom') {
    const target = assertHttpUrl(rawUrl, '自定义 Webhook');
    return {
      url: target,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          title,
          body,
          markdown: event?.markdown || body,
          balance: event?.balance ?? null,
          type: event?.type || 'notice',
          timestamp: event?.timestamp || Date.now(),
        }),
      },
    };
  }

  throw new Error('不支持的推送通道');
}

function normalizeImportedHistory(raw, now = Date.now(), retentionDays = RETENTION_DAYS) {
  const arr = Array.isArray(raw) ? raw : (Array.isArray(raw?.history) ? raw.history : null);
  if (!arr) throw new Error('无法识别的历史数据格式');
  const days = Math.max(1, Number(retentionDays || RETENTION_DAYS));
  const maxPoints = Math.max(MAX_HISTORY_POINTS, Math.round(days * 6));
  const cutoff = now - days * 86400000;
  const bySec = new Map();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    let at;
    let value;
    let source = item.source || 'import';
    if ('t' in item && 'b' in item) {
      const tNum = Number(item.t);
      at = tNum < 1e12 ? tNum * 1000 : tNum;
      value = Number(item.b);
      source = item.source || 'desktop';
    } else if ('at' in item && 'value' in item) {
      at = Number(item.at);
      value = Number(item.value);
    } else {
      continue;
    }
    if (!Number.isFinite(at) || !Number.isFinite(value)) continue;
    if (at < cutoff) continue;
    bySec.set(Math.floor(at / 1000), { at: Math.round(at), value, source: String(source).slice(0, 24) });
  }
  return [...bySec.values()].sort((a, b) => a.at - b.at).slice(-maxPoints);
}
