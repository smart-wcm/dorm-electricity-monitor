const el = id => document.getElementById(id);
const clock = t => new Date(t).toLocaleString('zh-CN', { hour12: false });
const shortClock = t => new Date(t).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });

const sources = {
  manual: '手动查询',
  alarm: '定时抓取',
  startup: '启动补查',
  test: '自动复测',
  desktop: '桌面导入',
  import: '历史导入',
};
const pushTypeLabels = {
  low: '低余额',
  recharge: '充值到账',
  anomaly: '异常用电',
  expired: '登录失效',
  fail: '持续失败',
  weekly: '周报',
  monthly: '月报',
  daily: '日报',
  test: '测试',
};
const hints = {
  running: '正在查询。如会话失效将自动打开学校登录页。',
  login: '未收到余额。请点击查询并确认学校登录和校园网。',
  closed: '查询页已关闭，请重试。',
  page: '缴费页面未就绪，请重新查询。',
  rejected: '学校返回 500002，请重新登录并核对本人房间。',
  network: '连接失败，请检查校园网。',
  response: '学校未返回有效余额。',
  paused: '已暂停自动监控，点击查询可恢复。',
};
const channelTips = {
  serverchan: '打开 sct.ftqq.com 微信登录，复制 SendKey 填入下方即可。免费版每日 5 条额度，插件已内置低余额防刷屏冷却和 Markdown 周/月报。',
  bark: 'iOS 安装 Bark App，将首页地址（如 https://api.day.app/你的Key）填入地址框，或仅在下方填入设备 Key。完全免费无限制。',
  feishu: '在宿舍飞书群添加「自定义机器人」，复制 Webhook 地址填入下方，全宿舍可同步收到提醒。',
  wecom: '在企业微信群添加「群机器人」，复制 Webhook 地址填入下方。',
  dingtalk: '在钉钉群添加自定义机器人，安全设置务必选「自定义关键词」并填入「宿舍」或「电费」。',
  pushplus: '打开 pushplus.plus 获取 Token 填入下方（目前个人使用需实名认证，建议优先用 Server 酱）。',
  custom: '插件将向该地址 POST JSON（含 title / body / markdown / balance / type / timestamp）。',
};

let init = false;
let chartDays = 7;
let latestState = {};
let chartGeometry = null;
let onboardingStep = 1;

function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  el('themeBtn').textContent = t === 'dark' ? '☀️' : '🌙';
}

function setHint(id, text, cls = '') {
  const node = el(id);
  if (!node) return;
  node.textContent = text || '';
  node.className = `hint-line ${cls}`.trim();
}

