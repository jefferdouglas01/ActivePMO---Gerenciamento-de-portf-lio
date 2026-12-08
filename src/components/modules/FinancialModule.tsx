import React, { useEffect, useRef, useState } from 'react';
import { Upload, Download, FileSpreadsheet, FileDown, Edit3, RefreshCw, Globe2 } from 'lucide-react';
import {
  downloadFinancialTemplateExcel,
  exportPortfolioToExcel,
  exportPortfolioToPDF,
  parseFinancialExcelFile,
} from '../../lib/exports';
import {
  convertToBaseCurrency,
  formatCurrency,
  formatDateTimeBR,
  formatExpectedDeviation,
} from '../../lib/formatters';
import { syncExchangeRatesInFirestore } from '../../lib/fxClient';
import { useLanguage } from '../../lib/i18n';
import {
  archiveReportInFirestore,
  formatReadableFirebaseError,
  importFinancialRowsInFirestore,
  saveExchangeRateInFirestore,
  saveFinancialInFirestore,
} from '../../lib/ppmService';
import type { DashboardFilters, PortfolioSnapshot, Project, UserAccount } from '../../types/ppm';
import { calculateFinancialMetrics, CURRENCIES } from '../../types/ppm';
import { DecimalInput } from '../ui/DecimalInput';
import { Modal } from '../ui/ToastAndModal';

