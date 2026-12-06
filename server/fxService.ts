import type { DatabaseSync } from 'node:sqlite';
import { CURRENCIES } from '../src/types/ppm.ts';
import { generateId, recordAudit } from './db.ts';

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
  /** Map of CURRENCY -> rateToBase (1 unit of CURRENCY = rateToBase units of baseCurrency) */
  rates: Record<string, number>;
}

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutos
const marketCacheByBase = new Map<string, CachedMarketRates>();
const orgSyncTimestamp = new Map<string, number>();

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
    base?: string;
    date?: string;
    rates?: Record<string, number>;
  };
  if (!data?.rates || typeof data.rates !== 'object') return null;

  const rates: Record<string, number> = { [base]: 1 };
  for (const sym of targets) {
    const raw = Number(data.rates[sym]);
    if (Number.isFinite(raw) && raw > 0) {
      // API returns units of sym per 1 unit of base; invert so rateToBase = base per 1 unit of sym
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
    time_last_update_utc?: string;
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
    if (hasAllTargets) {
      return cached;
    }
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
        live = live
          ? {
              ...live,
              rates: { ...fallback.rates, ...live.rates },
            }
          : fallback;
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

export async function syncOrgExchangeRates(
  db: DatabaseSync,
  organizationId: string,
  baseCurrency: string,
  options?: {
    force?: boolean;
    auditUser?: { userId: string; userName: string; userRole: string };
  },
): Promise<FxSyncResult> {
  const base = String(baseCurrency || 'BRL').trim().toUpperCase();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cacheKey = `${organizationId}:${base}`;

  const existingRows = db
    .prepare('SELECT currency, rateToBase, updatedAt, updatedBy FROM exchange_rates WHERE organizationId = ?')
    .all(organizationId) as Array<{ currency: string; rateToBase: number; updatedAt: string; updatedBy: string }>;

  const extraCurrencies = existingRows.map((r) => String(r.currency).toUpperCase());
  const existingMap = new Map(existingRows.map((r) => [String(r.currency).toUpperCase(), r]));

  // Garante moeda base = 1
  if (!existingMap.has(base) || Number(existingMap.get(base)?.rateToBase) !== 1) {
    db.prepare(`
      INSERT INTO exchange_rates (id, organizationId, currency, rateToBase, updatedAt, updatedBy)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(organizationId, currency) DO UPDATE SET rateToBase = 1, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy
    `).run(generateId('rate'), organizationId, base, nowIso, 'Moeda Base');
  }

  const lastSynced = orgSyncTimestamp.get(cacheKey) ?? 0;
  const hasSeededOrMissing = CURRENCIES.some((c) => {
    if (c === base) return false;
    const row = existingMap.get(c);
    if (!row) return true;
    if (row.updatedBy === 'PMO Sandbox') return true;
    const ageMs = nowMs - new Date(row.updatedAt).getTime();
    return !Number.isFinite(ageMs) || ageMs > CACHE_TTL_MS;
  });

  if (!options?.force && nowMs - lastSynced < CACHE_TTL_MS && !hasSeededOrMissing) {
    const rates: Record<string, number> = { [base]: 1 };
    for (const r of existingRows) {
      rates[String(r.currency).toUpperCase()] = Number(r.rateToBase);
    }
    return {
      updated: false,
      source: 'Cache recente',
      rateDate: nowIso.slice(0, 10),
      syncedAt: nowIso,
      rates,
    };
  }

  const market = await fetchLiveMarketRates(base, extraCurrencies, Boolean(options?.force));
  if (!market) {
    const rates: Record<string, number> = { [base]: 1 };
    for (const r of existingRows) {
      rates[String(r.currency).toUpperCase()] = Number(r.rateToBase);
    }
    return {
      updated: false,
      source: 'Offline fallback',
      rateDate: nowIso.slice(0, 10),
      syncedAt: nowIso,
      rates,
    };
  }

  const label = `${market.source}`;
  let changed = false;

  const upsert = db.prepare(`
    INSERT INTO exchange_rates (id, organizationId, currency, rateToBase, updatedAt, updatedBy)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(organizationId, currency) DO UPDATE SET
      rateToBase = excluded.rateToBase,
      updatedAt = excluded.updatedAt,
      updatedBy = excluded.updatedBy
  `);

  for (const [curr, rate] of Object.entries(market.rates)) {
    const prev = existingMap.get(curr);
    if (!prev || Math.abs(Number(prev.rateToBase) - rate) >= 0.0001 || prev.updatedBy === 'PMO Sandbox' || options?.force) {
      upsert.run(generateId('rate'), organizationId, curr, rate, nowIso, curr === base ? 'Moeda Base' : label);
      if (!prev || Math.abs(Number(prev.rateToBase) - rate) >= 0.0001) {
        changed = true;
      }
    }
  }

  orgSyncTimestamp.set(cacheKey, nowMs);

  if (options?.auditUser) {
    const summaryPairs = Object.entries(market.rates)
      .filter(([c]) => c !== base)
      .map(([c, r]) => `1 ${c} = ${r} ${base}`)
      .join(' | ');
    recordAudit(db, {
      organizationId,
      userId: options.auditUser.userId,
      userName: options.auditUser.userName,
      userRole: options.auditUser.userRole,
      actionType: 'EXCHANGE_RATES_SYNCED',
      entityType: 'ExchangeRate',
      entityId: organizationId,
      entityLabel: `Câmbio (${base})`,
      details: `Cotações sincronizadas em tempo real (${market.rateDate}): ${summaryPairs}.`,
      newValue: summaryPairs,
    });
  }

  return {
    updated: changed || Boolean(options?.force),
    source: market.source,
    rateDate: market.rateDate,
    syncedAt: nowIso,
    rates: market.rates,
  };
}