function updateWebhookUI() {
  const ch = el('webhookChannel').value;
  el('channelTip').textContent = channelTips[ch] || '';
  const urlWrap = el('webhookUrlWrap');
  const tokenWrap = el('webhookTokenWrap');
  if (ch === 'bark') {
    urlWrap.style.display = '';
    tokenWrap.style.display = '';
    el('webhookUrl').placeholder = 'https://api.day.app/你的Key（或留空只填 Key）';
    el('webhookToken').placeholder = 'Bark 设备 Key';
  } else if (ch === 'serverchan' || ch === 'pushplus') {
    urlWrap.style.display = 'none';
    tokenWrap.style.display = '';
    el('webhookToken').placeholder = ch === 'serverchan' ? 'SCT...（Server 酱 SendKey）' : 'PushPlus Token';
  } else {
    urlWrap.style.display = '';
    tokenWrap.style.display = 'none';
    el('webhookUrl').placeholder = 'https://... 完整 Webhook 地址';
  }
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tabName));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === tabName));
  if (tabName === 'overview') {
    requestAnimationFrame(() => renderChartFromState());
  }
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawTrendOnContext(ctx, cssW, cssH, daily, opts) {
  const isDark = !!opts.dark;
  const threshold = Number(opts.threshold ?? 10);
  const rechargeCapMult = Math.max(1, Number(opts.rechargeCapMult ?? 2.0));
  const titleText = opts.title || '';
  const kpiLine = opts.kpiLine || '';

  const cGrid = isDark ? 'rgba(148,163,184,0.18)' : '#e2e8f0';
  const cText = isDark ? '#94a3b8' : '#64748b';
  const cBal = isDark ? '#60a5fa' : '#1d4ed8';
  const cFillTop = isDark ? 'rgba(96,165,250,0.28)' : 'rgba(29,78,216,0.16)';
  const cFillBot = isDark ? 'rgba(96,165,250,0.02)' : 'rgba(56,189,248,0.02)';
  const cUse = isDark ? '#38bdf8' : '#38bdf8';
  const cAnom = '#ef4444';
  const cRec = '#10b981';
  const cWarn = '#f59e0b';

  ctx.clearRect(0, 0, cssW, cssH);
  if (opts.bg) {
    ctx.fillStyle = opts.bg;
    ctx.fillRect(0, 0, cssW, cssH);
  }

  let headerOffset = 0;
  if (titleText) {
    ctx.fillStyle = isDark ? '#f8fafc' : '#0f3d7a';
    ctx.font = 'bold 20px "Microsoft YaHei", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(titleText, 24, 34);
    if (kpiLine) {
      ctx.fillStyle = cText;
      ctx.font = '13px "Microsoft YaHei", system-ui, sans-serif';
      ctx.fillText(kpiLine, 24, 56);
    }
    headerOffset = 64;
  }

  const pts = daily || [];
  if (!pts.length) {
    ctx.fillStyle = cText;
    ctx.font = '12px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('暂无足够数据，查询或导入历史记录后显示趋势图', cssW / 2, headerOffset + (cssH - headerOffset) / 2);
    return null;
  }

  const padL = 40, padR = 14, padT = headerOffset + 16, padB = titleText ? 44 : 24;
  const plotW = cssW - padL - padR;
  const plotH = cssH - padT - padB;
  const topH = plotH * 0.62;
  const botTop = padT + topH + 14;
  const botH = Math.max(24, plotH - topH - 14);

  const maxBal = Math.max(threshold * 1.18, ...pts.map(p => p.balance), 10) * 1.12;
  const xAt = i => (pts.length === 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW);
  const yBal = v => padT + topH * (1 - v / maxBal);

  // Horizontal grid + Y labels
  ctx.strokeStyle = cGrid;
  ctx.lineWidth = 1;
  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 2; i++) {
    const y = padT + (topH * i) / 2;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(cssW - padR, y);
    ctx.stroke();
    ctx.fillStyle = cText;
    ctx.fillText((maxBal * (1 - i / 2)).toFixed(0), padL - 6, y + 3);
  }

  // Threshold dashed line + badge
  if (Number.isFinite(threshold) && threshold >= 0 && threshold <= maxBal) {
    const ty = yBal(threshold);
    ctx.save();
    ctx.strokeStyle = cWarn;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(padL, ty);
    ctx.lineTo(cssW - padR, ty);
    ctx.stroke();
    ctx.restore();
    const tag = `预警 ¥${threshold.toFixed(0)}`;
    ctx.font = 'bold 9.5px "Microsoft YaHei", system-ui, sans-serif';
    const tw = ctx.measureText(tag).width + 8;
    const tx = cssW - padR - tw;
    const tyBox = Math.max(padT, ty - 15);
    ctx.fillStyle = isDark ? 'rgba(245,158,11,0.2)' : '#fef3c7';
    drawRoundedRect(ctx, tx, tyBox, tw, 14, 4);
    ctx.fill();
    ctx.fillStyle = isDark ? '#fcd34d' : '#b45309';
    ctx.textAlign = 'left';
    ctx.fillText(tag, tx + 4, tyBox + 10);
  }

  // Gradient fill under balance line
  const grad = ctx.createLinearGradient(0, padT, 0, padT + topH);
  grad.addColorStop(0, cFillTop);
  grad.addColorStop(1, cFillBot);
  ctx.beginPath();
  ctx.moveTo(xAt(0), padT + topH);
  pts.forEach((p, i) => ctx.lineTo(xAt(i), yBal(p.balance)));
  ctx.lineTo(xAt(pts.length - 1), padT + topH);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Balance line
  ctx.strokeStyle = cBal;
  ctx.lineWidth = titleText ? 3 : 2.2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = xAt(i), y = yBal(p.balance);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  pts.forEach((p, i) => {
    ctx.fillStyle = cBal;
    ctx.beginPath();
    ctx.arc(xAt(i), yBal(p.balance), pts.length > 20 ? 2.2 : 3.2, 0, Math.PI * 2);
    ctx.fill();
  });

  // Bottom bars: daily usage (sky blue / red anomaly) & capped recharge (green)
  const usageVals = pts.map(p => p.usage).filter(u => u > 0);
  const maxUse = usageVals.length ? Math.max(...usageVals) : 1;
  const capH = maxUse * rechargeCapMult;
  const barScaleMax = Math.max(maxUse, capH * 0.9, 1);
  const barW = Math.max(5, Math.min(20, (plotW / Math.max(pts.length, 1)) * 0.56));

  pts.forEach((p, i) => {
    const cx = xAt(i);
    if (p.usage > 0) {
      const h = Math.max(3, Math.min(botH, (p.usage / barScaleMax) * botH));
      ctx.fillStyle = p.isAnomaly ? cAnom : cUse;
      drawRoundedRect(ctx, cx - barW / 2, botTop + botH - h, barW, h, 3);
      ctx.fill();
      if (p.isAnomaly) {
        ctx.fillStyle = cAnom;
        ctx.font = 'bold 9px "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('异常', cx, Math.max(botTop - 2, botTop + botH - h - 3));
      }
    }
    if (p.recharge > 0) {
      const rh = Math.max(6, Math.min(botH, (Math.min(p.recharge, capH) / barScaleMax) * botH));
      if (p.usage <= 0) {
        ctx.fillStyle = cRec;
        drawRoundedRect(ctx, cx - barW / 2, botTop + botH - rh, barW, rh, 3);
        ctx.fill();
      }
      ctx.fillStyle = isDark ? '#6ee7b7' : '#059669';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`▲+${p.recharge.toFixed(0)}`, cx, Math.max(botTop - 2, botTop + botH - rh - 3));
    }
  });

  // X-axis labels
  ctx.fillStyle = cText;
  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.ceil(pts.length / 7));
  pts.forEach((p, i) => {
    if (i === 0 || i === pts.length - 1 || i % step === 0) {
      ctx.fillText(p.day, xAt(i), padT + plotH + 14);
    }
  });

  if (titleText) {
    // Export PNG legend strip
    const items = [
      { c: cBal, t: '余额(元)' },
      { c: cUse, t: '日用电(正常)' },
      { c: cAnom, t: '日用电(异常)' },
      { c: cRec, t: '充值(高度封顶)' },
    ];
    let lx = padL;
    const ly = cssH - 14;
    ctx.font = '11px "Microsoft YaHei", sans-serif';
    items.forEach(it => {
      ctx.fillStyle = it.c;
      ctx.fillRect(lx, ly - 8, 12, 8);
      ctx.fillStyle = cText;
      ctx.textAlign = 'left';
      ctx.fillText(it.t, lx + 16, ly);
      lx += ctx.measureText(it.t).width + 36;
    });
  }

  return { pts, padL, plotW, cssW, cssH, xAt };
}

