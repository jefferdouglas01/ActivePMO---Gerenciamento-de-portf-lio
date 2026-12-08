import type {
  ActionStatus,
  CriticalPointStatus,
  DashboardFilters,
  DecisionStatus,
  ExchangeRate,
  PortfolioSnapshot,
  ProgramStatus,
  Project,
  ProjectStatus,
} from '../types/ppm';

export const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

export function formatCurrency(
  value: number,
  currency = 'BRL',
  lang: 'pt' | 'en' = 'pt',
  decimals = 2,
): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  const zeroThreshold = decimals === 0 ? 0.5 : 0.005;
  const normalized = Math.abs(safeVal) < zeroThreshold ? 0 : safeVal;
  const locale = lang === 'en' ? 'en-US' : 'pt-BR';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currency || 'BRL',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(normalized);
  } catch {
    return `${currency} ${normalized.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  }
}

export function formatBrazilianNumber(value: number | null | undefined, decimals = 2): string {
  const safeVal = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safeVal);
}

/**
 * Parses Brazilian (1.150.585,40 / 0,75) or US/standard (1,150,585.40 / 0.75) decimal strings cleanly.
 */
export function parseBrazilianNumber(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (!raw) return 0;
  let cleaned = String(raw)
    .trim()
    .replace(/R\$|US\$|EUR|GBP|BRL|USD|\s+/gi, '');
  if (!cleaned) return 0;

  const isNegative = cleaned.startsWith('-');
  cleaned = cleaned.replace(/[+-]/g, '');

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    // Check which separator appears last (decimal separator)
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      // Brazilian format: 1.150.585,40
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,150,585.40
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Only comma present: treat comma as decimal unless multiple commas (thousand separators)
    const commaCount = (cleaned.match(/,/g) || []).length;
    if (commaCount === 1) {
      cleaned = cleaned.replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    // Only dot present: if multiple dots (e.g. 1.150.000), strip all dots as thousand separators
    const dotCount = (cleaned.match(/\./g) || []).length;
    if (dotCount > 1) {
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return isNegative ? -parsed : parsed;
}

export interface DeviationPresentation {
  text: string;
  colorClass: string;
  sign: 'positive' | 'negative' | 'neutral';
  pdfColor: [number, number, number];
}

/**
 * Regra de exibição obrigatória (Seção 9):
 * - > 0: cor verde e prefixo '+' -> "+ R$ 50.000,00"
 * - < 0: cor vermelha e prefixo '-' -> "- R$ 50.000,00"
 * - = 0: cor neutra -> "R$ 0,00"
 */
export function formatExpectedDeviation(
  value: number,
  currency = 'BRL',
  lang: 'pt' | 'en' = 'pt',
  decimals = 2,
): DeviationPresentation {
  const safeVal = Number.isFinite(value) ? value : 0;
  const zeroThreshold = decimals === 0 ? 0.5 : 0.005;
  if (Math.abs(safeVal) < zeroThreshold) {
    return {
      text: formatCurrency(0, currency, lang, decimals),
      colorClass: 'text-slate-600 dark:text-slate-400',
      sign: 'neutral',
      pdfColor: [71, 85, 105],
    };
  }
  if (safeVal > 0) {
    return {
      text: `+ ${formatCurrency(safeVal, currency, lang, decimals)}`,
      colorClass: 'text-emerald-600 dark:text-emerald-400',
      sign: 'positive',
      pdfColor: [22, 163, 74],
    };
  }
  return {
    text: `- ${formatCurrency(Math.abs(safeVal), currency, lang, decimals)}`,
    colorClass: 'text-red-600 dark:text-red-400',
    sign: 'negative',
    pdfColor: [220, 38, 38],
  };
}

export function formatCompactCurrency(value: number, currency = 'BRL', lang: 'pt' | 'en' = 'pt'): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safeVal);
  const symbol = currency === 'USD' ? 'US$' : currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : 'R$';
  const sign = safeVal < 0 ? '-' : '';
  const decimalSep = lang === 'en' ? '.' : ',';
  if (abs >= 1_000_000) {
    return `${sign}${symbol} ${(abs / 1_000_000).toFixed(2).replace('.', decimalSep)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}${symbol} ${(abs / 1_000).toFixed(1).replace('.', decimalSep)}k`;
  }
  return `${sign}${symbol} ${abs.toFixed(2).replace('.', decimalSep)}`;
}

/**
 * Extracts YYYY-MM-DD calendar date in the requested IANA timezone (default America/Sao_Paulo).
 */
export function getCalendarDateInTimezone(date: Date = new Date(), timeZone = DEFAULT_TIMEZONE): {
  year: number;
  month: number;
  day: number;
  isoDate: string;
} {
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    const [y, m, d] = formatted.split('-').map((n) => Number.parseInt(n, 10));
    if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
      return {
        year: y,
        month: m,
        day: d,
        isoDate: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      };
    }
  } catch {
    // fallback if invalid timezone string
  }
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return {
    year: y,
    month: m,
    day: d,
    isoDate: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
  };
}

/**
 * Computes ISO 8601 week key (YYYY-Www, Monday to Sunday) from explicit calendar Y-M-D without UTC shift.
 */
export function getIsoWeekKeyFromYmd(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const isoDay = ((d.getUTCDay() + 6) % 7) + 1; // Mon=1..Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - isoDay); // Nearest Thursday decides ISO week-year
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1, 12, 0, 0));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

export function getIsoWeekKey(dateInput?: Date | string, timeZone = DEFAULT_TIMEZONE): string {
  if (typeof dateInput === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateInput.trim());
    if (m) {
      return getIsoWeekKeyFromYmd(Number(m[1]), Number(m[2]), Number(m[3]));
    }
    const parsed = new Date(dateInput);
    if (!Number.isNaN(parsed.getTime())) {
      const parts = getCalendarDateInTimezone(parsed, timeZone);
      return getIsoWeekKeyFromYmd(parts.year, parts.month, parts.day);
    }
  }
  const parts = getCalendarDateInTimezone(dateInput instanceof Date ? dateInput : new Date(), timeZone);
  return getIsoWeekKeyFromYmd(parts.year, parts.month, parts.day);
}

export function getCurrentIsoWeekKey(timeZone = DEFAULT_TIMEZONE): string {
  return getIsoWeekKey(new Date(), timeZone);
}

export function getIsoWeekRange(weekKey: string): { startIso: string; endIso: string } | null {
  const match = /^(\d{4})-W(\d{2})$/i.exec(weekKey.trim());
  if (!match) return null;
  const isoYear = Number(match[1]);
  const weekNo = Number(match[2]);
  if (weekNo < 1 || weekNo > 53) return null;

  // Jan 4 is always in ISO week 1
  const jan4 = new Date(Date.UTC(isoYear, 0, 4, 12, 0, 0));
  const jan4IsoDay = ((jan4.getUTCDay() + 6) % 7) + 1;
  const mondayWeek1 = new Date(jan4);
  mondayWeek1.setUTCDate(jan4.getUTCDate() - (jan4IsoDay - 1));

  const monday = new Date(mondayWeek1);
  monday.setUTCDate(mondayWeek1.getUTCDate() + (weekNo - 1) * 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  return {
    startIso: monday.toISOString().slice(0, 10),
    endIso: sunday.toISOString().slice(0, 10),
  };
}

export function formatIsoWeekLabel(weekKey: string, lang: 'pt' | 'en' = 'pt'): string {
  const range = getIsoWeekRange(weekKey);
  if (!range) return weekKey;
  const s = formatDateBR(range.startIso, lang).slice(0, 5);
  const e = formatDateBR(range.endIso, lang).slice(0, 5);
  return `${weekKey} (${s} – ${e})`;
}

export function generateRecentIsoWeeks(count = 12, timeZone = DEFAULT_TIMEZONE): string[] {
  const { year, month, day } = getCalendarDateInTimezone(new Date(), timeZone);
  const anchor = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    const d = new Date(anchor);
    d.setUTCDate(anchor.getUTCDate() - i * 7);
    const wk = getIsoWeekKeyFromYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    if (!seen.has(wk)) {
      seen.add(wk);
      out.push(wk);
    }
  }
  return out;
}

export function calculateScheduleVarianceDays(
  expectedEndDate?: string | null,
  baselineEndDate?: string | null,
): number | null {
  if (!expectedEndDate || !baselineEndDate) return null;
  const exp = new Date(`${expectedEndDate.slice(0, 10)}T12:00:00Z`);
  const base = new Date(`${baselineEndDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(exp.getTime()) || Number.isNaN(base.getTime())) return null;
  return Math.round((exp.getTime() - base.getTime()) / 86400000);
}

