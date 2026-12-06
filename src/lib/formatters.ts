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

export function formatCurrency(value: number, currency = 'BRL', lang: 'pt' | 'en' = 'pt'): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  const locale = lang === 'en' ? 'en-US' : 'pt-BR';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currency || 'BRL',
      maximumFractionDigits: 0,
    }).format(safeVal);
  } catch {
    return `${currency} ${safeVal.toLocaleString(locale, { maximumFractionDigits: 0 })}`;
  }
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
  return `${sign}${symbol} ${abs.toFixed(0)}`;
}

export function formatDateBR(isoDate: string | null | undefined, lang: 'pt' | 'en' = 'pt'): string {
  if (!isoDate) return '—';
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return isoDate;
  return lang === 'en' ? `${parts[1]}/${parts[2]}/${parts[0]}` : `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateTimeBR(isoDateTime: string | null | undefined, lang: 'pt' | 'en' = 'pt'): string {
  if (!isoDateTime) return '—';
  const d = new Date(isoDateTime);
  if (Number.isNaN(d.getTime())) return isoDateTime;
  return d.toLocaleString(lang === 'en' ? 'en-US' : 'pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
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
    case 'Resolvido':
    case 'Ativa':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70';
    case 'Atenção':
    case 'Em andamento':
    case 'Em mitigação':
    case 'Pendente':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70';
    case 'Crítico':
    case 'Atrasado':
    case 'Atrasada':
    case 'Vencida':
    case 'Escalado':
    case 'Aberto':
    case 'Rejeitada':
      return 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800/70';
    case 'Suspenso':
    case 'Cancelada':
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
  const set = new Set<string>();
  if (snapshot.organization.currentPeriod) set.add(snapshot.organization.currentPeriod);
  for (const u of snapshot.weeklyUpdates) {
    if (u.referencePeriod) set.add(u.referencePeriod);
  }
  for (const s of snapshot.executiveSummaries) {
    if (s.referencePeriod) set.add(s.referencePeriod);
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}
