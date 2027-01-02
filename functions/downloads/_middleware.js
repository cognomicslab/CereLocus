import {
  beijingDateKey,
  classifyAcquisitionChannel,
  extractClientIp,
  hashDailyIp,
  isExcludedIp,
  isNonBrowserDownloadClient,
} from '../../lib/site-stats.js';
import { recordDownloadEvent } from '../api/downloads.js';

function downloadEntry(value) {
  if (value === 'menu') return 'site_menu';
  if (value === 'help') return 'site_help';
  return 'direct_url';
}

async function recordBrowserDownload(context, url, clientIp, fetchImpl, now) {
  const day = beijingDateKey(now);
  const ipHash = await hashDailyIp(day, clientIp, context.env);
  const entry = downloadEntry(url.searchParams.get('entry'));
  // A bare link cannot establish which site session led to the download.
  const channelParam = entry === 'direct_url' ? '' : (url.searchParams.get('ch') || '');
  const channel = classifyAcquisitionChannel({
    channelParam,
    referer: context.request.headers.get('referer') || '',
  });
  return recordDownloadEvent('zotero_xpi', context.env, fetchImpl, now, {
    ipHash,
    entry,
    channel,
  });
}

export async function handleDownloadsMiddleware(
  context, fetchImpl = globalThis.fetch, now = new Date(),
) {
  const response = await context.next();
  const { request } = context;
  const url = new URL(request.url);
  const userAgent = request.headers.get('user-agent') || '';
  if (
    request.method !== 'GET'
    || url.pathname !== '/downloads/3d-brain-zotero.xpi'
    || response.status !== 200
  ) return response;

  const clientIp = extractClientIp(request);
  if (isExcludedIp(clientIp, context.env?.VISITS_EXCLUDE_IPS)) return response;

  const isUpdate = /\bzotero\b/i.test(userAgent);
  if (!isUpdate && isNonBrowserDownloadClient(userAgent)) return response;

  // Keep hashing and storage failures off the download response path.
  const recording = isUpdate
    ? recordDownloadEvent('zotero_xpi_update', context.env, fetchImpl, now)
    : recordBrowserDownload(context, url, clientIp, fetchImpl, now);
  const recordPromise = recording.catch(() => {});
  if (typeof context.waitUntil === 'function') {
    context.waitUntil(recordPromise);
  } else {
    await recordPromise;
  }
  return response;
}

export async function onRequest(context) {
  return handleDownloadsMiddleware(context);
}