export function formatDateBR(isoDate: string | null | undefined, lang: 'pt' | 'en' = 'pt'): string {
  if (!isoDate) return '—';
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return isoDate;
  return lang === 'en' ? `${parts[1]}/${parts[2]}/${parts[0]}` : `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateTimeBR(
  isoDateTime: string | null | undefined,
  lang: 'pt' | 'en' = 'pt',
  timeZone?: string,
): string {
  if (!isoDateTime) return '—';
  const d = new Date(isoDateTime);
  if (Number.isNaN(d.getTime())) return isoDateTime;
  try {
    return d.toLocaleString(lang === 'en' ? 'en-US' : 'pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      ...(timeZone ? { timeZone } : {}),
    });
  } catch {
    return d.toLocaleString(lang === 'en' ? 'en-US' : 'pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}

export function convertToBaseCurrency(
  amount: number,
  fromCurrency: string,
  baseCurrency: string,
  exchangeRates: ExchangeRate[],
): number {
  if (!Number.isFinite(amount)) return 0;
  if (!fromCurrency || fromCurrency === baseCurrency) return amount;
  const rate = exchangeRates.find((r) => r.currency.toUpperCase() === fromCurrency.toUpperCase());
  return amount * (rate ? rate.rateToBase : 1);
}

export function getStatusBadgeClass(
  status: ProjectStatus | ProgramStatus | ActionStatus | CriticalPointStatus | DecisionStatus | string,
): string {
  switch (status) {
    case 'No prazo':
    case 'Concluído':
    case 'Concluída':
    case 'Aprovada':
    case 'APPROVED':
    case 'ACTIVE':
    case 'Resolvido':
    case 'Ativa':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70';
    case 'Atenção':
    case 'Em andamento':
    case 'Em mitigação':
    case 'Pendente':
    case 'PENDING':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70';
    case 'Crítico':
    case 'Atrasado':
    case 'Atrasada':
    case 'Vencida':
    case 'Escalado':
    case 'Aberto':
    case 'Rejeitada':
    case 'REJECTED':
    case 'SUSPENDED':
      return 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800/70';
    case 'Suspenso':
    case 'Cancelada':
    case 'CANCELLED':
    case 'Inativa':
    case 'Não iniciado':
    case 'Não iniciada':
    case 'Planejado':
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

export function filterProjects(projects: Project[], filters: DashboardFilters, includeArchived = false): Project[] {
  return projects.filter((p) => {
    if (!includeArchived && p.archived) return false;
    if (filters.unitId !== 'ALL' && p.unitId !== filters.unitId) return false;
    if (filters.programId !== 'ALL' && p.programId !== filters.programId) return false;
    if (filters.projectId !== 'ALL' && p.id !== filters.projectId) return false;
    if (filters.responsible !== 'ALL' && p.managerName !== filters.responsible) return false;
    if (filters.status !== 'ALL' && p.status !== filters.status) return false;
    return true;
  });
}

export function getAvailablePeriods(snapshot: PortfolioSnapshot): string[] {
  const tz = snapshot.organization.timezone || DEFAULT_TIMEZONE;
  const set = new Set<string>();
  set.add(getCurrentIsoWeekKey(tz));
  for (const wk of generateRecentIsoWeeks(12, tz)) {
    set.add(wk);
  }
  if (snapshot.organization.currentPeriod) set.add(snapshot.organization.currentPeriod);
  for (const u of snapshot.weeklyUpdates) {
    if (u.referencePeriod) set.add(u.referencePeriod);
  }
  for (const s of snapshot.executiveSummaries) {
    if (s.referencePeriod) set.add(s.referencePeriod);
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}