function renderChartFromState() {
  const s = latestState;
  const canvas = el('trendChart');
  if (!canvas || !canvas.offsetParent) return;
  const stats = computeStats(s.history || [], Date.now(), {
    ndays: chartDays,
    pricePerKwh: s.pricePerKwh,
    anomalyMultiple: s.anomalyMultiple,
  });
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(300, Math.floor(rect.width || 360));
  const cssH = Math.max(165, Math.floor(rect.height || 175));
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  chartGeometry = drawTrendOnContext(ctx, cssW, cssH, stats.daily, {
    dark: document.documentElement.getAttribute('data-theme') === 'dark',
    threshold: s.threshold ?? 10,
    rechargeCapMult: s.rechargeCapMult ?? 2.0,
  });
}

function setupChartHover() {
  const canvas = el('trendChart');
  const tip = el('chartTip');
  canvas.addEventListener('mousemove', e => {
    if (!chartGeometry || !chartGeometry.pts.length) {
      tip.hidden = true;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const { pts, xAt } = chartGeometry;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const dist = Math.abs(mx - xAt(i));
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    const p = pts[best];
    const kwh = formatKwh(p.usage, latestState.pricePerKwh);
    const lines = [
      `${p.day}  余额 ¥${p.balance.toFixed(2)}`,
      `用电 ¥${p.usage.toFixed(2)}${kwh ? `（${kwh}）` : ''}${p.isAnomaly ? ' · 异常' : ''}`,
    ];
    if (p.recharge > 0) lines.push(`充值 +¥${p.recharge.toFixed(2)}`);
    tip.textContent = lines.join('\n');
    tip.style.whiteSpace = 'pre';
    tip.hidden = false;
    const tipX = Math.min(rect.width - 140, Math.max(8, xAt(best) - 48));
    tip.style.left = `${tipX}px`;
    tip.style.top = '6px';
  });
  canvas.addEventListener('mouseleave', () => { tip.hidden = true; });
}

function exportChartPng() {
  const s = latestState;
  const stats = computeStats(s.history || [], Date.now(), {
    ndays: chartDays,
    pricePerKwh: s.pricePerKwh,
    anomalyMultiple: s.anomalyMultiple,
  });
  const W = 1040, H = 580;
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const ctx = off.getContext('2d');
  const kwh = formatKwh(stats.periodUsage, s.pricePerKwh);
  drawTrendOnContext(ctx, W, H, stats.daily, {
    bg: '#ffffff',
    dark: false,
    threshold: s.threshold ?? 10,
    rechargeCapMult: s.rechargeCapMult ?? 2.0,
    title: `宿舍用电趋势（近${chartDays}天）`,
    kpiLine: `余额 ¥${(stats.last ?? 0).toFixed(2)}  ·  总用电 ¥${stats.periodUsage.toFixed(2)}${kwh ? ` (${kwh})` : ''}  ·  充值 ¥${stats.periodRecharge.toFixed(2)}  ·  日均 ¥${stats.avgDay.toFixed(2)}`,
  });
  const url = off.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  const dateStr = new Date().toISOString().slice(0, 10);
  a.download = `宿舍电费趋势图_${dateStr}.png`;
  a.click();
}

function showOnboardingStep(step) {
  onboardingStep = step;
  document.querySelectorAll('.onboard-card').forEach(c => {
    c.hidden = Number(c.dataset.step) !== step;
  });
  document.querySelectorAll('.sdot').forEach(d => {
    d.classList.toggle('active', Number(d.dataset.s) <= step);
  });
  if (step === 3) {
    const room = el('obRoom').value.trim();
    const thr = Number(el('obThreshold').value || 10);
    const price = Number(el('obPrice').value || 0);
    const key = el('obSendKey').value.trim();
    el('obSummary').innerHTML = [
      `房间号：<strong>${room || '未填写'}</strong>`,
      `低余额预警线：<strong>¥${thr.toFixed(1)}</strong>`,
      `电价折算：<strong>${price > 0 ? `¥${price.toFixed(2)}/度` : '不折算'}</strong>`,
      `微信推送：<strong>${key ? '已填写 Server 酱 SendKey' : '暂跳过'}</strong>`,
    ].join('<br>');
  }
}

function fillInputsFromState(s) {
  el('desktopNotifyEnabled').checked = s.desktopNotifyEnabled !== false;
  el('webhookEnabled').checked = !!s.webhookEnabled;
  el('webhookChannel').value = s.webhookChannel || 'serverchan';
  el('webhookUrl').value = s.webhookUrl || '';
  el('webhookToken').value = s.webhookToken || '';
  el('notifyLow').checked = s.notifyLow !== false;
  el('notifyRecharge').checked = s.notifyRecharge !== false;
  el('notifyAnomaly').checked = s.notifyAnomaly !== false;
  el('notifyExpired').checked = s.notifyExpired !== false;
  el('notifyFail').checked = s.notifyFail !== false;
  el('notifyWeekly').checked = s.notifyWeekly !== false;
  el('notifyMonthly').checked = s.notifyMonthly !== false;
  el('notifyDaily').checked = !!s.notifyDaily;
  el('lowCooldownHours').value = s.lowCooldownHours ?? 24;
  el('rechargeMinAmount').value = s.rechargeMinAmount ?? 1.0;

  el('setRoom').value = s.room || '';
  el('setThreshold').value = s.threshold ?? 10;
  el('setPrice').value = s.pricePerKwh ?? 0;
  el('setInterval').value = s.intervalHours ?? 6;
  el('setKeepAlive').checked = s.keepAliveEnabled !== false;
  el('setKeepAliveMin').value = s.keepAliveMinutes ?? 25;
  el('setReportDays').value = s.reportCycleDays ?? 7;
  el('setMonthlyDays').value = s.monthlyCycleDays ?? 30;
  el('setRetentionDays').value = s.retentionDays ?? 100;
  el('setRechargeCap').value = s.rechargeCapMult ?? 2.0;
  el('setAnomSamples').value = s.anomalyMinSamples ?? 20;
  el('setAnomMult').value = s.anomalyMultiple ?? 3.0;
  el('setAnomMinUse').value = s.anomalyMinUsage ?? 5.0;
  el('setAnomCool').value = s.anomalyCooldownDays ?? 1;
  el('setFailHours').value = s.failAlertHours ?? 24;

  el('bridgeEnabled').checked = !!s.bridgeEnabled;
  el('bridgeUrl').value = s.bridgeUrl || 'http://127.0.0.1:8765/api/balance';
  el('bridgeToken').value = s.bridgeToken || '';
  updateWebhookUI();
}

function renderHistory(history) {
  el('histCount').textContent = String(history.length);
  const container = el('history');
  if (!history.length) {
    container.innerHTML = '<p class="hint-line">暂无记录。点击「立即查询」或导入桌面端 dorm_balance.json。</p>';
    return;
  }
  const rows = [];
  for (let i = history.length - 1; i >= Math.max(0, history.length - 50); i--) {
    const x = history[i];
    const prev = i > 0 ? history[i - 1] : null;
    const diff = prev ? x.value - prev.value : 0;
    const row = document.createElement('div');
    row.className = 'line';
    const meta = document.createElement('div');
    meta.className = 'meta';
    const title = document.createElement('strong');
    title.textContent = sources[x.source] || x.source;
    const timeEl = document.createElement('span');
    timeEl.textContent = clock(x.at);
    meta.append(title, timeEl);

    const val = document.createElement('div');
    val.className = 'val';
    const b = document.createElement('b');
    b.textContent = `¥ ${Number(x.value).toFixed(2)}`;
    const dSpan = document.createElement('span');
    if (prev && Math.abs(diff) >= 0.01) {
      if (diff > 0) {
        dSpan.className = 'delta-rec';
        dSpan.textContent = `充值 +¥${diff.toFixed(2)}`;
      } else {
        dSpan.className = 'delta-use';
        const kwh = formatKwh(-diff, latestState.pricePerKwh);
        dSpan.textContent = `用电 -¥${(-diff).toFixed(2)}${kwh ? ` (${kwh})` : ''}`;
      }
    }
    val.append(b, dSpan);
    row.append(meta, val);
    rows.push(row);
  }
  container.replaceChildren(...rows);
}

function renderPushLog(pushLog) {
  const box = el('pushLog');
  const list = Array.isArray(pushLog) ? pushLog : [];
  if (!list.length) {
    box.innerHTML = '<p class="hint-line">暂无推送记录。</p>';
    return;
  }
  box.replaceChildren(...list.slice(-15).reverse().map(item => {
    const row = document.createElement('div');
    row.className = 'line';
    const meta = document.createElement('div');
    meta.className = 'meta';
    const t = document.createElement('strong');
    t.textContent = `${pushTypeLabels[item.type] || item.type} · ${item.channel || ''}`;
    const s = document.createElement('span');
    s.textContent = clock(item.at);
    meta.append(t, s);
    const val = document.createElement('div');
    val.className = 'val';
    const badge = document.createElement('span');
    badge.className = `tag ${item.ok ? 'ok' : 'danger'}`;
    badge.textContent = item.ok ? '成功' : '失败';
    val.append(badge);
    row.append(meta, val);
    return row;
  }));
}

function withDefaultsUI(raw) {
  const out = { ...raw };
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (out[k] === undefined || out[k] === null) out[k] = v;
  }
  return out;
}

