import { Stock } from '../config/db';

interface FnoMetaResult {
  symbol: string;
  expiries: string[];
  monthlyExpiries: string[];
  strikePrices: number[];
  optionLtpMap: Record<string, number>;
  source: 'NSE' | 'CALENDAR';
}

const metaCache = new Map<string, { data: FnoMetaResult; ts: number }>();
const META_TTL_MS = 5 * 60 * 1000; // 5 minutes

let fnoStocksCache: { list: { symbol: string; name: string; segment: string }[]; ts: number } | null = null;
const FNO_STOCKS_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const INDICES = [
  { symbol: 'NIFTY', name: 'NIFTY 50 Index', segment: 'INDEX' },
  { symbol: 'BANKNIFTY', name: 'NIFTY BANK Index', segment: 'INDEX' },
  { symbol: 'FINNIFTY', name: 'NIFTY FIN SERVICE Index', segment: 'INDEX' },
  { symbol: 'SENSEX', name: 'BSE SENSEX Index', segment: 'INDEX' },
  { symbol: 'MIDCPNIFTY', name: 'NIFTY MIDCAP SELECT', segment: 'INDEX' }
];

const NSE_INDEX_SET = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY']);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatNseDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mmm = MONTHS[d.getMonth()];
  const yyyy = d.getFullYear();
  return `${dd}-${mmm}-${yyyy}`;
}

/**
 * Generate upcoming NSE-style weekly (Tuesday/Thursday) and monthly (last Tuesday/Thursday) expiry dates
 * as a zero-failure fallback when NSE public API is unreachable.
 */
function buildCalendarExpiries(symbol: string): { expiries: string[]; monthlyExpiries: string[] } {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const sym = symbol.toUpperCase();
  const isWeekly = sym === 'NIFTY' || sym === 'SENSEX';
  // NSE Tuesday (2), BSE SENSEX Thursday (4)
  const targetDow = sym === 'SENSEX' ? 4 : 2;

  const monthlySet = new Set<string>();
  const monthlyExpiries: string[] = [];
  for (let mOffset = 0; mOffset < 4; mOffset++) {
    const year = now.getFullYear();
    const month = now.getMonth() + mOffset;
    const lastDay = new Date(year, month + 1, 0);
    while (lastDay.getDay() !== targetDow) {
      lastDay.setDate(lastDay.getDate() - 1);
    }
    if (lastDay >= now) {
      const formatted = formatNseDate(lastDay);
      if (!monthlySet.has(formatted)) {
        monthlySet.add(formatted);
        monthlyExpiries.push(formatted);
      }
    }
  }

  if (!isWeekly) {
    return { expiries: monthlyExpiries, monthlyExpiries };
  }

  const weeklyExpiries: string[] = [];
  const cursor = new Date(now);
  while (cursor.getDay() !== targetDow) {
    cursor.setDate(cursor.getDate() + 1);
  }
  for (let i = 0; i < 6; i++) {
    weeklyExpiries.push(formatNseDate(cursor));
    cursor.setDate(cursor.getDate() + 7);
  }

  const all = Array.from(new Set([...weeklyExpiries, ...monthlyExpiries]));
  return { expiries: all, monthlyExpiries };
}

async function getNseCookie(): Promise<string> {
  try {
    const res = await fetch('https://www.nseindia.com', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml'
      },
      signal: AbortSignal.timeout(4000)
    });
    const setCookie = res.headers.get('set-cookie') || '';
    return setCookie
      .split(',')
      .map((c) => c.split(';')[0].trim())
      .filter(Boolean)
      .join('; ');
  } catch {
    return '';
  }
}

