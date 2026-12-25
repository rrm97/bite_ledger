import { normalizeZomatoOrder } from '../core/models.js';
import { checkPlatformSession, getCookiesForDomain, findOpenTab, fetchViaTab, looksLikeChallengeOrHtml, sleep } from './auth.js';

const ZOMATO_CSRF_URL = 'https://www.zomato.com/webroutes/auth/csrf';
const ZOMATO_ORDERS_URL = 'https://www.zomato.com/webroutes/user/orders';

/**
 * Extracts normalized orders from all known Zomato webroutes & gateway JSON shapes.
 */
export function extractZomatoOrdersPayload(json) {
  if (!json || typeof json !== 'object') {
    return { orders: [], hasMore: false, isAuthError: false, message: 'Invalid JSON response' };
  }

  if (json.status === 'failed' || json.status === 'error' || json.code === 401 || json.statusCode === 401 || json.isLoggedIn === false) {
    const msg = json.message || json.error || 'Zomato authentication failed';
    return {
      orders: [],
      hasMore: false,
      isAuthError: /auth|login|session|unauthorized|csrf/i.test(msg) || json.code === 401 || json.isLoggedIn === false,
      message: msg
    };
  }

  const rawList = [];

  // Shape 1: webroutes/user/orders -> sections.SECTION_USER_ORDER_HISTORY + entities.ORDER_HISTORY
  const section = json.sections && json.sections.SECTION_USER_ORDER_HISTORY;
  const orderHistoryMap = (json.entities && (json.entities.ORDER_HISTORY || json.entities.ORDER)) || {};

  if (section && Array.isArray(section.entities)) {
    for (const ref of section.entities) {
      const entityIds = Array.isArray(ref.entity_ids)
        ? ref.entity_ids
        : ref.id
          ? [ref.id]
          : [];
      for (const eid of entityIds) {
        if (orderHistoryMap[eid]) {
          rawList.push(orderHistoryMap[eid]);
        }
      }
    }
  }

  // Fallback if entities.ORDER_HISTORY exists without section.entities
  if (rawList.length === 0 && orderHistoryMap && typeof orderHistoryMap === 'object') {
    const values = Object.values(orderHistoryMap);
    if (values.length > 0) {
      rawList.push(...values);
    }
  }

  // Shape 2: Direct orders / results arrays
  if (rawList.length === 0) {
    if (Array.isArray(json.orders)) rawList.push(...json.orders);
    else if (json.data && Array.isArray(json.data.orders)) rawList.push(...json.data.orders);
    else if (Array.isArray(json.results)) rawList.push(...json.results);
  }

  const orders = rawList.map(normalizeZomatoOrder).filter(Boolean);

  const pageSection = json.page_data && json.page_data.sections && json.page_data.sections.SECTION_USER_ORDER_HISTORY;
  const totalPages = Number(
    (section && section.totalPages) || (pageSection && pageSection.totalPages) || 0
  );
  const currentPage = Number(
    (section && section.currentPage) || (pageSection && pageSection.currentPage) || 0
  );

  let hasMoreFlag;
  if (section && section.hasMore !== undefined) hasMoreFlag = section.hasMore;
  else if (json.has_more !== undefined) hasMoreFlag = json.has_more;
  else if (json.hasMore !== undefined) hasMoreFlag = json.hasMore;
  else hasMoreFlag = totalPages > 0 && currentPage > 0 ? currentPage < totalPages : orders.length > 0;

  const hasMore = Boolean(hasMoreFlag);

  return { orders, hasMore, isAuthError: false, message: '' };
}

async function getZomatoCsrfToken(cachedTab) {
  // Check cookies first
  const cookies = await getCookiesForDomain('zomato.com', 'https://www.zomato.com/');
  const csrfCookie = cookies.find((c) => /^(csrf|fb_csrf|csrftoken|__zomato_csrf)$/i.test(c.name));
  if (csrfCookie && csrfCookie.value) {
    return csrfCookie.value;
  }

  // Fetch from Zomato CSRF webroute
  try {
    const res = await fetch(ZOMATO_CSRF_URL, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' }
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.csrf) return data.csrf;
    }
  } catch (_) {
    // ignore and try tab fallback
  }

  if (cachedTab) {
    try {
      const tabRes = await fetchViaTab(cachedTab.id, ZOMATO_CSRF_URL);
      if (tabRes.ok) {
        const data = JSON.parse(tabRes.text);
        if (data && data.csrf) return data.csrf;
      }
    } catch (_) {
      // ignore
    }
  }

  return '';
}