export function FinancialModule({
  snapshot,
  user,
  filters,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  filters: DashboardFilters;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const isAdmin = user.role === 'ADMINISTRATIVO';
  const baseCurrency = snapshot.organization.baseCurrency;
  const activeProjects = snapshot.projects.filter((p) => !p.archived);
  const finMap = new Map(snapshot.financials.map((f) => [f.projectId, f]));
  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));
  const progMap = new Map(snapshot.programs.map((p) => [p.id, p]));

  const [viewMode, setViewMode] = useState<'project' | 'program' | 'unit'>('project');
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [syncingFx, setSyncingFx] = useState(false);

  const visibleProjects = activeProjects.filter(
    (p) => unitFilter === 'ALL' || p.unitId === unitFilter,
  );

  // Totais consolidados convertidos para moeda base
  const portfolioTotals = visibleProjects.reduce(
    (acc, p) => {
      const f = finMap.get(p.id);
      const curr = f?.currency ?? p.currency;
      const toBase = (v: number) => convertToBaseCurrency(v, curr, baseCurrency, snapshot.exchangeRates);
      const budget = toBase(f?.budget ?? p.approvedBudget);
      const ytd = toBase(f?.ytdBooked ?? 0);
      const committed = toBase(f?.committed ?? 0);
      const remaining = toBase(f?.remainingToCommit ?? Math.max(0, p.approvedBudget - (f?.committed ?? 0)));
      const forecast = toBase(f?.forecast ?? (f?.committed ?? 0) + (f?.remainingToCommit ?? p.approvedBudget));
      const deviation = forecast - budget;
      return {
        budget: acc.budget + budget,
        ytd: acc.ytd + ytd,
        committed: acc.committed + committed,
        remaining: acc.remaining + remaining,
        forecast: acc.forecast + forecast,
        deviation: acc.deviation + deviation,
      };
    },
    { budget: 0, ytd: 0, committed: 0, remaining: 0, forecast: 0, deviation: 0 },
  );

  // Modal edição financeira do projeto
  const [editProject, setEditProject] = useState<Project | null>(null);
  const [finForm, setFinForm] = useState({
    currency: baseCurrency,
    budget: 0,
    ytdBooked: 0,
    committed: 0,
    remainingToCommit: 0,
    manualRemainingOverride: false,
    note: '',
  });

  const openEditFin = (p: Project) => {
    const f = finMap.get(p.id);
    setEditProject(p);
    setFinForm({
      currency: f?.currency ?? p.currency,
      budget: f?.budget ?? p.approvedBudget,
      ytdBooked: f?.ytdBooked ?? 0,
      committed: f?.committed ?? 0,
      remainingToCommit: f?.remainingToCommit ?? Math.max(0, p.approvedBudget - (f?.committed ?? 0)),
      manualRemainingOverride: f?.manualRemainingOverride ?? false,
      note: '',
    });
  };

  const previewCalc = calculateFinancialMetrics({
    budget: Number(finForm.budget) || 0,
    ytdBooked: Number(finForm.ytdBooked) || 0,
    committed: Number(finForm.committed) || 0,
    remainingToCommit: Number(finForm.remainingToCommit) || 0,
    manualRemainingOverride: finForm.manualRemainingOverride,
  });

  const saveProjectFinancial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProject) return;
    try {
      await saveFinancialInFirestore(
        snapshot.organization.id,
        editProject.id,
        {
          currency: finForm.currency,
          budget: Number(finForm.budget) || 0,
          ytdBooked: Number(finForm.ytdBooked) || 0,
          committed: Number(finForm.committed) || 0,
          remainingToCommit: Number(finForm.remainingToCommit) || 0,
          manualRemainingOverride: finForm.manualRemainingOverride,
          note: finForm.note || tr('Atualização financeira manual', 'Manual financial update'),
        },
        user,
      );
      await onRefresh();
      setEditProject(null);
      onNotify(
        'success',
        tr(
          `Indicadores financeiros de ${editProject.code} atualizados.`,
          `Financial indicators for ${editProject.code} updated.`,
        ),
      );
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao atualizar financeiro.', 'Failed to update financials.')),
      );
    }
  };

  // Taxas de câmbio (sincronizado com cotações reais do snapshot)
  const [ratesModalOpen, setRatesModalOpen] = useState(false);
  const selectableCurrencies = CURRENCIES.filter((c) => c !== baseCurrency);
  const [rateCurrency, setRateCurrency] = useState<string>(selectableCurrencies[0] ?? 'USD');
  const [rateValue, setRateValue] = useState<number>(1);

  useEffect(() => {
    const found = snapshot.exchangeRates.find(
      (r) => r.currency.toUpperCase() === rateCurrency.toUpperCase(),
    );
    if (found) {
      setRateValue(found.rateToBase);
    }
  }, [rateCurrency, snapshot.exchangeRates]);

  const handleSyncLiveRates = async () => {
    setSyncingFx(true);
    try {
      const res = await syncExchangeRatesInFirestore(
        snapshot.organization.id,
        baseCurrency,
        snapshot.exchangeRates,
        true,
      );
      await onRefresh();
      onNotify(
        'success',
        tr(
          `Câmbio atualizado em tempo real (${res.source}, ref. ${res.rateDate}).`,
          `Live exchange rates synced (${res.source}, ref. ${res.rateDate}).`,
        ),
      );
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(
          err,
          tr('Não foi possível sincronizar cotações ao vivo.', 'Failed to sync live market rates.'),
        ),
      );
    } finally {
      setSyncingFx(false);
    }
  };

  const saveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveExchangeRateInFirestore(
        snapshot.organization.id,
        rateCurrency,
        Number(rateValue),
        user,
      );
      await onRefresh();
      onNotify('success', tr(`Taxa ${rateCurrency} atualizada.`, `Rate ${rateCurrency} updated.`));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar câmbio.', 'Failed to save exchange rate.')));
    }
  };

  // Importação Excel
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rows = await parseFinancialExcelFile(file);
      if (rows.length === 0) {
        onNotify('error', tr('Nenhuma linha válida encontrada na planilha.', 'No valid rows found in spreadsheet.'));
        return;
      }
      const res = await importFinancialRowsInFirestore(
        snapshot.organization.id,
        rows,
        snapshot,
        user,
      );
      await onRefresh();
      onNotify(
        res.errors.length ? 'info' : 'success',
        tr(
          `${res.updatedCount} projeto(s) importados.${res.errors.length ? ` Avisos: ${res.errors.join(' ')}` : ''}`,
          `${res.updatedCount} project(s) imported.${res.errors.length ? ` Warnings: ${res.errors.join(' ')}` : ''}`,
        ),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao importar planilha.', 'Failed to import spreadsheet.')));
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Agrupamentos para Unidade e Programa
  const groupSummary = (keyFn: (p: Project) => { key: string; label: string }) => {
    const map = new Map<
      string,
      { label: string; budget: number; ytd: number; committed: number; remaining: number; forecast: number; deviation: number }
    >();
    for (const p of visibleProjects) {
      const { key, label } = keyFn(p);
      const f = finMap.get(p.id);
      const curr = f?.currency ?? p.currency;
      const toBase = (v: number) => convertToBaseCurrency(v, curr, baseCurrency, snapshot.exchangeRates);
      const b = toBase(f?.budget ?? p.approvedBudget);
      const y = toBase(f?.ytdBooked ?? 0);
      const c = toBase(f?.committed ?? 0);
      const r = toBase(f?.remainingToCommit ?? Math.max(0, p.approvedBudget - (f?.committed ?? 0)));
      const fc = toBase(f?.forecast ?? (f?.committed ?? 0) + (f?.remainingToCommit ?? p.approvedBudget));
      const cur = map.get(key) || { label, budget: 0, ytd: 0, committed: 0, remaining: 0, forecast: 0, deviation: 0 };
      map.set(key, {
        label,
        budget: cur.budget + b,
        ytd: cur.ytd + y,
        committed: cur.committed + c,
        remaining: cur.remaining + r,
        forecast: cur.forecast + fc,
        deviation: cur.deviation + (fc - b),
      });
    }
    return Array.from(map.values());
  };

  const unitGroups = groupSummary((p) => ({
    key: p.unitId,
    label: unitMap.get(p.unitId)?.name ?? tr('Sem unidade', 'No unit'),
  }));
  const programGroups = groupSummary((p) => ({
    key: p.programId ?? 'INDEP',
    label: p.programId
      ? progMap.get(p.programId)?.name ?? tr('Programa', 'Program')
      : tr('Projetos Independentes', 'Independent Projects'),
  }));

  const foreignRates = snapshot.exchangeRates.filter(
    (r) => r.currency.toUpperCase() !== baseCurrency.toUpperCase(),
  );
  const latestFxUpdate = foreignRates.reduce<string | null>((latest, r) => {
    if (!r.updatedAt) return latest;
    return !latest || r.updatedAt > latest ? r.updatedAt : latest;
  }, null);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Controle Financeiro do Portfólio', 'Portfolio Financial Control')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              'Forecast = Committed + Remaining to Commit · Desvio = Forecast − Budget · YTD nunca somado ao Committed.',
              'Forecast = Committed + Remaining to Commit · Variance = Forecast − Budget · YTD never added to Committed.',
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingFx}
            onClick={handleSyncLiveRates}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 text-xs font-semibold hover:bg-sky-100 dark:hover:bg-sky-900/60 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingFx ? 'animate-spin' : ''}`} />
            {syncingFx
              ? tr('Sincronizando Câmbio...', 'Syncing FX...')
              : tr('Atualizar Câmbio Agora', 'Sync Live FX')}
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setRatesModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <Globe2 className="w-3.5 h-3.5" />
                {tr('Taxas de Câmbio', 'Exchange Rates')}
              </button>
              <button
                type="button"
                onClick={() => downloadFinancialTemplateExcel(visibleProjects, snapshot)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                {tr('Modelo Excel', 'Excel Template')}
              </button>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {tr('Importar Excel', 'Import Excel')}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleExcelFile}
                  className="hidden"
                />
              </label>
            </>
          )}
          {user.canExport && (
            <>
              <button
                type="button"
                onClick={() =>
                  exportPortfolioToExcel({
                    snapshot,
                    filters,
                    filteredProjects: visibleProjects,
                    reportTitle: tr('Financeiro-Portfolio', 'Portfolio-Financials'),
                    lang,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                {tr('Exportar Excel', 'Export Excel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const artifact = await exportPortfolioToPDF({
                      snapshot,
                      filters,
                      filteredProjects: visibleProjects,
                      reportTitle: tr('Relatório Financeiro', 'Financial Report'),
                      reportType: 'financial-portfolio',
                      lang,
                    });
                    try {
                      await archiveReportInFirestore(snapshot.organization, artifact, user);
                      await onRefresh();
                    } catch {
                      // Non-blocking history write
                    }
                    onNotify('success', tr('Relatório Financeiro exportado em PDF.', 'Financial Report exported to PDF.'));
                  } catch (err) {
                    onNotify('error', formatReadableFirebaseError(err, tr('Erro ao exportar PDF.', 'Failed to export PDF.')));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
              >
                <FileDown className="w-3.5 h-3.5" />
                {tr('Exportar PDF', 'Export PDF')}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Barra de Cotações em Tempo Real */}
      {foreignRates.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-[#0F2942] dark:text-sky-300 inline-flex items-center gap-1.5">
              <Globe2 className="w-3.5 h-3.5" />
              {tr(`Câmbio Automático (Base ${baseCurrency}):`, `Live FX Rates (Base ${baseCurrency}):`)}
            </span>
            {foreignRates.map((r) => (
              <span
                key={r.id}
                className="px-2.5 py-1 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
                title={trEnum(r.updatedBy)}
              >
                1 {r.currency} = <strong>{Number(r.rateToBase).toFixed(4)}</strong> {baseCurrency}
              </span>
            ))}
          </div>
          {latestFxUpdate && (
            <span className="text-[11px] text-slate-500">
              {tr('Última atualização:', 'Last synced:')} {formatDateTimeBR(latestFxUpdate, lang)}
            </span>
          )}
        </div>
      )}

      {/* Consolidação Geral na Moeda Base */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {[
          [tr('Budget Total', 'Total Budget'), portfolioTotals.budget, 'text-[#0F2942] dark:text-white'],
          ['YTD (Booked)', portfolioTotals.ytd, 'text-slate-700 dark:text-slate-200'],
          ['Committed', portfolioTotals.committed, 'text-sky-700 dark:text-sky-400'],
          ['Remaining to Commit', portfolioTotals.remaining, 'text-slate-700 dark:text-slate-200'],
          [tr('Forecast Total', 'Total Forecast'), portfolioTotals.forecast, 'text-[#0F2942] dark:text-white'],
        ].map(([label, val, cls]) => (
          <div
            key={String(label)}
            className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-2"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              {label} ({baseCurrency})
            </div>
            <div
              className={`text-[clamp(1.125rem,1.45vw,1.375rem)] leading-tight font-bold font-mono tabular-nums whitespace-nowrap tracking-tight ${cls}`}
            >
              {formatCurrency(Number(val), baseCurrency, lang, 0)}
            </div>
          </div>
        ))}
        {(() => {
          const dev = formatExpectedDeviation(portfolioTotals.deviation, baseCurrency, lang, 0);
          return (
            <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-2">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                {tr('Desvio Esperado', 'Expected Variance')} ({baseCurrency})
              </div>
              <div
                className={`text-[clamp(1.125rem,1.45vw,1.375rem)] leading-tight font-bold font-mono tabular-nums whitespace-nowrap tracking-tight ${dev.colorClass}`}
              >
                {dev.text}
              </div>
            </div>
          );
        })()}
      </div>

      {/* Filtros & Alternador de Consolidação */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg">
          {(
            [
              ['project', tr('Por Projeto', 'By Project')],
              ['program', tr('Por Programa', 'By Program')],
              ['unit', tr('Por Unidade', 'By Unit')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setViewMode(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                viewMode === id
                  ? 'bg-white dark:bg-slate-800 text-[#0F2942] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          value={unitFilter}
          onChange={(e) => setUnitFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        >
          <option value="ALL">{tr('ALL (Todas as Unidades)', 'ALL (All Units)')}</option>
          {snapshot.units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.code} · {u.name}
            </option>
          ))}
        </select>
      </div>

      {/* Tabela Principal */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          {viewMode === 'project' ? (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Projeto', 'Project')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Moeda', 'Currency')}</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">Budget</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">YTD (Booked)</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">Committed</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">Remaining</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">Forecast</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">{tr('Desvio Esperado', 'Expected Variance')}</th>
                  {isAdmin && <th className="text-right px-4 py-3 font-semibold">{tr('Editar', 'Edit')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {visibleProjects.map((p) => {
                  const f = finMap.get(p.id);
                  const curr = f?.currency ?? p.currency;
                  const budget = f?.budget ?? p.approvedBudget;
                  const ytd = f?.ytdBooked ?? 0;
                  const committed = f?.committed ?? 0;
                  const remaining = f?.remainingToCommit ?? Math.max(0, budget - committed);
                  const forecast = f?.forecast ?? committed + remaining;
                  const deviation = f?.expectedDeviation ?? forecast - budget;
                  const devFmt = formatExpectedDeviation(deviation, curr, lang, 0);
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold">{p.code} · {p.name}</div>
                        <div className="text-[11px] text-slate-500">{unitMap.get(p.unitId)?.name ?? '—'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">{curr}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(budget, curr, lang, 0)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(ytd, curr, lang, 0)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(committed, curr, lang, 0)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(remaining, curr, lang, 0)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold whitespace-nowrap">{formatCurrency(forecast, curr, lang, 0)}</td>
                      <td className={`px-4 py-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${devFmt.colorClass}`}>
                        {devFmt.text}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openEditFin(p)}
                            className="p-1 text-sky-600 hover:text-sky-800"
                            title={tr('Atualizar financeiro', 'Edit financials')}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">
                    {viewMode === 'unit' ? tr('Unidade', 'Unit') : tr('Programa', 'Program')} ({baseCurrency})
                  </th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">Budget</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">YTD (Booked)</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">Committed</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">Remaining</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">Forecast</th>
                  <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">{tr('Desvio', 'Variance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {(viewMode === 'unit' ? unitGroups : programGroups).map((g) => {
                  const devFmt = formatExpectedDeviation(g.deviation, baseCurrency, lang, 0);
                  return (
                    <tr key={g.label}>
                      <td className="px-4 py-3 font-semibold">{g.label}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(g.budget, baseCurrency, lang, 0)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(g.ytd, baseCurrency, lang, 0)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(g.committed, baseCurrency, lang, 0)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(g.remaining, baseCurrency, lang, 0)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold whitespace-nowrap">{formatCurrency(g.forecast, baseCurrency, lang, 0)}</td>
                      <td className={`px-4 py-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${devFmt.colorClass}`}>
                        {devFmt.text}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Histórico Financeiro */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">
            {tr('Histórico de Atualizações Financeiras', 'Financial Update History')}
          </h2>
        </div>
        <div className="overflow-x-auto max-h-72">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-2.5">{tr('Data/Hora', 'Date/Time')}</th>
                <th className="text-left px-4 py-2.5">{tr('Projeto', 'Project')}</th>
                <th className="text-left px-4 py-2.5">{tr('Origem', 'Source')}</th>
                <th className="text-right px-4 py-2.5 whitespace-nowrap">Budget</th>
                <th className="text-right px-4 py-2.5 whitespace-nowrap">Forecast</th>
                <th className="text-right px-4 py-2.5 whitespace-nowrap">{tr('Desvio', 'Variance')}</th>
                <th className="text-left px-4 py-2.5">{tr('Responsável / Nota', 'Owner / Note')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {snapshot.financialHistory.slice(0, 30).map((fh) => {
                const prj = snapshot.projects.find((x) => x.id === fh.projectId);
                const devFmt = formatExpectedDeviation(fh.expectedDeviation, fh.currency, lang, 0);
                return (
                  <tr key={fh.id}>
                    <td className="px-4 py-2 tabular-nums whitespace-nowrap">{formatDateTimeBR(fh.createdAt, lang)}</td>
                    <td className="px-4 py-2 font-mono whitespace-nowrap">{prj?.code ?? '—'}</td>
                    <td className="px-4 py-2">{trEnum(fh.source)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(fh.budget, fh.currency, lang, 0)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap">{formatCurrency(fh.forecast, fh.currency, lang, 0)}</td>
                    <td className={`px-4 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${devFmt.colorClass}`}>
                      {devFmt.text}
                    </td>
                    <td className="px-4 py-2 text-slate-500">
                      {fh.changedByName} · {fh.note}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Edição Financeira */}
      <Modal
        open={Boolean(editProject)}
        title={
          editProject
            ? tr(
                `Atualizar Financeiro — ${editProject.code} ${editProject.name}`,
                `Edit Financials — ${editProject.code} ${editProject.name}`,
              )
            : ''
        }
        subtitle={tr(
          'Fórmulas aplicadas automaticamente: Forecast = Committed + Remaining to Commit.',
          'Auto-calculated formulas: Forecast = Committed + Remaining to Commit.',
        )}
        onClose={() => setEditProject(null)}
      >
        <form onSubmit={saveProjectFinancial} className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Moeda', 'Currency')}</label>
              <select
                value={finForm.currency}
                onChange={(e) => setFinForm({ ...finForm, currency: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Budget (Orçamento)', 'Budget')}</label>
              <DecimalInput
                value={finForm.budget}
                onChange={(val) => setFinForm({ ...finForm, budget: val })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">YTD (Booked)</label>
              <DecimalInput
                value={finForm.ytdBooked}
                onChange={(val) => setFinForm({ ...finForm, ytdBooked: val })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Committed</label>
              <DecimalInput
                value={finForm.committed}
                onChange={(val) => setFinForm({ ...finForm, committed: val })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={finForm.manualRemainingOverride}
                onChange={(e) => setFinForm({ ...finForm, manualRemainingOverride: e.target.checked })}
              />
              {tr(
                'Informar Remaining to Commit manualmente (caso contrário: Budget − Committed)',
                'Override Remaining to Commit manually (otherwise: Budget − Committed)',
              )}
            </label>
            {finForm.manualRemainingOverride && (
              <DecimalInput
                value={finForm.remainingToCommit}
                onChange={(val) => setFinForm({ ...finForm, remainingToCommit: val })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            )}
            <div className="grid grid-cols-3 gap-3 pt-2 text-xs">
              <div>
                <span className="text-slate-500">Remaining:</span>{' '}
                <strong className="font-mono">{formatCurrency(previewCalc.remainingToCommit, finForm.currency, lang)}</strong>
              </div>
              <div>
                <span className="text-slate-500">Forecast:</span>{' '}
                <strong className="font-mono">{formatCurrency(previewCalc.forecast, finForm.currency, lang)}</strong>
              </div>
              <div>
                <span className="text-slate-500">{tr('Desvio Esperado:', 'Expected Variance:')}</span>{' '}
                {(() => {
                  const dev = formatExpectedDeviation(previewCalc.expectedDeviation, finForm.currency, lang);
                  return <strong className={`font-mono ${dev.colorClass}`}>{dev.text}</strong>;
                })()}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">{tr('Observação / Justificativa', 'Notes / Rationale')}</label>
            <input
              type="text"
              value={finForm.note}
              onChange={(e) => setFinForm({ ...finForm, note: e.target.value })}
              placeholder={tr('Motivo da revisão financeira', 'Reason for financial revision')}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditProject(null)} className="px-4 py-2 rounded-lg border text-xs font-semibold">
              {tr('Cancelar', 'Cancel')}
            </button>
            <button type="submit" className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar Valores', 'Save Values')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Taxas de Câmbio */}
      <Modal
        open={ratesModalOpen}
        title={tr(`Taxas de Câmbio (Base: ${baseCurrency})`, `Exchange Rates (Base: ${baseCurrency})`)}
        subtitle={tr(
          'Sincronizado automaticamente com cotações de mercado em tempo real; ajuste manualmente se necessário.',
          'Automatically synced with live market rates; override manually if needed.',
        )}
        onClose={() => setRatesModalOpen(false)}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800">
            <span className="text-xs text-sky-900 dark:text-sky-200">
              {tr('Atualizar cotações oficiais de mercado agora', 'Refresh live market exchange rates now')}
            </span>
            <button
              type="button"
              disabled={syncingFx}
              onClick={handleSyncLiveRates}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingFx ? 'animate-spin' : ''}`} />
              {syncingFx ? tr('Atualizando...', 'Syncing...') : tr('Sincronizar Agora', 'Sync Now')}
            </button>
          </div>

          <form onSubmit={saveRate} className="grid grid-cols-3 gap-2 items-end">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Moeda', 'Currency')}</label>
              <select
                value={rateCurrency}
                onChange={(e) => setRateCurrency(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {CURRENCIES.filter((c) => c !== baseCurrency).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {tr(`Taxa para ${baseCurrency}`, `Rate to ${baseCurrency}`)}
              </label>
              <DecimalInput
                decimals={4}
                required
                value={rateValue}
                onChange={(val) => setRateValue(val)}
                placeholder="1,0000"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar Ajuste', 'Save Override')}
            </button>
          </form>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {snapshot.exchangeRates.map((r) => (
              <div key={r.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="font-mono font-semibold">1 {r.currency}</span>
                <span className="font-mono">
                  = {Number(r.rateToBase).toFixed(4)} {baseCurrency}
                </span>
                <span className="text-[11px] text-slate-500 text-right">
                  {trEnum(r.updatedBy)} · {formatDateTimeBR(r.updatedAt, lang)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
}
