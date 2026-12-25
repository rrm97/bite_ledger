/**
 * Normalized order models and defensive parsers for Swiggy & Zomato payloads.
 */

export function parseMoney(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value * 100) / 100;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[₹,\s]/g, '').replace(/^(rs\.?|inr)/i, '');
    const match = cleaned.match(/-?\d+(\.\d+)?/);
    if (match) {
      const num = parseFloat(match[0]);
      return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
    }
  }
  return 0;
}

export function stripZomatoMarkup(text) {
  if (!text || typeof text !== 'string') return '';
  // Zomato snippets use tags like <medium-400|{grey-900|Leon's Burgers}>
  return text
    .replace(/<[^|>]+\|\{[^|}]+\|([^}]+)\}>/g, '$1')
    .replace(/<[^|>]+\|([^>]+)>/g, '$1')
    .replace(/\{[^|}]+\|([^}]+)\}/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export function parseTimestamp(value) {
  if (value === null || value === undefined || value === '') return 0;

  if (typeof value === 'number' && Number.isFinite(value)) {
    // Heuristic: < 1e12 is seconds, >= 1e12 is milliseconds
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }

  if (typeof value === 'object' && value.seconds) {
    return Math.round(Number(value.seconds) * 1000);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{10,13}$/.test(trimmed)) {
      const n = Number(trimmed);
      return trimmed.length <= 10 ? n * 1000 : n;
    }
    // Normalize formats like "April 28, 2024 at 01:51 PM" or "28 Apr 2024, 1:51 PM"
    const normalized = trimmed
      .replace(/\bat\b/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed)) return parsed;

    // Handle "YYYY-MM-DD HH:mm:ss" as local time
    const sqlMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (sqlMatch) {
      const d = new Date(
        Number(sqlMatch[1]),
        Number(sqlMatch[2]) - 1,
        Number(sqlMatch[3]),
        Number(sqlMatch[4]),
        Number(sqlMatch[5]),
        Number(sqlMatch[6] || 0)
      );
      if (Number.isFinite(d.getTime())) return d.getTime();
    }
  }
  return 0;
}

