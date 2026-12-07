import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { CURRENCIES, type ExchangeRate } from '../types/ppm';
import { db, handleFirestoreError, OperationType } from './firebase';

export interface FxSyncResult {
  updated: boolean;
  source: string;
  rateDate: string;
  syncedAt: string;
  rates: Record<string, number>;
}

interface CachedMarketRates {
  fetchedAtMs: number;
  rateDate: string;
  source: string;
  rates: Record<string, number>;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const marketCacheByBase = new Map<string, CachedMarketRates>();

function roundRate(val: number): number {
  return Math.round(val * 10000) / 10000;
}

async function fetchFromFrankfurter(base: string, targets: string[]): Promise<CachedMarketRates | null> {
  if (targets.length === 0) {
    return {
      fetchedAtMs: Date.now(),
      rateDate: new Date().toISOString().slice(0, 10),
      source: 'Mercado em Tempo Real',
      rates: { [base]: 1 },
    };
  }
  const url = `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(base)}&symbols=${encodeURIComponent(targets.join(','))}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    date?: string;
    rates?: Record<string, number>;
  };
  if (!data?.rates || typeof data.rates !== 'object') return null;

  const rates: Record<string, number> = { [base]: 1 };
  for (const sym of targets) {
    const raw = Number(data.rates[sym]);
    if (Number.isFinite(raw) && raw > 0) {
      rates[sym] = roundRate(1 / raw);
    }
  }
  if (Object.keys(rates).length <= 1) return null;
  return {
    fetchedAtMs: Date.now(),
    rateDate: String(data.date || new Date().toISOString().slice(0, 10)),
    source: 'Mercado em Tempo Real (ECB/Frankfurter)',
    rates,
  };
}

async function fetchFromOpenErApi(base: string, targets: string[]): Promise<CachedMarketRates | null> {
  const url = `https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    result?: string;
    rates?: Record<string, number>;
  };
  if (data?.result !== 'success' || !data?.rates) return null;

  const rates: Record<string, number> = { [base]: 1 };
  for (const sym of targets) {
    const raw = Number(data.rates[sym]);
    if (Number.isFinite(raw) && raw > 0) {
      rates[sym] = roundRate(1 / raw);
    }
  }
  if (Object.keys(rates).length <= 1) return null;
  return {
    fetchedAtMs: Date.now(),
    rateDate: new Date().toISOString().slice(0, 10),
    source: 'Mercado em Tempo Real (ExchangeRate-API)',
    rates,
  };
}

export async function fetchLiveMarketRates(
  baseCurrency: string,
  extraCurrencies: string[] = [],
  force = false,
): Promise<CachedMarketRates | null> {
  const base = String(baseCurrency || 'BRL').trim().toUpperCase();
  const targetSet = new Set<string>([...CURRENCIES, ...extraCurrencies.map((c) => c.toUpperCase())]);
  targetSet.delete(base);
  const targets = Array.from(targetSet);

  const cached = marketCacheByBase.get(base);
  const nowMs = Date.now();
  if (!force && cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
    const hasAllTargets = targets.every((t) => typeof cached.rates[t] === 'number');
    if (hasAllTargets) return cached;
  }

  let live: CachedMarketRates | null = null;
  try {
    live = await fetchFromFrankfurter(base, targets);
  } catch {
    live = null;
  }

  if (!live || targets.some((t) => typeof live!.rates[t] !== 'number')) {
    try {
      const fallback = await fetchFromOpenErApi(base, targets);
      if (fallback) {
        live = live ? { ...live, rates: { ...fallback.rates, ...live.rates } } : fallback;
      }
    } catch {
      // ignore fallback network error
    }
  }

  if (live) {
    marketCacheByBase.set(base, live);
  }
  return live ?? cached ?? null;
}

export async function syncExchangeRatesInFirestore(
  orgId: string,
  baseCurrency: string,
  existingRates: ExchangeRate[],
  force = false,
): Promise<FxSyncResult> {
  const base = String(baseCurrency || 'BRL').trim().toUpperCase();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const existingMap = new Map(existingRates.map((r) => [r.currency.toUpperCase(), r]));
  const extraCurrencies = existingRates.map((r) => r.currency.toUpperCase());

  const hasStaleOrMissing = CURRENCIES.some((c) => {
    const found = existingMap.get(c);
    if (!found) return true;
    if (c !== base && found.updatedBy === 'PMO Sandbox') return true;
    const ageMs = nowMs - new Date(found.updatedAt).getTime();
    return !Number.isFinite(ageMs) || ageMs > CACHE_TTL_MS;
  });

  if (!force && !hasStaleOrMissing) {
    const rates: Record<string, number> = { [base]: 1 };
    for (const r of existingRates) rates[r.currency.toUpperCase()] = r.rateToBase;
    return {
      updated: false,
      source: 'Cache recente',
      rateDate: nowIso.slice(0, 10),
      syncedAt: nowIso,
      rates,
    };
  }

  const market = await fetchLiveMarketRates(base, extraCurrencies, force);
  if (!market) {
    const rates: Record<string, number> = { [base]: 1 };
    for (const r of existingRates) rates[r.currency.toUpperCase()] = r.rateToBase;
    return {
      updated: false,
      source: 'Offline fallback',
      rateDate: nowIso.slice(0, 10),
      syncedAt: nowIso,
      rates,
    };
  }

  let changed = false;
  for (const [curr, rate] of Object.entries(market.rates)) {
    const prev = existingMap.get(curr);
    if (
      !prev ||
      Math.abs(prev.rateToBase - rate) >= 0.0001 ||
      prev.updatedBy === 'PMO Sandbox' ||
      force
    ) {
      const ratePath = `organizations/${orgId}/exchangeRates`;
      try {
        await setDoc(doc(db, ratePath, curr), {
          id: `rate-${curr.toLowerCase()}`,
          organizationId: orgId,
          currency: curr,
          rateToBase: curr === base ? 1 : rate,
          updatedBy: curr === base ? 'Moeda Base' : market.source,
          updatedAt: serverTimestamp(),
        });
        if (!prev || Math.abs(prev.rateToBase - rate) >= 0.0001) {
          changed = true;
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `${ratePath}/${curr}`);
      }
    }
  }

  return {
    updated: changed || force,
    source: market.source,
    rateDate: market.rateDate,
    syncedAt: nowIso,
    rates: market.rates,
  };
}
