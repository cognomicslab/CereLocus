import test from 'node:test';
import assert from 'node:assert/strict';
import { handleDownloadsRequest, recordDownloadEvent } from '../functions/api/downloads.js';
import { handleDownloadsMiddleware } from '../functions/downloads/_middleware.js';
import {
  classifyAcquisitionChannel,
  isCrawlerUserAgent,
  isNonBrowserDownloadClient,
  MAX_DAILY_IP_HASHES,
} from '../lib/site-stats.js';

const now = new Date('2026-12-04T17:00:00Z');
const endpoint = 'https://example.org/api/downloads';
const zero = { zotero_xpi: 0, zotero_xpi_update: 0, pwa_install: 0, pwa_guide: 0 };
const emptyEntries = { site_menu: 0, site_help: 0, direct_url: 0 };
const emptyChannels = {
  xiaohongshu: 0,
  zhihu: 0,
  bilibili: 0,
  v2ex: 0,
  github: 0,
  reddit: 0,
  x: 0,
  neurostars: 0,
  zotero_dir: 0,
  search: 0,
  direct: 0,
  other: 0,
};
const tableHeader = '| 日期（北京时间） | Zotero 插件下载 | Zotero 自动更新 | 桌面端安装 | 手动安装指引 |';

function memoryKV(initial = null) {
  let stored = JSON.stringify(initial);
  return {
    writes: 0,
    async get(key, type) {
      assert.equal(key, 'site_downloads_v1');
      assert.equal(type, 'json');
      return JSON.parse(stored);
    },
    async put(key, value) {
      assert.equal(key, 'site_downloads_v1');
      this.writes += 1;
      stored = value;
    },
  };
}

async function download(env, {
  agent = 'Mozilla/5.0 Chrome/131',
  ip = '203.0.113.12',
  query = '',
  referer = '',
  time = now,
} = {}) {
  const url = new URL('/downloads/3d-brain-zotero.xpi' + query, endpoint);
  const headers = { 'cf-connecting-ip': ip, referer };
  if (agent !== null) headers['User-Agent'] = agent;
  const request = new Request(url, { headers });
  const response = new Response('archive');
  const context = { request, env, next: () => response };
  assert.equal(await handleDownloadsMiddleware(context, undefined, time), response);
}

async function readDownloads(env, time = now, query = '?detail=1') {
  const request = new Request(endpoint + query);
  const response = await handleDownloadsRequest(request, env, undefined, time);
  assert.equal(response.status, 200);
  return response.json();
}

function post(event, agent = 'Chrome') {
  return new Request(endpoint, {
    method: 'POST', headers: { 'User-Agent': agent }, body: JSON.stringify({ event }),
  });
}

test('download API accepts only client installation events and ignores crawlers', async () => {
  const env = { VISITS_KV: memoryKV() };
  const handle = request => handleDownloadsRequest(request, env, undefined, now);
  const initial = await handle(new Request(endpoint));
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await initial.json(), { ok: true, totals: zero, today: zero });
  const expected = { ...zero };
  for (const event of ['pwa_install', 'pwa_guide']) {
    expected[event] += 1;
    const response = await handle(post(event));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true, totals: expected, today: expected, recorded: true,
    });
  }
  for (const event of ['zotero_xpi', 'zotero_xpi_update', 'unknown']) {
    const response = await handle(post(event));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).ok, false);
  }
  const ignored = await handle(post('pwa_guide', 'Googlebot'));
  assert.deepEqual(await ignored.json(), {
    ok: true, totals: expected, today: expected, recorded: false,
  });
  const stored = await env.VISITS_KV.get('site_downloads_v1', 'json');
  assert.deepEqual(stored, {
    totals: expected,
    days: { '2026-12-05': expected },
    seenDay: '',
    seenXpiHashes: [],
    xpiEntries: emptyEntries,
    xpiDayEntries: {},
    xpiChannels: emptyChannels,
    xpiDayChannels: {},
  });
  assert.equal((await handle(new Request(endpoint, { method: 'PUT' }))).status, 405);
  assert.equal((await handleDownloadsRequest(new Request(endpoint))).status, 503);
  await assert.rejects(recordDownloadEvent('pwa_install'), /Stats storage unconfigured/);
  await assert.rejects(recordDownloadEvent('bad', env), /Invalid download event/);
});