export function toLocalMonthKey(epochMs) {
  if (!epochMs || !Number.isFinite(epochMs)) return 'unknown';
  const d = new Date(epochMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function normalizeStatus(rawStatus) {
  const s = String(rawStatus || '').toLowerCase();
  if (!s) return 'delivered';
  if (s.includes('cancel') || s.includes('reject') || s.includes('fail')) return 'cancelled';
  if (s.includes('refund')) return 'refunded';
  if (s.includes('deliver') || s.includes('complet') || s.includes('paid') || s.includes('success')) {
    return 'delivered';
  }
  return 'other';
}

/**
 * Parses Zomato-style dish summary strings like:
 * "2 x Chicken Biryani, 1 x Butter Naan"
 * "Chicken Biryani (2), Garlic Naan (1)"
 * "1x Masala Dosa, Filter Coffee"
 */
export function parseDishString(dishString, orderTotal = 0) {
  if (!dishString || typeof dishString !== 'string') return [];

  const clean = stripZomatoMarkup(dishString).trim();
  if (!clean) return [];

  // Split by comma not inside parentheses/brackets
  const parts = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '(' || ch === '[') depth++;
    else if ((ch === ')' || ch === ']') && depth > 0) depth--;
    if (ch === ',' && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());

  const parsedItems = parts
    .map((part) => {
      let quantity = 1;
      let name = part.trim();

      // Pattern 1: "2 x Dish Name" or "2x Dish Name"
      const prefixMatch = name.match(/^(\d+)\s*[x×]\s+(.+)$/i);
      if (prefixMatch) {
        quantity = Math.max(1, parseInt(prefixMatch[1], 10));
        name = prefixMatch[2].trim();
      } else {
        // Pattern 2: "Dish Name x 2" or "Dish Name (2)" at end (only small integer counts)
        const suffixX = name.match(/^(.+?)\s*[x×]\s*(\d+)$/i);
        const suffixParen = name.match(/^(.+?)\s*\((\d{1,2})\)$/);
        if (suffixX) {
          name = suffixX[1].trim();
          quantity = Math.max(1, parseInt(suffixX[2], 10));
        } else if (suffixParen) {
          name = suffixParen[1].trim();
          quantity = Math.max(1, parseInt(suffixParen[2], 10));
        }
      }

      return {
        name,
        quantity,
        totalPrice: 0,
        unitPrice: 0,
        isPriceEstimated: true,
        isVeg: null
      };
    })
    .filter((item) => item.name.length > 0);

  if (parsedItems.length === 0) return [];

  const totalUnits = parsedItems.reduce((sum, item) => sum + item.quantity, 0);
  if (orderTotal > 0 && totalUnits > 0) {
    const perUnit = orderTotal / totalUnits;
    let allocated = 0;
    parsedItems.forEach((item, idx) => {
      if (idx === parsedItems.length - 1) {
        item.totalPrice = Math.max(0, Math.round((orderTotal - allocated) * 100) / 100);
      } else {
        item.totalPrice = Math.round(perUnit * item.quantity * 100) / 100;
        allocated += item.totalPrice;
      }
      item.unitPrice = Math.round((item.totalPrice / item.quantity) * 100) / 100;
    });
  }

  return parsedItems;
}

export function normalizeSwiggyOrder(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const id = String(raw.order_id || raw.orderId || raw.id || '');
  if (!id) return null;

  const orderTime =
    parseTimestamp(raw.ordered_time_in_seconds) ||
    parseTimestamp(raw.order_time) ||
    parseTimestamp(raw.created_at) ||
    parseTimestamp(raw.order_date) ||
    0;

  const totalAmount =
    parseMoney(raw.order_total) ||
    parseMoney(raw.net_total) ||
    parseMoney(raw.order_total_with_tip) ||
    parseMoney(raw.total_amount) ||
    0;

  const rawStatus =
    raw.order_status ||
    raw.delivery_status ||
    raw.order_delivery_status ||
    raw.status ||
    'Delivered';

  const rawItems = Array.isArray(raw.order_items)
    ? raw.order_items
    : Array.isArray(raw.items)
      ? raw.items
      : [];

  let items = rawItems
    .map((item) => {
      const name = String(item.name || item.item_name || item.title || '').trim();
      if (!name) return null;
      const quantity = Math.max(1, parseInt(item.quantity || item.qty || 1, 10) || 1);
      // Swiggy often provides item.total, final_price (sometimes in paise or rupees), or base_price
      let totalPrice = parseMoney(item.total);
      if (!totalPrice && item.final_price !== undefined) {
        const fp = parseMoney(item.final_price);
        // Swiggy final_price in some endpoints is in paise if > orderTotal * 10
        totalPrice = totalAmount > 0 && fp > totalAmount * 5 ? fp / 100 : fp;
      }
      if (!totalPrice && item.base_price !== undefined) {
        const bp = parseMoney(item.base_price);
        totalPrice = (totalAmount > 0 && bp > totalAmount * 5 ? bp / 100 : bp) * quantity;
      }
      const isVeg =
        item.is_veg === 1 || item.is_veg === '1' || item.is_veg === true
          ? true
          : item.is_veg === 0 || item.is_veg === '0' || item.is_veg === false
            ? false
            : null;

      return {
        name,
        quantity,
        totalPrice: Math.round(totalPrice * 100) / 100,
        unitPrice: Math.round((totalPrice / quantity) * 100) / 100,
        isPriceEstimated: totalPrice === 0 && totalAmount > 0,
        isVeg
      };
    })
    .filter(Boolean);

  // If Swiggy returned items without per-item prices, estimate proportionally
  const knownItemSum = items.reduce((s, it) => s + it.totalPrice, 0);
  if (items.length > 0 && knownItemSum === 0 && totalAmount > 0) {
    const totalQty = items.reduce((s, it) => s + it.quantity, 0);
    items = items.map((it) => {
      const est = Math.round((totalAmount * (it.quantity / totalQty)) * 100) / 100;
      return {
        ...it,
        totalPrice: est,
        unitPrice: Math.round((est / it.quantity) * 100) / 100,
        isPriceEstimated: true
      };
    });
  }

  const itemSubtotal = Math.round(items.reduce((s, it) => s + it.totalPrice, 0) * 100) / 100;
  const discountAmount = parseMoney(raw.coupon_discount || raw.order_discount || 0);
  const chargesTotal = Math.round((totalAmount - itemSubtotal) * 100) / 100;

  return {
    uid: `swiggy:${id}`,
    id,
    platform: 'swiggy',
    restaurantId: String(raw.restaurant_id || raw.restaurantId || ''),
    restaurantName: String(raw.restaurant_name || raw.restaurantName || 'Unknown Restaurant').trim(),
    restaurantArea: String(
      raw.restaurant_locality || raw.restaurant_area_name || raw.restaurant_city_name || ''
    ).trim(),
    orderTime,
    orderDateISO: orderTime ? new Date(orderTime).toISOString() : '',
    monthKey: toLocalMonthKey(orderTime),
    totalAmount,
    itemSubtotal,
    chargesTotal,
    discountAmount,
    status: normalizeStatus(rawStatus),
    rawStatus: String(rawStatus),
    items
  };
}

export function normalizeZomatoOrder(raw) {
  if (!raw || typeof raw !== 'object') return null;

  // Case 1: Zomato gateway snippet format (`order_history_snippet_type_2`)
  if (raw.order_history_snippet_type_2 || (raw.layout_config && raw.layout_config.snippet_type === 'order_history_snippet_type_2')) {
    const s = raw.order_history_snippet_type_2 || raw;
    let id = '';
    const deepUrl = (s.click_action && s.click_action.deeplink && s.click_action.deeplink.url) || '';
    const deepMatch = deepUrl.match(/(\d{6,})/);
    if (deepMatch) id = deepMatch[1];

    if (!id && Array.isArray(s.tracking_data)) {
      for (const td of s.tracking_data) {
        if (typeof td.payload === 'string') {
          try {
            const p = JSON.parse(td.payload);
            if (p.var1) {
              id = String(p.var1);
              break;
            }
          } catch (_) {
            // ignore malformed tracking JSON
          }
        }
      }
    }
    if (!id) return null;

    const restaurantName = stripZomatoMarkup((s.top_container && s.top_container.title && s.top_container.title.text) || 'Unknown Restaurant');
    const restaurantArea = stripZomatoMarkup((s.top_container && s.top_container.subtitle1 && s.top_container.subtitle1.text) || '');
    const rawStatus = stripZomatoMarkup((s.top_container && s.top_container.tag && s.top_container.tag.title && s.top_container.tag.title.text) || 'Delivered');

    // Bottom/middle containers may carry cost, date, and dish lines
    const costText =
      stripZomatoMarkup((s.bottom_container && s.bottom_container.right_title && s.bottom_container.right_title.text) || '') ||
      stripZomatoMarkup((s.bottom_container && s.bottom_container.title && s.bottom_container.title.text) || '') ||
      stripZomatoMarkup((s.middle_container && s.middle_container.right_title && s.middle_container.right_title.text) || '');
    const totalAmount = parseMoney(costText);

    const dateText =
      stripZomatoMarkup((s.bottom_container && s.bottom_container.subtitle && s.bottom_container.subtitle.text) || '') ||
      stripZomatoMarkup((s.bottom_container && s.bottom_container.left_title && s.bottom_container.left_title.text) || '') ||
      stripZomatoMarkup((s.top_container && s.top_container.subtitle2 && s.top_container.subtitle2.text) || '');
    const orderTime = parseTimestamp(dateText);

    const dishText =
      stripZomatoMarkup((s.middle_container && s.middle_container.title && s.middle_container.title.text) || '') ||
      stripZomatoMarkup((s.middle_container && s.middle_container.subtitle && s.middle_container.subtitle.text) || '');
    const items = parseDishString(dishText, totalAmount);

    return {
      uid: `zomato:${id}`,
      id,
      platform: 'zomato',
      restaurantId: '',
      restaurantName: restaurantName || 'Unknown Restaurant',
      restaurantArea,
      orderTime,
      orderDateISO: orderTime ? new Date(orderTime).toISOString() : '',
      monthKey: toLocalMonthKey(orderTime),
      totalAmount,
      itemSubtotal: totalAmount,
      chargesTotal: 0,
      discountAmount: 0,
      status: normalizeStatus(rawStatus),
      rawStatus: rawStatus || 'Delivered',
      items
    };
  }

  // Case 2: Zomato webroutes ORDER_HISTORY entity or generic order object
  const id = String(
    raw.orderId || raw.order_id || raw.id || raw.tabId || ''
  );
  if (!id) return null;

  const resInfo = raw.resInfo || raw.restaurant || {};
  const restaurantName = stripZomatoMarkup(
    resInfo.name || raw.restaurantName || raw.restaurant_name || raw.resName || 'Unknown Restaurant'
  );
  const restaurantId = String(resInfo.id || resInfo.resId || raw.restaurantId || raw.res_id || '');
  const restaurantArea = stripZomatoMarkup(
    (resInfo.locality && resInfo.locality.name) || resInfo.locality || raw.locality || raw.restaurantArea || ''
  );

  const totalAmount =
    parseMoney(raw.totalCost) ||
    parseMoney(raw.total_cost) ||
    parseMoney(raw.totalAmount) ||
    parseMoney(raw.total_amount) ||
    parseMoney(raw.orderTotal) ||
    parseMoney(raw.amount) ||
    parseMoney(raw.paymentDetails && raw.paymentDetails.amount) ||
    0;

  const orderTime =
    parseTimestamp(raw.orderDate) ||
    parseTimestamp(raw.order_date) ||
    parseTimestamp(raw.createdAt) ||
    parseTimestamp(raw.created_at) ||
    parseTimestamp(raw.timestamp) ||
    parseTimestamp(raw.dateString) ||
    0;

  const rawStatus =
    (raw.deliveryDetails && raw.deliveryDetails.deliveryLabel) ||
    raw.statusText ||
    raw.status ||
    raw.orderStatus ||
    raw.paymentStatus ||
    'Delivered';

  let items = [];
  if (Array.isArray(raw.items) && raw.items.length > 0) {
    items = raw.items
      .map((it) => {
        const name = stripZomatoMarkup(it.name || it.itemName || it.title || '');
        if (!name) return null;
        const quantity = Math.max(1, parseInt(it.quantity || it.qty || 1, 10) || 1);
        const rawPrice = it.totalPrice !== undefined ? it.totalPrice : (it.total !== undefined ? it.total : (it.price !== undefined ? it.price : 0));
        const totalPrice = parseMoney(rawPrice);
        return {
          name,
          quantity,
          totalPrice,
          unitPrice: totalPrice ? Math.round((totalPrice / quantity) * 100) / 100 : 0,
          isPriceEstimated: totalPrice === 0 && totalAmount > 0,
          isVeg: typeof it.isVeg === 'boolean' ? it.isVeg : null
        };
      })
      .filter(Boolean);
  } else if (typeof raw.dishString === 'string' && raw.dishString.trim()) {
    items = parseDishString(raw.dishString, totalAmount);
  } else if (typeof raw.dishes === 'string' && raw.dishes.trim()) {
    items = parseDishString(raw.dishes, totalAmount);
  } else if (Array.isArray(raw.orderItems) && raw.orderItems.length > 0) {
    items = raw.orderItems
      .map((it) => ({
        name: stripZomatoMarkup(it.name || it.dishName || ''),
        quantity: Math.max(1, parseInt(it.quantity || 1, 10) || 1),
        totalPrice: parseMoney(it.totalPrice || it.price || 0),
        unitPrice: parseMoney(it.unitPrice || it.price || 0),
        isPriceEstimated: !it.totalPrice && !it.price,
        isVeg: null
      }))
      .filter((it) => it.name);
  }

  const itemSum = items.reduce((s, it) => s + it.totalPrice, 0);
  if (items.length > 0 && itemSum === 0 && totalAmount > 0) {
    const totalQty = items.reduce((s, it) => s + it.quantity, 0);
    items = items.map((it) => {
      const est = Math.round((totalAmount * (it.quantity / totalQty)) * 100) / 100;
      return {
        ...it,
        totalPrice: est,
        unitPrice: Math.round((est / it.quantity) * 100) / 100,
        isPriceEstimated: true
      };
    });
  }

  const itemSubtotal = Math.round(items.reduce((s, it) => s + it.totalPrice, 0) * 100) / 100;

  return {
    uid: `zomato:${id}`,
    id,
    platform: 'zomato',
    restaurantId,
    restaurantName: restaurantName || 'Unknown Restaurant',
    restaurantArea,
    orderTime,
    orderDateISO: orderTime ? new Date(orderTime).toISOString() : '',
    monthKey: toLocalMonthKey(orderTime),
    totalAmount,
    itemSubtotal,
    chargesTotal: Math.round((totalAmount - itemSubtotal) * 100) / 100,
    discountAmount: parseMoney(raw.discount || 0),
    status: normalizeStatus(rawStatus),
    rawStatus: String(rawStatus),
    items
  };
}