export async function getFnoMeta(rawSymbol: string): Promise<FnoMetaResult> {
  const symbol = String(rawSymbol || 'NIFTY').trim().toUpperCase();
  const cached = metaCache.get(symbol);
  if (cached && Date.now() - cached.ts < META_TTL_MS) {
    return cached.data;
  }

  // Try NSE Option Chain (free)
  try {
    const cookie = await getNseCookie();
    if (cookie) {
      const endpoint = NSE_INDEX_SET.has(symbol)
        ? `https://www.nseindia.com/api/option-chain-indices?symbol=${encodeURIComponent(symbol)}`
        : `https://www.nseindia.com/api/option-chain-equities?symbol=${encodeURIComponent(symbol)}`;

      const res = await fetch(endpoint, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'application/json',
          Referer: 'https://www.nseindia.com/option-chain',
          Cookie: cookie
        },
        signal: AbortSignal.timeout(5000)
      });

      if (res.ok) {
        const json: any = await res.json();
        const expiries: string[] = Array.isArray(json?.records?.expiryDates) ? json.records.expiryDates : [];
        const strikePrices: number[] = Array.isArray(json?.records?.strikePrices) ? json.records.strikePrices : [];
        const optionLtpMap: Record<string, number> = {};

        for (const rec of json?.records?.data || []) {
          const exp = rec?.expiryDate;
          const sp = rec?.strikePrice;
          if (!exp || !sp) continue;
          if (rec.CE?.lastPrice > 0) optionLtpMap[`${exp}_${sp}_CE`] = Number(rec.CE.lastPrice);
          if (rec.PE?.lastPrice > 0) optionLtpMap[`${exp}_${sp}_PE`] = Number(rec.PE.lastPrice);
        }

        if (expiries.length > 0) {
          const { monthlyExpiries } = buildCalendarExpiries(symbol);
          const result: FnoMetaResult = {
            symbol,
            expiries,
            monthlyExpiries: monthlyExpiries.length > 0 ? monthlyExpiries : expiries.slice(0, 3),
            strikePrices,
            optionLtpMap,
            source: 'NSE'
          };
          metaCache.set(symbol, { data: result, ts: Date.now() });
          return result;
        }
      }
    }
  } catch {
    // Fall back to calendar rules below
  }

  const { expiries, monthlyExpiries } = buildCalendarExpiries(symbol);
  const fallback: FnoMetaResult = {
    symbol,
    expiries,
    monthlyExpiries,
    strikePrices: [],
    optionLtpMap: {},
    source: 'CALENDAR'
  };
  metaCache.set(symbol, { data: fallback, ts: Date.now() });
  return fallback;
}

export async function getFnoStockList(query = ''): Promise<{ symbol: string; name: string; segment: string }[]> {
  const now = Date.now();
  if (!fnoStocksCache || now - fnoStocksCache.ts >= FNO_STOCKS_TTL_MS) {
    let nseSymbols: string[] = [];
    try {
      const cookie = await getNseCookie();
      if (cookie) {
        const res = await fetch('https://www.nseindia.com/api/master-quote', {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            Accept: 'application/json',
            Cookie: cookie
          },
          signal: AbortSignal.timeout(5000)
        });
        if (res.ok) {
          const data: any = await res.json();
          if (Array.isArray(data)) {
            nseSymbols = data.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean);
          }
        }
      }
    } catch {}

    // Merge with DB Stock collection
    let dbStocks: any[] = [];
    try {
      dbStocks = await Stock.find({ isActive: { $ne: false } }).select('symbol name segment').limit(500).lean();
    } catch {}

    const map = new Map<string, { symbol: string; name: string; segment: string }>();
    for (const idx of INDICES) map.set(idx.symbol, idx);
    for (const sym of nseSymbols) {
      if (!map.has(sym)) map.set(sym, { symbol: sym, name: `${sym} (F&O)`, segment: 'F&O' });
    }
    for (const st of dbStocks) {
      const sym = String(st.symbol || '').trim().toUpperCase();
      if (!sym) continue;
      if (!map.has(sym)) {
        map.set(sym, { symbol: sym, name: st.name || sym, segment: st.segment || 'EQ/F&O' });
      } else if (st.name && map.get(sym)!.name.endsWith('(F&O)')) {
        map.set(sym, { symbol: sym, name: st.name, segment: 'F&O' });
      }
    }

    fnoStocksCache = { list: Array.from(map.values()), ts: now };
  }

  const q = String(query || '').trim().toUpperCase();
  if (!q) return fnoStocksCache.list.slice(0, 50);
  return fnoStocksCache.list
    .filter((item) => item.symbol.includes(q) || item.name.toUpperCase().includes(q))
    .slice(0, 50);
}