for (const labelError of [403, 422]) {
  test(`GitHub handles label error ${labelError}, closes and updates its issue`, async () => {
    let issue;
    const methods = [];
    const env = { FEEDBACK_GITHUB_TOKEN: 'secret-token', FEEDBACK_GITHUB_REPO: 'private/repo' };
    async function github(url, options) {
      const { method } = options;
      methods.push(method);
      if (url.includes('labels=site-stats')) {
        return Response.json([{ title: '[系统] 网站访问统计（请勿删除）', number: 3 }]);
      }
      if (url.endsWith('state=closed&per_page=30')) return Response.json(issue ? [issue] : []);
      const payload = JSON.parse(options.body);
      if (method === 'POST' && payload.labels) {
        assert.deepEqual(payload.labels, ['site-stats']);
        return new Response(null, { status: labelError });
      }
      if (method === 'POST') {
        assert.equal(payload.title, '[系统] 网站下载与安装统计（请勿删除）');
        issue = { ...payload, number: 5, state: 'open' };
      } else {
        assert.equal(method, 'PATCH');
        assert.ok(url.endsWith('/issues/5'));
        Object.assign(issue, payload);
      }
      return Response.json(issue);
    }
    for (const count of [1, 2]) {
      const response = await handleDownloadsRequest(post('pwa_guide'), env, github, now);
      const body = await response.text();
      assert.doesNotMatch(body, /secret-token|private\/repo|github|clientId/i);
      assert.equal(response.status, 200);
      assert.equal(JSON.parse(body).today.pwa_guide, count);
      assert.equal(issue.state, 'closed');
    }
    assert.deepEqual(methods, ['GET', 'GET', 'POST', 'POST', 'PATCH', 'GET', 'GET', 'PATCH']);
    assert.match(issue.body, /<!-- 3D_BRAIN_DOWNLOADS_JSON:/);
    assert.ok(issue.body.includes(tableHeader));
    assert.doesNotMatch(issue.body, /插件下载入口|插件下载渠道/);
    assert.ok(issue.body.includes('| 2026-12-05 | 0 | 0 | 0 | 2 |'));
    const failed = await handleDownloadsRequest(post('pwa_guide'), env, () => {
      throw new Error('secret-token private/repo');
    }, now);
    assert.equal(failed.status, 502);
    assert.doesNotMatch(await failed.text(), /secret-token|private\/repo/);
  });
}

test('middleware counts only successful XPI transfers and preserves the response', async () => {
  const env = { VISITS_KV: memoryKV() };
  const xpi = '/downloads/3d-brain-zotero.xpi';
  const cases = [
    [xpi, 'GET', 200, 'Mozilla Chrome'],
    [xpi, 'GET', 200, 'Mozilla Zotero/7'],
    [xpi, 'GET', 200, 'Bingbot'],
    [xpi, 'HEAD', 200, 'Mozilla'],
    [xpi, 'GET', 206, 'Mozilla'],
    [xpi, 'GET', 404, 'Mozilla'],
    ['/downloads/zotero-updates.json', 'GET', 200, 'Zotero'],
  ];
  const pending = [];
  for (const [path, method, status, agent] of cases) {
    const request = new Request(new URL(path, endpoint), {
      method, headers: { 'User-Agent': agent },
    });
    const response = new Response('archive', { status });
    const context = { request, env, next: async () => response };
    if (agent.includes('Chrome')) context.waitUntil = promise => pending.push(promise);
    assert.equal(await handleDownloadsMiddleware(context, undefined, now), response);
    await Promise.all(pending);
  }
  assert.equal(pending.length, 1);
  const stored = await env.VISITS_KV.get('site_downloads_v1', 'json');
  assert.deepEqual(stored.totals, { ...zero, zotero_xpi: 1, zotero_xpi_update: 1 });
  const response = new Response('archive');
  const request = new Request(new URL(xpi, endpoint), { headers: { 'User-Agent': 'Chrome' } });
  const context = { request, next: () => response };
  assert.equal(await handleDownloadsMiddleware(context), response);
  assert.equal(await response.text(), 'archive');
});

