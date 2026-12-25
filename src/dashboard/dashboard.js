import {
  clearOrders,
  getAllOrders,
  getMeta,
  getSettings,
  getSyncProgress,
  mergeOrders,
  updateSettings
} from '../core/storage.js';
import { computeAnalytics, filterOrders, ordersToCsv } from '../core/analytics.js';
import { fuzzySearchScore } from '../core/fuzzy.js';
import { normalizeStatus, normalizeSwiggyOrder, normalizeZomatoOrder } from '../core/models.js';
import { extractSwiggyOrdersPayload } from '../api/swiggy.js';
import { extractZomatoOrdersPayload } from '../api/zomato.js';
import {
  renderMonthlyStackedChart,
  renderPlatformDonut,
  renderWeekdayChart
} from './charts.js';

const state = {
  activeTab: 'overview',
  orders: [],
  meta: null,
  settings: null,
  filters: {
    platform: 'all',
    dateRange: 'all',
    startDate: '',
    endDate: '',
    excludeCancelled: true
  },
  restaurantSearch: '',
  restaurantSort: 'spent',
  itemSearch: '',
  itemGroupingMode: 'fuzzy', // 'fuzzy' | 'exact'
  itemSort: 'spent',
  expandedGroups: new Set(),
  orderSearch: '',
  analytics: null,
  filteredOrders: []
};

const TAB_TITLES = {
  overview: 'Spending Overview',
  restaurants: 'Spending by Restaurant',
  items: 'Food Items (Fuzzy Grouped)',
  monthly: 'Monthly Breakdown',
  orders: 'All Orders',
  sync: 'Sync, Sessions & Data'
};

const tooltipEl = document.getElementById('chart-tooltip');

function fmtINR(val) {
  return '₹' + Math.round(val || 0).toLocaleString('en-IN');
}

function fmtDate(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sendBgMessage(msg) {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      resolve({ ok: false, error: 'Chrome runtime unavailable' });
      return;
    }
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(resp || { ok: false, error: 'No response' });
    });
  });
}

async function loadStateAndRender() {
  const [orders, meta, settings] = await Promise.all([
    getAllOrders(),
    getMeta(),
    getSettings()
  ]);

  state.orders = orders;
  state.meta = meta;
  state.settings = settings;
  state.filters.excludeCancelled = settings.excludeCancelled;
  document.getElementById('exclude-cancelled').checked = settings.excludeCancelled;
  document.getElementById('fuzzy-sensitivity').value = settings.fuzzySensitivity || 'balanced';

  recomputeAndRender();
  refreshSessions();
}

function recomputeAndRender() {
  state.filteredOrders = filterOrders(state.orders, state.filters);
  state.analytics = computeAnalytics(state.filteredOrders, {
    sensitivity: state.settings?.fuzzySensitivity || 'balanced',
    customAliases: state.settings?.customAliases || {}
  });

  const isEmpty = state.orders.length === 0;
  document.getElementById('empty-state-hero').classList.toggle('hidden', !isEmpty);
  document.getElementById('demo-banner').classList.toggle('hidden', !state.meta?.isDemoData);

  renderOverview();
  renderRestaurants();
  renderFoodItems();
  renderMonthly();
  renderOrders();
  renderSyncMeta();
}

