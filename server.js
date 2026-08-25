#!/usr/bin/env node
/**
 * sub2api 成本计算器 - 后端服务
 * 职责：
 *  1. 保存/读取 sub2api 连接配置（base URL + admin key）
 *  2. 代理拉取 sub2api 小时级用量（解决浏览器跨域）
 *  3. 静态托管前端页面
 *
 * 用法：
 *  node server.js [端口]          默认 3000
 *  或设置环境变量 PORT
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.argv[2], 10) || process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const CONFIG_FILE = path.join(__dirname, 'config.json');
const PROVIDERS_FILE = path.join(__dirname, 'providers.json');

// ============ 默认订阅（Providers）============
// mode: subscription=额度订阅(有窗口) | paygo=按量计费
// windows: 限额窗口，month 必填；type: 5h|day|week|month
// prices: 价格区间，禁止重叠，拼满 00:00~24:00；in/out/cacheRead 为 per 1M tokens
// recharge: fixed=固定月费 | multiplier=倍率(成本=消耗USD×rate，rate 单位=充值币/USD)
const DEFAULT_PROVIDERS = [
  {
    id: 'opencode', name: 'Opencode Go', mode: 'subscription',
    windows: [
      { type: '5h', limit: 6, currency: 'USD' },
      { type: 'week', limit: 15, currency: 'USD' },
      { type: 'month', limit: 30, currency: 'USD' },
    ],
    prices: [
      { start: '00:00', end: '09:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
      { start: '09:00', end: '12:00', in: 0.44, out: 1.32, cacheRead: 0.014, currency: 'USD' },
      { start: '12:00', end: '14:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
      { start: '14:00', end: '18:00', in: 0.44, out: 1.32, cacheRead: 0.014, currency: 'USD' },
      { start: '18:00', end: '24:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
    ],
    recharge: { type: 'fixed', fixedMonthly: 10, currency: 'USD' },
  },
  {
    id: 'goat', name: 'CommandCode GOAT', mode: 'subscription',
    windows: [
      { type: '5h', limit: 12, currency: 'USD' },
      { type: 'week', limit: 30, currency: 'USD' },
      { type: 'month', limit: 60, currency: 'USD' },
    ],
    prices: [
      { start: '00:00', end: '09:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
      { start: '09:00', end: '12:00', in: 0.44, out: 1.32, cacheRead: 0.014, currency: 'USD' },
      { start: '12:00', end: '14:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
      { start: '14:00', end: '18:00', in: 0.44, out: 1.32, cacheRead: 0.014, currency: 'USD' },
      { start: '18:00', end: '24:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
    ],
    recharge: { type: 'fixed', fixedMonthly: 10, currency: 'USD' },
  },
  {
    id: 'pro', name: 'CommandCode Pro', mode: 'subscription',
    windows: [
      { type: '5h', limit: 14, currency: 'USD' },
      { type: 'week', limit: 35, currency: 'USD' },
      { type: 'month', limit: 70, currency: 'USD' },
    ],
    prices: [
      { start: '00:00', end: '09:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
      { start: '09:00', end: '12:00', in: 0.44, out: 1.32, cacheRead: 0.014, currency: 'USD' },
      { start: '12:00', end: '14:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
      { start: '14:00', end: '18:00', in: 0.44, out: 1.32, cacheRead: 0.014, currency: 'USD' },
      { start: '18:00', end: '24:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
    ],
    recharge: { type: 'fixed', fixedMonthly: 20, currency: 'USD' },
  },
  {
    id: 'hyper', name: 'Hyper', mode: 'subscription',
    windows: [
      { type: 'day', limit: 12.5, currency: 'USD' },
      { type: 'month', limit: 375, currency: 'USD' },
    ],
    prices: [
      { start: '00:00', end: '24:00', in: 0.44, out: 1.32, cacheRead: 0.00364, currency: 'USD' },
    ],
    recharge: { type: 'fixed', fixedMonthly: 20, currency: 'USD' },
  },
  {
    id: 'deepseek', name: 'DeepSeek 官方 API', mode: 'paygo',
    windows: [],
    prices: [
      { start: '00:00', end: '09:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
      { start: '09:00', end: '12:00', in: 0.44, out: 1.32, cacheRead: 0.014, currency: 'USD' },
      { start: '12:00', end: '14:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
      { start: '14:00', end: '18:00', in: 0.44, out: 1.32, cacheRead: 0.014, currency: 'USD' },
      { start: '18:00', end: '24:00', in: 0.22, out: 0.66, cacheRead: 0.007, currency: 'USD' },
    ],
    recharge: { type: 'multiplier', rate: 1, currency: 'USD' },
  },
  {
    id: 'fastmodel', name: 'fastmodel 全量', mode: 'paygo',
    windows: [],
    prices: [
      { start: '00:00', end: '24:00', in: 1.5, out: 4.5, cacheRead: 0.05, currency: 'USD' },
    ],
    recharge: { type: 'multiplier', rate: 0.25, currency: 'CNY' },
  },
  {
    id: 'openrouter', name: 'OpenRouter', mode: 'paygo',
    windows: [],
    prices: [
      { start: '00:00', end: '24:00', in: 0.035, out: 0.075, cacheRead: 0.008, currency: 'USD' },
    ],
    recharge: { type: 'multiplier', rate: 1.055, currency: 'USD' },
  },
  {
    id: 'ollama', name: 'Ollama Cloud Pro', mode: 'subscription',
    windows: [
      { type: 'month', limit: 0, currency: 'USD' }, // 0 = 无有效额度（GPU 时长制，需实测）
    ],
    prices: [],
    recharge: { type: 'fixed', fixedMonthly: 20, currency: 'USD' },
  },
];

// ============ Providers 读写 ============
function loadProviders() {
  try {
    const data = JSON.parse(fs.readFileSync(PROVIDERS_FILE, 'utf8'));
    if (Array.isArray(data.providers) && data.providers.length) return data;
  } catch { /* 不存在则用默认 */ }
  const d = { providers: DEFAULT_PROVIDERS.map(p => JSON.parse(JSON.stringify(p))), fxRates: { USD: 6.74, CNY: 1 } };
  saveProviders(d);
  return d;
}

