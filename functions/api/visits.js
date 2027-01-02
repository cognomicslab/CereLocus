import {
  accessStats,
  beijingDateKey,
  countsFor,
  extractClientIp,
  hashDailyIp,
  increment,
  isCrawlerUserAgent,
  isExcludedIp,
  jsonResponse,
  MAX_DAILY_IP_HASHES,
  normalizeSeenDay,
  normalizeSeenIpHashes,
  recentDays,
  safeCount,
  storageErrorResponse,
} from '../../lib/site-stats.js';

export { beijingDateKey, extractClientIp, hashDailyIp, isExcludedIp };

const SOURCE_KEYS = ['web', 'zotero', 'pwa'];
const ALLOWED_CORS_ORIGINS = new Set([
  'https://cerelocus.pages.dev',
  'https://cognomicslab.github.io',
  'https://sonia1maslova.github.io',
  'https://3d-brain.pages.dev',
]);
const sourceCounts = raw => countsFor(SOURCE_KEYS, raw);

function corsHeadersFor(request) {
  const origin = request?.headers?.get('origin')?.trim() || '';
  if (!ALLOWED_CORS_ORIGINS.has(origin)) return null;
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'Content-Type, Accept',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

function withCors(response, request) {
  const cors = corsHeadersFor(request);
  if (!cors) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) {
    headers.set(key, value);
  }
  return new Response(response.body, { status: response.status, headers });
}

function normalizeSeenSourceHashes(rawMap, seenDay) {
  return Object.fromEntries(SOURCE_KEYS.map(source => [
    source, normalizeSeenIpHashes(rawMap?.[source], seenDay),
  ]));
}

function normalizeStats(raw) {
  const seenDay = normalizeSeenDay(raw?.seenDay);
  return {
    total: safeCount(raw?.total),
    days: recentDays(raw?.days, safeCount),
    sources: sourceCounts(raw?.sources),
    daySources: recentDays(raw?.daySources, sourceCounts),
    returningTotal: safeCount(raw?.returningTotal),
    returningDays: recentDays(raw?.returningDays, safeCount),
    zoteroLookups: safeCount(raw?.zoteroLookups),
    zoteroLookupDays: recentDays(raw?.zoteroLookupDays, safeCount),
    seenDay,
    seenIpHashes: normalizeSeenIpHashes(raw?.seenIpHashes, seenDay),
    seenSourceHashes: normalizeSeenSourceHashes(raw?.seenSourceHashes, seenDay),
    seenLookupHashes: normalizeSeenIpHashes(raw?.seenLookupHashes, seenDay),
  };
}

function recordVisit(stats, day, source, returning, ipHash, lookup = false) {
  if (stats.seenDay !== day) {
    stats.seenDay = day;
    stats.seenIpHashes = [];
    stats.seenSourceHashes = normalizeSeenSourceHashes(null, day);
    stats.seenLookupHashes = [];
  }
  const alreadyCountedVisit = Boolean(ipHash && stats.seenIpHashes.includes(ipHash));
  const shouldRecordVisit = !alreadyCountedVisit;
  const sourceHashes = stats.seenSourceHashes[source] ??= [];
  const alreadyCountedSource = Boolean(ipHash && sourceHashes.includes(ipHash));
  const shouldRecordSource = !alreadyCountedSource;
  const wantLookup = source === 'zotero' && Boolean(lookup);
  const alreadyCountedLookup = Boolean(ipHash && stats.seenLookupHashes.includes(ipHash));
  const shouldRecordLookup = wantLookup && !alreadyCountedLookup;

  if (!shouldRecordVisit && !shouldRecordSource && !shouldRecordLookup) {
    return null;
  }
  if (shouldRecordVisit) {
    if (ipHash) {
      stats.seenIpHashes.push(ipHash);
      if (stats.seenIpHashes.length > MAX_DAILY_IP_HASHES) {
        stats.seenIpHashes = stats.seenIpHashes.slice(-MAX_DAILY_IP_HASHES);
      }
    }
    stats.total = increment(stats.total);
    stats.days[day] = increment(stats.days[day]);
    if (returning) {
      stats.returningTotal = increment(stats.returningTotal);
      stats.returningDays[day] = increment(stats.returningDays[day]);
    }
  }
  if (shouldRecordSource) {
    if (ipHash) {
      sourceHashes.push(ipHash);
      if (sourceHashes.length > MAX_DAILY_IP_HASHES) {
        stats.seenSourceHashes[source] = sourceHashes.slice(-MAX_DAILY_IP_HASHES);
      }
    }
    stats.sources[source] = increment(stats.sources[source]);
    const todaySources = stats.daySources[day] ??= sourceCounts();
    todaySources[source] = increment(todaySources[source]);
  }
  if (shouldRecordLookup) {
    if (ipHash) {
      stats.seenLookupHashes.push(ipHash);
      if (stats.seenLookupHashes.length > MAX_DAILY_IP_HASHES) {
        stats.seenLookupHashes = stats.seenLookupHashes.slice(-MAX_DAILY_IP_HASHES);
      }
    }
    stats.zoteroLookups = increment(stats.zoteroLookups);
    stats.zoteroLookupDays[day] = increment(stats.zoteroLookupDays[day]);
  }
  return stats;
}