function renderOverview() {
  const { summary, restaurants, fuzzyGroupedItems, monthsChronological, weekdayTotals } =
    state.analytics;

  document.getElementById('kpi-total-spent').textContent = fmtINR(summary.totalSpent);
  document.getElementById('kpi-platform-split').textContent = `Swiggy ${fmtINR(summary.swiggySpent)} • Zomato ${fmtINR(summary.zomatoSpent)}`;
  document.getElementById('kpi-total-orders').textContent = String(summary.orderCount);
  document.getElementById('kpi-orders-split').textContent = `${summary.swiggyCount} Swiggy • ${summary.zomatoCount} Zomato`;
  document.getElementById('kpi-aov').textContent = fmtINR(summary.avgOrderValue);
  document.getElementById('kpi-peak-month').textContent = summary.peakMonth
    ? `Peak: ${summary.peakMonth.label} (${fmtINR(summary.peakMonth.totalSpent)})`
    : 'Peak month: —';

  document.getElementById('kpi-top-rest').textContent = summary.topRestaurant
    ? summary.topRestaurant.name
    : '—';
  document.getElementById('kpi-top-rest-sub').textContent = summary.topRestaurant
    ? `${fmtINR(summary.topRestaurant.totalSpent)} • ${summary.topRestaurant.orderCount} orders`
    : '0 orders';

  document.getElementById('kpi-top-food').textContent = summary.topFoodGroup
    ? summary.topFoodGroup.groupName
    : '—';
  document.getElementById('kpi-top-food-sub').textContent = summary.topFoodGroup
    ? `${fmtINR(summary.topFoodGroup.totalSpent)} • ${summary.topFoodGroup.totalQty} qty`
    : '0 qty';

  renderMonthlyStackedChart(
    document.getElementById('overview-monthly-chart'),
    monthsChronological,
    tooltipEl,
    (m) => openMonthModal(m)
  );
  renderPlatformDonut(
    document.getElementById('overview-platform-chart'),
    summary.swiggySpent,
    summary.zomatoSpent
  );
  renderWeekdayChart(
    document.getElementById('overview-weekday-chart'),
    weekdayTotals,
    tooltipEl
  );

  // Top 5 Restaurants mini bars
  const topRestEl = document.getElementById('overview-top-restaurants');
  const maxRest = restaurants[0]?.totalSpent || 1;
  topRestEl.innerHTML =
    restaurants
      .slice(0, 5)
      .map(
        (r) => `
      <div class="mini-bar-row">
        <div class="mini-bar-top">
          <span class="mini-bar-name">${escapeHtml(r.name)}</span>
          <span class="mini-bar-val">${fmtINR(r.totalSpent)} (${r.orderCount})</span>
        </div>
        <div class="mini-bar-track">
          <div class="mini-bar-fill" style="width:${Math.max(4, (r.totalSpent / maxRest) * 100)}%"></div>
        </div>
      </div>`
      )
      .join('') || '<div class="muted-text">No restaurants yet.</div>';

  // Top 5 Fuzzy-Grouped Food Items mini bars
  const topItemsEl = document.getElementById('overview-top-items');
  const maxItem = fuzzyGroupedItems[0]?.totalSpent || 1;
  topItemsEl.innerHTML =
    fuzzyGroupedItems
      .slice(0, 5)
      .map(
        (it) => `
      <div class="mini-bar-row">
        <div class="mini-bar-top">
          <span class="mini-bar-name">${escapeHtml(it.groupName)}</span>
          <span class="mini-bar-val">${fmtINR(it.totalSpent)} (${it.totalQty}×)</span>
        </div>
        <div class="mini-bar-track">
          <div class="mini-bar-fill" style="width:${Math.max(4, (it.totalSpent / maxItem) * 100)}%"></div>
        </div>
      </div>`
      )
      .join('') || '<div class="muted-text">No items yet.</div>';
}

function renderRestaurants() {
  const q = state.restaurantSearch.trim();
  let list = state.analytics.restaurants;

  if (q) {
    list = list
      .map((r) => {
        const hay = `${r.name} ${r.area} ${r.topDishes.map((d) => d.name).join(' ')}`;
        const m = fuzzySearchScore(q, hay);
        return { r, score: m.score, matched: m.matched };
      })
      .filter((x) => x.matched)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.r);
  } else {
    list = [...list].sort((a, b) => {
      if (state.restaurantSort === 'orders') return b.orderCount - a.orderCount;
      if (state.restaurantSort === 'aov') return b.avgOrderValue - a.avgOrderValue;
      if (state.restaurantSort === 'recent') return b.lastOrderTime - a.lastOrderTime;
      return b.totalSpent - a.totalSpent;
    });
  }

  const tbody = document.getElementById('restaurants-tbody');
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted-text">No matching restaurants.</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .map(
      (r, idx) => `
    <tr class="clickable" data-rest-key="${escapeHtml(r.key)}">
      <td>${idx + 1}</td>
      <td>
        <strong>${escapeHtml(r.name)}</strong>
        ${r.area ? `<div class="muted-text">${escapeHtml(r.area)}</div>` : ''}
      </td>
      <td>${r.platforms.map((p) => `<span class="plat-badge plat-${p}">${p}</span>`).join('')}</td>
      <td class="num">${r.orderCount}</td>
      <td class="num">${fmtINR(r.avgOrderValue)}</td>
      <td class="num"><strong>${fmtINR(r.totalSpent)}</strong></td>
      <td>${r.topDishes.map((d) => `${escapeHtml(d.name)} (${d.qty}×)`).join(', ') || '—'}</td>
    </tr>`
    )
    .join('');

  tbody.querySelectorAll('tr[data-rest-key]').forEach((row) => {
    row.addEventListener('click', () => {
      const rest = state.analytics.restaurants.find((r) => r.key === row.dataset.restKey);
      if (rest) openRestaurantModal(rest);
    });
  });
}