test('channel classification matches domains and their subdomains only', () => {
  const sources = {
    xiaohongshu: ['xhslink.com'],
    zhihu: ['www.zhihu.com'],
    bilibili: ['m.bilibili.com', 'b23.tv'],
    v2ex: ['v2ex.com'],
    github: ['cognomicslab.github.io', 'sonia1maslova.github.io'],
    reddit: ['www.reddit.com', 'redd.it', 'com.reddit.frontpage'],
    x: ['x.com', 'twitter.com', 't.co'],
    neurostars: ['neurostars.org'],
    zotero_dir: ['zoteroplugins.org', 'zotero-chinese.com', 'www.zotero.org'],
    search: [
      'www.google.co.uk', 'yandex.ru', 'bing.com', 'baidu.com', 'duckduckgo.com',
      'sogou.com', 'so.com',
    ],
    direct: ['3d-brain.pages.dev'],
    other: ['notgithub.com', 'github.com.example.org', 'example.org', 'fork.github.io'],
  };
  for (const [expected, hosts] of Object.entries(sources)) {
    for (const host of hosts) {
      const referer = 'https://' + host + '/';
      assert.equal(classifyAcquisitionChannel({ referer }), expected, host);
    }
  }
  for (const referer of [null, '  ', 'invalid', 'file:///local']) {
    assert.equal(classifyAcquisitionChannel({ referer }), 'direct');
  }
  assert.equal(classifyAcquisitionChannel({ channelParam: ' GitHub ' }), 'github');
});

test('legacy XPI totals survive reads and new downloads without invented attribution', async () => {
  const totals = { ...zero, zotero_xpi: 150, pwa_install: 3 };
  const today = { ...zero, zotero_xpi: 2 };
  const env = { VISITS_KV: memoryKV({ totals, days: { '2026-12-05': today } }) };
  const summary = { ok: true, totals, today };
  assert.deepEqual(await readDownloads(env, now, ''), summary);
  assert.deepEqual(await readDownloads(env, now, '?detail=0'), summary);
  assert.deepEqual(await readDownloads(env), {
    ...summary,
    xpiEntries: emptyEntries,
    todayXpiEntries: emptyEntries,
    xpiChannels: emptyChannels,
    todayXpiChannels: emptyChannels,
  });
  assert.equal(env.VISITS_KV.writes, 0);
  await recordDownloadEvent('zotero_xpi', env, undefined, now, {
    entry: 'invalid',
    channel: 'evil',
  });
  const detail = await readDownloads(env);
  assert.deepEqual(detail.totals, { ...totals, zotero_xpi: 151 });
  assert.deepEqual(detail.today, { ...today, zotero_xpi: 3 });
  assert.deepEqual(detail.xpiEntries, { ...emptyEntries, direct_url: 1 });
  assert.deepEqual(detail.xpiChannels, { ...emptyChannels, direct: 1 });
});

test('XPI deduplication retains only the most recent 2500 valid hashes', async () => {
  assert.equal(MAX_DAILY_IP_HASHES, 2500);
  const hashes = Array.from({ length: 2500 }, (_, index) => index.toString(16).padStart(12, '0'));
  const env = {
    VISITS_KV: memoryKV({
      seenDay: '2026-12-05',
      seenXpiHashes: [...hashes, 'invalid', hashes[0]],
    }),
  };
  await recordDownloadEvent('zotero_xpi', env, undefined, now, { ipHash: 'abcdef123456' });
  const stored = await env.VISITS_KV.get('site_downloads_v1', 'json');
  assert.deepEqual(stored.seenXpiHashes, [...hashes.slice(1), 'abcdef123456']);
});

