const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/**
 * Lightweight ES-module loader for Node v12 compatibility so we can test
 * the browser MV3 ES modules directly without altering their syntax.
 */
const moduleCache = new Map();

function loadEsm(relPath) {
  const absPath = path.resolve(__dirname, '..', relPath);
  if (moduleCache.has(absPath)) return moduleCache.get(absPath).exports;

  let code = fs.readFileSync(absPath, 'utf8');
  const mod = { exports: {} };
  moduleCache.set(absPath, mod);

  // Transform relative ES imports
  code = code.replace(
    /import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"];?/g,
    (_, specs, specPath) => {
      const targetRel = path.relative(
        path.resolve(__dirname, '..'),
        path.resolve(path.dirname(absPath), specPath)
      );
      const cleaned = specs
        .split(',')
        .map((s) => s.trim().replace(/\s+as\s+/g, ': '))
        .join(', ');
      return `const { ${cleaned} } = __load(${JSON.stringify(targetRel)});`;
    }
  );

  // Transform export function / export async function / export const
  const exportedNames = [];
  code = code.replace(/export\s+async\s+function\s+([A-Za-z0-9_]+)/g, (_, name) => {
    exportedNames.push(name);
    return `async function ${name}`;
  });
  code = code.replace(/export\s+function\s+([A-Za-z0-9_]+)/g, (_, name) => {
    exportedNames.push(name);
    return `function ${name}`;
  });
  code = code.replace(/export\s+const\s+([A-Za-z0-9_]+)/g, (_, name) => {
    exportedNames.push(name);
    return `const ${name}`;
  });

  code += `\nmodule.exports = { ${exportedNames.join(', ')} };`;

  const fn = new vm.Script(`(function(module, exports, __load) {\n${code}\n})`, {
    filename: absPath
  }).runInThisContext();

  fn(mod, mod.exports, loadEsm);
  return mod.exports;
}

const models = loadEsm('src/core/models.js');
const fuzzy = loadEsm('src/core/fuzzy.js');
const analytics = loadEsm('src/core/analytics.js');
const sampleData = loadEsm('src/core/sample-data.js');
const swiggyApi = loadEsm('src/api/swiggy.js');
const zomatoApi = loadEsm('src/api/zomato.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

// 1. Model & Money & DishString tests
test('parseMoney handles currency symbols, commas, and numbers', () => {
  assert.strictEqual(models.parseMoney('₹1,245.50'), 1245.5);
  assert.strictEqual(models.parseMoney('Rs. 450'), 450);
  assert.strictEqual(models.parseMoney(320.126), 320.13);
});

test('parseDishString parses quantities and distributes orderTotal', () => {
  const items = models.parseDishString('2 x Chicken Biryani, 1 x Butter Naan', 600);
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].name, 'Chicken Biryani');
  assert.strictEqual(items[0].quantity, 2);
  assert.strictEqual(items[1].name, 'Butter Naan');
  assert.strictEqual(items[1].quantity, 1);
  assert.strictEqual(items[0].totalPrice + items[1].totalPrice, 600);
  assert.strictEqual(items[0].isPriceEstimated, true);
});

// 2. Swiggy & Zomato payload extraction tests
test('extractSwiggyOrdersPayload normalizes Swiggy orders and cursor', () => {
  const payload = {
    statusCode: 0,
    data: {
      orders: [
        {
          order_id: '11223344',
          restaurant_name: 'Meghana Foods',
          restaurant_locality: 'Koramangala',
          order_total: 520,
          ordered_time_in_seconds: 1714292519,
          order_status: 'Delivered',
          order_items: [
            { name: 'Boneless Chicken Biryani', quantity: 1, total: 380, is_veg: 0 },
            { name: 'Coke (250ml)', quantity: 2, total: 140, is_veg: 1 }
          ]
        }
      ],
      last_order_id: '11223344'
    }
  };
  const res = swiggyApi.extractSwiggyOrdersPayload(payload);
  assert.strictEqual(res.isAuthError, false);
  assert.strictEqual(res.orders.length, 1);
  assert.strictEqual(res.orders[0].uid, 'swiggy:11223344');
  assert.strictEqual(res.orders[0].totalAmount, 520);
  assert.strictEqual(res.orders[0].items.length, 2);
  assert.strictEqual(res.lastOrderId, '11223344');
});

