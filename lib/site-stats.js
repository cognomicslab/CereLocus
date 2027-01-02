// Visits and downloads share persistence but own distinct KV keys and issue titles.
const crawlerPattern = new RegExp([
  'googlebot|bingbot|baiduspider|yandexbot|duckduckbot|slurp|semrushbot',
  'ahrefsbot|gptbot|bytespider|facebookexternalhit|twitterbot|petalbot',
  'bot|spider|crawl|scrape',
  'claudebot|anthropic-ai|perplexitybot|amazonbot|meta-external|oai-searchbot|applebot',
  'zotdex|clamav|uptime|pingdom|statuscake|linkchecker',
  'headlesschrome|playwright|puppeteer|phantomjs|selenium|curl/|wget/',
  'python-requests|python-urllib|httpx/|aiohttp|go-http-client|node-fetch|undici',
  'axios/|java/|okhttp|libwww-perl|apache-httpclient|powershell',
].join('|'), 'i');

export function isCrawlerUserAgent(userAgent = '') {
  return crawlerPattern.test(String(userAgent || ''));
}

export function isNonBrowserDownloadClient(userAgent = '') {
  return !String(userAgent || '').trim() || isCrawlerUserAgent(userAgent);
}

export const DOWNLOAD_CHANNELS = [
  'xiaohongshu', 'zhihu', 'bilibili', 'v2ex', 'github', 'reddit', 'x', 'neurostars',
  'zotero_dir', 'search', 'direct', 'other',
];
export const DOWNLOAD_ENTRIES = ['site_menu', 'site_help', 'direct_url'];

const channelDomains = {
  xiaohongshu: ['xiaohongshu.com', 'xhslink.com'],
  zhihu: ['zhihu.com'],
  bilibili: ['bilibili.com', 'b23.tv'],
  v2ex: ['v2ex.com'],
  github: ['github.com', 'cognomicslab.github.io', 'sonia1maslova.github.io'],
  reddit: ['reddit.com', 'redd.it', 'com.reddit.frontpage'],
  x: ['x.com', 'twitter.com', 't.co'],
  neurostars: ['neurostars.org'],
  zotero_dir: ['zoteroplugins.org', 'zotero-chinese.com', 'zotero.org'],
  search: ['bing.com', 'baidu.com', 'duckduckgo.com', 'sogou.com', 'so.com'],
  direct: ['cerelocus.pages.dev', '3d-brain.pages.dev'],
};

export function normalizeAcquisitionChannel(raw) {
  const channel = String(raw || '').trim().toLowerCase();
  return DOWNLOAD_CHANNELS.includes(channel) ? channel : '';
}

function matchesDomain(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

export function classifyAcquisitionChannel({ channelParam = '', referer = '' } = {}) {
  const channel = normalizeAcquisitionChannel(channelParam);
  if (channel) return channel;

  const address = String(referer || '').trim();
  if (!address) return 'direct';
  let url;
  try {
    // Older browsers have the URL constructor but lack URL.parse.
    url = typeof URL.parse === 'function' ? URL.parse(address) : new URL(address);
  } catch {
    return 'direct';
  }
  if (!url?.hostname) return 'direct';
  const host = url.hostname.toLowerCase();
  for (const [source, domains] of Object.entries(channelDomains)) {
    if (domains.some(domain => matchesDomain(host, domain))) return source;
  }
  if (/^(?:[^.]+\.)*(?:google|yandex)\.[a-z.]+$/.test(host)) return 'search';
  return 'other';
}

export function beijingDateKey(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}

export const MAX_DAILY_IP_HASHES = 2500;
const DEFAULT_VISITS_SALT = '3d-brain-visits-v1';

export function extractClientIp(request) {
  const forwarded = request?.headers?.get('cf-connecting-ip')
    || request?.headers?.get('x-forwarded-for')
    || '';
  return forwarded.split(',')[0].trim().toLowerCase();
}

export function isExcludedIp(clientIp, excludeListRaw = '') {
  if (!clientIp || typeof excludeListRaw !== 'string' || !excludeListRaw.trim()) {
    return false;
  }
  const normalizedIp = clientIp.trim().toLowerCase();
  const entries = excludeListRaw
    .split(/[\s,;]+/)
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);
  for (const entry of entries) {
    if (normalizedIp === entry) return true;
    if (entry.endsWith('*') && normalizedIp.startsWith(entry.slice(0, -1))) {
      return true;
    }
    if ((entry.endsWith(':') || entry.endsWith('.')) && normalizedIp.startsWith(entry)) {
      return true;
    }
  }
  return false;
}

