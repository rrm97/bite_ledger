/**
 * Fuzzy food-item normalization, clustering, and search scoring.
 */

const STOP_WORDS = new Set([
  'with', 'and', 'in', 'of', 'the', 'a', 'an', 'on', 'for', 'style', 'special',
  'classic', 'authentic', 'homemade', 'fresh', 'hot', 'crispy', 'delicious',
  'regular', 'medium', 'large', 'small', 'mini', 'jumbo', 'family', 'half', 'full',
  'single', 'double', 'combo', 'meal', 'box', 'pack', 'serve', 'serves', 'pc', 'pcs',
  'piece', 'pieces', 'veg', 'non', 'nonveg', 'boneless', 'bowl', 'plate', 'cup'
]);

const SPELLING_MAP = {
  biriyani: 'biryani',
  briyani: 'biryani',
  beryani: 'biryani',
  panner: 'paneer',
  panir: 'paneer',
  chkn: 'chicken',
  chikn: 'chicken',
  tanduri: 'tandoori',
  masalla: 'masala',
  shavarma: 'shawarma',
  shawrma: 'shawarma',
  parota: 'parotta',
  porotta: 'parotta',
  paratha: 'paratha',
  chole: 'chhole',
  momos: 'momo',
  samosas: 'samosa',
  burgers: 'burger',
  pizzas: 'pizza',
  dosas: 'dosa',
  idlis: 'idli',
  vadas: 'vada',
  rolls: 'roll',
  wraps: 'wrap',
  noodles: 'noodle',
  tacos: 'taco',
  sandwiches: 'sandwich',
  shakes: 'shake',
  coffees: 'coffee',
  brownies: 'brownie',
  cupcakes: 'cupcake',
  beverages: 'beverage',
  coke: 'coca cola'
};

// Mutually exclusive primary ingredient / flavor tokens so "Chicken Tikka" and "Paneer Tikka" never merge
const CONFLICT_GROUPS = [
  ['chicken', 'mutton', 'lamb', 'fish', 'prawn', 'prawns', 'egg', 'paneer', 'mushroom', 'aloo', 'gobi', 'soya'],
  ['chocolate', 'vanilla', 'strawberry', 'mango', 'butterscotch', 'blueberry', 'oreo', 'caramel', 'coffee']
];

export function normalizeItemName(name) {
  if (!name || typeof name !== 'string') return '';

  let s = name.toLowerCase();
  // Remove bracketed/parenthesized metadata like [Serves 1], (250 ml), (4 pcs), (Veg)
  s = s.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
  // Remove quantities/units like 250ml, 500g, 10 inch, 2 pcs, serves 2
  s = s.replace(/\b\d+(\.\d+)?\s*(ml|l|g|gm|gms|kg|oz|inch|inches|pc|pcs|pieces?)\b/gi, ' ');
  s = s.replace(/\bserves?\s*\d+\b/gi, ' ');
  // Replace separators with spaces
  s = s.replace(/[^a-z0-9\s]/g, ' ');

  const rawTokens = s.split(/\s+/).filter(Boolean);
  const cleaned = [];

  for (const tok of rawTokens) {
    if (/^\d+$/.test(tok)) continue;
    const mapped = SPELLING_MAP[tok] || tok;
    if (STOP_WORDS.has(mapped)) continue;
    // Simple plural trim for 4+ char words not ending in ss/us/is
    const singular =
      mapped.length > 4 && mapped.endsWith('s') && !/(ss|us|is|ies)$/.test(mapped)
        ? mapped.slice(0, -1)
        : mapped;
    cleaned.push(SPELLING_MAP[singular] || singular);
  }

  return cleaned.join(' ').trim() || name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function getTrigrams(str) {
  const padded = `  ${str} `;
  const set = new Set();
  for (let i = 0; i <= padded.length - 3; i++) {
    set.add(padded.slice(i, i + 3));
  }
  return set;
}

export function trigramDice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = getTrigrams(a);
  const tb = getTrigrams(b);
  let intersection = 0;
  for (const t of ta) {
    if (tb.has(t)) intersection++;
  }
  return (2 * intersection) / (ta.size + tb.size);
}

function hasIngredientConflict(tokensA, tokensB) {
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  for (const group of CONFLICT_GROUPS) {
    const foundA = group.filter((w) => setA.has(w));
    const foundB = group.filter((w) => setB.has(w));
    if (foundA.length > 0 && foundB.length > 0) {
      const overlap = foundA.some((w) => setB.has(w));
      if (!overlap) return true;
    }
  }
  return false;
}

