import React, { useState } from 'react';
import { ClipboardCheck, AlertCircle, MessageSquare, FileDown, FileSpreadsheet, GitCompare, ArrowRightLeft } from 'lucide-react';
import { exportPortfolioToExcel, exportPortfolioToPDF } from '../../lib/exports';
import {
  formatDateBR,
  formatDateTimeBR,
  formatIsoWeekLabel,
  getAvailablePeriods,
  getCalendarDateInTimezone,
  getCurrentIsoWeekKey,
  getStatusBadgeClass,
} from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import {
  archiveReportInFirestore,
  formatReadableFirebaseError,
  reviewWeeklyUpdatePmoInFirestore,
  submitWeeklyUpdateInFirestore,
} from '../../lib/ppmService';
import type {
  CriticalPointCategory,
  DashboardFilters,
  PortfolioSnapshot,
  ProjectStatus,
  UserAccount,
  WeeklyUpdate,
} from '../../types/ppm';
import { CRITICAL_CATEGORIES, PROJECT_STATUSES } from '../../types/ppm';
import { Modal } from '../ui/ToastAndModal';

export function WeeklyReportModule({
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
  const canEdit = user.role !== 'VISUALIZADOR';

  const activeProjects = snapshot.projects.filter((p) => !p.archived);
  const periods = getAvailablePeriods(snapshot);
  const [selectedPeriod, setSelectedPeriod] = useState(
    filters.referencePeriod ||
      snapshot.organization.currentPeriod ||
      getCurrentIsoWeekKey(snapshot.organization.timezone),
  );
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjects[0]?.id ?? '');
  const [showConsolidated, setShowConsolidated] = useState(false);

  const selectedProject = activeProjects.find((p) => p.id === selectedProjectId) ?? activeProjects[0];

  const [form, setForm] = useState({
    referenceDate: getCalendarDateInTimezone(new Date(), snapshot.organization.timezone).isoDate,
    status: (selectedProject?.status ?? 'No prazo') as ProjectStatus,
    physicalProgress: String(selectedProject?.physicalProgress ?? 0),
    financialProgress: String(selectedProject?.financialProgress ?? 0),
    activitiesDone: '',
    nextActivities: '',
    relevantFacts: '',
    difficulties: '',
    criticalPointsSummary: '',
    criticalPointCategory: 'Execução' as CriticalPointCategory,
    criticalPointDeadline: '',
    risksSummary: '',
    neededActions: '',
    actionDueDate: '',
    actionResponsibleName: selectedProject?.managerName ?? user.name,
    decisionNeeds: '',
    decisionDeadline: '',
  });
  const [saving, setSaving] = useState(false);

  const handleSelectProject = (projId: string) => {
    setSelectedProjectId(projId);
    const prj = activeProjects.find((p) => p.id === projId);
    if (prj) {
      setForm((prev) => ({
        ...prev,
        status: prj.status,
        physicalProgress: String(prj.physicalProgress),
        financialProgress: String(prj.financialProgress),
        actionResponsibleName: prj.managerName || user.name,
      }));
    }
  };

  const handleSubmitUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    setSaving(true);
    try {
      const res = await submitWeeklyUpdateInFirestore(
        snapshot.organization.id,
        {
          projectId: selectedProject.id,
          referencePeriod: selectedPeriod,
          referenceDate: form.referenceDate,
          status: form.status,
          physicalProgress: Number(form.physicalProgress) || 0,
          financialProgress: Number(form.financialProgress) || 0,
          activitiesDone: form.activitiesDone,
          nextActivities: form.nextActivities,
          relevantFacts: form.relevantFacts,
          difficulties: form.difficulties,
          criticalPointsSummary: form.criticalPointsSummary,
          criticalPointCategory: form.criticalPointCategory,
          criticalPointDeadline: form.criticalPointDeadline || undefined,
          risksSummary: form.risksSummary,
          neededActions: form.neededActions,
          actionDueDate: form.actionDueDate || undefined,
          actionResponsibleName: form.actionResponsibleName || undefined,
          decisionNeeds: form.decisionNeeds,
          decisionDeadline: form.decisionDeadline || undefined,
        },
        snapshot,
        user,
      );
      await onRefresh();
      setForm((prev) => ({
        ...prev,
        activitiesDone: '',
        nextActivities: '',
        relevantFacts: '',
        difficulties: '',
        criticalPointsSummary: '',
        criticalPointDeadline: '',
        risksSummary: '',
        neededActions: '',
        actionDueDate: '',
        decisionNeeds: '',
        decisionDeadline: '',
      }));
      const sc = res.syncedCounts;
      const syncedParts: string[] = [];
      if (sc?.actions) {
        syncedParts.push(
          lang === 'en'
            ? `${sc.actions} action(s)`
            : `${sc.actions} ação(ões)`,
        );
      }
      if (sc?.criticalPoints) {
        syncedParts.push(
          lang === 'en'
            ? `${sc.criticalPoints} critical point(s)`
            : `${sc.criticalPoints} ponto(s) crítico(s)`,
        );
      }
      if (sc?.decisions) {
        syncedParts.push(
          lang === 'en'
            ? `${sc.decisions} decision(s)`
            : `${sc.decisions} decisão(ões)`,
        );
      }
      const syncSuffix =
        syncedParts.length > 0
          ? tr(
              ` Sincronizado automaticamente: ${syncedParts.join(', ')}.`,
              ` Automatically stored: ${syncedParts.join(', ')}.`,
            )
          : '';
      onNotify(
        'success',
        tr(
          `Atualização semanal registrada no histórico de ${selectedProject.code}.${syncSuffix}`,
          `Weekly update recorded in ${selectedProject.code} history.${syncSuffix}`,
        ),
      );
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao registrar atualização.', 'Failed to record weekly update.')),
      );
    } finally {
      setSaving(false);
    }
  };

  // Projetos sem atualização no período selecionado
  const updatedInPeriodSet = new Set(
    snapshot.weeklyUpdates.filter((u) => u.referencePeriod === selectedPeriod).map((u) => u.projectId),
  );
  const missingProjects = activeProjects.filter((p) => !updatedInPeriodSet.has(p.id));

  // Comparativo semana atual vs anterior do projeto selecionado
  const projectHistory = selectedProject
    ? snapshot.weeklyUpdates.filter((u) => u.projectId === selectedProject.id)
    : [];
  const latestUpd = projectHistory[0];
  const prevUpd = projectHistory[1];

  // Modal comentário / correção PMO
  const [pmoModal, setPmoModal] = useState<WeeklyUpdate | null>(null);
  const [pmoComment, setPmoComment] = useState('');
  const [correctionReq, setCorrectionReq] = useState(false);
  const [correctionNote, setCorrectionNote] = useState('');

  const openPmoModal = (u: WeeklyUpdate) => {
    setPmoModal(u);
    setPmoComment(u.pmoComment);
    setCorrectionReq(u.correctionRequested);
    setCorrectionNote(u.correctionNote);
  };

  const submitPmoReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pmoModal) return;
    try {
      await reviewWeeklyUpdatePmoInFirestore(snapshot.organization.id, pmoModal.id, {
        pmoComment,
        correctionRequested: correctionReq,
        correctionNote,
      });
      await onRefresh();
      setPmoModal(null);
      onNotify('success', tr('Parecer do PMO registrado.', 'PMO review recorded.'));
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao registrar parecer do PMO.', 'Failed to save PMO review.')),
      );
    }
  };

  const consolidatePDF = async () => {
    try {
      const artifact = await exportPortfolioToPDF({
        snapshot,
        filters: { ...filters, referencePeriod: selectedPeriod },
        filteredProjects: activeProjects,
        reportTitle: tr(`Reporte Executivo Semanal (${selectedPeriod})`, `Weekly Executive Report (${selectedPeriod})`),
        reportType: 'weekly-consolidated',
        lang,
      });
      try {
        await archiveReportInFirestore(snapshot.organization, artifact, user);
        await onRefresh();
      } catch {
        // Histórico secundário não bloqueia download
      }
      onNotify('success', tr('Reporte semanal consolidado exportado em PDF.', 'Consolidated weekly report exported to PDF.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao exportar PDF.', 'Failed to export PDF.')));
    }
  };

  const consolidateExcel = () => {
    exportPortfolioToExcel({
      snapshot,
      filters: { ...filters, referencePeriod: selectedPeriod },
      filteredProjects: activeProjects,
      reportTitle: `${tr('Consolidacao-Semanal', 'Weekly-Consolidation')}-${selectedPeriod}`,
      lang,
    });
    onNotify('success', tr('Reporte semanal consolidado exportado em Excel.', 'Consolidated weekly report exported to Excel.'));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Atualização Semanal dos Projetos', 'Weekly Project Updates')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              'Histórico imutável de reportes, sincronização automática com governança e consolidação do PMO.',
              'Immutable report history, automatic sync to governance modules, and PMO consolidation.',
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedPeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
            title={tr('Período de referência (ISO 8601)', 'Reference period (ISO 8601)')}
          >
            {(periods.includes(selectedPeriod) ? periods : [selectedPeriod, ...periods]).map((per) => (
              <option key={per} value={per}>
                {formatIsoWeekLabel(per, lang)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowConsolidated((v) => !v)}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
          >
            {showConsolidated
              ? tr('Ocultar Consolidação', 'Hide Consolidation')
              : tr('Consolidar Reporte Semanal', 'Consolidate Weekly Report')}
          </button>
          {user.canExport && (
            <>
              <button
                type="button"
                onClick={consolidateExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Excel
              </button>
              <button
                type="button"
                onClick={consolidatePDF}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
              >
                <FileDown className="w-3.5 h-3.5" />
                {tr('PDF Consolidado', 'Consolidated PDF')}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Alerta de Projetos sem atualização no período */}
      {missingProjects.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-4 flex items-start gap-3">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs">
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              {tr(
                `${missingProjects.length} projeto(s) sem atualização registrada no período ${selectedPeriod}:`,
                `${missingProjects.length} project(s) pending weekly update for period ${selectedPeriod}:`,
              )}
            </div>
            <div className="flex flex-wrap gap-2 mt-1.5">
              {missingProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectProject(p.id)}
                  className="px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100"
                >
                  {p.code} · {p.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Visão Consolidada do Período */}
      {showConsolidated && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">
              {tr(`Consolidação Automática — Período ${selectedPeriod}`, `Automatic Consolidation — Period ${selectedPeriod}`)}
            </h2>
            <span className="text-xs text-slate-500">
              {tr(
                `${updatedInPeriodSet.size} de ${activeProjects.length} atualizados`,
                `${updatedInPeriodSet.size} of ${activeProjects.length} updated`,
              )}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-2.5">{tr('Projeto', 'Project')}</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  <th className="text-right px-4 py-2.5">{tr('Físico', 'Physical')}</th>
                  <th className="text-left px-4 py-2.5">{tr('Atividades Realizadas', 'Completed Activities')}</th>
                  <th className="text-left px-4 py-2.5">{tr('Fatos Relevantes', 'Key Highlights')}</th>
                  <th className="text-left px-4 py-2.5">{tr('Decisões / Pontos Críticos', 'Decisions / Critical Points')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {activeProjects.map((p) => {
                  const u = snapshot.weeklyUpdates.find(
                    (x) => x.projectId === p.id && x.referencePeriod === selectedPeriod,
                  );
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 font-semibold whitespace-nowrap">
                        {p.code} · {p.name}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(u?.status ?? p.status)}`}>
                          {trEnum(u?.status ?? p.status)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-figures">{u?.physicalProgress ?? p.physicalProgress}%</td>
                      <td className="px-4 py-2.5 max-w-[240px]">
                        {u?.activitiesDone || (
                          <span className="text-amber-600">{tr('Sem reporte no período', 'No report in period')}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 max-w-[200px]">{u?.relevantFacts || '—'}</td>
                      <td className="px-4 py-2.5 max-w-[220px]">{u?.decisionNeeds || u?.criticalPointsSummary || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeProjects.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
          {tr('Nenhum projeto ativo disponível para atualização semanal.', 'No active projects available for weekly updates.')}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Formulário de Nova Atualização */}
          <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">
                  {tr('Novo Registro de Reporte Semanal', 'New Weekly Report Entry')}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {tr(
                    'Cada envio cria um registro permanente no histórico (nunca sobrescreve semanas anteriores).',
                    'Every submission creates a permanent entry in history (never overwrites prior weeks).',
                  )}
                </p>
              </div>
              <select
                value={selectedProject?.id ?? ''}
                onChange={(e) => handleSelectProject(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
              >
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>

            {!canEdit ? (
              <p className="text-xs text-slate-500 py-8">
                {tr(
                  'Perfil VISUALIZADOR possui acesso somente leitura. Selecione um projeto ao lado para consultar o histórico e o comparativo semanal.',
                  'Viewer profile has read-only access. Select a project to review history and week-over-week comparison.',
                )}
              </p>
            ) : (
              <form onSubmit={handleSubmitUpdate} className="space-y-4 pt-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{tr('Data de Referência', 'Reference Date')}</label>
                    <input
                      type="date"
                      required
                      value={form.referenceDate}
                      onChange={(e) => setForm({ ...form, referenceDate: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{tr('Status Atual', 'Current Status')}</label>
                    <select
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value as ProjectStatus })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      {PROJECT_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {trEnum(st)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{tr('Avanço Físico (%)', 'Physical Progress (%)')}</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={form.physicalProgress}
                      onChange={(e) => setForm({ ...form, physicalProgress: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{tr('Avanço Financeiro (%)', 'Financial Progress (%)')}</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={form.financialProgress}
                      onChange={(e) => setForm({ ...form, financialProgress: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {tr('Principais Atividades Realizadas *', 'Key Completed Activities *')}
                    </label>
                    <textarea
                      rows={2}
                      required
                      value={form.activitiesDone}
                      onChange={(e) => setForm({ ...form, activitiesDone: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {tr('Próximas Atividades *', 'Next Planned Activities *')}
                    </label>
                    <textarea
                      rows={2}
                      required
                      value={form.nextActivities}
                      onChange={(e) => setForm({ ...form, nextActivities: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{tr('Fatos Relevantes', 'Key Highlights')}</label>
                    <textarea
                      rows={2}
                      value={form.relevantFacts}
                      onChange={(e) => setForm({ ...form, relevantFacts: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{tr('Principais Dificuldades', 'Main Challenges')}</label>
                    <textarea
                      rows={2}
                      value={form.difficulties}
                      onChange={(e) => setForm({ ...form, difficulties: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                </div>

                {/* Integração Automática com Governança */}
                <div className="p-3.5 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 space-y-3">
                  <div className="flex items-start gap-2 text-[11px] text-sky-900 dark:text-sky-200">
                    <ArrowRightLeft className="w-3.5 h-3.5 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
                    <span>
                      {tr(
                        'Sincronização Automática: itens informados em Pontos Críticos, Ações Necessárias e Decisões da Diretoria serão armazenados automaticamente nos módulos correspondentes. Use quebra de linha ou ";" para múltiplos itens.',
                        'Automatic Sync: items entered in Critical Points, Required Actions, and Board Decisions are automatically stored in their respective modules. Separate multiple items by line break or ";".',
                      )}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        {tr('Pontos Críticos (→ módulo Pontos Críticos)', 'Critical Points (→ Critical Points module)')}
                      </label>
                      <textarea
                        rows={2}
                        value={form.criticalPointsSummary}
                        onChange={(e) => setForm({ ...form, criticalPointsSummary: e.target.value })}
                        placeholder={tr('Descreva desvios ou bloqueios críticos...', 'Describe critical bottlenecks or blockers...')}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                      <div className="grid grid-cols-2 gap-2 mt-1.5">
                        <select
                          value={form.criticalPointCategory}
                          onChange={(e) => setForm({ ...form, criticalPointCategory: e.target.value as CriticalPointCategory })}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                          title={tr('Categoria do Ponto Crítico', 'Critical Point Category')}
                        >
                          {CRITICAL_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {trEnum(c)}
                            </option>
                          ))}
                        </select>
                        <input
                          type="date"
                          value={form.criticalPointDeadline}
                          onChange={(e) => setForm({ ...form, criticalPointDeadline: e.target.value })}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                          title={tr('Prazo de resolução (padrão +7d)', 'Resolution deadline (default +7d)')}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1">{tr('Riscos Identificados', 'Identified Risks')}</label>
                      <textarea
                        rows={2}
                        value={form.risksSummary}
                        onChange={(e) => setForm({ ...form, risksSummary: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1">
                        {tr('Ações Necessárias (→ módulo Plano de Ação)', 'Required Actions (→ Action Plan module)')}
                      </label>
                      <textarea
                        rows={2}
                        value={form.neededActions}
                        onChange={(e) => setForm({ ...form, neededActions: e.target.value })}
                        placeholder={tr('Ex: Negociar aditivo com fornecedor...', 'Ex: Negotiate vendor amendment...')}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                      <div className="grid grid-cols-2 gap-2 mt-1.5">
                        <input
                          type="text"
                          value={form.actionResponsibleName}
                          onChange={(e) => setForm({ ...form, actionResponsibleName: e.target.value })}
                          placeholder={tr('Responsável pela ação', 'Action owner')}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                        />
                        <input
                          type="date"
                          value={form.actionDueDate}
                          onChange={(e) => setForm({ ...form, actionDueDate: e.target.value })}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                          title={tr('Prazo da ação (padrão +14d)', 'Action due date (default +14d)')}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1">
                        {tr('Necessidades de Decisão da Diretoria (→ módulo Decisões)', 'Board Decision Needs (→ Decisions module)')}
                      </label>
                      <textarea
                        rows={2}
                        value={form.decisionNeeds}
                        onChange={(e) => setForm({ ...form, decisionNeeds: e.target.value })}
                        placeholder={tr('Ex: Aprovar remanejamento orçamentário...', 'Ex: Approve budget reallocation...')}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                      <div className="mt-1.5">
                        <input
                          type="date"
                          value={form.decisionDeadline}
                          onChange={(e) => setForm({ ...form, decisionDeadline: e.target.value })}
                          className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                          title={tr('Prazo de deliberação (padrão +7d)', 'Deliberation deadline (default +7d)')}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-[11px] text-slate-500">
                    {tr('Responsável registrado:', 'Recorded by:')} <strong>{user.name}</strong>
                  </span>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
                  >
                    <ClipboardCheck className="w-4 h-4" />
                    {saving
                      ? tr('Registrando...', 'Saving...')
                      : tr('Registrar Atualização Semanal', 'Submit Weekly Update')}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Comparativo Semanal & Histórico Imutável */}
          <div className="xl:col-span-5 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F2942] dark:text-white mb-3">
                <GitCompare className="w-4 h-4" />
                {tr('Comparativo: Atual vs. Semana Anterior', 'Comparison: Current vs. Previous Week')}
              </div>
              {!latestUpd ? (
                <p className="text-xs text-slate-500">
                  {tr('Sem histórico suficiente para comparar.', 'Not enough history for comparison.')}
                </p>
              ) : !prevUpd ? (
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  {tr('Último reporte em', 'Latest report in')}{' '}
                  <strong>{latestUpd.referencePeriod}</strong>: Status{' '}
                  <strong>{trEnum(latestUpd.status)}</strong> ({latestUpd.physicalProgress}%{' '}
                  {tr('físico', 'physical')}).{' '}
                  {tr(
                    'Envie uma nova semana para comparar a evolução.',
                    'Submit another week to track progression.',
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Status</div>
                    <div className="font-semibold mt-1">
                      {trEnum(prevUpd.status)} → {trEnum(latestUpd.status)}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">{tr('Avanço Físico', 'Physical Progress')}</div>
                    <div className="font-mono font-bold mt-1 text-emerald-600">
                      {latestUpd.physicalProgress}% ({latestUpd.physicalProgress - prevUpd.physicalProgress >= 0 ? '+' : ''}
                      {latestUpd.physicalProgress - prevUpd.physicalProgress}pp)
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">{tr('Financeiro', 'Financial')}</div>
                    <div className="font-mono font-bold mt-1">
                      {latestUpd.financialProgress}% ({latestUpd.financialProgress - prevUpd.financialProgress >= 0 ? '+' : ''}
                      {latestUpd.financialProgress - prevUpd.financialProgress}pp)
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 max-h-[520px] overflow-y-auto">
              <h3 className="text-sm font-bold text-[#0F2942] dark:text-white">
                {tr(`Histórico de Reportes — ${selectedProject?.code}`, `Report History — ${selectedProject?.code}`)}
              </h3>
              {projectHistory.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {tr('Nenhuma atualização enviada para este projeto.', 'No updates submitted for this project.')}
                </p>
              ) : (
                projectHistory.map((u) => (
                  <div key={u.id} className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold">{u.referencePeriod} · {formatDateBR(u.referenceDate, lang)}</span>
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(u.status)}`}>
                        {trEnum(u.status)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {tr('Físico', 'Physical')} {u.physicalProgress}% · {tr('Financeiro', 'Financial')} {u.financialProgress}% · {u.updatedByName} ({formatDateTimeBR(u.createdAt, lang)})
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">
                      <strong>{tr('Realizado:', 'Completed:')}</strong> {u.activitiesDone || '—'}
                    </p>
                    {u.correctionRequested && (
                      <div className="p-2 rounded bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200">
                        <strong>{tr('Correção solicitada pelo PMO:', 'PMO correction requested:')}</strong> {u.correctionNote}
                      </div>
                    )}
                    {u.pmoComment && (
                      <div className="text-[11px] text-sky-700 dark:text-sky-300">
                        <strong>{tr('Comentário PMO:', 'PMO Comment:')}</strong> {u.pmoComment}
                      </div>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => openPmoModal(u)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        <MessageSquare className="w-3 h-3" />
                        {tr('Comentar / Solicitar Correção', 'Comment / Request Revision')}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <Modal
        open={Boolean(pmoModal)}
        title={tr('Parecer do PMO sobre Atualização Semanal', 'PMO Review on Weekly Update')}
        subtitle={
          pmoModal
            ? tr(
                `Período ${pmoModal.referencePeriod} · Enviado por ${pmoModal.updatedByName}`,
                `Period ${pmoModal.referencePeriod} · Submitted by ${pmoModal.updatedByName}`,
              )
            : ''
        }
        onClose={() => setPmoModal(null)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={submitPmoReview} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">{tr('Comentário do PMO', 'PMO Comment')}</label>
            <textarea
              rows={2}
              value={pmoComment}
              onChange={(e) => setPmoComment(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={correctionReq}
              onChange={(e) => setCorrectionReq(e.target.checked)}
            />
            {tr('Solicitar correção ou complementação ao gerente', 'Request correction or follow-up from project manager')}
          </label>
          {correctionReq && (
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Orientação para correção *', 'Revision Guidance *')}</label>
              <textarea
                rows={2}
                required
                value={correctionNote}
                onChange={(e) => setCorrectionNote(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPmoModal(null)} className="px-4 py-2 rounded-lg border text-xs font-semibold">
              {tr('Cancelar', 'Cancel')}
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar Parecer', 'Save Review')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