export async function hashDailyIp(day, clientIp, env = {}) {
  if (!clientIp) return '';
  const salt = (typeof env.VISITS_SALT === 'string' && env.VISITS_SALT.trim())
    || (typeof env.STAR_SALT === 'string' && env.STAR_SALT.trim())
    || DEFAULT_VISITS_SALT;
  const bytes = new TextEncoder().encode(`${salt}:visit:${day}:${clientIp}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 12);
}

export function normalizeSeenDay(rawDay) {
  return typeof rawDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDay) ? rawDay : '';
}

export function normalizeSeenIpHashes(rawHashes, seenDay) {
  if (!seenDay || !Array.isArray(rawHashes)) return [];
  const unique = [];
  const seen = new Set();
  for (const value of rawHashes) {
    if (typeof value !== 'string' || !/^[0-9a-f]{8,32}$/.test(value)) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    unique.push(value);
  }
  return unique.slice(-MAX_DAILY_IP_HASHES);
}

export function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function increment(value) {
  return Math.min(safeCount(value) + 1, Number.MAX_SAFE_INTEGER);
}

export function countsFor(keys, raw) {
  return Object.fromEntries(keys.map(key => [key, safeCount(raw?.[key])]));
}

export function recentDays(raw, normalize) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const dates = Object.keys(raw).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date));
  return Object.fromEntries(dates.sort().reverse().slice(0, 90).map(date => [
    date, normalize(raw[date]),
  ]));
}

export function jsonResponse(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

class UnconfiguredStorage extends Error {}

export function storageErrorResponse(error) {
  if (error instanceof UnconfiguredStorage) {
    return jsonResponse({ ok: false, error: '统计服务暂未配置。' }, 503);
  }
  return jsonResponse({ ok: false, error: '统计服务暂时不可用。' }, 502);
}

function parseIssue(body, marker) {
  const match = body?.match(marker);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

export async function accessStats(config, env, fetchImpl, now, update) {
  const { kvKey, title, marker, normalize, format } = config;
  const kv = env.VISITS_KV;
  if (typeof kv?.get === 'function' && typeof kv.put === 'function') {
    const current = normalize(await kv.get(kvKey, 'json'));
    if (!update) return current;
    const updated = update(current);
    if (!updated) return current;
    const next = normalize(updated);
    await kv.put(kvKey, JSON.stringify(next));
    return next;
  }

  const repo = env.FEEDBACK_GITHUB_REPO?.trim();
  const token = env.FEEDBACK_GITHUB_TOKEN?.trim();
  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '')) {
    throw new UnconfiguredStorage('Stats storage unconfigured');
  }

  const endpoint = `https://api.github.com/repos/${repo}/issues`;
  function issueRequest(method, suffix, payload) {
    const options = {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': '3d-brain-site-stats',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    };
    if (payload !== undefined) options.body = JSON.stringify(payload);
    return fetchImpl(endpoint + suffix, options);
  }

  async function findIssue(query) {
    const response = await issueRequest('GET', query);
    if (!response.ok) throw new Error('Issue lookup failed');
    const issues = await response.json();
    if (!Array.isArray(issues)) return null;
    return issues.find(issue => !issue.pull_request && issue.title === title) || null;
  }

  const issue = await findIssue('?state=all&labels=site-stats&per_page=10')
    || await findIssue('?state=closed&per_page=30');
  const current = normalize(parseIssue(issue?.body, marker));
  if (!update) return current;
  const updated = update(current);
  if (!updated) return current;
  const next = normalize(updated);
  const body = format(next, now.toISOString());
  if (issue) {
    const patched = await issueRequest('PATCH', '/' + issue.number, { state: 'closed', body });
    if (!patched.ok) throw new Error('Issue update failed');
    return next;
  }

  let created = await issueRequest('POST', '', { title, body, labels: ['site-stats'] });
  if ([403, 422].includes(created.status)) {
    created = await issueRequest('POST', '', { title, body });
  }
  if (!created.ok) throw new Error('Issue creation failed');
  const { number } = await created.json();
  const closed = await issueRequest('PATCH', '/' + number, { state: 'closed' });
  if (!closed.ok) throw new Error('Issue close failed');
  return next;
}
