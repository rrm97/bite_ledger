import { checkPlatformSession } from '../api/auth.js';
import { fetchSwiggyOrders, verifySwiggySession } from '../api/swiggy.js';
import { fetchZomatoOrders, verifyZomatoSession } from '../api/zomato.js';
import {
  clearOrders,
  getAllOrders,
  getMeta,
  mergeOrders,
  replaceAllOrders,
  setSyncProgress,
  updateMeta
} from '../core/storage.js';
import { generateSampleOrders } from '../core/sample-data.js';

let syncInProgress = false;
const SESSION_CACHE_TTL_MS = 30000;
const sessionCache = {
  swiggy: null,
  zomato: null
};

async function getVerifiedSessions() {
  const now = Date.now();
  const [cookieSwiggy, cookieZomato, meta] = await Promise.all([
    checkPlatformSession('swiggy'),
    checkPlatformSession('zomato'),
    getMeta()
  ]);

  const resolvePlatform = async (platform, cookieState, verifyFn) => {
    const cached = sessionCache[platform];
    if (
      cached &&
      now - cached.checkedAt < SESSION_CACHE_TTL_MS &&
      cached.data.cookieCount === cookieState.cookieCount
    ) {
      return cached.data;
    }

    const result = await verifyFn();
    // If probe could not verify (e.g. network hiccup) but cookies exist and last sync succeeded, trust active session
    if (!result.verified && result.cookieCount > 0 && !result.likelySignedIn) {
      const m = meta[platform];
      if (m && m.lastSyncedAt && !m.lastError && m.count > 0) {
        result.likelySignedIn = true;
      }
    }
    sessionCache[platform] = { checkedAt: now, data: result };
    return result;
  };

  const [swiggy, zomato] = await Promise.all([
    resolvePlatform('swiggy', cookieSwiggy, verifySwiggySession),
    resolvePlatform('zomato', cookieZomato, verifyZomatoSession)
  ]);

  return { swiggy, zomato };
}

function broadcastProgress(progress) {
  setSyncProgress(progress).catch(() => {});
  if (typeof chrome !== 'undefined' && chrome.runtime) {
    chrome.runtime.sendMessage({ type: 'SYNC_PROGRESS', payload: progress }).catch(() => {});
  }
}

async function runSync(targetPlatform) {
  if (syncInProgress) {
    throw new Error('A sync is already in progress.');
  }
  syncInProgress = true;

  const platforms = targetPlatform === 'both' ? ['swiggy', 'zomato'] : [targetPlatform];
  const results = {};

  try {
    // If previous data was demo data, clear it before importing real user orders
    const metaBefore = await getMeta();
    if (metaBefore.isDemoData) {
      await clearOrders();
      await updateMeta({ isDemoData: false });
    }

    for (const platform of platforms) {
      broadcastProgress({
        active: true,
        platform,
        page: 0,
        fetched: 0,
        message: `Connecting to ${platform === 'swiggy' ? 'Swiggy' : 'Zomato'}...`
      });

      try {
        const fetcher = platform === 'swiggy' ? fetchSwiggyOrders : fetchZomatoOrders;
        const orders = await fetcher({
          onProgress: ({ page, fetched }) => {
            broadcastProgress({
              active: true,
              platform,
              page,
              fetched,
              message: `Fetching ${platform === 'swiggy' ? 'Swiggy' : 'Zomato'} page ${page} (${fetched} orders)...`
            });
          }
        });

        const merged = await mergeOrders(orders);
        const platformCount = merged.orders.filter((o) => o.platform === platform).length;

        await updateMeta({
          isDemoData: false,
          [platform]: {
            lastSyncedAt: Date.now(),
            lastError: null,
            count: platformCount
          }
        });

        results[platform] = {
          ok: true,
          fetched: orders.length,
          added: merged.added,
          updated: merged.updated
        };
        sessionCache[platform] = null;
      } catch (err) {
        await updateMeta({
          [platform]: {
            lastError: err.message
          }
        });
        results[platform] = {
          ok: false,
          error: err.message
        };
        sessionCache[platform] = null;
      }
    }

    broadcastProgress({
      active: false,
      platform: null,
      page: 0,
      fetched: 0,
      message: 'Sync complete'
    });

    return results;
  } finally {
    syncInProgress = false;
  }
}

async function openDashboardTab() {
  const url = chrome.runtime.getURL('src/dashboard/dashboard.html');
  const existingTabs = await chrome.tabs.query({ url });
  if (existingTabs && existingTabs.length > 0) {
    const tab = existingTabs[0];
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return tab;
  }
  return chrome.tabs.create({ url });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      switch (message?.type) {
        case 'CHECK_SESSIONS': {
          const sessions = await getVerifiedSessions();
          sendResponse({ ok: true, sessions });
          break;
        }
        case 'SYNC_PLATFORM': {
          const platform = message.platform || 'both';
          const results = await runSync(platform);
          sendResponse({ ok: true, results });
          break;
        }
        case 'OPEN_DASHBOARD': {
          await openDashboardTab();
          sendResponse({ ok: true });
          break;
        }
        case 'LOAD_DEMO_DATA': {
          const sample = generateSampleOrders();
          await replaceAllOrders(sample);
          await updateMeta({
            isDemoData: true,
            swiggy: {
              lastSyncedAt: Date.now(),
              lastError: null,
              count: sample.filter((o) => o.platform === 'swiggy').length
            },
            zomato: {
              lastSyncedAt: Date.now(),
              lastError: null,
              count: sample.filter((o) => o.platform === 'zomato').length
            }
          });
          sendResponse({ ok: true, count: sample.length });
          break;
        }
        case 'CLEAR_DATA': {
          await clearOrders(message.platform || null);
          if (!message.platform) {
            await updateMeta({ isDemoData: false });
          }
          const remaining = await getAllOrders();
          sendResponse({ ok: true, count: remaining.length });
          break;
        }
        default:
          sendResponse({ ok: false, error: 'Unknown message type' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true; // keep channel open for async response
});
