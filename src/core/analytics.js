import { clusterFoodItems } from './fuzzy.js';

/**
 * Filters raw orders based on dashboard filter controls.
 */
export function filterOrders(orders, filters = {}) {
  const {
    platform = 'all', // 'all' | 'swiggy' | 'zomato'
    excludeCancelled = true,
    dateRange = 'all', // 'all' | '30d' | '90d' | '180d' | 'year' | 'custom'
    startDate = '',
    endDate = '',
    nowMs = Date.now()
  } = filters;

  let minTime = 0;
  let maxTime = Infinity;

  if (dateRange === '30d') minTime = nowMs - 30 * 86400000;
  else if (dateRange === '90d') minTime = nowMs - 90 * 86400000;
  else if (dateRange === '180d') minTime = nowMs - 180 * 86400000;
  else if (dateRange === 'year') {
    const yr = new Date(nowMs).getFullYear();
    minTime = new Date(yr, 0, 1).getTime();
  } else if (dateRange === 'custom') {
    if (startDate) {
      const s = Date.parse(startDate);
      if (Number.isFinite(s)) minTime = s;
    }
    if (endDate) {
      const e = Date.parse(endDate);
      if (Number.isFinite(e)) maxTime = e + 86400000 - 1;
    }
  }

  return orders.filter((order) => {
    if (!order) return false;
    if (platform !== 'all' && order.platform !== platform) return false;
    if (excludeCancelled && (order.status === 'cancelled' || order.status === 'refunded')) {
      return false;
    }
    if (minTime > 0 && (order.orderTime || 0) < minTime) return false;
    if (maxTime < Infinity && (order.orderTime || 0) > maxTime) return false;
    return true;
  });
}

