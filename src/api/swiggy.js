import { normalizeSwiggyOrder } from '../core/models.js';
import { checkPlatformSession, findOpenTab, fetchViaTab, looksLikeChallengeOrHtml, sleep } from './auth.js';

const SWIGGY_ORDER_URL = 'https://www.swiggy.com/dapi/order/all';

export function extractSwiggyOrdersPayload(json) {
  if (!json || typeof json !== 'object') {
    return { orders: [], lastOrderId: null, isAuthError: false, message: 'Invalid JSON response' };
  }

  // Swiggy returns statusCode: 0 on success; non-zero (e.g. 1 or 401) on auth/session issues
  if (json.statusCode !== undefined && json.statusCode !== 0) {
    const msg = json.statusMessage || `Swiggy API returned statusCode ${json.statusCode}`;
    const isAuthError = /login|auth|session|unauthorized|expired/i.test(msg) || json.statusCode === 1;
    return { orders: [], lastOrderId: null, isAuthError, message: msg };
  }

  const rawOrders = (json.data && Array.isArray(json.data.orders))
    ? json.data.orders
    : Array.isArray(json.orders)
      ? json.orders
      : [];

  const orders = rawOrders.map(normalizeSwiggyOrder).filter(Boolean);
  const lastOrderId =
    rawOrders.length > 0
      ? String(rawOrders[rawOrders.length - 1].order_id || rawOrders[rawOrders.length - 1].id || '')
      : (json.data && json.data.last_order_id)
        ? String(json.data.last_order_id)
        : null;

  return { orders, lastOrderId, isAuthError: false, message: '' };
}

async function fetchSwiggyPage(url, cachedTab) {
  let resStatus = 0;
  let contentType = '';
  let text = '';

  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json, text/plain, */*'
      }
    });
    resStatus = res.status;
    contentType = res.headers.get('content-type') || '';
    text = await res.text();
  } catch (err) {
    // Fallback to open Swiggy tab if direct worker fetch failed
    const tab = cachedTab || (await findOpenTab('https://www.swiggy.com/*'));
    if (tab) {
      const tabRes = await fetchViaTab(tab.id, url);
      resStatus = tabRes.status;
      contentType = tabRes.contentType;
      text = tabRes.text;
    } else {
      throw new Error(`Network error fetching Swiggy orders: ${err.message}`);
    }
  }

  // If background fetch got 403/401, retry once inside an open Swiggy tab (same-origin) if available
  if ((resStatus === 401 || resStatus === 403) && !cachedTab) {
    const tab = await findOpenTab('https://www.swiggy.com/*');
    if (tab) {
      const tabRes = await fetchViaTab(tab.id, url);
      if (tabRes.status === 200) {
        return { status: tabRes.status, contentType: tabRes.contentType, text: tabRes.text, tab };
      }
      resStatus = tabRes.status || resStatus;
      contentType = tabRes.contentType || contentType;
      text = tabRes.text || text;
    }
  }

  return { status: resStatus, contentType, text, tab: cachedTab };
}

export async function fetchSwiggyOrders({ onProgress, maxPages = 100 } = {}) {
  const allOrders = [];
  const seenOrderIds = new Set();
  const seenCursors = new Set();
  let cursor = null;
  let page = 0;
  let cachedTab = null;

  while (page < maxPages) {
    page++;
    const url = cursor
      ? `${SWIGGY_ORDER_URL}?order_id=${encodeURIComponent(cursor)}`
      : SWIGGY_ORDER_URL;

    const response = await fetchSwiggyPage(url, cachedTab);
    cachedTab = response.tab;

    if (response.status === 401) {
      throw new Error('Not signed in to Swiggy. Please sign in at swiggy.com and try again.');
    }

    const { isChallenge, isLoginRedirect } = looksLikeChallengeOrHtml(
      response.status,
      response.contentType,
      response.text
    );

    if (isChallenge) {
      throw new Error(
        'Swiggy returned a security/verification check. Please open swiggy.com in a tab, complete any verification if shown, and retry syncing.'
      );
    }
    if (isLoginRedirect) {
      throw new Error('Swiggy session expired or not signed in. Please log in on swiggy.com first.');
    }

    let json;
    try {
      json = JSON.parse(response.text);
    } catch (_) {
      throw new Error(
        `Unexpected response from Swiggy (HTTP ${response.status}). Make sure you are logged in on swiggy.com.`
      );
    }

    const parsed = extractSwiggyOrdersPayload(json);
    if (parsed.isAuthError) {
      throw new Error(
        `Swiggy authentication required (${parsed.message}). Please log in at swiggy.com and retry.`
      );
    }

    let newOnPage = 0;
    for (const order of parsed.orders) {
      if (!seenOrderIds.has(order.id)) {
        seenOrderIds.add(order.id);
        allOrders.push(order);
        newOnPage++;
      }
    }

    if (typeof onProgress === 'function') {
      onProgress({ platform: 'swiggy', page, fetched: allOrders.length });
    }

    // Stop if no orders returned, no cursor, repeated cursor, or no new orders
    if (
      parsed.orders.length === 0 ||
      newOnPage === 0 ||
      !parsed.lastOrderId ||
      parsed.lastOrderId === cursor ||
      seenCursors.has(parsed.lastOrderId)
    ) {
      break;
    }

    seenCursors.add(parsed.lastOrderId);
    cursor = parsed.lastOrderId;
    await sleep(250);
  }

  return allOrders;
}

export async function verifySwiggySession() {
  const cookieState = await checkPlatformSession('swiggy');
  if (cookieState.cookieCount === 0) {
    return { ...cookieState, verified: true };
  }

  try {
    const response = await fetchSwiggyPage(SWIGGY_ORDER_URL, null);
    if (response.status === 401) {
      return { ...cookieState, likelySignedIn: false, verified: true };
    }
    const { isChallenge, isLoginRedirect } = looksLikeChallengeOrHtml(
      response.status,
      response.contentType,
      response.text
    );
    if (isLoginRedirect) {
      return { ...cookieState, likelySignedIn: false, verified: true };
    }
    if (!isChallenge) {
      const json = JSON.parse(response.text);
      const parsed = extractSwiggyOrdersPayload(json);
      return {
        ...cookieState,
        likelySignedIn: !parsed.isAuthError,
        verified: true
      };
    }
  } catch (_) {
    // Fall back to cookie heuristic if network probe fails
  }

  return { ...cookieState, verified: false };
}