function renderFoodItems() {
  const source =
    state.itemGroupingMode === 'fuzzy'
      ? state.analytics.fuzzyGroupedItems
      : state.analytics.exactItems;

  const q = state.itemSearch.trim();
  let list = source;

  if (q) {
    list = source
      .map((g) => {
        const groupMatch = fuzzySearchScore(q, g.groupName);
        let bestVariantScore = 0;
        for (const v of g.variants) {
          const vm = fuzzySearchScore(q, v.name);
          if (vm.matched && vm.score > bestVariantScore) bestVariantScore = vm.score;
        }
        const restNames = g.topRestaurants.map((r) => r.name).join(' ');
        const restMatch = fuzzySearchScore(q, restNames);
        const bestScore = Math.max(
          groupMatch.matched ? groupMatch.score : 0,
          bestVariantScore,
          restMatch.matched ? restMatch.score * 0.75 : 0
        );
        return { item: g, matched: bestScore > 0, score: bestScore };
      })
      .filter((x) => x.matched)
      .sort((a, b) => b.score - a.score || b.item.totalSpent - a.item.totalSpent)
      .map((x) => x.item);
  } else {
    list = [...source].sort((a, b) => {
      if (state.itemSort === 'qty') return b.totalQty - a.totalQty;
      if (state.itemSort === 'orders') return b.orderCount - a.orderCount;
      if (state.itemSort === 'avg') return b.avgUnitPrice - a.avgUnitPrice;
      return b.totalSpent - a.totalSpent;
    });
  }

  const tbody = document.getElementById('items-tbody');
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted-text">No matching food items.</td></tr>';
    return;
  }

  const rowsHtml = [];
  list.forEach((g) => {
    const isExpanded = state.expandedGroups.has(g.groupId);
    const hasMultiple = g.variantCount > 1;
    const topRestText = g.topRestaurants
      .slice(0, 2)
      .map((r) => r.name)
      .join(', ');

    rowsHtml.push(`
      <tr class="clickable" data-group-id="${escapeHtml(g.groupId)}">
        <td>
          <strong>${escapeHtml(g.groupName)}</strong>
          ${topRestText ? `<div class="muted-text">${escapeHtml(topRestText)}</div>` : ''}
        </td>
        <td>
          ${hasMultiple ? `<span class="status-pill status-other">${g.variantCount} variants ${isExpanded ? '▲' : '▼'}</span>` : '<span class="muted-text">1 exact</span>'}
        </td>
        <td>${g.platforms.map((p) => `<span class="plat-badge plat-${p}">${p}</span>`).join('')}</td>
        <td class="num">${g.totalQty}</td>
        <td class="num">${g.orderCount}</td>
        <td class="num">${fmtINR(g.avgUnitPrice)}${g.hasEstimatedPrice ? '<span class="est-tag">~est.</span>' : ''}</td>
        <td class="num"><strong>${fmtINR(g.totalSpent)}</strong>${g.hasEstimatedPrice ? '<span class="est-tag">~est.</span>' : ''}</td>
        <td>
          ${state.itemGroupingMode === 'fuzzy' ? `<button class="btn btn-secondary btn-sm btn-rename-group" data-group-id="${escapeHtml(g.groupId)}" type="button">Rename</button>` : ''}
        </td>
      </tr>
    `);

    if (isExpanded) {
      rowsHtml.push(`
        <tr class="variant-subrow">
          <td colspan="8">
            <div class="variants-list">
              ${g.variants
                .map(
                  (v) => `
                <div class="variant-chip">
                  <span>${escapeHtml(v.name)} <span class="muted-text">(${v.totalQty}×)</span></span>
                  <strong>${fmtINR(v.totalSpent)}</strong>
                </div>`
                )
                .join('')}
            </div>
          </td>
        </tr>
      `);
    }
  });

  tbody.innerHTML = rowsHtml.join('');

  tbody.querySelectorAll('tr[data-group-id]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.btn-rename-group')) return;
      const gid = row.dataset.groupId;
      if (state.expandedGroups.has(gid)) state.expandedGroups.delete(gid);
      else state.expandedGroups.add(gid);
      renderFoodItems();
    });
  });

  tbody.querySelectorAll('.btn-rename-group').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const g = state.analytics.fuzzyGroupedItems.find((x) => x.groupId === btn.dataset.groupId);
      if (!g) return;
      const newName = prompt(
        `Rename / merge group "${g.groupName}" (use an existing group name to merge them):`,
        g.groupName
      );
      if (!newName || !newName.trim()) return;
      const aliases = { ...(state.settings?.customAliases || {}) };
      for (const v of g.variants) {
        aliases[v.name.toLowerCase()] = newName.trim();
      }
      if (g.normalizedKey) aliases[g.normalizedKey] = newName.trim();
      state.settings = await updateSettings({ customAliases: aliases });
      recomputeAndRender();
    });
  });
}