test('extractZomatoOrdersPayload handles webroutes ORDER_HISTORY and gateway snippet formats', () => {
  const webroutesPayload = {
    sections: {
      SECTION_USER_ORDER_HISTORY: {
        hasMore: true,
        entities: [{ entity_ids: ['556677'] }]
      }
    },
    entities: {
      ORDER_HISTORY: {
        '556677': {
          orderId: '556677',
          resInfo: { name: 'Truffles', locality: { name: 'Indiranagar' } },
          totalCost: '₹495.00',
          dishString: '1 x All American Chicken Burger, 1 x Cold Coffee',
          orderDate: 'April 28, 2024 at 01:51 PM',
          deliveryDetails: { deliveryLabel: 'Delivered' }
        }
      }
    }
  };
  const res1 = zomatoApi.extractZomatoOrdersPayload(webroutesPayload);
  assert.strictEqual(res1.hasMore, true);
  assert.strictEqual(res1.orders.length, 1);
  assert.strictEqual(res1.orders[0].uid, 'zomato:556677');
  assert.strictEqual(res1.orders[0].restaurantName, 'Truffles');
  assert.strictEqual(res1.orders[0].totalAmount, 495);
  assert.strictEqual(res1.orders[0].items.length, 2);

  const snippetPayload = {
    has_more: false,
    results: [
      {
        layout_config: { snippet_type: 'order_history_snippet_type_2' },
        order_history_snippet_type_2: {
          click_action: { deeplink: { url: 'zomato://delivery/99887766' } },
          top_container: {
            title: { text: "<medium-400|{grey-900|Leon's Burgers & Wings}>" },
            subtitle1: { text: '<medium-100|{grey-600|Whitefield, Bangalore}>' },
            tag: { title: { text: 'Delivered' } }
          },
          middle_container: {
            title: { text: '1 x Crispy Chicken Burger' }
          },
          bottom_container: {
            right_title: { text: '₹320' },
            subtitle: { text: '12 May 2024, 8:15 PM' }
          }
        }
      }
    ]
  };
  const res2 = zomatoApi.extractZomatoOrdersPayload(snippetPayload);
  assert.strictEqual(res2.hasMore, false);
  assert.strictEqual(res2.orders.length, 1);
  assert.strictEqual(res2.orders[0].restaurantName, "Leon's Burgers & Wings");
  assert.strictEqual(res2.orders[0].totalAmount, 320);
  assert.strictEqual(res2.orders[0].items[0].name, 'Crispy Chicken Burger');

  const loggedOutPayload = { status: 'error', isLoggedIn: false, message: 'Please login to continue' };
  const res3 = zomatoApi.extractZomatoOrdersPayload(loggedOutPayload);
  assert.strictEqual(res3.isAuthError, true);
  assert.strictEqual(typeof swiggyApi.verifySwiggySession, 'function');
  assert.strictEqual(typeof zomatoApi.verifyZomatoSession, 'function');
});

// 3. Fuzzy item grouping & conflict guard tests
test('clusterFoodItems groups biryani variants while keeping Paneer Tikka separate from Chicken Tikka', () => {
  const exactItems = [
    { name: 'Chicken Dum Biryani [Boneless]', totalSpent: 410, totalQty: 1, orderCount: 1, orderUids: new Set(['1']), restaurants: new Map([['Meghana', { spent: 410, qty: 1 }]]), platforms: new Set(['zomato']), hasEstimatedPrice: true },
    { name: 'Hyderabadi Chicken Biriyani', totalSpent: 360, totalQty: 1, orderCount: 1, orderUids: new Set(['2']), restaurants: new Map([['Nandhana', { spent: 360, qty: 1 }]]), platforms: new Set(['swiggy']), hasEstimatedPrice: false },
    { name: 'Chicken Biryani (Full)', totalSpent: 320, totalQty: 1, orderCount: 1, orderUids: new Set(['3']), restaurants: new Map([['Empire', { spent: 320, qty: 1 }]]), platforms: new Set(['zomato']), hasEstimatedPrice: true },
    { name: 'Chicken Tikka', totalSpent: 280, totalQty: 1, orderCount: 1, orderUids: new Set(['4']), restaurants: new Map([['Empire', { spent: 280, qty: 1 }]]), platforms: new Set(['swiggy']), hasEstimatedPrice: false },
    { name: 'Paneer Tikka', totalSpent: 250, totalQty: 1, orderCount: 1, orderUids: new Set(['5']), restaurants: new Map([['Empire', { spent: 250, qty: 1 }]]), platforms: new Set(['swiggy']), hasEstimatedPrice: false }
  ];

  const groups = fuzzy.clusterFoodItems(exactItems, { sensitivity: 'balanced' });
  const biryaniGroup = groups.find((g) => g.groupName.toLowerCase().includes('biryani'));
  assert(biryaniGroup, 'Expected a grouped biryani cluster');
  assert.strictEqual(biryaniGroup.variantCount, 3);
  assert.strictEqual(biryaniGroup.totalSpent, 1090);

  const chickenTikka = groups.find((g) => g.groupName.toLowerCase().includes('chicken tikka'));
  const paneerTikka = groups.find((g) => g.groupName.toLowerCase().includes('paneer tikka'));
  assert(chickenTikka && paneerTikka, 'Chicken Tikka and Paneer Tikka must remain separate groups');
  assert.notStrictEqual(chickenTikka.groupId, paneerTikka.groupId);
});

test('fuzzySearchScore matches typos and abbreviations', () => {
  assert.strictEqual(fuzzy.fuzzySearchScore('biriyani', 'Chicken Dum Biryani').matched, true);
  assert.strictEqual(fuzzy.fuzzySearchScore('chkn brgr', 'Crispy Chicken Burger').matched, true);
  assert.strictEqual(fuzzy.fuzzySearchScore('panner', 'Paneer Butter Masala').matched, true);
  assert.strictEqual(fuzzy.fuzzySearchScore('sushi', 'Masala Dosa').matched, false);
});

// 4. Analytics & CSV export tests
test('computeAnalytics aggregates restaurants, months, and excludes cancelled orders by default', () => {
  const sample = sampleData.generateSampleOrders(Date.UTC(2026, 11, 6, 8, 0, 0));
  const deliveredOnly = analytics.filterOrders(sample, { excludeCancelled: true });
  const allIncluded = analytics.filterOrders(sample, { excludeCancelled: false });

  assert.strictEqual(allIncluded.length - deliveredOnly.length, 1);

  const report = analytics.computeAnalytics(deliveredOnly, { sensitivity: 'balanced' });
  assert(report.summary.totalSpent > 0);
  assert.strictEqual(report.summary.orderCount, deliveredOnly.length);
  assert(report.restaurants.length >= 6);
  assert(report.monthsChronological.length >= 4);
  assert(report.fuzzyGroupedItems.length < report.exactItems.length, 'Fuzzy grouping should consolidate variants');

  const csv = analytics.ordersToCsv(deliveredOnly);
  assert(csv.startsWith('Order ID,Platform,Date,Month,Restaurant'));
});

console.log(`\nAll ${passed} tests passed!`);