test('GitHub issue #4 retains its table and lists only nonzero XPI breakdowns', async () => {
  const env = { FEEDBACK_GITHUB_TOKEN: 'mock', FEEDBACK_GITHUB_REPO: 'test/repo' };
  const issue = { number: 4, title: '[系统] 网站下载与安装统计（请勿删除）', body: '' };
  let writes = 0;
  async function github(url, options) {
    if (options.method === 'GET') return Response.json([issue]);
    assert.equal(options.method, 'PATCH');
    assert.ok(url.endsWith('/issues/4'));
    writes += 1;
    Object.assign(issue, JSON.parse(options.body));
    return Response.json(issue);
  }
  const meta = { entry: 'site_menu', channel: 'xiaohongshu', ipHash: 'abcdef123456' };
  await recordDownloadEvent('zotero_xpi', env, github, now, meta);
  await recordDownloadEvent('zotero_xpi', env, github, now, meta);
  assert.equal(writes, 1);
  assert.deepEqual(issue.body.split('\n').slice(0, 11), [
    '- 累计Zotero 插件下载：1',
    '- 累计Zotero 自动更新：0',
    '- 累计桌面端安装：0',
    '- 累计手动安装指引：0',
    '- 插件下载入口：下载菜单 1',
    '- 插件下载渠道：小红书 1',
    '- 最近更新（UTC）：' + now.toISOString(),
    '',
    tableHeader,
    '| --- | ---: | ---: | ---: | ---: |',
    '| 2026-12-05 | 1 | 0 | 0 | 0 |',
  ]);
});

test('XPI downloads skip missing agents, crawlers, scanners and scripted clients', async () => {
  const env = { VISITS_KV: memoryKV() };
  for (const agent of [
    null, '', '   ', 'curl/8.4.0', 'python-requests/2.31', 'ClaudeBot/1.0',
    'HeadlessChrome/120', 'zotdex/1.0', 'Go-http-client/2.0', 'PowerShell/5.1',
    'ClamAV', 'uptime', 'Pingdom', 'StatusCake', 'LinkChecker', 'anthropic-ai',
    'meta-externalagent', 'Spider', 'Crawl', 'Scraper', 'Playwright', 'puppeteer',
    'PhantomJS', 'Selenium', 'Wget/1', 'Python-urllib', 'httpx/1', 'aiohttp',
    'node-fetch', 'undici', 'axios/1', 'Java/17', 'okhttp', 'libwww-perl', 'Apache-HttpClient',
  ]) {
    assert.equal(isNonBrowserDownloadClient(agent), true, String(agent));
    await download(env, { agent });
    assert.equal(env.VISITS_KV.writes, 0, String(agent));
  }
  assert.equal(isCrawlerUserAgent(null), false);
});

test('desktop and mobile browsers count while Zotero updates bypass deduplication', async () => {
  const env = { VISITS_KV: memoryKV() };
  const browsers = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36 Edg/131.0',
    'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Version/17.5 Safari/605.1.15',
    'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1) Version/17.1 Mobile/15E148 Safari/604.1',
  ];
  for (const [index, agent] of browsers.entries()) {
    await download(env, { agent, ip: '203.0.113.' + (index + 1) });
    assert.equal(env.VISITS_KV.writes, index + 1, agent);
  }
  for (const version of ['7.0.11', '8', '9', '10', '11']) {
    const agent = 'Mozilla/5.0 Zotero/' + version;
    assert.equal(isCrawlerUserAgent(agent), false);
    await download(env, { agent, ip: '203.0.113.1' });
  }
  await download(env, { agent: 'Zotero/7.0.11 curl/8.4.0' });
  const detail = await readDownloads(env);
  assert.deepEqual(detail.totals, { ...zero, zotero_xpi: browsers.length, zotero_xpi_update: 6 });
  assert.deepEqual(detail.xpiEntries, { ...emptyEntries, direct_url: browsers.length });
  assert.deepEqual(detail.xpiChannels, { ...emptyChannels, direct: browsers.length });
});