export function itemSimilarity(normA, normB) {
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = normA.split(' ').filter(Boolean);
  const tokensB = normB.split(' ').filter(Boolean);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  if (hasIngredientConflict(tokensA, tokensB)) {
    return 0;
  }

  // Fuzzy token matching (allows minor typos like "biryani" vs "biryani" / "margherita" vs "margarita")
  let matchedCount = 0;
  const usedB = new Set();
  for (const ta of tokensA) {
    let bestTokenScore = 0;
    let bestIdx = -1;
    for (let j = 0; j < tokensB.length; j++) {
      if (usedB.has(j)) continue;
      const tb = tokensB[j];
      if (ta === tb) {
        bestTokenScore = 1;
        bestIdx = j;
        break;
      }
      const maxLen = Math.max(ta.length, tb.length);
      if (maxLen >= 4) {
        const dist = levenshtein(ta, tb);
        const sim = 1 - dist / maxLen;
        if (sim >= 0.75 && sim > bestTokenScore) {
          bestTokenScore = sim;
          bestIdx = j;
        }
      }
    }
    if (bestIdx !== -1) {
      usedB.add(bestIdx);
      matchedCount += bestTokenScore;
    }
  }

  const unionSize = tokensA.length + tokensB.length - matchedCount;
  const tokenJaccard = unionSize > 0 ? matchedCount / unionSize : 0;
  const minLenTokens = Math.min(tokensA.length, tokensB.length);
  const tokenContainment = minLenTokens > 0 ? matchedCount / minLenTokens : 0;
  const dice = trigramDice(normA, normB);

  // If shorter dish name is fully contained in longer dish name (e.g. "chicken biryani" in "hyderabadi chicken biryani")
  const containmentBoost =
    minLenTokens >= 2 && tokenContainment >= 0.99 ? 0.85 : 0;

  // If two dishes share at least 2 core tokens (e.g. "chicken dum biryani" & "hyderabadi chicken biryani")
  // with no ingredient conflict, treat as related dish variants under balanced sensitivity.
  const sharedCoreBoost =
    matchedCount >= 1.9 && tokenContainment >= 0.65 ? 0.72 : 0;

  return Math.max(containmentBoost, sharedCoreBoost, 0.58 * tokenJaccard + 0.42 * dice);
}

const SENSITIVITY_THRESHOLDS = {
  strict: 0.86,
  balanced: 0.68,
  broad: 0.52
};