function renderMonthly() {
  renderMonthlyStackedChart(
    document.getElementById('monthly-tab-chart'),
    state.analytics.monthsChronological,
    tooltipEl,
    (m) => openMonthModal(m)
  );

  const tbody = document.getElementById('monthly-tbody');
  const months = state.analytics.monthsNewestFirst;
  if (months.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="muted-text">No monthly data yet.</td></tr>';
    return;
  }

  tbody.innerHTML = months
    .map((m) => {
      let deltaHtml = '<span class="muted-text">—</span>';
      if (m.momDeltaPct !== null) {
        const cls = m.momDeltaPct > 0 ? 'delta-up' : 'delta-down';
        const sign = m.momDeltaPct > 0 ? '+' : '';
        deltaHtml = `<span class="${cls}">${sign}${m.momDeltaPct}%</span>`;
      }
      return `
      <tr class="clickable" data-month-key="${escapeHtml(m.monthKey)}">
        <td><strong>${escapeHtml(m.label)}</strong></td>
        <td class="num">${m.orderCount}</td>
        <td class="num">${fmtINR(m.swiggySpent)} <span class="muted-text">(${m.swiggyCount})</span></td>
        <td class="num">${fmtINR(m.zomatoSpent)} <span class="muted-text">(${m.zomatoCount})</span></td>
        <td class="num"><strong>${fmtINR(m.totalSpent)}</strong></td>
        <td class="num">${fmtINR(m.avgOrderValue)}</td>
        <td class="num">${deltaHtml}</td>
        <td>${escapeHtml(m.topRestaurant || '—')}</td>
        <td>${escapeHtml(m.topItem || '—')}</td>
      </tr>`;
    })
    .join('');

  tbody.querySelectorAll('tr[data-month-key]').forEach((row) => {
    row.addEventListener('click', () => {
      const m = months.find((x) => x.monthKey === row.dataset.monthKey);
      if (m) openMonthModal(m);
    });
  });
}

function renderOrders() {
  const q = state.orderSearch.trim();
  let list = state.filteredOrders;

  if (q) {
    list = list
      .map((o) => {
        const hay = `${o.restaurantName} ${o.restaurantArea} ${o.monthKey} ${o.id} ${(o.items || []).map((i) => i.name).join(' ')}`;
        const m = fuzzySearchScore(q, hay);
        return { o, matched: m.matched, score: m.score };
      })
      .filter((x) => x.matched)
      .map((x) => x.o);
  }

  document.getElementById('orders-count-label').textContent = `${list.length} orders`;
  const tbody = document.getElementById('orders-tbody');
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted-text">No matching orders.</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .slice(0, 300)
    .map(
      (o) => `
    <tr>
      <td>
        <div>${fmtDate(o.orderTime)}</div>
        <div class="muted-text">#${escapeHtml(o.id)}</div>
      </td>
      <td><span class="plat-badge plat-${o.platform}">${o.platform}</span></td>
      <td>
        <strong>${escapeHtml(o.restaurantName)}</strong>
        ${o.restaurantArea ? `<div class="muted-text">${escapeHtml(o.restaurantArea)}</div>` : ''}
      </td>
      <td>
        ${
          (o.items || []).length > 0
            ? o.items.map((it) => `${it.quantity}× ${escapeHtml(it.name)}`).join(', ')
            : '<span class="muted-text">No line items</span>'
        }
      </td>
      <td><span class="status-pill status-${o.status}">${escapeHtml(o.rawStatus || o.status)}</span></td>
      <td class="num"><strong>${fmtINR(o.totalAmount)}</strong></td>
    </tr>`
    )
    .join('');
}

