import {
  accessStats,
  beijingDateKey,
  countsFor,
  DOWNLOAD_CHANNELS,
  DOWNLOAD_ENTRIES,
  extractClientIp,
  increment,
  isCrawlerUserAgent,
  isExcludedIp,
  jsonResponse,
  MAX_DAILY_IP_HASHES,
  normalizeSeenDay,
  normalizeSeenIpHashes,
  recentDays,
  storageErrorResponse,
} from '../../lib/site-stats.js';

export { beijingDateKey, isCrawlerUserAgent };

const EVENT_KEYS = ['zotero_xpi', 'zotero_xpi_update', 'pwa_install', 'pwa_guide'];
const CLIENT_ALLOWED_EVENTS = new Set(['pwa_install', 'pwa_guide']);
const eventCounts = raw => countsFor(EVENT_KEYS, raw);
const entryCounts = raw => countsFor(DOWNLOAD_ENTRIES, raw);
const channelCounts = raw => countsFor(DOWNLOAD_CHANNELS, raw);
const entryLabels = {
  site_menu: '下载菜单',
  site_help: '帮助页',
  direct_url: '直接链接',
};
const channelLabels = {
  xiaohongshu: '小红书',
  zhihu: '知乎',
  bilibili: '哔哩哔哩',
  v2ex: 'V2EX',
  github: 'GitHub',
  reddit: 'Reddit',
  x: 'X',
  neurostars: 'Neurostars',
  zotero_dir: 'Zotero 插件目录',
  search: '搜索引擎',
  direct: '直接访问',
  other: '其他',
};

function breakdownLines(title, counts, labels) {
  const items = Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([key, count]) => `${labels[key]} ${count}`);
  return items.length ? [`- ${title}：${items.join(' · ')}`] : [];
}

const downloadStore = {
  kvKey: 'site_downloads_v1',
  title: '[系统] 网站下载与安装统计（请勿删除）',
  marker: /<!--\s*3D_BRAIN_DOWNLOADS_JSON:(\{[\s\S]*?\})\s*-->/,
  normalize(raw) {
    const seenDay = normalizeSeenDay(raw?.seenDay);
    return {
      totals: eventCounts(raw?.totals),
      days: recentDays(raw?.days, eventCounts),
      seenDay,
      seenXpiHashes: normalizeSeenIpHashes(raw?.seenXpiHashes, seenDay),
      xpiEntries: entryCounts(raw?.xpiEntries),
      xpiDayEntries: recentDays(raw?.xpiDayEntries, entryCounts),
      xpiChannels: channelCounts(raw?.xpiChannels),
      xpiDayChannels: recentDays(raw?.xpiDayChannels, channelCounts),
    };
  },
  format(stats, updatedIso) {
    const labels = ['Zotero 插件下载', 'Zotero 自动更新', '桌面端安装', '手动安装指引'];
    const rows = Object.entries(stats.days).slice(0, 30).map(([day, counts]) => {
      return `| ${day} | ${EVENT_KEYS.map(key => counts[key]).join(' | ')} |`;
    });
    return [
      ...EVENT_KEYS.map((key, index) => `- 累计${labels[index]}：${stats.totals[key]}`),
      ...breakdownLines('插件下载入口', stats.xpiEntries, entryLabels),
      ...breakdownLines('插件下载渠道', stats.xpiChannels, channelLabels),
      `- 最近更新（UTC）：${updatedIso}`,
      '',
      `| 日期（北京时间） | ${labels.join(' | ')} |`,
      '| --- | ---: | ---: | ---: | ---: |',
      ...rows,
      '',
      `<!-- 3D_BRAIN_DOWNLOADS_JSON:${JSON.stringify(stats)} -->`,
    ].join('\n');
  },
};

function summary(stats, day) {
  return { totals: stats.totals, today: stats.days[day] || eventCounts() };
}

function recordXpiAttribution(stats, day, meta) {
  if (stats.seenDay !== day) {
    stats.seenDay = day;
    stats.seenXpiHashes = [];
  }
  if (meta?.ipHash) {
    if (stats.seenXpiHashes.includes(meta.ipHash)) return false;
    stats.seenXpiHashes.push(meta.ipHash);
    if (stats.seenXpiHashes.length > MAX_DAILY_IP_HASHES) {
      stats.seenXpiHashes = stats.seenXpiHashes.slice(-MAX_DAILY_IP_HASHES);
    }
  }
  const entry = DOWNLOAD_ENTRIES.includes(meta?.entry) ? meta.entry : 'direct_url';
  const channel = DOWNLOAD_CHANNELS.includes(meta?.channel) ? meta.channel : 'direct';
  const todayEntries = stats.xpiDayEntries[day] ??= entryCounts();
  const todayChannels = stats.xpiDayChannels[day] ??= channelCounts();
  stats.xpiEntries[entry] = increment(stats.xpiEntries[entry]);
  todayEntries[entry] = increment(todayEntries[entry]);
  stats.xpiChannels[channel] = increment(stats.xpiChannels[channel]);
  todayChannels[channel] = increment(todayChannels[channel]);
  return true;
}

export async function recordDownloadEvent(
  eventKey, env = {}, fetchImpl = globalThis.fetch, now = new Date(), meta = {},
) {
  if (!EVENT_KEYS.includes(eventKey)) throw new Error('Invalid download event');
  const day = beijingDateKey(now);
  const stats = await accessStats(downloadStore, env, fetchImpl, now, current => {
    if (eventKey === 'zotero_xpi' && !recordXpiAttribution(current, day, meta)) {
      return null;
    }
    current.totals[eventKey] = increment(current.totals[eventKey]);
    const today = current.days[day] ??= eventCounts();
    today[eventKey] = increment(today[eventKey]);
    return current;
  });
  return summary(stats, day);
}

export async function handleDownloadsRequest(
  request, env = {}, fetchImpl = globalThis.fetch, now = new Date(),
) {
  if (!['GET', 'POST'].includes(request.method)) {
    return jsonResponse({ ok: false, error: '仅支持 GET 或 POST 请求。' }, 405);
  }
  try {
    const posting = request.method === 'POST';
    const ignored = isCrawlerUserAgent(request.headers.get('user-agent'))
      || isExcludedIp(extractClientIp(request), env.VISITS_EXCLUDE_IPS);
    if (posting && !ignored) {
      const payload = await request.json().catch(() => null);
      if (!CLIENT_ALLOWED_EVENTS.has(payload?.event)) {
        return jsonResponse({ ok: false, error: '无效的下载事件。' }, 400);
      }
      const counts = await recordDownloadEvent(payload.event, env, fetchImpl, now);
      return jsonResponse({ ok: true, ...counts, recorded: true });
    }
    const stats = await accessStats(downloadStore, env, fetchImpl, now);
    const day = beijingDateKey(now);
    const counts = summary(stats, day);
    if (posting) return jsonResponse({ ok: true, ...counts, recorded: false });
    if (new URL(request.url).searchParams.get('detail') === '1') {
      return jsonResponse({
        ok: true,
        ...counts,
        xpiEntries: stats.xpiEntries,
        todayXpiEntries: stats.xpiDayEntries[day] || entryCounts(),
        xpiChannels: stats.xpiChannels,
        todayXpiChannels: stats.xpiDayChannels[day] || channelCounts(),
      });
    }
    return jsonResponse({ ok: true, ...counts });
  } catch (error) {
    return storageErrorResponse(error);
  }
}

export function onRequest(context) {
  return handleDownloadsRequest(context.request, context.env);
}

export { onRequest as onRequestGet, onRequest as onRequestPost };