function toTitleCase(str) {
  return str
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Clusters aggregated exact items into fuzzy food groups.
 * @param {Array<{name: string, totalSpent: number, totalQty: number, orderCount: number, restaurants: Set<string>, platforms: Set<string>, hasEstimatedPrice: boolean}>} exactItems
 * @param {{ sensitivity?: 'strict'|'balanced'|'broad', customAliases?: Record<string, string> }} options
 */
export function clusterFoodItems(exactItems, options = {}) {
  const sensitivity = options.sensitivity || 'balanced';
  const threshold = SENSITIVITY_THRESHOLDS[sensitivity] !== undefined
    ? SENSITIVITY_THRESHOLDS[sensitivity]
    : SENSITIVITY_THRESHOLDS.balanced;
  const customAliases = options.customAliases || {};

  // Sort exact items by spend/frequency descending so popular canonical names become cluster seeds
  const sorted = [...exactItems].sort(
    (a, b) => b.orderCount - a.orderCount || b.totalSpent - a.totalSpent
  );

  const clusters = [];

  for (const item of sorted) {
    const norm = normalizeItemName(item.name);
    const aliasOverride = customAliases[norm] || customAliases[item.name.toLowerCase()];

    if (aliasOverride) {
      let existing = clusters.find((c) => c.groupName.toLowerCase() === aliasOverride.toLowerCase());
      if (!existing) {
        existing = {
          groupId: `custom:${aliasOverride.toLowerCase()}`,
          groupName: aliasOverride,
          normalizedSeed: norm,
          variants: [],
          totalSpent: 0,
          totalQty: 0,
          orderCount: 0,
          orderUids: new Set(),
          restaurants: new Map(),
          platforms: new Set(),
          hasEstimatedPrice: false
        };
        clusters.push(existing);
      }
      addVariantToCluster(existing, item);
      continue;
    }

    let bestCluster = null;
    let bestScore = 0;

    for (const cluster of clusters) {
      if (cluster.groupId.startsWith('custom:')) continue;
      const score = itemSimilarity(norm, cluster.normalizedSeed);
      if (score >= threshold && score > bestScore) {
        bestScore = score;
        bestCluster = cluster;
      }
    }

    if (bestCluster) {
      addVariantToCluster(bestCluster, item);
    } else {
      const displaySeed = norm ? toTitleCase(norm) : item.name;
      const newCluster = {
        groupId: `grp:${norm || item.name.toLowerCase()}`,
        groupName: displaySeed,
        normalizedSeed: norm,
        variants: [],
        totalSpent: 0,
        totalQty: 0,
        orderCount: 0,
        orderUids: new Set(),
        restaurants: new Map(),
        platforms: new Set(),
        hasEstimatedPrice: false
      };
      addVariantToCluster(newCluster, item);
      clusters.push(newCluster);
    }
  }

  return clusters
    .map((c) => {
      // If cluster only has 1 variant, show its clean original name (without ugly stripping) if close
      const groupName =
        c.variants.length === 1 && !c.groupId.startsWith('custom:')
          ? c.variants[0].name
          : c.groupName;

      const topRestaurants = Array.from(c.restaurants.entries())
        .map(([name, info]) => ({ name, spent: info.spent, qty: info.qty }))
        .sort((a, b) => b.spent - a.spent);

      return {
        groupId: c.groupId,
        groupName,
        normalizedKey: c.normalizedSeed,
        variants: c.variants.sort((a, b) => b.totalSpent - a.totalSpent),
        variantCount: c.variants.length,
        totalSpent: Math.round(c.totalSpent * 100) / 100,
        totalQty: c.totalQty,
        orderCount: c.orderUids.size || c.orderCount,
        avgUnitPrice: c.totalQty > 0 ? Math.round((c.totalSpent / c.totalQty) * 100) / 100 : 0,
        platforms: Array.from(c.platforms),
        topRestaurants,
        hasEstimatedPrice: c.hasEstimatedPrice
      };
    })
    .sort((a, b) => b.totalSpent - a.totalSpent);
}

function addVariantToCluster(cluster, item) {
  cluster.variants.push({
    name: item.name,
    totalSpent: Math.round(item.totalSpent * 100) / 100,
    totalQty: item.totalQty,
    orderCount: item.orderCount,
    platforms: Array.from(item.platforms)
  });
  cluster.totalSpent += item.totalSpent;
  cluster.totalQty += item.totalQty;
  cluster.orderCount += item.orderCount;
  if (item.orderUids) {
    for (const uid of item.orderUids) cluster.orderUids.add(uid);
  }
  if (item.restaurants) {
    for (const [resName, stats] of item.restaurants.entries()) {
      const prev = cluster.restaurants.get(resName) || { spent: 0, qty: 0 };
      cluster.restaurants.set(resName, {
        spent: prev.spent + stats.spent,
        qty: prev.qty + stats.qty
      });
    }
  }
  for (const p of item.platforms) cluster.platforms.add(p);
  if (item.hasEstimatedPrice) cluster.hasEstimatedPrice = true;
}

/**
 * Interactive fuzzy search scorer for searching food items, groups, or restaurants.
 * Handles substring match, typo-tolerant token match, and ordered subsequence match.
 */
export function fuzzySearchScore(query, targetText) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { matched: true, score: 1 };

  const target = String(targetText || '').toLowerCase();
  if (!target) return { matched: false, score: 0 };

  if (target === q) return { matched: true, score: 1 };
  if (target.includes(q)) {
    const bonus = target.startsWith(q) ? 0.96 : 0.9;
    return { matched: true, score: bonus };
  }

  const qTokens = q.split(/\s+/).filter(Boolean);
  const tTokens = target.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

  if (qTokens.length > 0 && tTokens.length > 0) {
    let tokenScoreSum = 0;
    let allMatched = true;

    for (const qt of qTokens) {
      let best = 0;
      for (const tt of tTokens) {
        if (tt.startsWith(qt)) {
          best = Math.max(best, 0.92);
        } else if (tt.includes(qt)) {
          best = Math.max(best, 0.82);
        } else if (qt.length >= 3) {
          // Prefix-or-full Levenshtein for typo tolerance
          const slice = tt.slice(0, Math.min(tt.length, qt.length + 1));
          const distFull = levenshtein(qt, tt);
          const distSlice = levenshtein(qt, slice);
          const minDist = Math.min(distFull, distSlice);
          const maxLen = Math.max(qt.length, Math.min(tt.length, qt.length + 1));
          const sim = 1 - minDist / maxLen;
          if (sim >= 0.65) {
            best = Math.max(best, sim * 0.8);
          }
        }
      }
      if (best === 0) {
        allMatched = false;
        break;
      }
      tokenScoreSum += best;
    }

    if (allMatched) {
      return { matched: true, score: tokenScoreSum / qTokens.length };
    }
  }

  // Fallback: ordered character subsequence match (e.g. "chkn bryni" -> "chicken biryani")
  const compactQ = q.replace(/\s+/g, '');
  let qi = 0;
  let gaps = 0;
  let lastIdx = -1;
  for (let ti = 0; ti < target.length && qi < compactQ.length; ti++) {
    if (target[ti] === compactQ[qi]) {
      if (lastIdx !== -1 && ti - lastIdx > 1) gaps += ti - lastIdx - 1;
      lastIdx = ti;
      qi++;
    }
  }
  if (qi === compactQ.length && compactQ.length >= 3) {
    const density = compactQ.length / (compactQ.length + gaps * 0.35);
    if (density >= 0.45) {
      return { matched: true, score: 0.45 * density };
    }
  }

  return { matched: false, score: 0 };
}