function renderSyncMeta() {
  const meta = state.meta || {};
  const swMeta = meta.swiggy || {};
  const zmMeta = meta.zomato || {};

  document.getElementById('sync-swiggy-meta').textContent = swMeta.lastSyncedAt
    ? `Last synced: ${new Date(swMeta.lastSyncedAt).toLocaleString()} (${swMeta.count || 0} orders)`
    : 'Last synced: Never';

  document.getElementById('sync-zomato-meta').textContent = zmMeta.lastSyncedAt
    ? `Last synced: ${new Date(zmMeta.lastSyncedAt).toLocaleString()} (${zmMeta.count || 0} orders)`
    : 'Last synced: Never';

  const swErr = document.getElementById('sync-swiggy-error');
  swErr.textContent = swMeta.lastError || '';
  swErr.classList.toggle('hidden', !swMeta.lastError);

  const zmErr = document.getElementById('sync-zomato-error');
  zmErr.textContent = zmMeta.lastError || '';
  zmErr.classList.toggle('hidden', !zmMeta.lastError);
}

async function refreshSessions() {
  const resp = await sendBgMessage({ type: 'CHECK_SESSIONS' });
  if (!resp.ok) return;
  const { swiggy, zomato } = resp.sessions;

  const sbSw = document.getElementById('sb-swiggy-state');
  const sbZm = document.getElementById('sb-zomato-state');
  sbSw.textContent = swiggy.likelySignedIn ? 'Signed in' : 'Sign in';
  sbZm.textContent = zomato.likelySignedIn ? 'Signed in' : 'Sign in';

  const swBadge = document.getElementById('sync-swiggy-badge');
  swBadge.textContent = swiggy.likelySignedIn ? 'Session Active' : 'Not Signed In';
  swBadge.className = `status-badge ${swiggy.likelySignedIn ? 'ok' : ''}`;

  const zmBadge = document.getElementById('sync-zomato-badge');
  zmBadge.textContent = zomato.likelySignedIn ? 'Session Active' : 'Not Signed In';
  zmBadge.className = `status-badge ${zomato.likelySignedIn ? 'ok' : ''}`;
}

function openRestaurantModal(rest) {
  const orders = state.filteredOrders.filter(
    (o) => (o.restaurantName || '').trim().toLowerCase() === rest.key
  );
  openOrdersModal(
    rest.name,
    `${orders.length} orders • ${fmtINR(rest.totalSpent)} total spent`,
    orders
  );
}

function openMonthModal(month) {
  const orders = state.filteredOrders.filter((o) => o.monthKey === month.monthKey);
  openOrdersModal(
    month.label,
    `${orders.length} orders • Swiggy ${fmtINR(month.swiggySpent)} • Zomato ${fmtINR(month.zomatoSpent)}`,
    orders
  );
}

function openOrdersModal(title, subtitle, orders) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-subtitle').textContent = subtitle;
  const body = document.getElementById('modal-body');

  body.innerHTML =
    orders
      .map(
        (o) => `
    <div class="modal-order-item">
      <div>
        <div>
          <span class="plat-badge plat-${o.platform}">${o.platform}</span>
          <strong>${escapeHtml(o.restaurantName)}</strong>
          <span class="muted-text">• ${fmtDate(o.orderTime)}</span>
        </div>
        <div class="muted-text" style="margin-top:4px;">
          ${(o.items || []).map((it) => `${it.quantity}× ${escapeHtml(it.name)}`).join(', ') || 'No item breakdown'}
        </div>
      </div>
      <div style="text-align:right;white-space:nowrap;">
        <strong>${fmtINR(o.totalAmount)}</strong>
        <div><span class="status-pill status-${o.status}">${escapeHtml(o.rawStatus || o.status)}</span></div>
      </div>
    </div>`
      )
      .join('') || '<div class="muted-text">No orders found.</div>';

  document.getElementById('detail-modal').classList.remove('hidden');
}