async function render() {
  const raw = await chrome.storage.local.get(null);
  const s = withDefaultsUI(raw);
  latestState = s;
  applyTheme(s.theme);

  if (!init) {
    fillInputsFromState(s);
    init = true;
  }

  const showOnboarding = !s.room;
  el('onboarding').hidden = !showOnboarding;
  el('dashboard').hidden = showOnboarding;
  if (showOnboarding) {
    el('flag').textContent = '待初始化';
    return;
  }

  const history = Array.isArray(s.history) ? s.history : [];
  const last = history.at(-1);
  const stats = computeStats(history, Date.now(), {
    ndays: chartDays,
    pricePerKwh: s.pricePerKwh,
    anomalyMultiple: s.anomalyMultiple,
  });

  el('flag').textContent = s.auto ? `每 ${s.intervalHours}h` : '已暂停';
  el('amount').textContent = last ? last.value.toFixed(2) : '—';
  const viaTag = s.via === 'fetch' ? ' · 静默' : s.via === 'tab' ? ' · 页面' : '';
  el('last').textContent = last ? `${clock(last.at)} · ${sources[last.source] || last.source}${viaTag}` : '等待首次查询';

  el('kpi24').textContent = history.length >= 2 ? `¥${stats.last24.toFixed(2)}` : '—';
  el('kpi24Sub').textContent = history.length >= 2 ? formatKwh(stats.last24, s.pricePerKwh) : '';

  if (history.length >= 2) {
    const est = stats.estDaysLeft !== null ? `${Math.floor(stats.estDaysLeft)}天` : '—';
    el('kpiAvg').textContent = `¥${stats.avgDay.toFixed(2)} / ${est}`;
    el('kpiAvgSub').textContent = formatKwh(stats.avgDay, s.pricePerKwh);
  } else {
    el('kpiAvg').textContent = '—';
    el('kpiAvgSub').textContent = '';
  }

  el('kpiRecLabel').textContent = `近 ${chartDays} 天充值`;
  el('kpiRec').textContent = history.length >= 2 ? `¥${stats.periodRecharge.toFixed(2)}` : '—';
  el('kpiRecSub').textContent = history.length >= 2 ? `总耗 ¥${stats.periodUsage.toFixed(2)}` : '';

  if (s.sessionAlive === true) {
    el('kpiSession').textContent = '会话正常';
    el('kpiSessionSub').textContent = s.lastKeepAlive ? `保活 ${shortClock(s.lastKeepAlive)}` : '';
  } else if (s.sessionAlive === false) {
    el('kpiSession').textContent = '需重登';
    el('kpiSessionSub').textContent = '点击查询登录';
  } else {
    el('kpiSession').textContent = '待检测';
    el('kpiSessionSub').textContent = s.keepAliveEnabled ? `每${s.keepAliveMinutes}m保活` : '保活已关';
  }

  const ok = s.status === 'ok';
  const statusEl = el('status');
  statusEl.textContent = ok
    ? ((last && last.value <= s.threshold ? '余额已低于提醒线。' : '') + (s.testPassed ? '后台复测成功。' : '查询正常。'))
    : (hints[s.status] || '点击查询并登录学校官网即可开始监控。');
  statusEl.className = 'status-bar ' + ((ok && last && last.value <= s.threshold) || (s.status && !ok && !['running', 'paused'].includes(s.status)) ? 'warn' : (ok ? 'ok' : ''));

  el('queryBtn').textContent = s.status === 'running' ? '查看查询页' : '立即查询并启用定时';
  el('next').textContent = (s.testAt ? `自动复测 ${clock(s.testAt)} · ` : '') + (s.next ? `下次查询 ${clock(s.next)}` : '');
  el('testBtn').hidden = !ok || !!s.testAt;
  el('pauseBtn').hidden = !s.auto || s.status === 'running';

  const anom = detectAnomaly(history, Date.now(), {
    minSamples: s.anomalyMinSamples,
    multiple: s.anomalyMultiple,
    minUsage: s.anomalyMinUsage,
  });
  const anomBadge = el('anomBadge');
  if (anom.sampleCount < anom.minSamples) {
    anomBadge.className = 'tag neutral';
    anomBadge.textContent = `${anom.sampleCount}/${anom.minSamples} 条`;
    el('anomText').textContent = `数据积累中：再收集 ${anom.minSamples - anom.sampleCount} 条记录后自动开启异常检测。`;
  } else if (anom.isAnomaly) {
    anomBadge.className = 'tag danger';
    anomBadge.textContent = '异常偏高';
    el('anomText').textContent = `最新消耗 ¥${anom.lastUsage.toFixed(2)}（约 ¥${anom.lastRate.toFixed(2)}/天），基线约 ¥${anom.baseline.toFixed(2)}/天。`;
  } else {
    anomBadge.className = 'tag ok';
    anomBadge.textContent = '用电正常';
    el('anomText').textContent = anom.baseline > 0
      ? `历史基线约 ¥${anom.baseline.toFixed(2)}/天（异常阈值 ${s.anomalyMultiple} 倍且 ≥ ¥${s.anomalyMinUsage}）。`
      : `已满足样本要求，暂未发现异常波动。`;
  }

  if (s.bridgeMsg) {
    setHint('bridgeResult', `${s.bridgeAt ? shortClock(s.bridgeAt) + ' · ' : ''}${s.bridgeMsg}`, s.bridgeStatus === 'ok' ? 'ok' : 'warn');
  }
  if (s.webhookMsg) {
    setHint('webhookResult', `${s.webhookAt ? shortClock(s.webhookAt) + ' · ' : ''}${s.webhookMsg}`, s.webhookStatus === 'ok' ? 'ok' : 'warn');
  }

  renderHistory(history);
  renderPushLog(s.pushLog);
  renderChartFromState();
}

