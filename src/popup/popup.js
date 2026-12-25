import { getAllOrders, getMeta, getSyncProgress } from '../core/storage.js';
import { computeAnalytics, filterOrders } from '../core/analytics.js';
import { toLocalMonthKey } from '../core/models.js';

const el = {
  demoPill: document.getElementById('demo-pill'),
  totalSpend: document.getElementById('total-spend'),
  orderCount: document.getElementById('order-count'),
  monthSpend: document.getElementById('month-spend'),
  topRestaurant: document.getElementById('top-restaurant'),
  swiggyStatus: document.getElementById('swiggy-status'),
  zomatoStatus: document.getElementById('zomato-status'),
  btnLoginSwiggy: document.getElementById('btn-login-swiggy'),
  btnLoginZomato: document.getElementById('btn-login-zomato'),
  btnSyncSwiggy: document.getElementById('btn-sync-swiggy'),
  btnSyncZomato: document.getElementById('btn-sync-zomato'),
  btnSyncBoth: document.getElementById('btn-sync-both'),
  btnOpenDashboard: document.getElementById('btn-open-dashboard'),
  progressBox: document.getElementById('progress-box'),
  progressText: document.getElementById('progress-text'),
  errorBox: document.getElementById('error-box')
};

function formatINR(amount) {
  return '₹' + Math.round(amount || 0).toLocaleString('en-IN');
}

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(resp || { ok: false, error: 'No response' });
    });
  });
}

async function refreshStats() {
  const [orders, meta] = await Promise.all([getAllOrders(), getMeta()]);
  el.demoPill.classList.toggle('hidden', !meta.isDemoData);

  const valid = filterOrders(orders, { excludeCancelled: true });
  const analytics = computeAnalytics(valid);

  el.totalSpend.textContent = formatINR(analytics.summary.totalSpent);
  el.orderCount.textContent = String(analytics.summary.orderCount);

  const currentMonthKey = toLocalMonthKey(Date.now());
  const thisMonth = analytics.monthsChronological.find((m) => m.monthKey === currentMonthKey);
  el.monthSpend.textContent = formatINR(thisMonth ? thisMonth.totalSpent : 0);
  el.topRestaurant.textContent = analytics.summary.topRestaurant
    ? analytics.summary.topRestaurant.name
    : '—';
}

async function refreshSessions() {
  const resp = await sendMessage({ type: 'CHECK_SESSIONS' });
  const meta = await getMeta();
  if (!resp.ok) return;

  const { swiggy, zomato } = resp.sessions;
  updateSessionRow('swiggy', swiggy, meta.swiggy, el.swiggyStatus, el.btnLoginSwiggy);
  updateSessionRow('zomato', zomato, meta.zomato, el.zomatoStatus, el.btnLoginZomato);
}

function updateSessionRow(platform, session, metaEntry, statusEl, loginBtn) {
  if (session.likelySignedIn) {
    const countText = metaEntry?.count ? ` • ${metaEntry.count} orders` : '';
    statusEl.textContent = `Session active${countText}`;
    statusEl.className = 'session-sub ok';
    loginBtn.classList.add('hidden');
  } else {
    statusEl.textContent =
      session.cookieCount > 0 ? 'Sign in needed on site' : 'Not signed in';
    statusEl.className = 'session-sub';
    loginBtn.classList.remove('hidden');
  }
}

function setSyncingUI(active, message = '') {
  el.btnSyncSwiggy.disabled = active;
  el.btnSyncZomato.disabled = active;
  el.btnSyncBoth.disabled = active;
  el.progressBox.classList.toggle('hidden', !active);
  if (message) el.progressText.textContent = message;
}

function showError(msg) {
  if (!msg) {
    el.errorBox.classList.add('hidden');
    el.errorBox.textContent = '';
    return;
  }
  el.errorBox.textContent = msg;
  el.errorBox.classList.remove('hidden');
}

async function handleSync(platform) {
  showError('');
  setSyncingUI(true, `Starting ${platform} sync...`);

  const resp = await sendMessage({ type: 'SYNC_PLATFORM', platform });
  setSyncingUI(false);

  if (!resp.ok) {
    showError(resp.error || 'Sync failed.');
    return;
  }

  const errors = [];
  for (const [plat, res] of Object.entries(resp.results || {})) {
    if (!res.ok) errors.push(`${plat}: ${res.error}`);
  }
  if (errors.length > 0) {
    showError(errors.join(' | '));
  }

  await Promise.all([refreshStats(), refreshSessions()]);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'SYNC_PROGRESS') {
    const p = msg.payload;
    setSyncingUI(Boolean(p.active), p.message);
  }
});

el.btnLoginSwiggy.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://www.swiggy.com/' });
});

el.btnLoginZomato.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://www.zomato.com/' });
});

el.btnSyncSwiggy.addEventListener('click', () => handleSync('swiggy'));
el.btnSyncZomato.addEventListener('click', () => handleSync('zomato'));
el.btnSyncBoth.addEventListener('click', () => handleSync('both'));
el.btnOpenDashboard.addEventListener('click', async () => {
  await sendMessage({ type: 'OPEN_DASHBOARD' });
  window.close();
});

(async function init() {
  const progress = await getSyncProgress();
  if (progress?.active) {
    setSyncingUI(true, progress.message);
  }
  await Promise.all([refreshStats(), refreshSessions()]);
})();
