import React, { useState } from 'react';
import {
  FileDown,
  FileSpreadsheet,
  Edit3,
  AlertTriangle,
  Clock,
  Gavel,
  FolderKanban,
  ArrowUpRight,
} from 'lucide-react';
import { exportPortfolioToExcel, exportPortfolioToPDF } from '../../lib/exports';
import {
  archiveReportInFirestore,
  formatReadableFirebaseError,
  saveExecutiveSummaryInFirestore,
  updateDecisionInFirestore,
} from '../../lib/ppmService';
import {
  convertToBaseCurrency,
  filterProjects,
  formatCompactCurrency,
  formatDateBR,
  formatExpectedDeviation,
  formatIsoWeekLabel,
  getStatusBadgeClass,
} from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import type {
  BoardDecision,
  DashboardFilters,
  ExecutiveSummary,
  PortfolioSnapshot,
  UserAccount,
} from '../../types/ppm';
import { calculateExpectedDeviation, DECISION_STATUSES, PROJECT_STATUSES } from '../../types/ppm';
import { Modal } from '../ui/ToastAndModal';
import { FilterBar } from './FilterBar';

export function ExecutiveDashboard({
  snapshot,
  user,
  filters,
  onChangeFilters,
  onResetFilters,
  onOpenProject,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  filters: DashboardFilters;
  onChangeFilters: (next: DashboardFilters) => void;
  onResetFilters: () => void;
  onOpenProject: (projectId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const isAdmin = user.role === 'ADMINISTRATIVO';
  const baseCurrency = snapshot.organization.baseCurrency;

  const filteredProjects = filterProjects(snapshot.projects, filters, false);
  const filteredProjectIds = new Set(filteredProjects.map((p) => p.id));
  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));

  const criticalProjects = filteredProjects.filter(
    (p) => p.status === 'Crítico' || p.status === 'Atrasado',
  );
  const openCriticalPoints = snapshot.criticalPoints.filter(
    (c) => filteredProjectIds.has(c.projectId) && c.status !== 'Resolvido',
  );
  const pendingActions = snapshot.actions.filter(
    (a) =>
      filteredProjectIds.has(a.projectId) &&
      a.status !== 'Concluída' &&
      a.status !== 'Cancelada',
  );
  const overdueActions = pendingActions.filter((a) => a.status === 'Vencida');
  const pendingDecisions = snapshot.decisions.filter(
    (d) =>
      filteredProjectIds.has(d.projectId) &&
      (d.status === 'Pendente' || d.status === 'Em andamento'),
  );

  // Último reporte por projeto (priorizando o período filtrado)
  const latestUpdateByProj = new Map<string, (typeof snapshot.weeklyUpdates)[number]>();
  for (const u of snapshot.weeklyUpdates) {
    if (!filteredProjectIds.has(u.projectId)) continue;
    if (u.referencePeriod === filters.referencePeriod) {
      if (!latestUpdateByProj.has(u.projectId)) latestUpdateByProj.set(u.projectId, u);
    }
  }
  for (const u of snapshot.weeklyUpdates) {
    if (!filteredProjectIds.has(u.projectId)) continue;
    if (!latestUpdateByProj.has(u.projectId)) latestUpdateByProj.set(u.projectId, u);
  }

  // Resumo Executivo do período
  const currentSummary: ExecutiveSummary | undefined = snapshot.executiveSummaries.find(
    (s) => s.referencePeriod === filters.referencePeriod,
  );

  // Consolidação financeira por unidade (convertida para moeda base)
  const finMap = new Map(snapshot.financials.map((f) => [f.projectId, f]));
  const unitFinanceTotals = new Map<string, { name: string; budget: number; forecast: number; ytd: number }>();
  for (const p of filteredProjects) {
    const f = finMap.get(p.id);
    const curr = f?.currency ?? p.currency;
    const budget = convertToBaseCurrency(f?.budget ?? p.approvedBudget, curr, baseCurrency, snapshot.exchangeRates);
    const forecast = convertToBaseCurrency(
      f?.forecast ?? p.approvedBudget,
      curr,
      baseCurrency,
      snapshot.exchangeRates,
    );
    const ytd = convertToBaseCurrency(f?.ytdBooked ?? 0, curr, baseCurrency, snapshot.exchangeRates);
    const uName = unitMap.get(p.unitId)?.name ?? tr('Sem unidade', 'No unit');
    const prev = unitFinanceTotals.get(p.unitId) || { name: uName, budget: 0, forecast: 0, ytd: 0 };
    unitFinanceTotals.set(p.unitId, {
      name: uName,
      budget: prev.budget + budget,
      forecast: prev.forecast + forecast,
      ytd: prev.ytd + ytd,
    });
  }
  const unitFinanceList = Array.from(unitFinanceTotals.values()).map((u) => ({
    ...u,
    deviation: calculateExpectedDeviation(u.budget, u.forecast),
  }));
  const totalPortfolioBudget = unitFinanceList.reduce((sum, u) => sum + u.budget, 0);
  const totalPortfolioForecast = unitFinanceList.reduce((sum, u) => sum + u.forecast, 0);
  const totalPortfolioDeviation = calculateExpectedDeviation(totalPortfolioBudget, totalPortfolioForecast);
  const portfolioDevPres = formatExpectedDeviation(totalPortfolioDeviation, baseCurrency, lang, 0);
  const maxUnitFinance = Math.max(1, ...unitFinanceList.map((x) => Math.max(x.budget, x.forecast)));

  // Modal editar Resumo Executivo
  const [execModalOpen, setExecModalOpen] = useState(false);
  const [execForm, setExecForm] = useState({
    mainEvents: '',
    keyAdvances: '',
    deviations: '',
    criticalProjectsNote: '',
    managementPriorities: '',
    boardInterventions: '',
  });
  const [savingExec, setSavingExec] = useState(false);

  const openExecModal = () => {
    setExecForm({
      mainEvents: currentSummary?.mainEvents ?? '',
      keyAdvances: currentSummary?.keyAdvances ?? '',
      deviations: currentSummary?.deviations ?? '',
      criticalProjectsNote: currentSummary?.criticalProjectsNote ?? '',
      managementPriorities: currentSummary?.managementPriorities ?? '',
      boardInterventions: currentSummary?.boardInterventions ?? '',
    });
    setExecModalOpen(true);
  };

  const saveExecSummary = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingExec(true);
    try {
      await saveExecutiveSummaryInFirestore(
        snapshot.organization.id,
        {
          referencePeriod: filters.referencePeriod,
          ...execForm,
        },
        user,
      );
      await onRefresh();
      setExecModalOpen(false);
      onNotify('success', tr('Resumo executivo atualizado.', 'Executive summary updated.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar resumo executivo.', 'Failed to save summary.')));
    } finally {
      setSavingExec(false);
    }
  };

  // Modal deliberar decisão diretamente do dashboard
  const [decModal, setDecModal] = useState<BoardDecision | null>(null);
  const [decStatus, setDecStatus] = useState<BoardDecision['status']>('Aprovada');
  const [decTaken, setDecTaken] = useState('');
  const [decSaving, setDecSaving] = useState(false);

  const openDecisionModal = (d: BoardDecision) => {
    setDecModal(d);
    setDecStatus(d.status === 'Pendente' ? 'Aprovada' : d.status);
    setDecTaken(d.decisionTaken);
  };

  const submitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decModal) return;
    setDecSaving(true);
    try {
      await updateDecisionInFirestore(snapshot.organization.id, decModal.id, {
        status: decStatus,
        decisionTaken: decTaken,
      });
      await onRefresh();
      setDecModal(null);
      onNotify('success', tr('Deliberação registrada.', 'Decision recorded.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao registrar decisão.', 'Failed to save decision.')));
    } finally {
      setDecSaving(false);
    }
  };

  const handleExportPDF = async () => {
    try {
      const artifact = await exportPortfolioToPDF({
        snapshot,
        filters,
        filteredProjects,
        reportTitle: tr('Reporte Executivo Semanal', 'Weekly Executive Report'),
        reportType: 'weekly-consolidated',
        lang,
      });
      try {
        await archiveReportInFirestore(snapshot.organization, artifact, user);
        await onRefresh();
      } catch {
        // Histórico secundário não bloqueia o download do PDF já gerado
      }
      onNotify('success', tr('Relatório PDF gerado com os filtros ativos.', 'PDF report generated with active filters.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao gerar PDF.', 'Failed to generate PDF.')));
    }
  };

  const handleExportExcel = () => {
    exportPortfolioToExcel({
      snapshot,
      filters,
      filteredProjects,
      reportTitle: tr('Reporte Executivo Semanal', 'Executive Weekly Report'),
      lang,
    });
    onNotify('success', tr('Planilha Excel exportada com os filtros ativos.', 'Excel workbook exported with active filters.'));
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho Executivo */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white tracking-tight">
            {tr('Painel Executivo do Portfólio', 'Executive Portfolio Dashboard')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {snapshot.organization.name} · {tr('Período', 'Period')} {formatIsoWeekLabel(filters.referencePeriod, lang)} ·{' '}
            {filters.unitId === 'ALL'
              ? tr('Visão Consolidada (ALL)', 'Consolidated View (ALL)')
              : unitMap.get(filters.unitId)?.name ?? tr('Unidade', 'Unit')}
          </p>
        </div>

        {user.canExport && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              {tr('Exportar Excel', 'Export Excel')}
            </button>
            <button
              type="button"
              onClick={handleExportPDF}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap"
            >
              <FileDown className="w-4 h-4" />
              {tr('EXPORTAR PDF', 'EXPORT PDF')}
            </button>
          </div>
        )}
      </div>

      {/* Filtros Dinâmicos */}
      <FilterBar
        snapshot={snapshot}
        filters={filters}
        onChange={onChangeFilters}
        onReset={onResetFilters}
      />

      {/* 4 KPI Cards Principais */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {tr('PROJETOS MONITORADOS', 'MONITORED PROJECTS')}
            </span>
            <FolderKanban className="w-4 h-4 text-[#0F2942] dark:text-sky-400" />
          </div>
          <div className="mt-3 text-3xl font-bold tabular-figures text-[#0F2942] dark:text-white">
            {filteredProjects.length}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {filteredProjects.filter((p) => p.status === 'No prazo' || p.status === 'Concluído').length}{' '}
            {tr('em conformidade', 'on track / completed')}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {tr('PROJETOS CRÍTICOS', 'CRITICAL PROJECTS')}
            </span>
            <AlertTriangle className="w-4 h-4 text-red-600" />
          </div>
          <div className="mt-3 text-3xl font-bold tabular-figures text-red-600 dark:text-red-400">
            {criticalProjects.length}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr('Classificados como Crítico ou Atrasado', 'Classified as Critical or Delayed')}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {tr('AÇÕES VENCIDAS', 'OVERDUE ACTIONS')}
            </span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-3 text-3xl font-bold tabular-figures text-amber-600 dark:text-amber-400">
            {overdueActions.length}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(`De ${pendingActions.length} ações abertas no filtro`, `Out of ${pendingActions.length} open actions`)}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {tr('DECISÕES DA DIRETORIA', 'BOARD DECISIONS')}
            </span>
            <Gavel className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          </div>
          <div className="mt-3 text-3xl font-bold tabular-figures text-[#0F2942] dark:text-sky-400">
            {pendingDecisions.length}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr('Pendentes ou em deliberação executiva', 'Pending or under executive review')}
          </p>
        </div>
      </div>

      {/* Gráficos Objetivos (Distribuição de Status & Comparativo Financeiro por Unidade) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
            {tr('Distribuição de Status do Portfólio', 'Portfolio Status Distribution')}
          </h2>
          {filteredProjects.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              {tr('Nenhum projeto para os filtros selecionados.', 'No projects match the selected filters.')}
            </p>
          ) : (
            <div className="space-y-3">
              {PROJECT_STATUSES.map((st) => {
                const count = filteredProjects.filter((p) => p.status === st).length;
                if (count === 0) return null;
                const pct = Math.round((count / filteredProjects.length) * 100);
                const barColor =
                  st === 'No prazo' || st === 'Concluído'
                    ? 'bg-emerald-600'
                    : st === 'Atenção'
                      ? 'bg-amber-500'
                      : st === 'Crítico' || st === 'Atrasado'
                        ? 'bg-red-600'
                        : 'bg-slate-400';
                return (
                  <div key={st} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-200">{trEnum(st)}</span>
                      <span className="tabular-figures text-slate-500 dark:text-slate-400">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {tr(`Budget vs. Forecast por Unidade (${baseCurrency})`, `Budget vs. Forecast by Unit (${baseCurrency})`)}
            </h2>
            <span className="text-[11px] text-slate-500">
              {tr('Desvio Esperado Total:', 'Total Expected Deviation:')}{' '}
              <strong className={`font-mono tabular-nums ${portfolioDevPres.colorClass}`}>
                {portfolioDevPres.text}
              </strong>
            </span>
          </div>
          {unitFinanceList.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              {tr('Sem dados financeiros no recorte atual.', 'No financial data in current selection.')}
            </p>
          ) : (
            <div className="space-y-4">
              {unitFinanceList.map((u) => {
                const budgetW = Math.round((u.budget / maxUnitFinance) * 100);
                const forecastW = Math.round((u.forecast / maxUnitFinance) * 100);
                const overBudget = u.forecast > u.budget;
                const unitDev = formatExpectedDeviation(u.deviation, baseCurrency, lang, 0);
                return (
                  <div key={u.name} className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate pr-2">{u.name}</span>
                      <span className="tabular-figures text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        Budget {formatCompactCurrency(u.budget, baseCurrency, lang)} · Forecast{' '}
                        <span className={overBudget ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-emerald-600 dark:text-emerald-400 font-semibold'}>
                          {formatCompactCurrency(u.forecast, baseCurrency, lang)}
                        </span>
                        {' · '}
                        <span className={`font-mono font-semibold ${unitDev.colorClass}`}>
                          {unitDev.text}
                        </span>
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded overflow-hidden">
                        <div className="h-full bg-[#0F2942] dark:bg-sky-500 rounded" style={{ width: `${budgetW}%` }} />
                      </div>
                      <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded overflow-hidden">
                        <div
                          className={`h-full rounded ${overBudget ? 'bg-red-500' : 'bg-emerald-500'}`}
                          style={{ width: `${forecastW}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* A. RESUMO EXECUTIVO */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-bold text-[#0F2942] dark:text-white">
              {tr(
                `A. Resumo Executivo (${formatIsoWeekLabel(filters.referencePeriod, lang)})`,
                `A. Executive Summary (${formatIsoWeekLabel(filters.referencePeriod, lang)})`,
              )}
            </h2>
            {currentSummary && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {tr('Atualizado por', 'Updated by')} {currentSummary.updatedByName} {tr('em', 'on')}{' '}
                {formatDateBR(currentSummary.updatedAt, lang)}
              </p>
            )}
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={openExecModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Edit3 className="w-3.5 h-3.5" />
              {currentSummary ? tr('Editar Resumo', 'Edit Summary') : tr('Registrar Resumo', 'Add Summary')}
            </button>
          )}
        </div>

        {!currentSummary ? (
          <p className="text-xs text-slate-500 py-5">
            {tr(
              `Nenhum resumo executivo registrado pelo PMO para o período ${filters.referencePeriod}.`,
              `No executive summary recorded by PMO for period ${filters.referencePeriod}.`,
            )}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-4 text-xs">
            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1">
                {tr('Principais Acontecimentos', 'Key Events')}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{currentSummary.mainEvents || '—'}</p>
            </div>
            <div>
              <div className="font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
                {tr('Avanços Relevantes', 'Key Milestones & Progress')}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{currentSummary.keyAdvances || '—'}</p>
            </div>
            <div>
              <div className="font-semibold text-amber-700 dark:text-amber-400 mb-1">
                {tr('Desvios Identificados', 'Identified Deviations')}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{currentSummary.deviations || '—'}</p>
            </div>
            <div>
              <div className="font-semibold text-red-700 dark:text-red-400 mb-1">
                {tr('Projetos Críticos', 'Critical Projects')}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{currentSummary.criticalProjectsNote || '—'}</p>
            </div>
            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1">
                {tr('Prioridades Gerenciais', 'Management Priorities')}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{currentSummary.managementPriorities || '—'}</p>
            </div>
            <div>
              <div className="font-semibold text-[#0F2942] dark:text-sky-400 mb-1">
                {tr('Intervenção da Diretoria', 'Board Intervention')}
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{currentSummary.boardInterventions || '—'}</p>
            </div>
          </div>
        )}
      </section>

      {/* B. STATUS DO PORTFÓLIO */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#0F2942] dark:text-white">
            {tr('B. Status do Portfólio', 'B. Portfolio Status')}
          </h2>
          <span className="text-xs text-slate-500 tabular-figures">
            {filteredProjects.length} {tr('projeto(s)', 'project(s)')}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">{tr('Projeto', 'Project')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Unidade', 'Unit')}</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                <th className="text-right px-4 py-3 font-semibold">{tr('Avanço', 'Progress')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Fato Relevante', 'Key Highlight')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Ponto Crítico', 'Critical Point')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Responsável', 'Manager')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Atualização', 'Updated')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredProjects.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    {tr('Nenhum projeto encontrado com os filtros aplicados.', 'No projects found for the applied filters.')}
                  </td>
                </tr>
              ) : (
                filteredProjects.map((p) => {
                  const upd = latestUpdateByProj.get(p.id);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onOpenProject(p.id)}
                          className="text-left font-semibold text-[#0F2942] dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                        >
                          <span className="font-mono text-[11px]">{p.code}</span>
                          <span>{p.name}</span>
                          <ArrowUpRight className="w-3 h-3 shrink-0" />
                        </button>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {unitMap.get(p.unitId)?.name ?? '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${getStatusBadgeClass(p.status)}`}>
                          {trEnum(p.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-figures font-semibold">
                        {p.physicalProgress}%
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-[220px] truncate" title={upd?.relevantFacts}>
                        {upd?.relevantFacts || '—'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-[220px] truncate" title={upd?.criticalPointsSummary}>
                        {upd?.criticalPointsSummary || '—'}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {p.managerName || '—'}
                      </td>
                      <td className="px-4 py-3 tabular-figures text-slate-500 whitespace-nowrap">
                        {formatDateBR(p.updatedAt, lang)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* C. PONTOS CRÍTICOS */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#0F2942] dark:text-white">
            {tr('C. Pontos Críticos em Atenção Gerencial', 'C. Critical Points Requiring Management Attention')}
          </h2>
          <span className="text-xs text-slate-500 tabular-figures">
            {openCriticalPoints.length} {tr('ativo(s)', 'active')}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">{tr('Projeto', 'Project')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Categoria', 'Category')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Descrição', 'Description')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Impacto', 'Impact')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Ação de Contenção', 'Containment Action')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Responsável', 'Owner')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Prazo', 'Deadline')}</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {openCriticalPoints.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                    {tr('Nenhum ponto crítico aberto para o recorte selecionado.', 'No open critical points for selected filters.')}
                  </td>
                </tr>
              ) : (
                openCriticalPoints.map((c) => {
                  const prj = filteredProjects.find((x) => x.id === c.projectId);
                  return (
                    <tr key={c.id}>
                      <td className="px-4 py-3 font-medium whitespace-nowrap">
                        {prj ? `${prj.code} · ${prj.name}` : '—'}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-200">{trEnum(c.category)}</td>
                      <td className="px-4 py-3 max-w-[220px]">{c.description}</td>
                      <td className="px-4 py-3 max-w-[180px] text-slate-600 dark:text-slate-400">{c.impact}</td>
                      <td className="px-4 py-3 max-w-[200px] text-slate-600 dark:text-slate-400">{c.containmentAction}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{c.responsibleName}</td>
                      <td className="px-4 py-3 tabular-figures whitespace-nowrap">{formatDateBR(c.resolutionDeadline, lang)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(c.status)}`}>
                          {trEnum(c.status)}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* D. AÇÕES PENDENTES & E. DECISÕES DA DIRETORIA */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#0F2942] dark:text-white">
              {tr('D. Ações Pendentes por Responsável', 'D. Pending Actions by Owner')}
            </h2>
            <span className="text-xs text-slate-500 tabular-figures">
              {pendingActions.length} {tr('pendente(s)', 'pending')}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold">{tr('Responsável', 'Owner')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">{tr('Ação', 'Action')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">{tr('Projeto', 'Project')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">{tr('Prazo', 'Due Date')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">{tr('Situação', 'Status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pendingActions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      {tr('Nenhuma ação pendente.', 'No pending actions.')}
                    </td>
                  </tr>
                ) : (
                  pendingActions.map((a) => {
                    const prj = filteredProjects.find((x) => x.id === a.projectId);
                    return (
                      <tr key={a.id}>
                        <td className="px-4 py-2.5 font-medium whitespace-nowrap">{a.responsibleName}</td>
                        <td className="px-4 py-2.5">
                          <span className="font-mono text-[11px] text-slate-500 mr-1.5">{a.code}</span>
                          {a.description}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{prj?.code ?? '—'}</td>
                        <td className="px-4 py-2.5 tabular-figures whitespace-nowrap">{formatDateBR(a.dueDate, lang)}</td>
                        <td className="px-4 py-2.5">
                          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(a.status)}`}>
                            {trEnum(a.status)}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#0F2942] dark:text-white">
              {tr('E. Decisões da Diretoria', 'E. Board Decisions')}
            </h2>
            <span className="text-xs text-slate-500 tabular-figures">
              {pendingDecisions.length} {tr('pendente(s)', 'pending')}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold">{tr('Projeto', 'Project')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">{tr('Decisão Necessária', 'Decision Needed')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">{tr('Prazo', 'Deadline')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                  {isAdmin && <th className="text-right px-4 py-2.5 font-semibold">{tr('Ação', 'Action')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {snapshot.decisions.filter((d) => filteredProjectIds.has(d.projectId)).length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 5 : 4} className="px-4 py-6 text-center text-slate-500">
                      {tr('Nenhuma decisão registrada no filtro atual.', 'No decisions found for current filter.')}
                    </td>
                  </tr>
                ) : (
                  snapshot.decisions
                    .filter((d) => filteredProjectIds.has(d.projectId))
                    .map((d) => {
                      const prj = filteredProjects.find((x) => x.id === d.projectId);
                      return (
                        <tr key={d.id}>
                          <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap">{prj?.code ?? '—'}</td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium">{d.description}</div>
                            {d.nonDecisionImpact && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {tr('Impacto:', 'Impact:')} {d.nonDecisionImpact}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 tabular-figures whitespace-nowrap">
                            {formatDateBR(d.deliberationDeadline, lang)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(d.status)}`}>
                              {trEnum(d.status)}
                            </span>
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => openDecisionModal(d)}
                                className="text-sky-600 dark:text-sky-400 font-semibold hover:underline"
                              >
                                {tr('Deliberar', 'Review')}
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Modal Resumo Executivo */}
      <Modal
        open={execModalOpen}
        title={tr(`Resumo Executivo — ${filters.referencePeriod}`, `Executive Summary — ${filters.referencePeriod}`)}
        subtitle={tr(
          'Síntese oficial do PMO exibida no painel principal e no relatório PDF.',
          'Official PMO synthesis shown on the dashboard and PDF executive report.',
        )}
        onClose={() => setExecModalOpen(false)}
      >
        <form onSubmit={saveExecSummary} className="space-y-4">
          {(
            [
              ['mainEvents', tr('Principais Acontecimentos', 'Key Events')],
              ['keyAdvances', tr('Avanços Relevantes', 'Key Milestones & Progress')],
              ['deviations', tr('Desvios Identificados', 'Identified Deviations')],
              ['criticalProjectsNote', tr('Projetos Críticos', 'Critical Projects')],
              ['managementPriorities', tr('Prioridades Gerenciais', 'Management Priorities')],
              ['boardInterventions', tr('Necessidades de Intervenção da Diretoria', 'Board Intervention Needs')],
            ] as const
          ).map(([field, label]) => (
            <div key={field}>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {label}
              </label>
              <textarea
                rows={2}
                value={execForm[field]}
                onChange={(e) => setExecForm({ ...execForm, [field]: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          ))}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setExecModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
            >
              {tr('Cancelar', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={savingExec}
              className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
            >
              {savingExec ? tr('Salvando...', 'Saving...') : tr('Salvar Resumo Executivo', 'Save Executive Summary')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Deliberar Decisão */}
      <Modal
        open={Boolean(decModal)}
        title={tr('Deliberação da Diretoria', 'Board Deliberation')}
        subtitle={decModal?.description}
        onClose={() => setDecModal(null)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={submitDecision} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Status da Deliberação', 'Deliberation Status')}
            </label>
            <select
              value={decStatus}
              onChange={(e) => setDecStatus(e.target.value as BoardDecision['status'])}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            >
              {DECISION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {trEnum(s)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Decisão Tomada / Direcionamento', 'Decision Taken / Direction')}
            </label>
            <textarea
              rows={3}
              required
              value={decTaken}
              onChange={(e) => setDecTaken(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDecModal(null)}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
            >
              {tr('Cancelar', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={decSaving}
              className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
            >
              {tr('Registrar Decisão', 'Record Decision')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