function saveProviders(data) {
  fs.writeFileSync(PROVIDERS_FILE, JSON.stringify(data, null, 2), 'utf8');
}


// ============ 配置读写 ============
function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch { return { baseUrl: '', adminKey: '' }; }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

// ============ 工具 ============
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) { reject(new Error('body too large')); req.destroy(); } });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// ============ sub2api 代理 ============
async function fetchSub2api(cfg, apiPath) {
  const url = cfg.baseUrl.replace(/\/+$/, '') + apiPath;
  const res = await fetch(url, {
    headers: { 'x-api-key': cfg.adminKey, 'Accept': 'application/json' },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`sub2api HTTP ${res.status}: ${await res.text().catch(() => '')}`);
  return res.json();
}

/**
 * 拉取小时级趋势（deepseek-v4-flash），返回前端可直接解析的数组
 */
async function getUsageTrend(cfg, days = 30) {
  const now = new Date();
  const end = new Date(now); end.setDate(now.getDate() - 1);
  const start = new Date(now); start.setDate(now.getDate() - days);
  const fmt = d => d.toISOString().slice(0, 10);
  const q = `start_date=${fmt(start)}&end_date=${fmt(end)}&granularity=hour&model=deepseek-v4-flash&timezone=Asia/Shanghai`;
  const data = await fetchSub2api(cfg, `/api/v1/admin/dashboard/trend?${q}`);
  const trend = (data && data.data && data.data.trend) || [];
  if (!trend.length) throw new Error('trend 数据为空（请确认模型名/日期范围）');
  // 精简字段
  return trend.map(t => ({
    date: t.date,
    input_tokens: t.input_tokens || 0,
    output_tokens: t.output_tokens || 0,
    cache_read_tokens: t.cache_read_tokens || 0,
  }));
}

// ============ 路由 ============
async function handleApi(req, res, url) {
  // GET /api/config
  if (url.pathname === '/api/config' && req.method === 'GET') {
    const cfg = loadConfig();
    return sendJson(res, 200, {
      baseUrl: cfg.baseUrl,
      hasKey: !!(cfg.adminKey && cfg.adminKey.length > 0),
    });
  }

  // POST /api/config  {baseUrl, adminKey}
  if (url.pathname === '/api/config' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req) || '{}');
    const baseUrl = String(body.baseUrl || '').trim();
    const adminKey = String(body.adminKey || '').trim();
    if (!baseUrl || !adminKey) return sendJson(res, 400, { error: 'baseUrl 和 adminKey 必填' });
    saveConfig({ baseUrl, adminKey });
    return sendJson(res, 200, { ok: true });
  }

  // GET /api/usage?days=30
  if (url.pathname === '/api/usage' && req.method === 'GET') {
    const cfg = loadConfig();
    if (!cfg.baseUrl || !cfg.adminKey) return sendJson(res, 400, { error: '未配置，请先 POST /api/config' });
    const days = Math.min(parseInt(url.searchParams.get('days') || '30', 10) || 30, 90);
    try {
      const trend = await getUsageTrend(cfg, days);
      return sendJson(res, 200, { ok: true, days, trend });
    } catch (e) {
      return sendJson(res, 502, { error: e.message });
    }
  }

  // GET /api/health
  if (url.pathname === '/api/health') {
    const cfg = loadConfig();
    return sendJson(res, 200, { ok: true, configured: !!(cfg.baseUrl && cfg.adminKey) });
  }

  // ===== Providers CRUD =====
  // GET /api/providers —— 返回 providers + 汇率表
  if (url.pathname === '/api/providers' && req.method === 'GET') {
    return sendJson(res, 200, loadProviders());
  }

  // POST /api/providers —— 新增
  if (url.pathname === '/api/providers' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req) || '{}');
    if (!body.name || !body.mode) return sendJson(res, 400, { error: 'name 和 mode 必填' });
    if (!['subscription', 'paygo'].includes(body.mode)) return sendJson(res, 400, { error: 'mode 只能是 subscription 或 paygo' });
    const data = loadProviders();
    const id = 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const provider = { id, name: String(body.name).trim(), mode: body.mode, windows: body.windows || [], prices: body.prices || [], recharge: body.recharge || {} };
    data.providers.push(provider);
    saveProviders(data);
    return sendJson(res, 200, { ok: true, provider });
  }

  // PUT /api/providers/:id —— 更新
  if (url.pathname.startsWith('/api/providers/') && req.method === 'PUT') {
    const id = url.pathname.split('/')[3];
    const body = JSON.parse(await readBody(req) || '{}');
    const data = loadProviders();
    const idx = data.providers.findIndex(p => p.id === id);
    if (idx < 0) return sendJson(res, 404, { error: 'provider 不存在' });
    const merged = { ...data.providers[idx], ...body, id };
    data.providers[idx] = merged;
    saveProviders(data);
    return sendJson(res, 200, { ok: true, provider: merged });
  }

  // DELETE /api/providers/:id —— 删除
  if (url.pathname.startsWith('/api/providers/') && req.method === 'DELETE') {
    const id = url.pathname.split('/')[3];
    const data = loadProviders();
    const before = data.providers.length;
    data.providers = data.providers.filter(p => p.id !== id);
    if (data.providers.length === before) return sendJson(res, 404, { error: 'provider 不存在' });
    saveProviders(data);
    return sendJson(res, 200, { ok: true });
  }

  // POST /api/providers/reset —— 恢复默认
  if (url.pathname === '/api/providers/reset' && req.method === 'POST') {
    const d = { providers: DEFAULT_PROVIDERS.map(p => JSON.parse(JSON.stringify(p))), fxRates: { USD: 6.74, CNY: 1 } };
    saveProviders(d);
    return sendJson(res, 200, { ok: true });
  }

  // PUT /api/providers/fx —— 更新汇率表
  if (url.pathname === '/api/providers/fx' && req.method === 'PUT') {
    const body = JSON.parse(await readBody(req) || '{}');
    const data = loadProviders();
    data.fxRates = { ...data.fxRates, ...(body.fxRates || {}) };
    saveProviders(data);
    return sendJson(res, 200, { ok: true, fxRates: data.fxRates });
  }

  return sendJson(res, 404, { error: 'not found' });
}

// ============ 静态文件 ============
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, url) {
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

// ============ 服务器 ============
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    return sendJson(res, 500, { error: e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`sub2api 成本计算器已启动: http://0.0.0.0:${PORT}`);
});
