/**
 * Cookie & browser-session helpers for Swiggy and Zomato.
 */

export async function getCookiesForDomain(domain, url = null) {
  if (typeof chrome === 'undefined' || !chrome.cookies) {
    return [];
  }
  const fetchBy = (query) =>
    new Promise((resolve) => {
      chrome.cookies.getAll(query, (cookies) => {
        if ((chrome.runtime && chrome.runtime.lastError) || !Array.isArray(cookies)) {
          resolve([]);
          return;
        }
        resolve(cookies);
      });
    });

  const [byDomain, byUrl] = await Promise.all([
    fetchBy({ domain }),
    url ? fetchBy({ url }) : Promise.resolve([])
  ]);

  const deduped = new Map();
  for (const c of byDomain.concat(byUrl)) {
    const key = `${c.name}|${c.domain}|${c.path}`;
    if (!deduped.has(key)) deduped.set(key, c);
  }
  return Array.from(deduped.values());
}

export async function checkPlatformSession(platform) {
  if (platform === 'swiggy') {
    const cookies = await getCookiesForDomain('swiggy.com', 'https://www.swiggy.com/');
    const names = new Set(cookies.map((c) => c.name));
    const hasAuthCookie =
      names.has('_session_tid') ||
      names.has('tid') ||
      names.has('_sid') ||
      names.has('userId') ||
      names.has('auth_token') ||
      cookies.some((c) => /sess|auth|token|user|sid|tid/i.test(c.name) && c.value);

    return {
      platform: 'swiggy',
      cookieCount: cookies.length,
      likelySignedIn: cookies.length > 0 && hasAuthCookie,
      loginUrl: 'https://www.swiggy.com/'
    };
  }

  if (platform === 'zomato') {
    const cookies = await getCookiesForDomain('zomato.com', 'https://www.zomato.com/');
    const names = new Set(cookies.map((c) => c.name));
    // Zomato sets zhli=1 on older web auth, or squeeze/orange/zat/cid/zl/PHPSESSID on newer sessions
    const zhli = cookies.find((c) => c.name === 'zhli');
    const hasAuthCookie =
      (zhli && zhli.value === '1') ||
      names.has('zat') ||
      names.has('cid') ||
      names.has('PHPSESSID') ||
      names.has('squeeze') ||
      names.has('orange') ||
      cookies.some((c) => /sess|auth|zat|zhli|user|token|squeeze|orange/i.test(c.name) && c.value);

    return {
      platform: 'zomato',
      cookieCount: cookies.length,
      likelySignedIn: cookies.length > 0 && hasAuthCookie,
      loginUrl: 'https://www.zomato.com/'
    };
  }

  return { platform, cookieCount: 0, likelySignedIn: false, loginUrl: '' };
}

export async function findOpenTab(urlPattern) {
  if (typeof chrome === 'undefined' || !chrome.tabs) return null;
  return new Promise((resolve) => {
    chrome.tabs.query({ url: urlPattern }, (tabs) => {
      if ((chrome.runtime && chrome.runtime.lastError) || !Array.isArray(tabs) || tabs.length === 0) {
        resolve(null);
        return;
      }
      resolve(tabs[0]);
    });
  });
}

/**
 * Executes a same-origin fetch inside an already-open tab on the target domain.
 * Useful when the service worker receives a same-origin/Referer error while the user
 * already has an active authenticated tab open.
 */
export async function fetchViaTab(tabId, url, fetchOptions = {}) {
  if (typeof chrome === 'undefined' || !chrome.scripting) {
    throw new Error('Scripting API unavailable');
  }
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (targetUrl, opts) => {
      try {
        const res = await fetch(targetUrl, {
          method: opts.method || 'GET',
          credentials: 'include',
          headers: opts.headers || { Accept: 'application/json' }
        });
        const text = await res.text();
        return {
          ok: res.ok,
          status: res.status,
          contentType: res.headers.get('content-type') || '',
          text
        };
      } catch (err) {
        return { ok: false, status: 0, contentType: '', text: '', error: err.message };
      }
    },
    args: [url, fetchOptions]
  });
  return (results && results[0] && results[0].result) || { ok: false, status: 0, text: '', error: 'No script result' };
}

export function looksLikeChallengeOrHtml(status, contentType, text) {
  const lower = (text || '').slice(0, 1500).toLowerCase();
  const isHtml = (contentType || '').includes('text/html') || lower.startsWith('<!doctype') || lower.startsWith('<html');
  if (!isHtml) return { isChallenge: false, isLoginRedirect: false };

  const isChallenge =
    lower.includes('captcha') ||
    lower.includes('cf-chl') ||
    lower.includes('attention required') ||
    lower.includes('verify you are human') ||
    lower.includes('access denied') ||
    status === 403 ||
    status === 429;

  const isLoginRedirect = lower.includes('login') || lower.includes('sign in');
  return { isChallenge, isLoginRedirect };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