function formatStatsIssueBody(stats, updatedIso) {
  const rows = Object.entries(stats.days).slice(0, 30).map(([day, count]) => {
    const { web, zotero, pwa } = stats.daySources[day] || sourceCounts();
    const lookups = stats.zoteroLookupDays[day] || 0;
    const returning = stats.returningDays[day] || 0;
    return `| ${day} | ${count} | ${web} | ${zotero} | ${lookups} | ${pwa} | ${returning} |`;
  });
  const { web, zotero, pwa } = stats.sources;
  return [
    `累计访问：${stats.total}`,
    `网页：${web} · Zotero 侧栏：${zotero} · Zotero 划词定位：${stats.zoteroLookups}`
      + ` · 桌面客户端：${pwa} · 老访客回访：${stats.returningTotal}`,
    '口径：北京时间同一 IP 每日总访问仅计 1 次，分渠道（网页 / Zotero 侧栏 / 桌面端）各自按日同 IP 去重（已排除爬虫与自用白名单）',
    `最近更新（UTC）：${updatedIso}`,
    '',
    '| 日期（北京时间） | 访问人次 | 网页 | Zotero 侧栏 | Zotero 划词 | 桌面客户端 | 老访客回访 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows,
    '',
    `<!-- 3D_BRAIN_VISITS_JSON:${JSON.stringify(stats)} -->`,
  ].join('\n');
}

const visitStore = {
  kvKey: 'site_visits_v1',
  title: '[系统] 网站访问统计（请勿删除）',
  marker: /<!--\s*3D_BRAIN_VISITS_JSON:(\{[\s\S]*?\})\s*-->/,
  normalize: normalizeStats,
  format: formatStatsIssueBody,
};

export async function handleVisitsRequest(
  request, env = {}, fetchImpl = globalThis.fetch, now = new Date(),
) {
  const { method } = request;
  if (method === 'OPTIONS') {
    const cors = corsHeadersFor(request);
    return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
  }
  if (method !== 'GET' && method !== 'POST') {
    return withCors(jsonResponse({ ok: false, error: '仅支持 GET 或 POST 请求。' }, 405), request);
  }
  const day = beijingDateKey(now);
  try {
    let update;
    const clientIp = extractClientIp(request);
    const ignored = isCrawlerUserAgent(request.headers.get('user-agent'))
      || isExcludedIp(clientIp, env.VISITS_EXCLUDE_IPS);
    if (method === 'POST' && !ignored) {
      const payload = await request.json().catch(() => null);
      const source = SOURCE_KEYS.includes(payload?.source) ? payload.source : 'web';
      const ipHash = await hashDailyIp(day, clientIp, env);
      update = stats => recordVisit(
        stats,
        day,
        source,
        Boolean(payload?.returning),
        ipHash,
        Boolean(payload?.lookup),
      );
    }
    const stats = await accessStats(visitStore, env, fetchImpl, now, update);
    const summary = { ok: true, total: stats.total, today: stats.days[day] || 0 };
    if (method === 'GET' && new URL(request.url).searchParams.get('detail') === '1') {
      return withCors(jsonResponse({
        ...summary,
        sources: stats.sources,
        todaySources: stats.daySources[day] || sourceCounts(),
        zoteroLookups: stats.zoteroLookups,
        todayZoteroLookups: stats.zoteroLookupDays[day] || 0,
        returningTotal: stats.returningTotal,
        todayReturning: stats.returningDays[day] || 0,
      }), request);
    }
    return withCors(jsonResponse(summary), request);
  } catch (error) {
    return withCors(storageErrorResponse(error), request);
  }
}

export function onRequest(context) {
  return handleVisitsRequest(context.request, context.env);
}

export {
  onRequest as onRequestGet,
  onRequest as onRequestPost,
  onRequest as onRequestOptions,
};