function switchTab(tab) {
  state.activeTab = tab;
  document.getElementById('page-title').textContent = TAB_TITLES[tab] || 'Dashboard';

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tab}`);
  });

  // Re-render charts on tab switch so SVG width matches visible container
  if (state.analytics) {
    if (tab === 'overview') renderOverview();
    if (tab === 'monthly') renderMonthly();
  }
}

async function triggerSync(platform) {
  const strip = document.getElementById('sync-status-strip');
  const stripText = document.getElementById('sync-strip-text');
  strip.classList.remove('hidden');
  stripText.textContent = `Starting ${platform} sync...`;

  const resp = await sendBgMessage({ type: 'SYNC_PLATFORM', platform });
  strip.classList.add('hidden');

  await loadStateAndRender();

  if (!resp.ok) {
    showToolsFeedback(resp.error || 'Sync failed.', true);
    switchTab('sync');
    return;
  }

  const failures = Object.entries(resp.results || {}).filter(([, r]) => !r.ok);
  if (failures.length > 0) {
    showToolsFeedback(failures.map(([p, r]) => `${p}: ${r.error}`).join(' | '), true);
    switchTab('sync');
  }
}

function showToolsFeedback(msg, isError = false) {
  const el = document.getElementById('data-tools-feedback');
  el.textContent = msg;
  el.style.color = isError ? '#fca5a5' : '#86efac';
  el.style.background = isError ? 'rgba(239,68,68,0.12)' : 'rgba(34,197,94,0.12)';
  el.classList.remove('hidden');
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Event bindings
document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('[data-goto]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.goto));
});

document.getElementById('platform-filter').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  state.filters.platform = btn.dataset.platform;
  document.querySelectorAll('#platform-filter .seg-btn').forEach((b) => {
    b.classList.toggle('active', b === btn);
  });
  recomputeAndRender();
});

document.getElementById('date-range-filter').addEventListener('change', (e) => {
  state.filters.dateRange = e.target.value;
  document
    .getElementById('custom-date-inputs')
    .classList.toggle('hidden', e.target.value !== 'custom');
  recomputeAndRender();
});

document.getElementById('filter-start-date').addEventListener('change', (e) => {
  state.filters.startDate = e.target.value;
  recomputeAndRender();
});

document.getElementById('filter-end-date').addEventListener('change', (e) => {
  state.filters.endDate = e.target.value;
  recomputeAndRender();
});

document.getElementById('exclude-cancelled').addEventListener('change', async (e) => {
  state.filters.excludeCancelled = e.target.checked;
  state.settings = await updateSettings({ excludeCancelled: e.target.checked });
  recomputeAndRender();
});

document.getElementById('restaurant-search').addEventListener('input', (e) => {
  state.restaurantSearch = e.target.value;
  renderRestaurants();
});

document.getElementById('restaurant-sort').addEventListener('change', (e) => {
  state.restaurantSort = e.target.value;
  renderRestaurants();
});

document.getElementById('item-search').addEventListener('input', (e) => {
  state.itemSearch = e.target.value;
  renderFoodItems();
});

document.getElementById('item-grouping-mode').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  state.itemGroupingMode = btn.dataset.mode;
  document.querySelectorAll('#item-grouping-mode .seg-btn').forEach((b) => {
    b.classList.toggle('active', b === btn);
  });
  renderFoodItems();
});

document.getElementById('fuzzy-sensitivity').addEventListener('change', async (e) => {
  state.settings = await updateSettings({ fuzzySensitivity: e.target.value });
  recomputeAndRender();
});

document.getElementById('item-sort').addEventListener('change', (e) => {
  state.itemSort = e.target.value;
  renderFoodItems();
});

document.getElementById('order-search').addEventListener('input', (e) => {
  state.orderSearch = e.target.value;
  renderOrders();
});

document.getElementById('btn-export-csv').addEventListener('click', () => {
  const csv = ordersToCsv(state.filteredOrders);
  downloadFile(`biteledger-orders-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
});

document.getElementById('btn-export-json').addEventListener('click', () => {
  const payload = JSON.stringify({ exportedAt: new Date().toISOString(), orders: state.orders }, null, 2);
  downloadFile(`biteledger-backup-${new Date().toISOString().slice(0, 10)}.json`, payload, 'application/json');
  showToolsFeedback(`Exported ${state.orders.length} orders to JSON.`);
});