test('owner IPs cannot increment downloads, updates or client events', async () => {
  const env = { VISITS_KV: memoryKV(), VISITS_EXCLUDE_IPS: '203.0.113.12, 240e:471:' };
  await download(env);
  await download(env, { ip: '240E:471:abcd::1', agent: 'Zotero/7.0.11' });
  const request = post('pwa_install');
  request.headers.set('x-forwarded-for', '203.0.113.12, 10.0.0.1');
  const response = await handleDownloadsRequest(request, env, undefined, now);
  assert.deepEqual(await response.json(), { ok: true, totals: zero, today: zero, recorded: false });
  assert.equal(env.VISITS_KV.writes, 0);
});

test('same IP keeps only the first download and attribution until Beijing midnight', async () => {
  const env = { VISITS_KV: memoryKV(), VISITS_SALT: 'unit-test-salt' };
  const before = new Date('2026-12-04T15:59:59Z');
  const after = new Date('2026-12-04T16:00:00Z');
  const menu = '?entry=menu&ch=xiaohongshu';
  const help = '?entry=help&ch=zhihu';
  await download(env, { query: menu, time: before });
  await download(env, { query: help, time: before, agent: 'Firefox/130' });
  assert.equal(env.VISITS_KV.writes, 1);
  const first = await env.VISITS_KV.get('site_downloads_v1', 'json');
  assert.equal(first.seenDay, '2026-12-04');
  assert.match(first.seenXpiHashes[0], /^[a-f0-9]{12}$/);
  assert.ok(!JSON.stringify(first).includes('203.0.113.12'));
  const one = { ...zero, zotero_xpi: 1 };
  assert.deepEqual(await readDownloads(env, before), {
    ok: true,
    totals: one,
    today: one,
    xpiEntries: { ...emptyEntries, site_menu: 1 },
    todayXpiEntries: { ...emptyEntries, site_menu: 1 },
    xpiChannels: { ...emptyChannels, xiaohongshu: 1 },
    todayXpiChannels: { ...emptyChannels, xiaohongshu: 1 },
  });
  await download(env, { query: help, time: after });
  assert.equal(env.VISITS_KV.writes, 2);
  assert.deepEqual(await readDownloads(env, after), {
    ok: true,
    totals: { ...zero, zotero_xpi: 2 },
    today: one,
    xpiEntries: { ...emptyEntries, site_menu: 1, site_help: 1 },
    todayXpiEntries: { ...emptyEntries, site_help: 1 },
    xpiChannels: { ...emptyChannels, xiaohongshu: 1, zhihu: 1 },
    todayXpiChannels: { ...emptyChannels, zhihu: 1 },
  });
  const second = await env.VISITS_KV.get('site_downloads_v1', 'json');
  assert.equal(second.seenDay, '2026-12-05');
  assert.equal(second.seenXpiHashes.length, 1);
  assert.notEqual(second.seenXpiHashes[0], first.seenXpiHashes[0]);
});

test('only menu and help accept a whitelisted channel before the referer', async () => {
  const github = 'https://github.com/cognomicslab/CereLocus';
  const redNote = 'https://www.xiaohongshu.com/explore/1';
  const cases = [
    ['?entry=menu&ch=xiaohongshu', github, 'site_menu', 'xiaohongshu'],
    ['?entry=help&ch=xiaohongshu', github, 'site_help', 'xiaohongshu'],
    ['?ch=xiaohongshu', github, 'direct_url', 'github'],
    ['?entry=unknown&ch=xiaohongshu', github, 'direct_url', 'github'],
    ['?entry=help&ch=evil', redNote, 'site_help', 'xiaohongshu'],
    ['?entry=menu&ch=evil', '', 'site_menu', 'direct'],
    ['', 'https://www.google.com/', 'direct_url', 'search'],
    ['', 'https://cerelocus.pages.dev/', 'direct_url', 'direct'],
  ];
  for (const [query, referer, entry, channel] of cases) {
    const env = { VISITS_KV: memoryKV() };
    await download(env, { query, referer });
    const detail = await readDownloads(env);
    assert.deepEqual(detail.xpiEntries, { ...emptyEntries, [entry]: 1 }, query);
    assert.deepEqual(detail.xpiChannels, { ...emptyChannels, [channel]: 1 }, query);
  }
});
