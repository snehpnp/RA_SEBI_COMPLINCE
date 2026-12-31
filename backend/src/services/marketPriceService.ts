import YahooFinance from 'yahoo-finance2';
import { Basket } from '../config/db';

const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

interface CachedQuote {
  price: number;
  updatedAt: number;
}

const quoteCache = new Map<string, CachedQuote>();
const basketLastDbSync = new Map<string, number>();

const QUOTE_CACHE_TTL_MS = 15 * 1000; // 15 seconds in-memory cache
const DB_SYNC_THROTTLE_MS = 60 * 1000; // Persist to DB at most once per minute per basket
const FETCH_TIMEOUT_MS = 6000;

/**
 * Normalize an Indian equity symbol for Yahoo Finance (.NS default if no suffix).
 */
export function toYahooSymbol(rawSymbol: string): string {
  const sym = String(rawSymbol || '').trim().toUpperCase();
  if (!sym) return '';
  if (sym.startsWith('^') || /\.(NS|BO)$/i.test(sym) || /=[XF]$/i.test(sym)) {
    return sym;
  }
  return `${sym}.NS`;
}

/**
 * Fetch a single symbol quote with timeout protection; returns null on any error.
 */
async function fetchSingleQuote(yahooSym: string): Promise<number | null> {
  try {
    const quotePromise = yf.quote(yahooSym) as Promise<any>;
    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), FETCH_TIMEOUT_MS)
    );
    const quote = await Promise.race([quotePromise, timeoutPromise]);
    const price = Number(quote?.regularMarketPrice);
    if (Number.isFinite(price) && price > 0) {
      return Math.round(price * 100) / 100;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Fetch live CMPs for a list of raw symbols using in-memory cache + Yahoo Finance.
 * Never throws; missing/failed symbols are simply omitted so callers can fall back to DB cmpPrice.
 */
export async function getLiveCmpMap(rawSymbols: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const now = Date.now();
  const uniqueRaw = Array.from(
    new Set(rawSymbols.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))
  );

  const symbolsToFetch: { raw: string; yahoo: string }[] = [];

  for (const raw of uniqueRaw) {
    const cached = quoteCache.get(raw);
    if (cached && now - cached.updatedAt < QUOTE_CACHE_TTL_MS) {
      result.set(raw, cached.price);
    } else {
      const yahoo = toYahooSymbol(raw);
      if (yahoo) symbolsToFetch.push({ raw, yahoo });
    }
  }

  if (symbolsToFetch.length === 0) {
    return result;
  }

  // Try batch quote first; if it fails, fall back to individual quotes
  let batchHandled = false;
  try {
    const yahooList = symbolsToFetch.map((s) => s.yahoo);
    const batchPromise = yf.quote(yahooList) as Promise<any>;
    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), FETCH_TIMEOUT_MS)
    );
    const batchRes = await Promise.race([batchPromise, timeoutPromise]);

    if (Array.isArray(batchRes) && batchRes.length > 0) {
      const byYahoo = new Map<string, number>();
      for (const q of batchRes) {
        const ySym = String(q?.symbol || '').toUpperCase();
        const price = Number(q?.regularMarketPrice);
        if (ySym && Number.isFinite(price) && price > 0) {
          byYahoo.set(ySym, Math.round(price * 100) / 100);
        }
      }
      for (const item of symbolsToFetch) {
        const p = byYahoo.get(item.yahoo);
        if (p && p > 0) {
          quoteCache.set(item.raw, { price: p, updatedAt: now });
          result.set(item.raw, p);
        }
      }
      batchHandled = true;
    }
  } catch {
    // Fall back to individual fetches below
  }

  if (!batchHandled) {
    await Promise.allSettled(
      symbolsToFetch.map(async ({ raw, yahoo }) => {
        const p = await fetchSingleQuote(yahoo);
        if (p && p > 0) {
          quoteCache.set(raw, { price: p, updatedAt: now });
          result.set(raw, p);
        }
      })
    );
  }

  return result;
}

/**
 * Enrich an array of basket documents (lean/plain objects) with live CMPs.
 * - Uses live CMP if available; falls back to DB-stored cmpPrice / suggestedPrice on API failure.
 * - Asynchronously persists updated cmpPrice values to MongoDB (throttled per basket)
 *   so the last known CMP is always saved for offline/error fallback.
 */
export async function enrichBasketsWithLiveCmp<T extends { _id?: any; id?: any; constituents?: any[] }>(
  baskets: T[]
): Promise<T[]> {
  if (!Array.isArray(baskets) || baskets.length === 0) return baskets;

  const allSymbols: string[] = [];
  for (const b of baskets) {
    for (const c of b.constituents || []) {
      if (c?.symbol) allSymbols.push(String(c.symbol));
    }
  }

  if (allSymbols.length === 0) return baskets;

  const liveMap = await getLiveCmpMap(allSymbols);
  if (liveMap.size === 0) {
    // API unavailable or no symbols resolved -> keep DB-stored cmpPrice as fallback
    return baskets;
  }

  const now = Date.now();
  const dbBulkOps: any[] = [];

  const updatedBaskets = baskets.map((b) => {
    const bId = b._id || b.id;
    let hasChanged = false;

    const updatedConstituents = (b.constituents || []).map((c: any) => {
      const sym = String(c?.symbol || '').trim().toUpperCase();
      const livePrice = liveMap.get(sym);
      if (livePrice && livePrice > 0) {
        if (Number(c.cmpPrice || 0) !== livePrice) {
          hasChanged = true;
        }
        return { ...c, cmpPrice: livePrice };
      }
      // Fallback: keep existing DB cmpPrice
      return c;
    });

    if (bId && hasChanged) {
      const bKey = String(bId);
      const lastSync = basketLastDbSync.get(bKey) || 0;
      if (now - lastSync >= DB_SYNC_THROTTLE_MS) {
        basketLastDbSync.set(bKey, now);
        dbBulkOps.push({
          updateOne: {
            filter: { _id: bId },
            update: { $set: { constituents: updatedConstituents } }
          }
        });
      }
    }

    return {
      ...b,
      constituents: updatedConstituents
    };
  });

  // Persist last known CMPs in background without blocking API response
  if (dbBulkOps.length > 0) {
    Basket.bulkWrite(dbBulkOps, { ordered: false }).catch((err: any) => {
      console.warn('[MarketPriceService] Background CMP DB sync warning:', err?.message || err);
    });
  }

  return updatedBaskets;
}