function sanitizeImportedOrder(o) {
  if (!o || typeof o !== 'object') return null;
  if (o.uid && (o.platform === 'swiggy' || o.platform === 'zomato')) {
    return {
      ...o,
      uid: String(o.uid),
      id: String(o.id || ''),
      platform: o.platform,
      restaurantName: String(o.restaurantName || 'Unknown Restaurant'),
      restaurantArea: String(o.restaurantArea || ''),
      orderTime: Number(o.orderTime) || 0,
      monthKey: String(o.monthKey || 'unknown'),
      totalAmount: Number(o.totalAmount) || 0,
      status: normalizeStatus(o.status || o.rawStatus),
      rawStatus: String(o.rawStatus || o.status || 'Delivered'),
      items: Array.isArray(o.items)
        ? o.items.map((it) => ({
            name: String(it.name || ''),
            quantity: Math.max(1, Number(it.quantity) || 1),
            totalPrice: Number(it.totalPrice) || 0,
            unitPrice: Number(it.unitPrice) || 0,
            isPriceEstimated: Boolean(it.isPriceEstimated),
            isVeg: typeof it.isVeg === 'boolean' ? it.isVeg : null
          })).filter((it) => it.name)
        : []
    };
  }
  return normalizeSwiggyOrder(o) || normalizeZomatoOrder(o);
}

document.getElementById('input-import-json').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const json = JSON.parse(text);
    let imported = [];

    if (Array.isArray(json.orders)) {
      // Normalized backup OR raw Swiggy-like orders
      imported = json.orders
        .map((o) => sanitizeImportedOrder(o))
        .filter(Boolean);
    } else if (json.data?.orders) {
      imported = extractSwiggyOrdersPayload(json).orders;
    } else if (json.sections || json.entities || json.results) {
      imported = extractZomatoOrdersPayload(json).orders;
    } else if (Array.isArray(json)) {
      imported = json
        .map((o) => sanitizeImportedOrder(o))
        .filter(Boolean);
    }

    if (imported.length === 0) {
      showToolsFeedback('No recognizable Swiggy or Zomato orders found in JSON file.', true);
      return;
    }

    const merged = await mergeOrders(imported);
    await loadStateAndRender();
    showToolsFeedback(`Imported ${imported.length} orders (${merged.added} new, ${merged.updated} updated).`);
  } catch (err) {
    showToolsFeedback(`Failed to import JSON: ${err.message}`, true);
  } finally {
    e.target.value = '';
  }
});

document.getElementById('btn-sidebar-sync').addEventListener('click', () => triggerSync('both'));
document.getElementById('btn-hero-sync').addEventListener('click', () => triggerSync('both'));
document.getElementById('btn-sync-swiggy-dash').addEventListener('click', () => triggerSync('swiggy'));
document.getElementById('btn-sync-zomato-dash').addEventListener('click', () => triggerSync('zomato'));
document.getElementById('btn-hero-goto-sync').addEventListener('click', () => switchTab('sync'));

async function handleLoadDemo() {
  await sendBgMessage({ type: 'LOAD_DEMO_DATA' });
  await loadStateAndRender();
  showToolsFeedback('Loaded sample Swiggy & Zomato demo dataset.');
}

document.getElementById('btn-hero-demo').addEventListener('click', handleLoadDemo);
document.getElementById('btn-load-demo').addEventListener('click', handleLoadDemo);

document.getElementById('btn-clear-data').addEventListener('click', async () => {
  if (!confirm('Clear all locally stored Swiggy & Zomato orders?')) return;
  await clearOrders();
  await sendBgMessage({ type: 'CLEAR_DATA' });
  await loadStateAndRender();
  showToolsFeedback('All stored orders cleared.');
});

document.getElementById('modal-close').addEventListener('click', () => {
  document.getElementById('detail-modal').classList.add('hidden');
});
document.getElementById('detail-modal').addEventListener('click', (e) => {
  if (e.target.id === 'detail-modal') {
    document.getElementById('detail-modal').classList.add('hidden');
  }
});

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'SYNC_PROGRESS') {
      const p = msg.payload;
      const strip = document.getElementById('sync-status-strip');
      strip.classList.toggle('hidden', !p.active);
      if (p.message) document.getElementById('sync-strip-text').textContent = p.message;
    }
  });
}

(async function init() {
  const prog = await getSyncProgress();
  if (prog?.active) {
    document.getElementById('sync-status-strip').classList.remove('hidden');
    document.getElementById('sync-strip-text').textContent = prog.message;
  }
  await loadStateAndRender();
})();