export function formatMonthLabel(monthKey) {
  if (!monthKey || monthKey === 'unknown') return 'Unknown Date';
  const [y, m] = monthKey.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (!Number.isFinite(d.getTime())) return monthKey;
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

/**
 * Computes complete spending analytics across restaurants, months, platforms,
 * day-of-week, and fuzzy-grouped food items.
 */
export function computeAnalytics(filteredOrders, options = {}) {
  const { sensitivity = 'balanced', customAliases = {} } = options;

  let totalSpent = 0;
  let swiggySpent = 0;
  let zomatoSpent = 0;
  let swiggyCount = 0;
  let zomatoCount = 0;

  const restaurantMap = new Map();
  const monthMap = new Map();
  const exactItemMap = new Map();
  const weekdayTotals = Array.from({ length: 7 }, (_, i) => ({
    dayIndex: i,
    label: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i],
    spent: 0,
    count: 0
  }));

  for (const order of filteredOrders) {
    const amount = Number(order.totalAmount) || 0;
    totalSpent += amount;

    if (order.platform === 'swiggy') {
      swiggySpent += amount;
      swiggyCount++;
    } else if (order.platform === 'zomato') {
      zomatoSpent += amount;
      zomatoCount++;
    }

    // Weekday breakdown
    if (order.orderTime) {
      const dow = new Date(order.orderTime).getDay();
      weekdayTotals[dow].spent += amount;
      weekdayTotals[dow].count += 1;
    }

    // Restaurant aggregation (group by normalized restaurant name so multi-platform restaurants combine)
    const resKey = (order.restaurantName || 'Unknown Restaurant').trim().toLowerCase();
    let res = restaurantMap.get(resKey);
    if (!res) {
      res = {
        key: resKey,
        name: order.restaurantName || 'Unknown Restaurant',
        area: order.restaurantArea || '',
        totalSpent: 0,
        orderCount: 0,
        swiggySpent: 0,
        zomatoSpent: 0,
        platforms: new Set(),
        lastOrderTime: 0,
        itemsCount: new Map()
      };
      restaurantMap.set(resKey, res);
    }
    res.totalSpent += amount;
    res.orderCount += 1;
    if (order.platform === 'swiggy') res.swiggySpent += amount;
    if (order.platform === 'zomato') res.zomatoSpent += amount;
    res.platforms.add(order.platform);
    if (!res.area && order.restaurantArea) res.area = order.restaurantArea;
    if ((order.orderTime || 0) > res.lastOrderTime) res.lastOrderTime = order.orderTime;

    // Month aggregation
    const mKey = order.monthKey || 'unknown';
    let monthEntry = monthMap.get(mKey);
    if (!monthEntry) {
      monthEntry = {
        monthKey: mKey,
        label: formatMonthLabel(mKey),
        totalSpent: 0,
        swiggySpent: 0,
        zomatoSpent: 0,
        orderCount: 0,
        swiggyCount: 0,
        zomatoCount: 0,
        restaurantSpend: new Map(),
        itemSpend: new Map()
      };
      monthMap.set(mKey, monthEntry);
    }
    monthEntry.totalSpent += amount;
    monthEntry.orderCount += 1;
    if (order.platform === 'swiggy') {
      monthEntry.swiggySpent += amount;
      monthEntry.swiggyCount += 1;
    } else {
      monthEntry.zomatoSpent += amount;
      monthEntry.zomatoCount += 1;
    }
    monthEntry.restaurantSpend.set(
      res.name,
      (monthEntry.restaurantSpend.get(res.name) || 0) + amount
    );

    // Food item aggregation
    for (const item of order.items || []) {
      const itemName = (item.name || '').trim();
      if (!itemName) continue;
      const qty = Math.max(1, Number(item.quantity) || 1);
      const itemSpent = Number(item.totalPrice) || 0;

      res.itemsCount.set(itemName, (res.itemsCount.get(itemName) || 0) + qty);
      monthEntry.itemSpend.set(itemName, (monthEntry.itemSpend.get(itemName) || 0) + itemSpent);

      const exactKey = itemName.toLowerCase();
      let exact = exactItemMap.get(exactKey);
      if (!exact) {
        exact = {
          name: itemName,
          totalSpent: 0,
          totalQty: 0,
          orderCount: 0,
          orderUids: new Set(),
          restaurants: new Map(),
          platforms: new Set(),
          hasEstimatedPrice: false
        };
        exactItemMap.set(exactKey, exact);
      }
      exact.totalSpent += itemSpent;
      exact.totalQty += qty;
      exact.orderUids.add(order.uid);
      exact.orderCount = exact.orderUids.size;
      exact.platforms.add(order.platform);
      if (item.isPriceEstimated) exact.hasEstimatedPrice = true;

      const prevResItem = exact.restaurants.get(res.name) || { spent: 0, qty: 0 };
      exact.restaurants.set(res.name, {
        spent: prevResItem.spent + itemSpent,
        qty: prevResItem.qty + qty
      });
    }
  }

  // Finalize restaurants
  const restaurants = Array.from(restaurantMap.values())
    .map((r) => {
      const topDishes = Array.from(r.itemsCount.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name, qty]) => ({ name, qty }));
      return {
        key: r.key,
        name: r.name,
        area: r.area,
        totalSpent: Math.round(r.totalSpent * 100) / 100,
        orderCount: r.orderCount,
        avgOrderValue: r.orderCount > 0 ? Math.round((r.totalSpent / r.orderCount) * 100) / 100 : 0,
        swiggySpent: Math.round(r.swiggySpent * 100) / 100,
        zomatoSpent: Math.round(r.zomatoSpent * 100) / 100,
        platforms: Array.from(r.platforms),
        lastOrderTime: r.lastOrderTime,
        topDishes
      };
    })
    .sort((a, b) => b.totalSpent - a.totalSpent);

  // Finalize months chronologically (oldest -> newest for charts, plus MoM delta)
  const monthsChronological = Array.from(monthMap.values())
    .filter((m) => m.monthKey !== 'unknown')
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((m, idx, arr) => {
      const prev = idx > 0 ? arr[idx - 1] : null;
      const momDeltaPct =
        prev && prev.totalSpent > 0
          ? Math.round(((m.totalSpent - prev.totalSpent) / prev.totalSpent) * 1000) / 10
          : null;

      let topRestaurant = null;
      let topRestSpend = -1;
      for (const [rName, rSpend] of m.restaurantSpend.entries()) {
        if (rSpend > topRestSpend) {
          topRestSpend = rSpend;
          topRestaurant = rName;
        }
      }

      let topItem = null;
      let topItemSpend = -1;
      for (const [iName, iSpend] of m.itemSpend.entries()) {
        if (iSpend > topItemSpend) {
          topItemSpend = iSpend;
          topItem = iName;
        }
      }

      return {
        monthKey: m.monthKey,
        label: m.label,
        totalSpent: Math.round(m.totalSpent * 100) / 100,
        swiggySpent: Math.round(m.swiggySpent * 100) / 100,
        zomatoSpent: Math.round(m.zomatoSpent * 100) / 100,
        orderCount: m.orderCount,
        swiggyCount: m.swiggyCount,
        zomatoCount: m.zomatoCount,
        avgOrderValue: m.orderCount > 0 ? Math.round((m.totalSpent / m.orderCount) * 100) / 100 : 0,
        momDeltaPct,
        topRestaurant,
        topItem
      };
    });

  // Exact items list
  const exactItemsRaw = Array.from(exactItemMap.values());
  const exactItems = exactItemsRaw
    .map((it) => ({
      groupId: `exact:${it.name.toLowerCase()}`,
      groupName: it.name,
      variantCount: 1,
      variants: [
        {
          name: it.name,
          totalSpent: Math.round(it.totalSpent * 100) / 100,
          totalQty: it.totalQty,
          orderCount: it.orderCount,
          platforms: Array.from(it.platforms)
        }
      ],
      totalSpent: Math.round(it.totalSpent * 100) / 100,
      totalQty: it.totalQty,
      orderCount: it.orderCount,
      avgUnitPrice: it.totalQty > 0 ? Math.round((it.totalSpent / it.totalQty) * 100) / 100 : 0,
      platforms: Array.from(it.platforms),
      topRestaurants: Array.from(it.restaurants.entries())
        .map(([name, s]) => ({ name, spent: s.spent, qty: s.qty }))
        .sort((a, b) => b.spent - a.spent),
      hasEstimatedPrice: it.hasEstimatedPrice
    }))
    .sort((a, b) => b.totalSpent - a.totalSpent);

  // Fuzzy grouped food items
  const fuzzyGroupedItems = clusterFoodItems(exactItemsRaw, { sensitivity, customAliases });

  const orderCount = filteredOrders.length;
  const roundedTotal = Math.round(totalSpent * 100) / 100;

  return {
    summary: {
      totalSpent: roundedTotal,
      orderCount,
      avgOrderValue: orderCount > 0 ? Math.round((roundedTotal / orderCount) * 100) / 100 : 0,
      swiggySpent: Math.round(swiggySpent * 100) / 100,
      zomatoSpent: Math.round(zomatoSpent * 100) / 100,
      swiggyCount,
      zomatoCount,
      uniqueRestaurants: restaurants.length,
      uniqueExactItems: exactItems.length,
      fuzzyGroupCount: fuzzyGroupedItems.length,
      topRestaurant: restaurants[0] || null,
      topFoodGroup: fuzzyGroupedItems[0] || null,
      peakMonth: [...monthsChronological].sort((a, b) => b.totalSpent - a.totalSpent)[0] || null
    },
    restaurants,
    monthsChronological,
    monthsNewestFirst: [...monthsChronological].reverse(),
    fuzzyGroupedItems,
    exactItems,
    weekdayTotals: weekdayTotals.map((w) => ({
      ...w,
      spent: Math.round(w.spent * 100) / 100
    }))
  };
}

/**
 * Generates CSV text from normalized orders.
 */
export function ordersToCsv(orders) {
  const escape = (v) => {
    const s = String(v === null || v === undefined ? '' : v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    'Order ID',
    'Platform',
    'Date',
    'Month',
    'Restaurant',
    'Area',
    'Status',
    'Total Amount (INR)',
    'Items'
  ];
  const rows = orders.map((o) => [
    o.id,
    o.platform,
    o.orderTime ? new Date(o.orderTime).toISOString() : '',
    o.monthKey,
    o.restaurantName,
    o.restaurantArea,
    o.rawStatus,
    o.totalAmount,
    (o.items || []).map((i) => `${i.quantity}x ${i.name}`).join('; ')
  ]);
  return [header, ...rows].map((r) => r.map(escape).join(',')).join('\n');
}