async function fetchZomatoPage(url, csrfToken, cachedTab) {
  const headers = {
    Accept: 'application/json, text/plain, */*',
    ...(csrfToken ? { 'x-zomato-csrft': csrfToken } : {})
  };

  let resStatus = 0;
  let contentType = '';
  let text = '';

  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers
    });
    resStatus = res.status;
    contentType = res.headers.get('content-type') || '';
    text = await res.text();
  } catch (err) {
    const tab = cachedTab || (await findOpenTab('https://www.zomato.com/*'));
    if (tab) {
      const tabRes = await fetchViaTab(tab.id, url, { headers });
      resStatus = tabRes.status;
      contentType = tabRes.contentType;
      text = tabRes.text;
      cachedTab = tab;
    } else {
      throw new Error(`Network error fetching Zomato orders: ${err.message}`);
    }
  }

  if ((resStatus === 401 || resStatus === 403) && !cachedTab) {
    const tab = await findOpenTab('https://www.zomato.com/*');
    if (tab) {
      const tabRes = await fetchViaTab(tab.id, url, { headers });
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

export async function fetchZomatoOrders({ onProgress, maxPages = 100 } = {}) {
  let cachedTab = await findOpenTab('https://www.zomato.com/*');
  const csrfToken = await getZomatoCsrfToken(cachedTab);

  const allOrders = [];
  const seenOrderIds = new Set();
  let page = 1;

  while (page <= maxPages) {
    const url = `${ZOMATO_ORDERS_URL}?page=${page}`;
    const response = await fetchZomatoPage(url, csrfToken, cachedTab);
    cachedTab = response.tab;

    if (response.status === 401) {
      throw new Error('Not signed in to Zomato. Please sign in at zomato.com and try again.');
    }

    const { isChallenge, isLoginRedirect } = looksLikeChallengeOrHtml(
      response.status,
      response.contentType,
      response.text
    );

    if (isChallenge) {
      throw new Error(
        'Zomato returned a security/verification check. Please open zomato.com in a tab, complete any verification if shown, and retry syncing.'
      );
    }
    if (isLoginRedirect) {
      throw new Error('Zomato session expired or not signed in. Please log in on zomato.com first.');
    }

    let json;
    try {
      json = JSON.parse(response.text);
    } catch (_) {
      throw new Error(
        `Unexpected response from Zomato (HTTP ${response.status}). Make sure you are logged in on zomato.com.`
      );
    }

    const parsed = extractZomatoOrdersPayload(json);
    if (parsed.isAuthError) {
      throw new Error(
        `Zomato authentication required (${parsed.message}). Please log in at zomato.com and retry.`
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
      onProgress({ platform: 'zomato', page, fetched: allOrders.length });
    }

    if (!parsed.hasMore || parsed.orders.length === 0 || newOnPage === 0) {
      break;
    }

    page++;
    await sleep(300);
  }

  return allOrders;
}

export async function verifyZomatoSession() {
  const cookieState = await checkPlatformSession('zomato');
  if (cookieState.cookieCount === 0) {
    return { ...cookieState, verified: true };
  }

  try {
    const cachedTab = await findOpenTab('https://www.zomato.com/*');
    const csrfToken = await getZomatoCsrfToken(cachedTab);
    const response = await fetchZomatoPage(`${ZOMATO_ORDERS_URL}?page=1`, csrfToken, cachedTab);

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

    if (!isChallenge && response.status >= 200 && response.status < 300) {
      const json = JSON.parse(response.text);
      const parsed = extractZomatoOrdersPayload(json);
      const hasOrderSection = Boolean(
        (json.sections && json.sections.SECTION_USER_ORDER_HISTORY) ||
        (json.entities && (json.entities.ORDER_HISTORY || json.entities.ORDER)) ||
        (json.page_data && json.page_data.sections && json.page_data.sections.SECTION_USER_ORDER_HISTORY)
      );
      const signedIn =
        !parsed.isAuthError &&
        (parsed.orders.length > 0 || hasOrderSection || json.status === 'success');

      return {
        ...cookieState,
        likelySignedIn: signedIn,
        verified: true
      };
    }
  } catch (_) {
    // Fall back to cookie heuristic if network probe fails
  }

  return { ...cookieState, verified: false };
}