function collectWebhookConfig() {
  return {
    desktopNotifyEnabled: el('desktopNotifyEnabled').checked,
    webhookEnabled: el('webhookEnabled').checked,
    webhookChannel: el('webhookChannel').value,
    webhookUrl: el('webhookUrl').value.trim(),
    webhookToken: el('webhookToken').value.trim(),
    notifyLow: el('notifyLow').checked,
    notifyRecharge: el('notifyRecharge').checked,
    notifyAnomaly: el('notifyAnomaly').checked,
    notifyExpired: el('notifyExpired').checked,
    notifyFail: el('notifyFail').checked,
    notifyWeekly: el('notifyWeekly').checked,
    notifyMonthly: el('notifyMonthly').checked,
    notifyDaily: el('notifyDaily').checked,
    lowCooldownHours: Number(el('lowCooldownHours').value || 24),
    rechargeMinAmount: Number(el('rechargeMinAmount').value || 1),
  };
}

async function requestHostPermissionForUrl(urlStr, hintId) {
  if (!chrome.permissions || typeof chrome.permissions.request !== 'function') return true;
  const origin = `${new URL(urlStr).origin}/*`;
  if (origin === 'https://ssn.xjtu.edu.cn/*' || origin === 'http://127.0.0.1/*') return true;
  try {
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) {
      setHint(hintId, '未授予目标域名访问权限，无法发送推送', 'warn');
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function requestWebhookPermission(cfg) {
  let req;
  try {
    req = buildWebhookRequest(cfg.webhookChannel, { url: cfg.webhookUrl, token: cfg.webhookToken }, { title: 'test', body: 'test' });
  } catch (err) {
    setHint('webhookResult', err.message, 'warn');
    return false;
  }
  return requestHostPermissionForUrl(req.url, 'webhookResult');
}

// Onboarding handlers
el('obNext1').onclick = () => {
  const room = el('obRoom').value.trim();
  if (!/^[1-9]\d{0,11}$/.test(room)) {
    el('obRoom').focus();
    return;
  }
  showOnboardingStep(2);
};
el('obBack2').onclick = () => showOnboardingStep(1);
el('obNext2').onclick = () => showOnboardingStep(3);
el('obBack3').onclick = () => showOnboardingStep(2);
el('obFinish').onclick = async () => {
  const room = el('obRoom').value.trim();
  const threshold = Number(el('obThreshold').value || 10);
  const pricePerKwh = Number(el('obPrice').value || 0);
  const sendKey = el('obSendKey').value.trim();
  if (sendKey) {
    await requestHostPermissionForUrl(`https://sctapi.ftqq.com/${encodeURIComponent(sendKey)}.send`, 'webhookResult');
    await chrome.runtime.sendMessage({
      type: 'saveConfig',
      config: { webhookEnabled: true, webhookChannel: 'serverchan', webhookToken: sendKey },
    });
  }
  await chrome.runtime.sendMessage({ type: 'query', room, threshold, pricePerKwh });
  init = false;
  await render();
};

// Top actions & Tabs
el('openFull').onclick = () => chrome.runtime.openOptionsPage();
el('themeBtn').onclick = async () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  await chrome.runtime.sendMessage({ type: 'saveConfig', config: { theme: next } });
  renderChartFromState();
};
document.querySelectorAll('.tab').forEach(btn => {
  btn.onclick = () => switchTab(btn.dataset.tab);
});

// Overview actions
el('queryBtn').onclick = async () => {
  const room = (el('setRoom').value.trim() || latestState.room || '');
  const threshold = Number(el('setThreshold').value ?? latestState.threshold ?? 10);
  const pricePerKwh = Number(el('setPrice').value ?? latestState.pricePerKwh ?? 0);
  await chrome.runtime.sendMessage({ type: 'query', room, threshold, pricePerKwh });
  await render();
};
el('pauseBtn').onclick = async () => { await chrome.runtime.sendMessage({ type: 'pause' }); await render(); };
el('testBtn').onclick = async () => { await chrome.runtime.sendMessage({ type: 'trial' }); await render(); };
el('keepAliveBtn').onclick = async () => {
  el('kpiSession').textContent = '检测中…';
  const res = await chrome.runtime.sendMessage({ type: 'keepAliveNow' });
  if (res && res.ok) {
    el('kpiSession').textContent = res.alive ? '会话正常' : '需重登';
    el('kpiSessionSub').textContent = res.alive ? `保活 ${shortClock(res.at)}` : '点击查询登录';
  } else {
    el('kpiSession').textContent = res?.error || '检测失败';
  }
};
el('range7').onclick = () => {
  chartDays = 7;
  el('range7').classList.add('active');
  el('range30').classList.remove('active');
  render();
};
el('range30').onclick = () => {
  chartDays = 30;
  el('range30').classList.add('active');
  el('range7').classList.remove('active');
  render();
};
el('savePngBtn').onclick = exportChartPng;

// Notify tab
el('desktopNotifyEnabled').onchange = () => {
  chrome.runtime.sendMessage({ type: 'saveConfig', config: { desktopNotifyEnabled: el('desktopNotifyEnabled').checked } });
};
el('webhookChannel').onchange = updateWebhookUI;
el('saveWebhook').onclick = async () => {
  const cfg = collectWebhookConfig();
  if (cfg.webhookEnabled) {
    const ok = await requestWebhookPermission(cfg);
    if (!ok) return;
  }
  const res = await chrome.runtime.sendMessage({ type: 'saveConfig', config: cfg });
  setHint('webhookResult', res?.ok ? '已保存推送配置' : '保存失败', res?.ok ? 'ok' : 'warn');
};
el('testWebhook').onclick = async () => {
  const cfg = collectWebhookConfig();
  const ok = await requestWebhookPermission(cfg);
  if (!ok) return;
  setHint('webhookResult', '正在发送测试推送…');
  const res = await chrome.runtime.sendMessage({ type: 'testWebhook', config: cfg });
  setHint('webhookResult', res?.ok ? '测试推送已发出，请查收' : (res?.error || '发送失败'), res?.ok ? 'ok' : 'warn');
};

// Settings tab
el('saveSettings').onclick = async () => {
  const room = el('setRoom').value.trim();
  if (!/^[1-9]\d{0,11}$/.test(room)) {
    setHint('settingsResult', '房间号必须是正整数', 'warn');
    return;
  }
  const cfg = {
    threshold: Number(el('setThreshold').value || 10),
    pricePerKwh: Number(el('setPrice').value || 0),
    intervalHours: Number(el('setInterval').value || 6),
    keepAliveEnabled: el('setKeepAlive').checked,
    keepAliveMinutes: Number(el('setKeepAliveMin').value || 25),
    reportCycleDays: Number(el('setReportDays').value || 7),
    monthlyCycleDays: Number(el('setMonthlyDays').value || 30),
    retentionDays: Number(el('setRetentionDays').value || 100),
    rechargeCapMult: Number(el('setRechargeCap').value || 2),
    anomalyMinSamples: Number(el('setAnomSamples').value || 20),
    anomalyMultiple: Number(el('setAnomMult').value || 3),
    anomalyMinUsage: Number(el('setAnomMinUse').value || 5),
    anomalyCooldownDays: Number(el('setAnomCool').value || 1),
    failAlertHours: Number(el('setFailHours').value || 24),
  };
  await chrome.runtime.sendMessage({ type: 'saveConfig', config: cfg });
  if (room !== latestState.room) {
    await chrome.runtime.sendMessage({ type: 'query', room, threshold: cfg.threshold, pricePerKwh: cfg.pricePerKwh });
  }
  setHint('settingsResult', '已保存所有设置', 'ok');
  init = false;
  await render();
};
el('resetAdvBtn').onclick = async () => {
  await chrome.runtime.sendMessage({ type: 'resetAdvanced' });
  setHint('settingsResult', '已恢复高级参数默认值（房间号与历史已保留）', 'ok');
  init = false;
  await render();
};

// Bridge (Scheme A collapsed at bottom of Settings)
el('saveBridge').onclick = async () => {
  const res = await chrome.runtime.sendMessage({
    type: 'saveConfig',
    config: {
      bridgeEnabled: el('bridgeEnabled').checked,
      bridgeUrl: el('bridgeUrl').value.trim(),
      bridgeToken: el('bridgeToken').value.trim(),
    },
  });
  setHint('bridgeResult', res?.ok ? '已保存联动配置' : '保存失败', res?.ok ? 'ok' : 'warn');
};
el('testBridge').onclick = async () => {
  setHint('bridgeResult', '正在检测本地桌面端…');
  const res = await chrome.runtime.sendMessage({
    type: 'testBridge',
    bridgeUrl: el('bridgeUrl').value.trim(),
    bridgeToken: el('bridgeToken').value.trim(),
  });
  setHint('bridgeResult', res?.ok ? res.message : (res?.error || '测试失败'), res?.ok ? 'ok' : 'warn');
};

// Export / Import history
el('exportBtn').onclick = async () => {
  const s = await chrome.storage.local.get(['history', 'room']);
  const payload = {
    history: (s.history || []).map(x => ({
      t: Math.floor(Number(x.at) / 1000),
      b: Number(x.value),
      source: x.source || 'alarm',
    })),
    exported_at: Math.floor(Date.now() / 1000),
    room: s.room || '',
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dorm_balance_${s.room || 'export'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
el('importBtn').onclick = () => el('importFile').click();
el('importFile').onchange = async e => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const res = await chrome.runtime.sendMessage({ type: 'importHistory', data });
    if (res?.ok) setHint('importResult', `已导入 ${res.imported} 条，当前共 ${res.count} 条`, 'ok');
    else setHint('importResult', res?.error || '导入失败', 'warn');
  } catch {
    setHint('importResult', 'JSON 文件解析失败', 'warn');
  }
  e.target.value = '';
};

setupChartHover();
window.addEventListener('resize', renderChartFromState);
chrome.storage.onChanged.addListener(render);
render();
