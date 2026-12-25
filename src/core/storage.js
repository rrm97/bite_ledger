/**
 * Chrome storage persistence layer for BiteLedger.
 * Falls back to in-memory storage when chrome.storage is unavailable (e.g., Node tests).
 */

const STORAGE_KEYS = {
  ORDERS: 'biteledger_orders_v1',
  META: 'biteledger_meta_v1',
  SYNC_PROGRESS: 'biteledger_sync_progress_v1',
  SETTINGS: 'biteledger_settings_v1'
};

const memoryFallback = new Map();

function hasChromeStorage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
}

export async function storageGet(key, defaultValue = null) {
  if (!hasChromeStorage()) {
    return memoryFallback.has(key) ? memoryFallback.get(key) : defaultValue;
  }
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (result) => {
      if (chrome.runtime && chrome.runtime.lastError) {
        resolve(defaultValue);
        return;
      }
      resolve(result[key] !== undefined ? result[key] : defaultValue);
    });
  });
}

export async function storageSet(key, value) {
  if (!hasChromeStorage()) {
    memoryFallback.set(key, value);
    return;
  }
  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ [key]: value }, () => {
      if (chrome.runtime && chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

export async function getAllOrders() {
  const orders = await storageGet(STORAGE_KEYS.ORDERS, []);
  return Array.isArray(orders) ? orders : [];
}

/**
 * Merges incoming normalized orders with existing stored orders by `uid`.
 * Preserves existing richer fields if incoming fields are missing, and sorts newest first.
 */
export async function mergeOrders(incomingOrders) {
  const existing = await getAllOrders();
  const byUid = new Map();

  for (const order of existing) {
    if (order && order.uid) {
      byUid.set(order.uid, order);
    }
  }

  let added = 0;
  let updated = 0;

  for (const order of incomingOrders) {
    if (!order || !order.uid) continue;
    const prev = byUid.get(order.uid);
    if (!prev) {
      byUid.set(order.uid, order);
      added++;
    } else {
      const merged = {
        ...prev,
        ...order,
        items: order.items && order.items.length > 0 ? order.items : prev.items,
        restaurantArea: order.restaurantArea || prev.restaurantArea,
        orderTime: order.orderTime || prev.orderTime
      };
      byUid.set(order.uid, merged);
      updated++;
    }
  }

  const all = Array.from(byUid.values()).sort((a, b) => (b.orderTime || 0) - (a.orderTime || 0));
  await storageSet(STORAGE_KEYS.ORDERS, all);
  return { total: all.length, added, updated, orders: all };
}

export async function replaceAllOrders(orders) {
  const sorted = [...orders].sort((a, b) => (b.orderTime || 0) - (a.orderTime || 0));
  await storageSet(STORAGE_KEYS.ORDERS, sorted);
  return sorted;
}

export async function clearOrders(platform = null) {
  if (!platform) {
    await storageSet(STORAGE_KEYS.ORDERS, []);
    await updateMeta({
      swiggy: { lastSyncedAt: null, lastError: null, count: 0 },
      zomato: { lastSyncedAt: null, lastError: null, count: 0 }
    });
    return [];
  }
  const existing = await getAllOrders();
  const remaining = existing.filter((o) => o.platform !== platform);
  await storageSet(STORAGE_KEYS.ORDERS, remaining);
  const meta = await getMeta();
  meta[platform] = { lastSyncedAt: null, lastError: null, count: 0 };
  await storageSet(STORAGE_KEYS.META, meta);
  return remaining;
}

export async function getMeta() {
  const defaultMeta = {
    swiggy: { lastSyncedAt: null, lastError: null, count: 0 },
    zomato: { lastSyncedAt: null, lastError: null, count: 0 },
    isDemoData: false
  };
  const meta = await storageGet(STORAGE_KEYS.META, defaultMeta);
  return { ...defaultMeta, ...meta };
}

export async function updateMeta(patch) {
  const current = await getMeta();
  const next = {
    ...current,
    ...patch,
    swiggy: { ...current.swiggy, ...(patch.swiggy || {}) },
    zomato: { ...current.zomato, ...(patch.zomato || {}) }
  };
  await storageSet(STORAGE_KEYS.META, next);
  return next;
}

export async function getSyncProgress() {
  return storageGet(STORAGE_KEYS.SYNC_PROGRESS, {
    active: false,
    platform: null,
    fetched: 0,
    page: 0,
    message: ''
  });
}

export async function setSyncProgress(progress) {
  return storageSet(STORAGE_KEYS.SYNC_PROGRESS, progress);
}

export async function getSettings() {
  const defaults = {
    fuzzySensitivity: 'balanced', // 'strict' | 'balanced' | 'broad'
    excludeCancelled: true,
    customAliases: {} // e.g., { "normalized_name": "Custom Group Name" }
  };
  const saved = await storageGet(STORAGE_KEYS.SETTINGS, defaults);
  return { ...defaults, ...saved };
}

export async function updateSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await storageSet(STORAGE_KEYS.SETTINGS, next);
  return next;
}
