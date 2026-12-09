import React, { useEffect, useRef, useState } from 'react';
import {
  FileDown,
  FileSpreadsheet,
  Plus,
  Edit3,
  Trash2,
  KeyRound,
  Download,
  RotateCcw,
  Eye,
  AlertTriangle,
  Upload,
  Image as ImageIcon,
  History,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  UserCheck,
  UserX,
  Clock,
} from 'lucide-react';
import {
  exportPortfolioToExcel,
  exportPortfolioToPDF,
  reexportHistoricalReportPDF,
} from '../../lib/exports';
import {
  convertToBaseCurrency,
  DEFAULT_TIMEZONE,
  filterProjects,
  formatCurrency,
  formatDateBR,
  formatDateTimeBR,
  formatExpectedDeviation,
  formatIsoWeekLabel,
  getCurrentIsoWeekKey,
  getIsoWeekKey,
  getStatusBadgeClass,
} from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import { validateAndPrepareLogoFile } from '../../lib/logoUpload';
import {
  archiveReportInFirestore,
  createOrgUserInFirestore,
  createUnitInFirestore,
  deleteUnitInFirestore,
  formatReadableFirebaseError,
  getTrashedProjectDetailsFromFirestore,
  permanentDeleteTrashedProjectInFirestore,
  restoreTrashedProjectInFirestore,
  reviewAccessRequestInFirestore,
  saveOrganizationVisualIdentity,
  sendFirebasePasswordReset,
  updateOrganizationSettings,
  updateOrgUserInFirestore,
  updateUnitInFirestore,
} from '../../lib/ppmService';
import type {
  AccessRequest,
  AppEnvironment,
  DashboardFilters,
  GeneratedReportRecord,
  PortfolioSnapshot,
  Project,
  ReportTypeId,
  TrashedProjectDetails,
  Unit,
  UserAccount,
  UserRole,
} from '../../types/ppm';
import { CURRENCIES, ORGANIZATION_TIMEZONES } from '../../types/ppm';
import { Modal } from '../ui/ToastAndModal';
import { FilterBar } from './FilterBar';

/* ============================================================================
 * 1. RELATÓRIOS & EXPORTAÇÕES
 * ==========================================================================*/
const REPORT_TYPES: ReadonlyArray<{
  id: ReportTypeId;
  labelPt: string;
  labelEn: string;
}> = [
  { id: 'weekly-consolidated', labelPt: 'Reporte Executivo Semanal', labelEn: 'Weekly Executive Report' },
  { id: 'portfolio-consolidated', labelPt: 'Relatório Consolidado do Portfólio', labelEn: 'Consolidated Portfolio Report' },
  { id: 'by-unit', labelPt: 'Relatório Individual por Unidade', labelEn: 'Individual Unit Report' },
  { id: 'by-project', labelPt: 'Relatório Individual por Projeto', labelEn: 'Individual Project Report' },
  { id: 'financial-portfolio', labelPt: 'Relatório Financeiro', labelEn: 'Financial Report' },
  { id: 'critical-points', labelPt: 'Relatório de Pontos Críticos', labelEn: 'Critical Points Report' },
  { id: 'action-plan', labelPt: 'Relatório de Plano de Ação', labelEn: 'Action Plan Report' },
  { id: 'board-decisions', labelPt: 'Relatório de Decisões da Diretoria', labelEn: 'Board Decisions Report' },
];

export function ReportsModule({
  snapshot,
  user,
  filters,
  onChangeFilters,
  onResetFilters,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  filters: DashboardFilters;
  onChangeFilters: (next: DashboardFilters) => void;
  onResetFilters: () => void;
  onRefresh?: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const [reportType, setReportType] = useState<ReportTypeId>('weekly-consolidated');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [reexportingId, setReexportingId] = useState<string | null>(null);

  const reportProjects = filterProjects(snapshot.projects, filters, false);
  const projectIds = new Set(reportProjects.map((p) => p.id));
  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));
  const selectedReportObj = REPORT_TYPES.find((r) => r.id === reportType);
  const selectedReportLabel = selectedReportObj ? tr(selectedReportObj.labelPt, selectedReportObj.labelEn) : tr('Relatório', 'Report');

  const handlePDF = async () => {
    setExportingPdf(true);
    try {
      const artifact = await exportPortfolioToPDF({
        snapshot,
        filters,
        filteredProjects: reportProjects,
        reportTitle: selectedReportLabel,
        reportType,
        lang,
      });
      try {
        await archiveReportInFirestore(snapshot.organization, artifact, user);
        if (onRefresh) await onRefresh();
      } catch {
        // Histórico secundário não impede a entrega do PDF já baixado
      }
      onNotify('success', tr(`PDF "${selectedReportLabel}" gerado e arquivado no histórico.`, `PDF "${selectedReportLabel}" generated and archived.`));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao gerar PDF.', 'Failed to generate PDF.')));
    } finally {
      setExportingPdf(false);
    }
  };

  const handleReexportHistorical = async (record: GeneratedReportRecord) => {
    setReexportingId(record.id);
    try {
      await reexportHistoricalReportPDF(record, lang);
      onNotify(
        'success',
        tr(
          `Relatório histórico ${record.documentCode} reemitido preservando a identidade visual da data original.`,
          `Historical report ${record.documentCode} re-issued preserving original visual identity.`,
        ),
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : tr('Erro ao reemitir relatório histórico.', 'Failed to re-export historical report.'));
    } finally {
      setReexportingId(null);
    }
  };

  const handleExcel = () => {
    exportPortfolioToExcel({
      snapshot,
      filters,
      filteredProjects: reportProjects,
      reportTitle: selectedReportLabel,
      lang,
    });
    onNotify('success', tr(`Excel "${selectedReportLabel}" exportado.`, `Excel "${selectedReportLabel}" exported.`));
  };

  const org = snapshot.organization;
  const generatedReports = snapshot.generatedReports ?? [];
  const filteredActions = snapshot.actions.filter((a) => projectIds.has(a.projectId));
  const filteredCriticalPoints = snapshot.criticalPoints.filter((c) => projectIds.has(c.projectId));
  const filteredDecisions = snapshot.decisions.filter((d) => projectIds.has(d.projectId));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Relatórios e Exportações', 'Reports & Exports')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              'Geração executiva padronizada em PDF com logomarcas do Cliente e Gerenciadora, cabeçalho/rodapé em todas as páginas e histórico preservado.',
              'Standardized executive PDF generation with Client and Managing Company logos, full-page header/footer, and preserved history.',
            )}
          </p>
        </div>
        {user.canExport ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExcel}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              {tr('Exportar Excel', 'Export Excel')}
            </button>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={handlePDF}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 disabled:opacity-60 text-white text-xs font-semibold"
            >
              <FileDown className="w-4 h-4" />
              {exportingPdf ? tr('Gerando PDF...', 'Generating PDF...') : tr('EXPORTAR PDF', 'EXPORT PDF')}
            </button>
          </div>
        ) : (
          <span className="text-xs text-amber-600 font-medium">
            {tr('Exportação não habilitada para o seu usuário.', 'Export is not enabled for your account.')}
          </span>
        )}
      </div>

      <FilterBar snapshot={snapshot} filters={filters} onChange={onChangeFilters} onReset={onResetFilters} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5">
          <div className="text-xs font-semibold text-slate-500 px-2 pb-2">{tr('Modelos Padronizados de Relatório', 'Standardized Report Templates')}</div>
          {REPORT_TYPES.map((rt) => (
            <button
              key={rt.id}
              type="button"
              onClick={() => setReportType(rt.id)}
              className={`w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium transition-colors ${
                reportType === rt.id
                  ? 'bg-[#0F2942] text-white dark:bg-sky-600'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tr(rt.labelPt, rt.labelEn)}
            </button>
          ))}
        </div>

        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          {/* Pré-visualização do cabeçalho padronizado do PDF */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2">
            <div className="flex items-center justify-between gap-4 min-h-[44px]">
              <div className="w-36 h-11 flex items-center justify-start">
                {org.clientLogoDataUrl ? (
                  <img
                    src={org.clientLogoDataUrl}
                    alt={org.clientCompanyName || org.name}
                    className="max-h-10 max-w-full object-contain"
                  />
                ) : null}
              </div>
              <div className="w-36 h-11 flex items-center justify-end">
                {org.managingLogoDataUrl ? (
                  <img
                    src={org.managingLogoDataUrl}
                    alt={org.managingCompanyName || 'Gerenciadora'}
                    className="max-h-10 max-w-full object-contain"
                  />
                ) : null}
              </div>
            </div>
            <div className="text-center border-t border-slate-200 dark:border-slate-800 pt-2">
              <h2 className="font-display text-base font-bold text-[#0F2942] dark:text-white">{selectedReportLabel}</h2>
              <p className="text-[11px] text-slate-500">
                {tr('Período', 'Period')}: {formatIsoWeekLabel(filters.referencePeriod || org.currentPeriod, lang)} · {tr('Unidade', 'Unit')}:{' '}
                {filters.unitId === 'ALL' ? 'ALL' : unitMap.get(filters.unitId)?.name ?? filters.unitId} · {reportProjects.length}{' '}
                {tr('projeto(s) no recorte', 'project(s) in scope')}
              </p>
            </div>
          </div>

          {reportType === 'action-plan' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2">{tr('Código', 'Code')}</th>
                    <th className="text-left px-3 py-2">{tr('Ação', 'Action')}</th>
                    <th className="text-left px-3 py-2">{tr('Responsável', 'Owner')}</th>
                    <th className="text-left px-3 py-2">{tr('Prazo', 'Due Date')}</th>
                    <th className="text-left px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredActions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                        {tr('Nenhuma ação encontrada para os filtros selecionados.', 'No actions found for selected filters.')}
                      </td>
                    </tr>
                  ) : (
                    filteredActions.map((a) => (
                      <tr key={a.id}>
                        <td className="px-3 py-2 font-mono">{a.code}</td>
                        <td className="px-3 py-2">{a.description}</td>
                        <td className="px-3 py-2">{a.responsibleName}</td>
                        <td className="px-3 py-2 font-mono">{formatDateBR(a.dueDate, lang)}</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(a.status)}`}>
                            {trEnum(a.status)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : reportType === 'critical-points' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2">{tr('Categoria', 'Category')}</th>
                    <th className="text-left px-3 py-2">{tr('Ponto Crítico', 'Critical Point')}</th>
                    <th className="text-left px-3 py-2">{tr('Contenção', 'Containment')}</th>
                    <th className="text-left px-3 py-2">{tr('Prazo', 'Deadline')}</th>
                    <th className="text-left px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredCriticalPoints.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                        {tr('Nenhum ponto crítico encontrado para os filtros selecionados.', 'No critical points found for selected filters.')}
                      </td>
                    </tr>
                  ) : (
                    filteredCriticalPoints.map((c) => (
                      <tr key={c.id}>
                        <td className="px-3 py-2 font-semibold">{trEnum(c.category)}</td>
                        <td className="px-3 py-2">{c.description}</td>
                        <td className="px-3 py-2 text-slate-500">{c.containmentAction || '—'}</td>
                        <td className="px-3 py-2 font-mono">{formatDateBR(c.resolutionDeadline, lang)}</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(c.status)}`}>
                            {trEnum(c.status)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : reportType === 'board-decisions' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2">{tr('Decisão Necessária', 'Decision Required')}</th>
                    <th className="text-left px-3 py-2">{tr('Solicitante', 'Requester')}</th>
                    <th className="text-left px-3 py-2">{tr('Impacto', 'Impact')}</th>
                    <th className="text-left px-3 py-2">{tr('Prazo', 'Deadline')}</th>
                    <th className="text-left px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredDecisions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                        {tr('Nenhuma decisão encontrada para os filtros selecionados.', 'No decisions found for selected filters.')}
                      </td>
                    </tr>
                  ) : (
                    filteredDecisions.map((d) => (
                      <tr key={d.id}>
                        <td className="px-3 py-2 font-medium">{d.description}</td>
                        <td className="px-3 py-2">{d.requesterName || '—'}</td>
                        <td className="px-3 py-2 text-slate-500">{d.nonDecisionImpact || '—'}</td>
                        <td className="px-3 py-2 font-mono">{formatDateBR(d.deliberationDeadline, lang)}</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(d.status)}`}>
                            {trEnum(d.status)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2">{tr('Projeto', 'Project')}</th>
                    <th className="text-left px-3 py-2">{tr('Status', 'Status')}</th>
                    <th className="text-right px-3 py-2">{tr('Físico', 'Physical')}</th>
                    <th className="text-right px-3 py-2">Budget</th>
                    <th className="text-right px-3 py-2">Forecast</th>
                    {reportType === 'financial-portfolio' && (
                      <th className="text-right px-3 py-2">Forecast ({org.baseCurrency})</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {reportProjects.map((p) => {
                    const f = snapshot.financials.find((x) => x.projectId === p.id);
                    const curr = f?.currency ?? p.currency;
                    const budget = f?.budget ?? p.approvedBudget;
                    const forecast = f?.forecast ?? p.approvedBudget;
                    return (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-medium">
                          {p.code} · {p.name}
                        </td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(p.status)}`}>
                            {trEnum(p.status)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{p.physicalProgress}%</td>
                        <td className="px-3 py-2 text-right font-mono">{formatCurrency(budget, curr, lang)}</td>
                        <td className="px-3 py-2 text-right font-mono">{formatCurrency(forecast, curr, lang)}</td>
                        {reportType === 'financial-portfolio' && (
                          <td className="px-3 py-2 text-right font-mono font-semibold">
                            {formatCurrency(
                              convertToBaseCurrency(forecast, curr, org.baseCurrency, snapshot.exchangeRates),
                              org.baseCurrency,
                              lang,
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Histórico de Relatórios Gerados (Identidade visual preservada na data de emissão) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#0F2942] dark:text-sky-400" />
            <div>
              <h2 className="font-display text-sm font-bold text-[#0F2942] dark:text-white">
                {tr('Histórico de Relatórios Gerados', 'Generated Reports History')}
              </h2>
              <p className="text-[11px] text-slate-500">
                {tr(
                  'Cada relatório armazenado preserva exatamente as logomarcas e nomes corporativos vigentes na data da sua geração.',
                  'Each archived report preserves the exact corporate names and logos active on its generation date.',
                )}
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-slate-500">{generatedReports.length}</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">{tr('Documento', 'Document')}</th>
                <th className="text-left px-4 py-2.5 font-semibold">{tr('Relatório / Escopo', 'Report / Scope')}</th>
                <th className="text-left px-4 py-2.5 font-semibold">{tr('Identidade Visual Preservada', 'Preserved Visual Identity')}</th>
                <th className="text-left px-4 py-2.5 font-semibold">{tr('Gerado por / Data', 'Generated By / Date')}</th>
                <th className="text-right px-4 py-2.5 font-semibold">{tr('Ação', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {generatedReports.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    {tr(
                      'Nenhum relatório PDF arquivado ainda. Exporte um relatório acima para registrar no histórico.',
                      'No archived PDF reports yet. Export a report above to record it in history.',
                    )}
                  </td>
                </tr>
              ) : (
                generatedReports.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono font-semibold whitespace-nowrap text-[#0F2942] dark:text-sky-300">
                      {rec.documentCode}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{rec.reportTitle}</div>
                      <div className="text-[11px] text-slate-500">
                        {tr('Período', 'Period')}: {formatIsoWeekLabel(rec.referencePeriod, lang)} · {tr('Unidade', 'Unit')}: {rec.unitLabel}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1.5">
                          {rec.clientLogoDataUrl ? (
                            <img
                              src={rec.clientLogoDataUrl}
                              alt={rec.clientCompanyName}
                              className="h-6 max-w-[56px] object-contain rounded border border-slate-200 dark:border-slate-700 bg-white p-0.5"
                            />
                          ) : null}
                          <span className="text-[11px] font-medium">{rec.clientCompanyName || '—'}</span>
                        </div>
                        <span className="text-slate-300 dark:text-slate-700">|</span>
                        <div className="flex items-center gap-1.5">
                          {rec.managingLogoDataUrl ? (
                            <img
                              src={rec.managingLogoDataUrl}
                              alt={rec.managingCompanyName}
                              className="h-6 max-w-[56px] object-contain rounded border border-slate-200 dark:border-slate-700 bg-white p-0.5"
                            />
                          ) : null}
                          <span className="text-[11px] text-slate-500">{rec.managingCompanyName || '—'}</span>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-medium">{rec.generatedByName}</div>
                      <div className="text-[11px] text-slate-500 tabular-figures">{formatDateTimeBR(rec.generatedAt, lang)}</div>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {user.canExport && (
                        <button
                          type="button"
                          disabled={reexportingId === rec.id}
                          onClick={() => handleReexportHistorical(rec)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold"
                        >
                          <FileDown className="w-3.5 h-3.5 text-[#0F2942] dark:text-sky-400" />
                          {reexportingId === rec.id
                            ? tr('Gerando...', 'Generating...')
                            : tr('Baixar PDF Histórico', 'Download Historical PDF')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. HISTÓRICO E AUDITORIA PERMANENTE
 * ==========================================================================*/
export function HistoryAuditModule({
  snapshot,
  user,
}: {
  snapshot: PortfolioSnapshot;
  user?: UserAccount;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [weekFilter, setWeekFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const orgTz = snapshot.organization.timezone || DEFAULT_TIMEZONE;

  if (user?.role === 'VISUALIZADOR') {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-amber-500 mx-auto" />
        <h2 className="font-display text-lg font-bold text-[#0F2942] dark:text-white">
          {tr('Acesso Restrito', 'Restricted Access')}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {tr(
            'O perfil Visualizador não possui permissão para acessar o módulo de Histórico e Auditoria.',
            'Viewer profile does not have permission to access the History & Audit module.',
          )}
        </p>
      </div>
    );
  }

  const entityTypes = Array.from(new Set(snapshot.auditLogs.map((l) => l.entityType))).sort();
  const availableWeeks = Array.from(
    new Set(
      snapshot.auditLogs
        .map((l) => (l.createdAt ? getIsoWeekKey(l.createdAt, orgTz) : ''))
        .filter(Boolean),
    ),
  ).sort((a, b) => b.localeCompare(a));

  const logs = snapshot.auditLogs.filter((l) => {
    if (entityFilter !== 'ALL' && l.entityType !== entityFilter) return false;
    if (weekFilter !== 'ALL') {
      const logWeek = l.createdAt ? getIsoWeekKey(l.createdAt, orgTz) : '';
      if (logWeek !== weekFilter) return false;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        l.userName.toLowerCase().includes(q) ||
        l.entityLabel.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
          {tr('Histórico e Trilha de Auditoria', 'History & Audit Trail')}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {tr(
            `Registro permanente e imutável de atualizações, alterações financeiras, permissões, ações e decisões · Semana atual: ${formatIsoWeekLabel(getCurrentIsoWeekKey(orgTz), lang)}.`,
            `Permanent, immutable record of updates, financial changes, permissions, actions, and decisions · Current week: ${formatIsoWeekLabel(getCurrentIsoWeekKey(orgTz), lang)}.`,
          )}
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tr('Filtrar por usuário, entidade ou detalhe...', 'Filter by user, entity, or detail...')}
          className="flex-1 min-w-[240px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        />
        <select
          value={weekFilter}
          onChange={(e) => setWeekFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        >
          <option value="ALL">{tr('Todas as Semanas ISO', 'All ISO Weeks')}</option>
          {availableWeeks.map((wk) => (
            <option key={wk} value={wk}>
              {formatIsoWeekLabel(wk, lang)}
            </option>
          ))}
        </select>
        <select
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        >
          <option value="ALL">{tr('Todas as Entidades', 'All Entities')}</option>
          {entityTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">{tr('Data / Hora', 'Date / Time')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Semana ISO', 'ISO Week')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Usuário', 'User')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Evento', 'Event')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Entidade', 'Entity')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Descrição da Alteração', 'Change Description')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    {tr('Nenhum registro encontrado.', 'No records found.')}
                  </td>
                </tr>
              ) : (
                logs.map((l) => {
                  const isoWk = l.createdAt ? getIsoWeekKey(l.createdAt, orgTz) : '—';
                  return (
                    <tr key={l.id}>
                      <td className="px-4 py-3 tabular-nums whitespace-nowrap">{formatDateTimeBR(l.createdAt, lang, orgTz)}</td>
                      <td className="px-4 py-3 font-mono text-[11px] whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {isoWk}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium">{l.userName}</div>
                        <div className="text-[11px] text-slate-500">{trEnum(l.userRole)}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] whitespace-nowrap">{l.actionType}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium">{l.entityLabel}</div>
                        <div className="text-[11px] text-slate-500">{l.entityType}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{l.details}</div>
                        {(l.previousValue || l.newValue) && (
                          <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                            {l.previousValue ? `${tr('Antes', 'Before')}: ${l.previousValue} → ` : ''}
                            {l.newValue ? `${tr('Depois', 'After')}: ${l.newValue}` : ''}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. ADMINISTRAÇÃO (Empresa, Unidades, Usuários, Permissões, Backup)
 * ==========================================================================*/
export function AdministrationModule({
  snapshot,
  user,
  env,
  initialTab,
  focusTabNonce,
  onOpenWizard,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  env: AppEnvironment;
  initialTab?: 'company' | 'units' | 'users' | 'requests' | 'trash' | 'general';
  focusTabNonce?: number;
  onOpenWizard: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const [tab, setTab] = useState<'company' | 'units' | 'users' | 'requests' | 'trash' | 'general'>(
    initialTab || 'units',
  );
  const [settingsSubTab, setSettingsSubTab] = useState<'visual-identity' | 'system'>('visual-identity');

  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab, focusTabNonce]);

  // Identidade Visual (Logomarca do Cliente e da Empresa Gerenciadora — independentes)
  const [clientNameDraft, setClientNameDraft] = useState(
    snapshot.organization.clientCompanyName || snapshot.organization.name || '',
  );
  const [clientLogoDraft, setClientLogoDraft] = useState(snapshot.organization.clientLogoDataUrl || '');
  const [clientLogoDirty, setClientLogoDirty] = useState(false);
  const [savingClientIdentity, setSavingClientIdentity] = useState(false);
  const clientFileInputRef = useRef<HTMLInputElement | null>(null);

  const [managingNameDraft, setManagingNameDraft] = useState(
    snapshot.organization.managingCompanyName || '',
  );
  const [managingLogoDraft, setManagingLogoDraft] = useState(snapshot.organization.managingLogoDataUrl || '');
  const [managingLogoDirty, setManagingLogoDirty] = useState(false);
  const [savingManagingIdentity, setSavingManagingIdentity] = useState(false);
  const managingFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setClientNameDraft(snapshot.organization.clientCompanyName || snapshot.organization.name || '');
    setClientLogoDraft(snapshot.organization.clientLogoDataUrl || '');
    setClientLogoDirty(false);
    setManagingNameDraft(snapshot.organization.managingCompanyName || '');
    setManagingLogoDraft(snapshot.organization.managingLogoDataUrl || '');
    setManagingLogoDirty(false);
  }, [
    snapshot.organization.id,
    snapshot.organization.name,
    snapshot.organization.clientCompanyName,
    snapshot.organization.clientLogoDataUrl,
    snapshot.organization.managingCompanyName,
    snapshot.organization.managingLogoDataUrl,
  ]);

  const handleLogoFilePick = async (
    target: 'client' | 'managing',
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const prepared = await validateAndPrepareLogoFile(file);
      if (target === 'client') {
        setClientLogoDraft(prepared.dataUrl);
        setClientLogoDirty(true);
      } else {
        setManagingLogoDraft(prepared.dataUrl);
        setManagingLogoDirty(true);
      }
      onNotify(
        'info',
        tr(
          `Pré-visualização carregada (${prepared.fileName}). Clique em Salvar para confirmar.`,
          `Preview loaded (${prepared.fileName}). Click Save to apply.`,
        ),
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : tr('Erro ao processar logomarca.', 'Failed to process logo file.'));
    }
  };

  const saveVisualIdentity = async (target: 'client' | 'managing') => {
    if (target === 'client') {
      setSavingClientIdentity(true);
      try {
        await saveOrganizationVisualIdentity(
          snapshot.organization.id,
          {
            target: 'client',
            companyName: clientNameDraft.trim(),
            logoDataUrl: clientLogoDraft,
          },
          user,
        );
        await onRefresh();
        setClientLogoDirty(false);
        onNotify('success', tr('Logomarca do Cliente salva com sucesso.', 'Client logo saved successfully.'));
      } catch (err) {
        onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar Logomarca do Cliente.', 'Error saving Client logo.')));
      } finally {
        setSavingClientIdentity(false);
      }
    } else {
      setSavingManagingIdentity(true);
      try {
        await saveOrganizationVisualIdentity(
          snapshot.organization.id,
          {
            target: 'managing',
            companyName: managingNameDraft.trim(),
            logoDataUrl: managingLogoDraft,
          },
          user,
        );
        await onRefresh();
        setManagingLogoDirty(false);
        onNotify('success', tr('Logomarca da Empresa Gerenciadora salva com sucesso.', 'Managing company logo saved successfully.'));
      } catch (err) {
        onNotify(
          'error',
          formatReadableFirebaseError(err, tr('Erro ao salvar Logomarca da Gerenciadora.', 'Error saving Managing company logo.')),
        );
      } finally {
        setSavingManagingIdentity(false);
      }
    }
  };

  // Lixeira de Projetos
  const [trashSearch, setTrashSearch] = useState('');
  const [trashUnitFilter, setTrashUnitFilter] = useState('ALL');
  const [trashProgramFilter, setTrashProgramFilter] = useState('ALL');
  const [trashRespFilter, setTrashRespFilter] = useState('ALL');

  const [inspectingDetails, setInspectingDetails] = useState<TrashedProjectDetails | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const [restoreTarget, setRestoreTarget] = useState<Project | null>(null);
  const [restoreCode, setRestoreCode] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [restoring, setRestoring] = useState(false);

  const [permTarget, setPermTarget] = useState<Project | null>(null);
  const [permDetails, setPermDetails] = useState<TrashedProjectDetails | null>(null);
  const [permLoading, setPermLoading] = useState(false);
  const [permConfirmCode, setPermConfirmCode] = useState('');
  const [permDeleting, setPermDeleting] = useState(false);

  // Empresa
  const [companyForm, setCompanyForm] = useState({
    name: snapshot.organization.name,
    taxId: snapshot.organization.taxId,
    segment: snapshot.organization.segment,
    baseCurrency: snapshot.organization.baseCurrency,
    timezone: snapshot.organization.timezone || 'America/Sao_Paulo',
    currentPeriod: snapshot.organization.currentPeriod,
  });

  useEffect(() => {
    setCompanyForm({
      name: snapshot.organization.name,
      taxId: snapshot.organization.taxId,
      segment: snapshot.organization.segment,
      baseCurrency: snapshot.organization.baseCurrency,
      timezone: snapshot.organization.timezone || 'America/Sao_Paulo',
      currentPeriod: snapshot.organization.currentPeriod,
    });
  }, [
    snapshot.organization.id,
    snapshot.organization.name,
    snapshot.organization.taxId,
    snapshot.organization.segment,
    snapshot.organization.baseCurrency,
    snapshot.organization.timezone,
    snapshot.organization.currentPeriod,
  ]);

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const autoPeriod = getCurrentIsoWeekKey(companyForm.timezone);
      await updateOrganizationSettings(
        snapshot.organization.id,
        {
          ...companyForm,
          currentPeriod: autoPeriod,
        },
        user,
      );
      await onRefresh();
      onNotify('success', tr('Dados da empresa atualizados.', 'Company settings updated.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao atualizar empresa.', 'Error updating company settings.')));
    }
  };

  // Unidades
  const [unitModalOpen, setUnitModalOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<Unit | null>(null);
  const [unitForm, setUnitForm] = useState({
    code: '',
    name: '',
    description: '',
    responsibleName: '',
    status: 'Ativa' as 'Ativa' | 'Inativa',
  });

  const openUnitCreate = () => {
    setEditingUnit(null);
    setUnitForm({ code: '', name: '', description: '', responsibleName: '', status: 'Ativa' });
    setUnitModalOpen(true);
  };

  const openUnitEdit = (u: Unit) => {
    setEditingUnit(u);
    setUnitForm({
      code: u.code,
      name: u.name,
      description: u.description,
      responsibleName: u.responsibleName,
      status: u.status,
    });
    setUnitModalOpen(true);
  };

  const saveUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = unitForm.code.trim().toUpperCase();
    // Validação prévia no frontend + confirmação no servidor contra DUPLICATE_UNIT_CODE
    const duplicate = snapshot.units.some(
      (u) => u.code.toUpperCase() === cleanCode && u.id !== editingUnit?.id,
    );
    if (duplicate) {
      onNotify(
        'error',
        tr(
          `Código duplicado (${cleanCode}). Escolha um código único para a unidade.`,
          `Duplicate code (${cleanCode}). Choose a unique code for the unit.`,
        ),
      );
      return;
    }

    try {
      if (editingUnit) {
        await updateUnitInFirestore(
          snapshot.organization.id,
          editingUnit.id,
          { ...unitForm, code: cleanCode },
          snapshot.units,
          user,
        );
        onNotify('success', tr('Unidade atualizada.', 'Unit updated.'));
      } else {
        await createUnitInFirestore(
          snapshot.organization.id,
          { ...unitForm, code: cleanCode },
          snapshot.units,
          user,
        );
        onNotify('success', tr('Unidade cadastrada.', 'Unit created.'));
      }
      await onRefresh();
      setUnitModalOpen(false);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar unidade.', 'Error saving unit.')));
    }
  };

  const toggleUnitStatus = async (u: Unit) => {
    try {
      const nextStatus = u.status === 'Ativa' ? 'Inativa' : 'Ativa';
      await updateUnitInFirestore(
        snapshot.organization.id,
        u.id,
        { status: nextStatus },
        snapshot.units,
        user,
      );
      await onRefresh();
      onNotify(
        'success',
        tr(
          `Unidade ${u.code} marcada como ${nextStatus}.`,
          `Unit ${u.code} marked as ${trEnum(nextStatus)}.`,
        ),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao alterar situação da unidade.', 'Error changing unit status.')));
    }
  };

  const deleteUnit = async (u: Unit) => {
    try {
      await deleteUnitInFirestore(snapshot.organization.id, u, snapshot, user);
      await onRefresh();
      onNotify('success', tr(`Unidade ${u.code} removida.`, `Unit ${u.code} deleted.`));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao excluir unidade.', 'Error deleting unit.')));
    }
  };

  // Usuários & Permissões
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'USUÁRIO' as UserRole,
    active: true,
    canExport: true,
    unitIds: [] as string[],
    projectIds: [] as string[],
    suspensionReason: '',
  });

  // Solicitações de Acesso da Organização
  const [reqFilter, setReqFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [reqSearch, setReqSearch] = useState('');
  const [inspectReq, setInspectReq] = useState<AccessRequest | null>(null);
  const [reviewReq, setReviewReq] = useState<{ req: AccessRequest; action: 'APPROVED' | 'REJECTED' } | null>(null);
  const [reviewRole, setReviewRole] = useState<UserRole | ''>('');
  const [reviewCanExport, setReviewCanExport] = useState(true);
  const [reviewUnitIds, setReviewUnitIds] = useState<string[]>([]);
  const [reviewProjectIds, setReviewProjectIds] = useState<string[]>([]);
  const [reviewJustification, setReviewJustification] = useState('');
  const [reviewSaving, setReviewSaving] = useState(false);

  const openApproveReqModal = (req: AccessRequest) => {
    if (req.requesterUid === user.id) {
      onNotify(
        'error',
        tr(
          'Autoaprovação não é permitida. Outro administrador deve analisar esta solicitação.',
          'Self-approval is not allowed. Another administrator must review this request.',
        ),
      );
      return;
    }
    setReviewReq({ req, action: 'APPROVED' });
    setReviewRole('');
    setReviewCanExport(true);
    setReviewUnitIds([]);
    setReviewProjectIds([]);
    setReviewJustification('');
  };

  const openRejectReqModal = (req: AccessRequest) => {
    if (req.requesterUid === user.id) {
      onNotify(
        'error',
        tr(
          'Autoaprovação não é permitida. Outro administrador deve analisar esta solicitação.',
          'Self-approval is not allowed. Another administrator must review this request.',
        ),
      );
      return;
    }
    setReviewReq({ req, action: 'REJECTED' });
    setReviewRole('');
    setReviewJustification('');
  };

  const handleReviewAccessSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewReq) return;
    if (reviewReq.action === 'APPROVED' && !reviewRole) {
      onNotify(
        'error',
        tr(
          'Selecione explicitamente o perfil do usuário (ADMINISTRATIVO, USUÁRIO ou VISUALIZADOR).',
          'Explicitly select the user role (ADMINISTRATIVO, USUÁRIO, or VISUALIZADOR).',
        ),
      );
      return;
    }
    if (reviewReq.action === 'REJECTED' && !reviewJustification.trim()) {
      onNotify(
        'error',
        tr('Informe a justificativa da rejeição.', 'Enter a justification for the rejection.'),
      );
      return;
    }
    setReviewSaving(true);
    try {
      await reviewAccessRequestInFirestore({
        request: reviewReq.req,
        decision: reviewReq.action,
        assignedRole: reviewReq.action === 'APPROVED' ? (reviewRole as UserRole) : undefined,
        canExport: reviewCanExport,
        unitIds: reviewUnitIds,
        projectIds: reviewProjectIds,
        justification: reviewJustification,
        actor: {
          uid: user.id,
          name: user.name,
          role: user.role,
        },
      });
      await onRefresh();
      setReviewReq(null);
      setInspectReq(null);
      onNotify(
        'success',
        reviewReq.action === 'APPROVED'
          ? tr('Solicitação aprovada e membro ativado com o perfil selecionado.', 'Request approved and member activated.')
          : tr('Solicitação rejeitada e registrada no histórico.', 'Request rejected and logged.'),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao revisar solicitação.', 'Error reviewing request.')));
    } finally {
      setReviewSaving(false);
    }
  };

  const openUserCreate = () => {
    setEditingUser(null);
    setUserForm({
      name: '',
      email: '',
      password: '',
      role: 'USUÁRIO',
      active: true,
      canExport: true,
      unitIds: [],
      projectIds: [],
      suspensionReason: '',
    });
    setUserModalOpen(true);
  };

  const openUserEdit = (u: UserAccount) => {
    setEditingUser(u);
    setUserForm({
      name: u.name,
      email: u.email,
      password: '',
      role: u.role,
      active: u.active,
      canExport: u.canExport,
      unitIds: u.unitIds,
      projectIds: u.projectIds,
      suspensionReason: u.suspensionReason || '',
    });
    setUserModalOpen(true);
  };

  const saveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingUser) {
        await updateOrgUserInFirestore(
          snapshot.organization.id,
          editingUser,
          {
            name: userForm.name,
            role: userForm.role,
            active: userForm.active,
            canExport: userForm.canExport,
            unitIds: userForm.unitIds,
            projectIds: userForm.projectIds,
            suspensionReason: !userForm.active ? userForm.suspensionReason : undefined,
          },
          user,
        );
        onNotify('success', tr('Permissões e dados do usuário atualizados.', 'User permissions and profile updated.'));
      } else {
        const res = await createOrgUserInFirestore(snapshot.organization, env, userForm, user);
        onNotify(
          res.warning ? 'info' : 'success',
          res.warning || tr('Usuário cadastrado com sucesso.', 'User created successfully.'),
        );
      }
      await onRefresh();
      setUserModalOpen(false);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar usuário.', 'Error saving user.')));
    }
  };

  const quickToggleUserActive = async (targetUser: UserAccount) => {
    try {
      await updateOrgUserInFirestore(
        snapshot.organization.id,
        targetUser,
        {
          name: targetUser.name,
          role: targetUser.role,
          active: !targetUser.active,
          canExport: targetUser.canExport,
          unitIds: targetUser.unitIds,
          projectIds: targetUser.projectIds,
          suspensionReason: targetUser.active ? tr('Suspenso pelo administrador da organização', 'Suspended by organization admin') : undefined,
        },
        user,
      );
      await onRefresh();
      onNotify(
        'success',
        targetUser.active
          ? tr(`Usuário ${targetUser.name} suspenso.`, `User ${targetUser.name} suspended.`)
          : tr(`Usuário ${targetUser.name} reativado.`, `User ${targetUser.name} reactivated.`),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Operação bloqueada.', 'Operation blocked.')));
    }
  };

  const issuePasswordReset = async (u: UserAccount) => {
    if (!u.email) {
      onNotify('error', tr('Usuário sem e-mail cadastrado.', 'User has no registered email.'));
      return;
    }
    try {
      await sendFirebasePasswordReset(u.email);
      onNotify(
        'info',
        tr(
          `E-mail oficial de redefinição de senha enviado via Firebase Authentication para ${u.email}.`,
          `Password reset email sent via Firebase Authentication to ${u.email}.`,
        ),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao enviar e-mail de redefinição.', 'Error sending password reset email.')));
    }
  };

  const downloadBackup = async () => {
    try {
      const data = {
        exportedAt: new Date().toISOString(),
        environment: env,
        organization: snapshot.organization,
        units: snapshot.units,
        users: snapshot.users,
        exchangeRates: snapshot.exchangeRates,
        programs: snapshot.programs,
        projects: snapshot.projects,
        trashedProjects: snapshot.trashedProjects,
        deliverables: snapshot.deliverables,
        risks: snapshot.risks,
        weeklyUpdates: snapshot.weeklyUpdates,
        executiveSummaries: snapshot.executiveSummaries,
        criticalPoints: snapshot.criticalPoints,
        actions: snapshot.actions,
        actionReprogrammings: snapshot.actionReprogrammings,
        decisions: snapshot.decisions,
        financials: snapshot.financials,
        financialHistory: snapshot.financialHistory,
        generatedReports: snapshot.generatedReports,
        auditLogs: snapshot.auditLogs,
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup-${snapshot.organization.code.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('success', tr('Backup completo exportado em JSON.', 'Full JSON backup exported.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao gerar backup.', 'Error generating backup.')));
    }
  };

  const openInspectTrash = async (p: Project) => {
    setInspectLoading(true);
    setInspectingDetails(null);
    try {
      const details = await getTrashedProjectDetailsFromFirestore(
        snapshot.organization.id,
        p.id,
        snapshot.units,
        snapshot.programs,
      );
      setInspectingDetails(details);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao carregar dados do projeto excluído.', 'Error loading trashed project data.')));
    } finally {
      setInspectLoading(false);
    }
  };

  const openRestoreModal = (p: Project) => {
    setRestoreTarget(p);
    setRestoreCode(p.code);
    setRestoreError('');
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreTarget) return;
    setRestoring(true);
    setRestoreError('');
    try {
      const cleanCode = restoreCode.trim().toUpperCase();
      await restoreTrashedProjectInFirestore(
        snapshot.organization.id,
        restoreTarget,
        cleanCode !== restoreTarget.code ? cleanCode : undefined,
        snapshot.projects,
        user,
      );
      setRestoreTarget(null);
      setInspectingDetails(null);
      await onRefresh();
      onNotify(
        'success',
        tr(
          `Projeto "${cleanCode}" restaurado ao portfólio com histórico preservado.`,
          `Project "${cleanCode}" restored to portfolio with history preserved.`,
        ),
      );
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'DUPLICATE_PROJECT_CODE') {
        setRestoreError(err instanceof Error ? err.message : String(err));
      } else {
        onNotify('error', formatReadableFirebaseError(err, tr('Erro ao restaurar projeto.', 'Error restoring project.')));
      }
    } finally {
      setRestoring(false);
    }
  };

  const openPermanentDeleteModal = async (p: Project) => {
    setPermTarget(p);
    setPermConfirmCode('');
    setPermDetails(null);
    setPermLoading(true);
    try {
      const details = await getTrashedProjectDetailsFromFirestore(
        snapshot.organization.id,
        p.id,
        snapshot.units,
        snapshot.programs,
      );
      setPermDetails(details);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao verificar registros vinculados.', 'Error checking related records.')));
      setPermTarget(null);
    } finally {
      setPermLoading(false);
    }
  };

  const handlePermanentDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permTarget) return;
    setPermDeleting(true);
    try {
      await permanentDeleteTrashedProjectInFirestore(
        snapshot.organization.id,
        permTarget,
        permConfirmCode.trim().toUpperCase(),
        user,
      );
      setPermTarget(null);
      setPermDetails(null);
      setInspectingDetails(null);
      await onRefresh();
      onNotify(
        'success',
        tr(
          `Projeto ${permTarget.code} excluído definitivamente do banco de dados.`,
          `Project ${permTarget.code} permanently deleted from database.`,
        ),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao excluir projeto definitivamente.', 'Error permanently deleting project.')));
    } finally {
      setPermDeleting(false);
    }
  };

  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));
  const programMap = new Map(snapshot.programs.map((prg) => [prg.id, prg]));
  const trashedList = snapshot.trashedProjects ?? [];
  const trashResponsibles = Array.from(
    new Set(trashedList.map((p) => p.managerName).filter(Boolean)),
  ).sort();
  const filteredTrashed = trashedList.filter((p) => {
    if (trashUnitFilter !== 'ALL' && p.unitId !== trashUnitFilter) return false;
    if (trashProgramFilter === 'INDEPENDENT' && p.programId) return false;
    if (trashProgramFilter !== 'ALL' && trashProgramFilter !== 'INDEPENDENT' && p.programId !== trashProgramFilter) {
      return false;
    }
    if (trashRespFilter !== 'ALL' && p.managerName !== trashRespFilter) return false;
    if (trashSearch.trim()) {
      const q = trashSearch.toLowerCase();
      const unitLabel = `${unitMap.get(p.unitId)?.code ?? ''} ${unitMap.get(p.unitId)?.name ?? ''}`.toLowerCase();
      const progLabel = p.programId
        ? `${programMap.get(p.programId)?.code ?? ''} ${programMap.get(p.programId)?.name ?? ''}`.toLowerCase()
        : 'independente';
      return (
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.managerName.toLowerCase().includes(q) ||
        unitLabel.includes(q) ||
        progLabel.includes(q)
      );
    }
    return true;
  });

  const activeAdminsCount = snapshot.users.filter(
    (x) => x.role === 'ADMINISTRATIVO' && x.active && (x.status ?? 'ACTIVE') === 'ACTIVE',
  ).length;
  const accessRequests = snapshot.accessRequests ?? [];
  const pendingAccessRequests = accessRequests.filter((r) => r.status === 'PENDING');
  const approvedAccessRequests = accessRequests.filter((r) => r.status === 'APPROVED');
  const rejectedAccessRequests = accessRequests.filter((r) => r.status === 'REJECTED');
  const filteredAccessRequests = accessRequests.filter((r) => {
    if (reqFilter !== 'ALL' && r.status !== reqFilter) return false;
    if (reqSearch.trim()) {
      const q = reqSearch.toLowerCase();
      return (
        r.requesterName.toLowerCase().includes(q) ||
        r.requesterEmail.toLowerCase().includes(q) ||
        r.orgCode.toLowerCase().includes(q) ||
        r.orgName.toLowerCase().includes(q) ||
        (r.requesterNote || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Administração Organizacional', 'Organizational Administration')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              `Parametrização da empresa, unidades dinâmicas, usuários, aprovações, Lixeira e backup (${env}).`,
              `Company setup, dynamic units, users, approvals, Trash, and backup (${env}).`,
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg">
          {(
            [
              ['units', tr('Unidades', 'Units')],
              ['users', tr('Usuários e Perfis', 'Users & Roles')],
              [
                'requests',
                pendingAccessRequests.length > 0
                  ? tr(`Solicitações (${pendingAccessRequests.length})`, `Requests (${pendingAccessRequests.length})`)
                  : tr('Solicitações de Acesso', 'Access Requests'),
              ],
              ['trash', trashedList.length > 0 ? tr(`Lixeira (${trashedList.length})`, `Trash (${trashedList.length})`) : tr('Lixeira', 'Trash')],
              ['company', tr('Dados da Empresa', 'Company Data')],
              ['general', tr('Configurações', 'Settings')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                tab === id
                  ? 'bg-white dark:bg-slate-800 text-[#0F2942] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Unidades */}
      {tab === 'units' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500">
              {tr(
                'A opção consolidada ALL é gerada automaticamente nos filtros a partir das unidades cadastradas.',
                'The consolidated ALL option is automatically generated in filters from registered units.',
              )}
            </p>
            <button
              type="button"
              onClick={openUnitCreate}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              {tr('Nova Unidade', 'New Unit')}
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Código', 'Code')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Nome da Unidade', 'Unit Name')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Responsável', 'Owner')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Situação', 'Status')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Criada em', 'Created At')}</th>
                  <th className="text-right px-4 py-3 font-semibold">{tr('Ações', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {snapshot.units.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      {tr(
                        'Nenhuma unidade cadastrada. Cadastre a primeira unidade para começar.',
                        'No units registered. Register the first organizational unit to get started.',
                      )}
                    </td>
                  </tr>
                ) : (
                  snapshot.units.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-3 font-mono font-semibold">{u.code}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{u.name}</div>
                        {u.description && <div className="text-[11px] text-slate-500">{u.description}</div>}
                      </td>
                      <td className="px-4 py-3">{u.responsibleName || '—'}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(u.status)}`}>
                          {trEnum(u.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-figures text-slate-500">{formatDateBR(u.createdAt, lang)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button type="button" onClick={() => openUnitEdit(u)} className="text-sky-600 hover:underline font-semibold">
                            {tr('Editar', 'Edit')}
                          </button>
                          <button type="button" onClick={() => toggleUnitStatus(u)} className="text-amber-600 hover:underline font-semibold">
                            {u.status === 'Ativa' ? tr('Inativar', 'Deactivate') : tr('Ativar', 'Activate')}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteUnit(u)}
                            className="p-1 text-slate-400 hover:text-red-600"
                            title={tr('Excluir (apenas sem vínculos)', 'Delete (only if unlinked)')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab Usuários & Permissões */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500">
              {tr(
                `Administradores ativos na organização: ${activeAdminsCount}. Múltiplos administradores são permitidos; o sistema protege contra remoção ou suspensão do último administrador ativo.`,
                `Active organization admins: ${activeAdminsCount}. Multiple administrators are supported; the system prevents removing or suspending the last active administrator.`,
              )}
            </div>
            <button
              type="button"
              onClick={openUserCreate}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              {tr('Novo Usuário', 'New User')}
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Nome / E-mail', 'Name / Email')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Perfil', 'Role')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Escopo de Acesso', 'Access Scope')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Último Acesso', 'Last Access')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Situação', 'Status')}</th>
                  <th className="text-right px-4 py-3 font-semibold">{tr('Gerir', 'Manage')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {snapshot.users.map((u) => {
                  const isSoleAdmin = u.role === 'ADMINISTRATIVO' && u.active && activeAdminsCount <= 1;
                  return (
                    <tr key={u.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold flex items-center gap-1.5">
                          <span>{u.name}</span>
                          {isSoleAdmin && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 text-[10px] font-semibold">
                              {tr('Único Admin Ativo', 'Sole Active Admin')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="px-4 py-3 font-semibold">{trEnum(u.role)}</td>
                      <td className="px-4 py-3 text-slate-500">
                        {u.role === 'ADMINISTRATIVO'
                          ? tr('Todas as unidades e projetos', 'All units and projects')
                          : `${u.unitIds.length} ${tr('unidade(s)', 'unit(s)')} · ${u.projectIds.length} ${tr('projeto(s)', 'project(s)')} · ${tr('Exportar', 'Export')}: ${u.canExport ? tr('Sim', 'Yes') : tr('Não', 'No')}`}
                      </td>
                      <td className="px-4 py-3 tabular-figures text-slate-500">{formatDateTimeBR(u.lastAccess, lang)}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(u.active ? 'Ativa' : 'SUSPENDED')}`}>
                          {u.active ? tr('Ativo', 'Active') : tr('Suspenso', 'Suspended')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button type="button" onClick={() => openUserEdit(u)} className="text-sky-600 hover:underline font-semibold inline-flex items-center gap-1">
                            <Edit3 className="w-3.5 h-3.5" />
                            {tr('Permissões', 'Permissions')}
                          </button>
                          <button
                            type="button"
                            disabled={isSoleAdmin}
                            title={
                              isSoleAdmin
                                ? tr(
                                    'Designe outro administrador ativo antes de suspender este usuário.',
                                    'Assign another active administrator before suspending this user.',
                                  )
                                : undefined
                            }
                            onClick={() => quickToggleUserActive(u)}
                            className={`hover:underline font-semibold inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed ${
                              u.active ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {u.active ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                            {u.active ? tr('Suspender', 'Suspend') : tr('Reativar', 'Reactivate')}
                          </button>
                          <button type="button" onClick={() => issuePasswordReset(u)} className="text-slate-600 dark:text-slate-300 hover:underline inline-flex items-center gap-1">
                            <KeyRound className="w-3.5 h-3.5" />
                            {tr('Reset Senha', 'Reset Password')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab Solicitações de Acesso */}
      {tab === 'requests' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-amber-500 shrink-0" />
              <div>
                <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">
                  {tr('Central de Solicitações de Acesso', 'Access Requests Center')}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {tr(
                    `${pendingAccessRequests.length} pendente(s) · ${approvedAccessRequests.length} aprovada(s) · ${rejectedAccessRequests.length} rejeitada(s)`,
                    `${pendingAccessRequests.length} pending · ${approvedAccessRequests.length} approved · ${rejectedAccessRequests.length} rejected`,
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={reqSearch}
                onChange={(e) => setReqSearch(e.target.value)}
                placeholder={tr('Filtrar por nome, e-mail ou justificativa...', 'Filter by name, email, or note...')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs min-w-[210px]"
              />
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    ['ALL', tr('Todas', 'All'), accessRequests.length],
                    ['PENDING', tr('Pendentes', 'Pending'), pendingAccessRequests.length],
                    ['APPROVED', tr('Aprovadas', 'Approved'), approvedAccessRequests.length],
                    ['REJECTED', tr('Rejeitadas', 'Rejected'), rejectedAccessRequests.length],
                  ] as const
                ).map(([statusKey, label, count]) => (
                  <button
                    key={statusKey}
                    type="button"
                    onClick={() => setReqFilter(statusKey)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      reqFilter === statusKey
                        ? 'bg-[#0F2942] text-white dark:bg-sky-600'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                    }`}
                  >
                    {label} ({count})
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Solicitante', 'Requester')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Organização', 'Organization')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Data da Solicitação', 'Submitted At')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Justificativa', 'Justification')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Status / Perfil', 'Status / Role')}</th>
                    <th className="text-right px-4 py-3 font-semibold">{tr('Ações', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredAccessRequests.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        {tr(
                          'Nenhuma solicitação encontrada para os filtros selecionados.',
                          'No access requests found for the selected filters.',
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredAccessRequests.map((req) => {
                      const isSelf = req.requesterUid === user.id;
                      const isPending = req.status === 'PENDING';
                      return (
                        <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[#0F2942] dark:text-white">{req.requesterName}</div>
                            <div className="text-[11px] text-slate-500">{req.requesterEmail}</div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {req.requestType === 'NEW_ORG_FIRST_ACCESS'
                                ? tr('Primeiro Acesso', 'First Access')
                                : tr('Ingresso', 'Join')}{' '}
                              · {req.authMethod || 'email'}
                            </div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{req.orgCode}</span>
                            <div className="text-[11px] text-slate-500">{req.orgName}</div>
                          </td>
                          <td className="px-4 py-3 tabular-figures whitespace-nowrap text-slate-500">
                            {formatDateTimeBR(req.createdAt, lang)}
                          </td>
                          <td className="px-4 py-3 max-w-xs text-slate-600 dark:text-slate-300">
                            <div className="line-clamp-2">{req.requesterNote || '—'}</div>
                            {req.decisionJustification && (
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                {tr('Decisão:', 'Decision:')} {req.decisionJustification}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(req.status)}`}>
                              {trEnum(req.status)}
                            </span>
                            {req.assignedRole && (
                              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mt-1">
                                {trEnum(req.assignedRole)}
                              </div>
                            )}
                            {req.reviewedByName && (
                              <div className="text-[10px] text-slate-400">
                                {req.reviewedByName}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setInspectReq(req)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                {tr('Visualizar', 'Inspect')}
                              </button>
                              {isPending && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isSelf}
                                    title={
                                      isSelf
                                        ? tr('Autoaprovação bloqueada por segurança.', 'Self-approval is blocked for security.')
                                        : undefined
                                    }
                                    onClick={() => openApproveReqModal(req)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    {tr('Aprovar', 'Approve')}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSelf}
                                    title={
                                      isSelf
                                        ? tr('Autoaprovação bloqueada por segurança.', 'Self-approval is blocked for security.')
                                        : undefined
                                    }
                                    onClick={() => openRejectReqModal(req)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 disabled:cursor-not-allowed font-semibold"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    {tr('Rejeitar', 'Reject')}
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab Dados da Empresa */}
      {tab === 'company' && (
        <form onSubmit={saveCompany} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 max-w-3xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Código da Organização', 'Organization Code')}</label>
              <input
                type="text"
                disabled
                value={snapshot.organization.code}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Nome / Razão Social', 'Company / Legal Name')}</label>
              <input
                type="text"
                required
                value={companyForm.name}
                onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('CNPJ / ID Fiscal', 'Tax ID')}</label>
              <input
                type="text"
                value={companyForm.taxId}
                onChange={(e) => setCompanyForm({ ...companyForm, taxId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Segmento', 'Industry / Segment')}</label>
              <input
                type="text"
                value={companyForm.segment}
                onChange={(e) => setCompanyForm({ ...companyForm, segment: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Moeda Base', 'Base Currency')}</label>
              <select
                value={companyForm.baseCurrency}
                onChange={(e) => setCompanyForm({ ...companyForm, baseCurrency: e.target.value })}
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
              <label className="block text-xs font-medium mb-1">{tr('Fuso Horário (Semana ISO 8601)', 'Timezone (ISO 8601 Week)')}</label>
              <select
                value={companyForm.timezone}
                onChange={(e) => setCompanyForm({ ...companyForm, timezone: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {ORGANIZATION_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">{tr('Semana ISO Automática Atual', 'Current Automatic ISO Week')}</label>
              <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-700 dark:text-slate-300">
                {formatIsoWeekLabel(getCurrentIsoWeekKey(companyForm.timezone), lang)}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                {tr(
                  'Calculada automaticamente pelo padrão ISO 8601 (segunda a domingo) conforme o fuso horário selecionado, preservando semanas históricas.',
                  'Automatically calculated per ISO 8601 (Monday–Sunday) from the selected timezone while preserving historical weeks.',
                )}
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-5 py-2.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar Dados Organizacionais', 'Save Organization Settings')}
            </button>
          </div>
        </form>
      )}

      {/* Tab Lixeira de Projetos */}
      {tab === 'trash' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {tr(
                  'Projetos excluídos permanecem na Lixeira por tempo indeterminado com todos os históricos, ações, decisões e dados financeiros preservados até restauração ou exclusão definitiva pelo Administrador.',
                  'Deleted projects stay in Trash indefinitely with all history, actions, decisions, and financial records preserved until restored or permanently deleted by an Administrator.',
                )}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                type="text"
                value={trashSearch}
                onChange={(e) => setTrashSearch(e.target.value)}
                placeholder={tr(
                  'Pesquisar código, nome, unidade, programa ou responsável...',
                  'Search code, name, unit, program, or owner...',
                )}
                className="lg:col-span-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <select
                value={trashUnitFilter}
                onChange={(e) => setTrashUnitFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="ALL">{tr('Unidade: ALL', 'Unit: ALL')}</option>
                {snapshot.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} · {u.name}
                  </option>
                ))}
              </select>
              <select
                value={trashProgramFilter}
                onChange={(e) => setTrashProgramFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="ALL">{tr('Programa: Todos', 'Program: All')}</option>
                <option value="INDEPENDENT">{tr('Independentes', 'Independent')}</option>
                {snapshot.programs.map((prg) => (
                  <option key={prg.id} value={prg.id}>
                    {prg.code} · {prg.name}
                  </option>
                ))}
              </select>
              <select
                value={trashRespFilter}
                onChange={(e) => setTrashRespFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="ALL">{tr('Responsável: Todos', 'Owner: All')}</option>
                {trashResponsibles.map((resp) => (
                  <option key={resp} value={resp}>
                    {resp}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Código / Projeto', 'Code / Project')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Unidade / Programa', 'Unit / Program')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Responsável', 'Owner')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Excluído em', 'Deleted At')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Excluído por', 'Deleted By')}</th>
                    <th className="text-right px-4 py-3 font-semibold">{tr('Ações', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredTrashed.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        {trashedList.length === 0
                          ? tr(
                              'A Lixeira está vazia. Nenhum projeto excluído nesta organização.',
                              'Trash is empty. No deleted projects in this organization.',
                            )
                          : tr(
                              'Nenhum projeto excluído corresponde aos filtros informados.',
                              'No deleted projects match the specified filters.',
                            )}
                      </td>
                    </tr>
                  ) : (
                    filteredTrashed.map((p) => {
                      const unit = unitMap.get(p.unitId);
                      const program = p.programId ? programMap.get(p.programId) : undefined;
                      return (
                        <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[#0F2942] dark:text-white">
                              <span className="font-mono text-[11px] mr-1.5">{p.code}</span>
                              {p.name}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {tr('Status anterior', 'Previous status')}: {trEnum(p.status)} · {tr('Avanço físico', 'Physical progress')}: {p.physicalProgress}%
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div>{unit ? `${unit.code} · ${unit.name}` : '—'}</div>
                            <div className="text-[11px] text-slate-500">
                              {program ? `${program.code} · ${program.name}` : tr('Independente', 'Independent')}
                            </div>
                          </td>
                          <td className="px-4 py-3">{p.managerName || '—'}</td>
                          <td className="px-4 py-3 tabular-figures whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {formatDateTimeBR(p.deletedAt, lang)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">{p.deletedByName || '—'}</td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openInspectTrash(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                {tr('Visualizar', 'View')}
                              </button>
                              <button
                                type="button"
                                onClick={() => openRestoreModal(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                {tr('Restaurar', 'Restore')}
                              </button>
                              <button
                                type="button"
                                onClick={() => openPermanentDeleteModal(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                {tr('Excluir Definitivamente', 'Delete Permanently')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab Configurações (Identidade Visual & Backup/Assistente) */}
      {tab === 'general' && (
        <div className="space-y-5">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg">
            <button
              type="button"
              onClick={() => setSettingsSubTab('visual-identity')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                settingsSubTab === 'visual-identity'
                  ? 'bg-white dark:bg-slate-800 text-[#0F2942] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tr('Identidade Visual', 'Visual Identity')}
            </button>
            <button
              type="button"
              onClick={() => setSettingsSubTab('system')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                settingsSubTab === 'system'
                  ? 'bg-white dark:bg-slate-800 text-[#0F2942] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tr('Backup e Assistente', 'Backup & Wizard')}
            </button>
          </div>

          {settingsSubTab === 'visual-identity' && (
            <div className="space-y-4">
              <div className="bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                {tr(
                  'Configure de forma independente a Logomarca do Cliente (canto superior esquerdo nos PDFs) e a Logomarca da Empresa Gerenciadora (canto superior direito nos PDFs). Formatos aceitos: PNG, JPG, JPEG e SVG (preferencialmente PNG com fundo transparente, até 2 MB).',
                  'Independently configure the Client Logo (top-left of PDFs) and the Managing Company Logo (top-right of PDFs). Accepted formats: PNG, JPG, JPEG, and SVG (preferably transparent PNG, up to 2 MB).',
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Card 1: Logomarca do Cliente */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[#0F2942] dark:text-white uppercase tracking-wide">
                        {tr('Logomarca do Cliente', 'Client Logo')}
                      </h2>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {tr(
                          'Empresa proprietária / contratante · Posicionada no canto superior esquerdo do PDF',
                          'Client / contracting company · Placed at the top-left of PDFs',
                        )}
                      </p>
                    </div>
                    {clientLogoDirty && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold whitespace-nowrap">
                        {tr('Pré-visualização não salva', 'Unsaved preview')}
                      </span>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {tr('Nome da empresa (Cliente)', 'Company name (Client)')}
                    </label>
                    <input
                      type="text"
                      value={clientNameDraft}
                      onChange={(e) => {
                        setClientNameDraft(e.target.value);
                        setClientLogoDirty(true);
                      }}
                      placeholder={snapshot.organization.name}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-medium">{tr('Visualização da Logomarca', 'Logo Preview')}</span>
                      <span className="text-[11px] text-slate-400">PNG, JPG, JPEG, SVG</span>
                    </div>
                    <div className="h-32 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 overflow-hidden">
                      {clientLogoDraft ? (
                        <img
                          src={clientLogoDraft}
                          alt={clientNameDraft || tr('Logomarca do Cliente', 'Client Logo')}
                          className="max-h-24 max-w-full object-contain"
                        />
                      ) : (
                        <div className="text-center text-xs text-slate-400">
                          <ImageIcon className="w-6 h-6 mx-auto mb-1 opacity-50" />
                          {tr(
                            'Nenhuma logomarca cadastrada (espaço mantido vazio nos PDFs)',
                            'No logo uploaded (space kept empty in PDFs)',
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <input
                    ref={clientFileInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml"
                    onChange={(e) => handleLogoFilePick('client', e)}
                    className="hidden"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => clientFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {clientLogoDraft ? tr('Substituir', 'Replace') : tr('Enviar Logomarca', 'Upload Logo')}
                      </button>
                      {clientLogoDraft && (
                        <button
                          type="button"
                          onClick={() => {
                            setClientLogoDraft('');
                            setClientLogoDirty(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          {tr('Remover', 'Remove')}
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={savingClientIdentity}
                      onClick={() => saveVisualIdentity('client')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 disabled:opacity-60 text-white text-xs font-semibold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {savingClientIdentity
                        ? tr('Salvando...', 'Saving...')
                        : tr('Salvar Logomarca do Cliente', 'Save Client Logo')}
                    </button>
                  </div>
                </div>

                {/* Card 2: Logomarca da Empresa Gerenciadora */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[#0F2942] dark:text-white uppercase tracking-wide">
                        {tr('Logomarca da Empresa Gerenciadora', 'Managing Company Logo')}
                      </h2>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {tr(
                          'Empresa gestora / engenharia · Posicionada no canto superior direito do PDF',
                          'Management / engineering company · Placed at the top-right of PDFs',
                        )}
                      </p>
                    </div>
                    {managingLogoDirty && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold whitespace-nowrap">
                        {tr('Pré-visualização não salva', 'Unsaved preview')}
                      </span>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {tr('Nome da empresa (Gerenciadora)', 'Company name (Managing)')}
                    </label>
                    <input
                      type="text"
                      value={managingNameDraft}
                      onChange={(e) => {
                        setManagingNameDraft(e.target.value);
                        setManagingLogoDirty(true);
                      }}
                      placeholder={tr('Ex: Consultoria & Engenharia PMO Ltda', 'e.g. PMO Engineering Partners')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-medium">{tr('Visualização da Logomarca', 'Logo Preview')}</span>
                      <span className="text-[11px] text-slate-400">PNG, JPG, JPEG, SVG</span>
                    </div>
                    <div className="h-32 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 overflow-hidden">
                      {managingLogoDraft ? (
                        <img
                          src={managingLogoDraft}
                          alt={managingNameDraft || tr('Logomarca da Gerenciadora', 'Managing Company Logo')}
                          className="max-h-24 max-w-full object-contain"
                        />
                      ) : (
                        <div className="text-center text-xs text-slate-400">
                          <ImageIcon className="w-6 h-6 mx-auto mb-1 opacity-50" />
                          {tr(
                            'Nenhuma logomarca cadastrada (espaço mantido vazio nos PDFs)',
                            'No logo uploaded (space kept empty in PDFs)',
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <input
                    ref={managingFileInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml"
                    onChange={(e) => handleLogoFilePick('managing', e)}
                    className="hidden"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => managingFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {managingLogoDraft ? tr('Substituir', 'Replace') : tr('Enviar Logomarca', 'Upload Logo')}
                      </button>
                      {managingLogoDraft && (
                        <button
                          type="button"
                          onClick={() => {
                            setManagingLogoDraft('');
                            setManagingLogoDirty(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          {tr('Remover', 'Remove')}
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={savingManagingIdentity}
                      onClick={() => saveVisualIdentity('managing')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 disabled:opacity-60 text-white text-xs font-semibold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {savingManagingIdentity
                        ? tr('Salvando...', 'Saving...')
                        : tr('Salvar Gerenciadora', 'Save Managing Logo')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {settingsSubTab === 'system' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
                <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">{tr('Backup e Recuperação', 'Backup & Recovery')}</h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {tr(
                    `Exporte um snapshot completo dos dados da sua organização (${snapshot.organization.code}) no ambiente ${env}, incluindo unidades, programas, projetos, financeiro, ações e decisões.`,
                    `Export a full snapshot of your organization's data (${snapshot.organization.code}) in the ${env} environment, including units, programs, projects, financials, actions, and decisions.`,
                  )}
                </p>
                <button
                  type="button"
                  onClick={downloadBackup}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
                >
                  <Download className="w-4 h-4" />
                  {tr('Exportar Backup Completo (JSON)', 'Export Full Backup (JSON)')}
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
                <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">{tr('Assistente de Configuração Inicial', 'Initial Setup Wizard')}</h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {tr(
                    'Reabra o assistente guiado de 5 passos para configurar empresa, unidades, usuários, perfis e programas/projetos.',
                    'Reopen the 5-step guided wizard to configure company, units, users, roles, and programs/projects.',
                  )}
                </p>
                <button
                  type="button"
                  onClick={onOpenWizard}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                >
                  <RotateCcw className="w-4 h-4" />
                  {tr('Abrir Assistente de Configuração', 'Open Setup Wizard')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal Unidade */}
      <Modal
        open={unitModalOpen}
        title={editingUnit ? tr(`Editar Unidade ${editingUnit.code}`, `Edit Unit ${editingUnit.code}`) : tr('Cadastrar Nova Unidade', 'Register New Unit')}
        onClose={() => setUnitModalOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={saveUnit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Código Único *', 'Unique Code *')}</label>
              <input
                type="text"
                required
                value={unitForm.code}
                onChange={(e) => setUnitForm({ ...unitForm, code: e.target.value.toUpperCase() })}
                placeholder={tr('Ex: UN-01', 'e.g. UN-01')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">{tr('Nome da Unidade *', 'Unit Name *')}</label>
              <input
                type="text"
                required
                value={unitForm.name}
                onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{tr('Descrição', 'Description')}</label>
            <textarea
              rows={2}
              value={unitForm.description}
              onChange={(e) => setUnitForm({ ...unitForm, description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Responsável', 'Owner')}</label>
              <input
                type="text"
                value={unitForm.responsibleName}
                onChange={(e) => setUnitForm({ ...unitForm, responsibleName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Situação', 'Status')}</label>
              <select
                value={unitForm.status}
                onChange={(e) => setUnitForm({ ...unitForm, status: e.target.value as 'Ativa' | 'Inativa' })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="Ativa">{trEnum('Ativa')}</option>
                <option value="Inativa">{trEnum('Inativa')}</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setUnitModalOpen(false)} className="px-4 py-2 rounded-lg border text-xs font-semibold">
              {tr('Cancelar', 'Cancel')}
            </button>
            <button type="submit" className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar Unidade', 'Save Unit')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Usuário & Permissões */}
      <Modal
        open={userModalOpen}
        title={editingUser ? tr(`Permissões — ${editingUser.name}`, `Permissions — ${editingUser.name}`) : tr('Cadastrar Novo Usuário', 'Register New User')}
        onClose={() => setUserModalOpen(false)}
      >
        <form onSubmit={saveUser} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Nome Completo *', 'Full Name *')}</label>
              <input
                type="text"
                required
                value={userForm.name}
                onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('E-mail *', 'Email *')}</label>
              <input
                type="email"
                required
                disabled={Boolean(editingUser)}
                value={userForm.email}
                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {!editingUser && (
              <div>
                <label className="block text-xs font-medium mb-1">{tr('Senha Inicial *', 'Initial Password *')}</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={userForm.password}
                  onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Perfil RBAC', 'RBAC Role')}</label>
              <select
                value={userForm.role}
                onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="ADMINISTRATIVO">{trEnum('ADMINISTRATIVO')}</option>
                <option value="USUÁRIO">{trEnum('USUÁRIO')}</option>
                <option value="VISUALIZADOR">{trEnum('VISUALIZADOR')}</option>
              </select>
            </div>
            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={userForm.active}
                  onChange={(e) => setUserForm({ ...userForm, active: e.target.checked })}
                />
                {tr('Usuário Ativo', 'Active User')}
              </label>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={userForm.canExport}
                  onChange={(e) => setUserForm({ ...userForm, canExport: e.target.checked })}
                />
                {tr('Permitir Exportar Relatórios', 'Allow Exporting Reports')}
              </label>
            </div>
          </div>

          {userForm.role !== 'ADMINISTRATIVO' && (
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label className="block text-xs font-semibold mb-1.5">{tr('Unidades Autorizadas', 'Authorized Units')}</label>
                <div className="flex flex-wrap gap-2">
                  {snapshot.units.map((u) => {
                    const checked = userForm.unitIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() =>
                          setUserForm({
                            ...userForm,
                            unitIds: checked
                              ? userForm.unitIds.filter((x) => x !== u.id)
                              : [...userForm.unitIds, u.id],
                          })
                        }
                        className={`px-2.5 py-1 rounded text-xs border ${
                          checked
                            ? 'bg-sky-600 border-sky-600 text-white'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {u.code} · {u.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">{tr('Projetos Autorizados', 'Authorized Projects')}</label>
                <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto">
                  {snapshot.projects.map((p) => {
                    const checked = userForm.projectIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setUserForm({
                            ...userForm,
                            projectIds: checked
                              ? userForm.projectIds.filter((x) => x !== p.id)
                              : [...userForm.projectIds, p.id],
                          })
                        }
                        className={`px-2.5 py-1 rounded text-xs border ${
                          checked
                            ? 'bg-[#0F2942] border-[#0F2942] text-white dark:bg-sky-600'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {p.code} · {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {!userForm.active && (
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Motivo da Suspensão (opcional)', 'Suspension Reason (optional)')}</label>
              <input
                type="text"
                value={userForm.suspensionReason}
                onChange={(e) => setUserForm({ ...userForm, suspensionReason: e.target.value })}
                placeholder={tr('Ex: Desligamento ou mudança de equipe', 'Ex: Role transition or offboarding')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setUserModalOpen(false)} className="px-4 py-2 rounded-lg border text-xs font-semibold">
              {tr('Cancelar', 'Cancel')}
            </button>
            <button type="submit" className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar Usuário', 'Save User')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Visualização Completa do Projeto Excluído */}
      <Modal
        open={inspectLoading || Boolean(inspectingDetails)}
        title={
          inspectingDetails
            ? tr(
                `Dados Completos (Lixeira) — ${inspectingDetails.project.code} · ${inspectingDetails.project.name}`,
                `Full Details (Trash) — ${inspectingDetails.project.code} · ${inspectingDetails.project.name}`,
              )
            : tr('Carregando dados do projeto...', 'Loading project details...')
        }
        onClose={() => {
          setInspectingDetails(null);
          setInspectLoading(false);
        }}
        maxWidth="max-w-4xl"
      >
        {inspectLoading && !inspectingDetails ? (
          <div className="py-10 text-center text-xs text-slate-500">
            {tr('Carregando informações preservadas...', 'Loading preserved information...')}
          </div>
        ) : inspectingDetails ? (
          <div className="space-y-5 text-xs max-h-[75vh] overflow-y-auto pr-1">
            <div className="p-3.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                {tr('Excluído em', 'Deleted at')} <strong>{formatDateTimeBR(inspectingDetails.project.deletedAt, lang)}</strong> {tr('por', 'by')}{' '}
                <strong>{inspectingDetails.project.deletedByName || '—'}</strong>
              </div>
              <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(inspectingDetails.project.status)}`}>
                {trEnum(inspectingDetails.project.status)}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div>
                <div className="text-slate-500">{tr('Unidade', 'Unit')}</div>
                <div className="font-semibold">
                  {inspectingDetails.project.unitCode} · {inspectingDetails.project.unitName}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tr('Programa', 'Program')}</div>
                <div className="font-semibold">
                  {inspectingDetails.project.programName
                    ? `${inspectingDetails.project.programCode} · ${inspectingDetails.project.programName}`
                    : tr('Independente', 'Independent')}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tr('Responsável / Gerente', 'Owner / Manager')}</div>
                <div className="font-semibold">{inspectingDetails.project.managerName || '—'}</div>
              </div>
              <div>
                <div className="text-slate-500">{tr('Sponsor', 'Sponsor')}</div>
                <div className="font-semibold">{inspectingDetails.project.sponsor || '—'}</div>
              </div>
              <div>
                <div className="text-slate-500">{tr('Início / Previsão', 'Start / Expected End')}</div>
                <div className="font-mono">
                  {formatDateBR(inspectingDetails.project.startDate, lang)} → {formatDateBR(inspectingDetails.project.expectedEndDate, lang)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tr('Prioridade', 'Priority')}</div>
                <div className="font-semibold">{trEnum(inspectingDetails.project.priority)}</div>
              </div>
              <div>
                <div className="text-slate-500">{tr('Avanço Físico', 'Physical Progress')}</div>
                <div className="font-mono font-semibold">{inspectingDetails.project.physicalProgress}%</div>
              </div>
              <div>
                <div className="text-slate-500">{tr('Avanço Financeiro', 'Financial Progress')}</div>
                <div className="font-mono font-semibold">{inspectingDetails.project.financialProgress}%</div>
              </div>
              {inspectingDetails.project.description && (
                <div className="col-span-2 sm:col-span-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 mb-0.5">{tr('Descrição', 'Description')}</div>
                  <div>{inspectingDetails.project.description}</div>
                </div>
              )}
            </div>

            {inspectingDetails.financial && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2">
                <div className="font-bold text-[#0F2942] dark:text-white">
                  {tr('Financeiro Preservado', 'Preserved Financials')} ({inspectingDetails.financial.currency})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 tabular-figures">
                  <div>
                    <div className="text-slate-500">Budget</div>
                    <div className="font-semibold">{formatCurrency(inspectingDetails.financial.budget, inspectingDetails.financial.currency, lang)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">YTD Booked</div>
                    <div className="font-semibold">{formatCurrency(inspectingDetails.financial.ytdBooked, inspectingDetails.financial.currency, lang)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Committed</div>
                    <div className="font-semibold">{formatCurrency(inspectingDetails.financial.committed, inspectingDetails.financial.currency, lang)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Remaining</div>
                    <div className="font-semibold">{formatCurrency(inspectingDetails.financial.remainingToCommit, inspectingDetails.financial.currency, lang)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Forecast</div>
                    <div className="font-semibold">{formatCurrency(inspectingDetails.financial.forecast, inspectingDetails.financial.currency, lang)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">{tr('Desvio Esperado', 'Expected Deviation')}</div>
                    {(() => {
                      const dev = formatExpectedDeviation(
                        inspectingDetails.financial.budget - inspectingDetails.financial.forecast,
                        inspectingDetails.financial.currency,
                        lang,
                      );
                      return <div className={`font-semibold ${dev.colorClass}`}>{dev.text}</div>;
                    })()}
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                <div className="font-bold text-[#0F2942] dark:text-white">
                  {tr('Atualizações Semanais', 'Weekly Updates')} ({inspectingDetails.weeklyUpdates.length})
                </div>
                {inspectingDetails.weeklyUpdates.length === 0 ? (
                  <div className="text-slate-500">{tr('Nenhum reporte registrado.', 'No reports recorded.')}</div>
                ) : (
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {inspectingDetails.weeklyUpdates.map((u) => (
                      <div key={u.id} className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="font-semibold flex justify-between">
                          <span>{u.referencePeriod} · {trEnum(u.status)}</span>
                          <span className="font-mono">{u.physicalProgress}%</span>
                        </div>
                        {u.activitiesDone && <div className="text-slate-600 dark:text-slate-400 mt-1">{u.activitiesDone}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                <div className="font-bold text-[#0F2942] dark:text-white">
                  {tr('Plano de Ação', 'Action Plan')} ({inspectingDetails.actions.length})
                </div>
                {inspectingDetails.actions.length === 0 ? (
                  <div className="text-slate-500">{tr('Nenhuma ação vinculada.', 'No linked actions.')}</div>
                ) : (
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {inspectingDetails.actions.map((a) => (
                      <div key={a.id} className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="font-semibold flex justify-between">
                          <span>{a.code} · {trEnum(a.status)}</span>
                          <span className="font-mono">{formatDateBR(a.dueDate, lang)}</span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-400 mt-0.5">{a.description}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                <div className="font-bold text-[#0F2942] dark:text-white">
                  {tr('Pontos Críticos', 'Critical Points')} ({inspectingDetails.criticalPoints.length}) & {tr('Riscos', 'Risks')} ({inspectingDetails.risks.length})
                </div>
                {inspectingDetails.criticalPoints.length === 0 && inspectingDetails.risks.length === 0 ? (
                  <div className="text-slate-500">{tr('Nenhum ponto crítico ou risco vinculado.', 'No linked critical points or risks.')}</div>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {inspectingDetails.criticalPoints.map((c) => (
                      <div key={c.id} className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="font-semibold">[{trEnum(c.category)}] {trEnum(c.status)}:</span> {c.description}
                      </div>
                    ))}
                    {inspectingDetails.risks.map((r) => (
                      <div key={r.id} className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="font-semibold">[{tr('Risco', 'Risk')} · {trEnum(r.status)}]:</span> {r.title}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                <div className="font-bold text-[#0F2942] dark:text-white">
                  {tr('Decisões da Diretoria', 'Board Decisions')} ({inspectingDetails.decisions.length}) & {tr('Entregas', 'Deliverables')} ({inspectingDetails.deliverables.length})
                </div>
                {inspectingDetails.decisions.length === 0 && inspectingDetails.deliverables.length === 0 ? (
                  <div className="text-slate-500">{tr('Nenhuma decisão ou entrega vinculada.', 'No linked decisions or deliverables.')}</div>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {inspectingDetails.decisions.map((d) => (
                      <div key={d.id} className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="font-semibold">[{tr('Decisão', 'Decision')} · {trEnum(d.status)}]:</span> {d.description}
                      </div>
                    ))}
                    {inspectingDetails.deliverables.map((del) => (
                      <div key={del.id} className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="font-semibold">[{tr('Entrega', 'Deliverable')} · {trEnum(del.status)}]:</span> {del.title} ({del.completionPct}%)
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setInspectingDetails(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
              >
                {tr('Fechar', 'Close')}
              </button>
              <button
                type="button"
                onClick={() => openRestoreModal(inspectingDetails.project)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {tr('Restaurar Projeto', 'Restore Project')}
              </button>
              <button
                type="button"
                onClick={() => openPermanentDeleteModal(inspectingDetails.project)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {tr('Excluir Definitivamente', 'Delete Permanently')}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Modal Restauração de Projeto */}
      <Modal
        open={Boolean(restoreTarget)}
        title={restoreTarget ? tr(`Restaurar Projeto ${restoreTarget.code}`, `Restore Project ${restoreTarget.code}`) : tr('Restaurar Projeto', 'Restore Project')}
        onClose={() => setRestoreTarget(null)}
        maxWidth="max-w-md"
      >
        {restoreTarget && (
          <form onSubmit={handleRestore} className="space-y-4 text-xs">
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 leading-relaxed">
              {tr('O projeto', 'Project')} <strong>{restoreTarget.name}</strong>{' '}
              {tr(
                'retornará ao portfólio ativo mantendo todos os seus dados, atualizações semanais, ações, decisões e histórico financeiro.',
                'will return to the active portfolio retaining all its data, weekly updates, actions, decisions, and financial history.',
              )}
            </div>

            {(() => {
              const hasActiveConflict = snapshot.projects.some(
                (active) => active.code.toUpperCase() === restoreCode.trim().toUpperCase(),
              );
              const linkedUnit = unitMap.get(restoreTarget.unitId);
              return (
                <>
                  {linkedUnit?.status === 'Inativa' && (
                    <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
                      {tr('Observação: a unidade vinculada', 'Note: linked unit')} ({linkedUnit.code} · {linkedUnit.name}){' '}
                      {tr('encontra-se', 'is currently')} <strong>{trEnum('Inativa')}</strong>.{' '}
                      {tr('Os históricos serão preservados normalmente.', 'All history will remain preserved.')}
                    </div>
                  )}

                  <div>
                    <label className="block font-medium mb-1">
                      {tr('Código do Projeto na Restauração *', 'Project Code on Restore *')}
                    </label>
                    <input
                      type="text"
                      required
                      value={restoreCode}
                      onChange={(e) => {
                        setRestoreCode(e.target.value.toUpperCase());
                        setRestoreError('');
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                    />
                    {hasActiveConflict && !restoreError && (
                      <p className="mt-1 text-red-600 dark:text-red-400 font-medium">
                        {tr(
                          `Já existe um projeto ativo com o código "${restoreCode.trim().toUpperCase()}". Informe um novo código único para restaurar.`,
                          `An active project already uses code "${restoreCode.trim().toUpperCase()}". Enter a unique new code to restore.`,
                        )}
                      </p>
                    )}
                    {restoreError && (
                      <p className="mt-1 text-red-600 dark:text-red-400 font-medium">{restoreError}</p>
                    )}
                  </div>
                </>
              );
            })()}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRestoreTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
              >
                {tr('Cancelar', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={
                  restoring ||
                  !restoreCode.trim() ||
                  snapshot.projects.some((active) => active.code.toUpperCase() === restoreCode.trim().toUpperCase())
                }
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold"
              >
                {restoring ? tr('Restaurando...', 'Restoring...') : tr('Confirmar Restauração', 'Confirm Restore')}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Exclusão Definitiva (Irreversível) */}
      <Modal
        open={Boolean(permTarget)}
        title={permTarget ? tr(`Exclusão Definitiva — ${permTarget.code}`, `Permanent Deletion — ${permTarget.code}`) : tr('Exclusão Definitiva', 'Permanent Deletion')}
        onClose={() => {
          setPermTarget(null);
          setPermDetails(null);
        }}
        maxWidth="max-w-lg"
      >
        {permTarget && (
          <form onSubmit={handlePermanentDelete} className="space-y-4 text-xs">
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-red-900 dark:text-red-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <strong>{tr('Atenção: operação irreversível!', 'Warning: irreversible action!')}</strong>{' '}
                {tr('A exclusão definitiva removerá permanentemente o projeto', 'Permanent deletion will irreversibly remove project')}{' '}
                <strong>{permTarget.code} · {permTarget.name}</strong>{' '}
                {tr(
                  'do banco de dados, sem possibilidade de recuperação posterior. O registro desta ação permanecerá na trilha de auditoria.',
                  'from the database with no possibility of recovery. A record of this action will remain in the audit trail.',
                )}
              </div>
            </div>

            {permLoading ? (
              <div className="py-4 text-center text-slate-500">
                {tr('Verificando registros vinculados ao projeto...', 'Checking records linked to this project...')}
              </div>
            ) : permDetails ? (
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-2">
                <div className="font-semibold text-slate-700 dark:text-slate-200">
                  {tr(
                    `Registros vinculados que serão removidos permanentemente (${permDetails.relatedCounts.total}):`,
                    `Linked records to be permanently removed (${permDetails.relatedCounts.total}):`,
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950">
                    {tr('Reportes', 'Reports')}: <strong>{permDetails.relatedCounts.weeklyUpdates}</strong>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950">
                    {tr('Ações', 'Actions')}: <strong>{permDetails.relatedCounts.actions}</strong>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950">
                    {tr('Pontos Críticos', 'Critical Points')}: <strong>{permDetails.relatedCounts.criticalPoints}</strong>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950">
                    {tr('Decisões', 'Decisions')}: <strong>{permDetails.relatedCounts.decisions}</strong>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950">
                    {tr('Entregas', 'Deliverables')}: <strong>{permDetails.relatedCounts.deliverables}</strong>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950">
                    {tr('Riscos', 'Risks')}: <strong>{permDetails.relatedCounts.risks}</strong>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950">
                    {tr('Financeiro', 'Financials')}: <strong>{permDetails.relatedCounts.financialRecords}</strong>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-950">
                    {tr('Hist. Financeiro', 'Fin. History')}: <strong>{permDetails.relatedCounts.financialHistory}</strong>
                  </div>
                </div>
              </div>
            ) : null}

            <div>
              <label className="block font-medium mb-1">
                {tr('Para confirmar, digite exatamente o código do projeto', 'To confirm, type the exact project code')} (<span className="font-mono font-bold">{permTarget.code}</span>):
              </label>
              <input
                type="text"
                required
                value={permConfirmCode}
                onChange={(e) => setPermConfirmCode(e.target.value.toUpperCase())}
                placeholder={permTarget.code}
                className="w-full px-3 py-2 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPermTarget(null);
                  setPermDetails(null);
                }}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
              >
                {tr('Cancelar', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={
                  permDeleting ||
                  permLoading ||
                  permConfirmCode.trim().toUpperCase() !== permTarget.code.toUpperCase()
                }
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-semibold"
              >
                {permDeleting ? tr('Excluindo...', 'Deleting...') : tr('Excluir Definitivamente', 'Delete Permanently')}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Inspecionar Solicitação de Acesso */}
      <Modal
        open={Boolean(inspectReq)}
        title={inspectReq ? tr(`Detalhes da Solicitação — ${inspectReq.requesterName}`, `Request Details — ${inspectReq.requesterName}`) : ''}
        onClose={() => setInspectReq(null)}
        maxWidth="max-w-lg"
      >
        {inspectReq && (
          <div className="space-y-4 text-xs">
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div><strong>{tr('Organização:', 'Organization:')}</strong> {inspectReq.orgCode} · {inspectReq.orgName}</div>
              <div><strong>{tr('Solicitante:', 'Requester:')}</strong> {inspectReq.requesterName}</div>
              <div><strong>{tr('E-mail:', 'Email:')}</strong> {inspectReq.requesterEmail}</div>
              <div><strong>{tr('Autenticação:', 'Auth Method:')}</strong> {inspectReq.authMethod || 'email'}</div>
              <div>
                <strong>{tr('Tipo:', 'Type:')}</strong>{' '}
                {inspectReq.requestType === 'NEW_ORG_FIRST_ACCESS'
                  ? tr('Primeiro Acesso (Nova Organização)', 'First Access (New Org)')
                  : tr('Acesso à Organização Existente', 'Join Existing Org')}
              </div>
              <div><strong>{tr('Status:', 'Status:')}</strong> {trEnum(inspectReq.status)}</div>
              {inspectReq.assignedRole && (
                <div><strong>{tr('Perfil Concedido:', 'Assigned Role:')}</strong> {trEnum(inspectReq.assignedRole)}</div>
              )}
              <div><strong>{tr('Data da Solicitação:', 'Submitted At:')}</strong> {formatDateTimeBR(inspectReq.createdAt, lang)}</div>
              <div><strong>{tr('Observação / Justificativa:', 'Note:')}</strong> {inspectReq.requesterNote || '—'}</div>
              {inspectReq.decisionJustification && (
                <div><strong>{tr('Justificativa da Decisão:', 'Decision Note:')}</strong> {inspectReq.decisionJustification}</div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setInspectReq(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
              >
                {tr('Fechar', 'Close')}
              </button>
              {inspectReq.status === 'PENDING' && inspectReq.requesterUid !== user.id && (
                <>
                  <button
                    type="button"
                    onClick={() => openRejectReqModal(inspectReq)}
                    className="px-4 py-2 rounded-lg border border-red-300 text-red-600 font-semibold"
                  >
                    {tr('Rejeitar', 'Reject')}
                  </button>
                  <button
                    type="button"
                    onClick={() => openApproveReqModal(inspectReq)}
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold"
                  >
                    {tr('Aprovar com Perfil', 'Approve & Assign Role')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Aprovar / Rejeitar Solicitação de Acesso */}
      <Modal
        open={Boolean(reviewReq)}
        title={
          reviewReq
            ? reviewReq.action === 'APPROVED'
              ? tr(`Aprovar Acesso — ${reviewReq.req.requesterName}`, `Approve Access — ${reviewReq.req.requesterName}`)
              : tr(`Rejeitar Acesso — ${reviewReq.req.requesterName}`, `Reject Access — ${reviewReq.req.requesterName}`)
            : ''
        }
        onClose={() => setReviewReq(null)}
        maxWidth="max-w-lg"
      >
        {reviewReq && (
          <form onSubmit={handleReviewAccessSubmit} className="space-y-4 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="font-semibold">{reviewReq.req.requesterName}</div>
              <div className="text-slate-500">{reviewReq.req.requesterEmail}</div>
            </div>

            {reviewReq.action === 'APPROVED' && (
              <>
                <div>
                  <label className="block font-semibold mb-1">
                    {tr('Perfil de Acesso (seleção obrigatória) *', 'Access Role (required) *')}
                  </label>
                  <select
                    required
                    value={reviewRole}
                    onChange={(e) => setReviewRole(e.target.value as UserRole | '')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    <option value="">{tr('Selecione o perfil...', 'Select role...')}</option>
                    <option value="ADMINISTRATIVO">{trEnum('ADMINISTRATIVO')}</option>
                    <option value="USUÁRIO">{trEnum('USUÁRIO')}</option>
                    <option value="VISUALIZADOR">{trEnum('VISUALIZADOR')}</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reviewCanExport}
                    onChange={(e) => setReviewCanExport(e.target.checked)}
                  />
                  {tr('Permitir exportar relatórios PDF e Excel', 'Allow exporting PDF and Excel reports')}
                </label>

                {reviewRole && reviewRole !== 'ADMINISTRATIVO' && (
                  <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <label className="block font-semibold mb-1">{tr('Unidades Autorizadas', 'Authorized Units')}</label>
                      <div className="flex flex-wrap gap-1.5">
                        {snapshot.units.map((u) => {
                          const checked = reviewUnitIds.includes(u.id);
                          return (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() =>
                                setReviewUnitIds(
                                  checked ? reviewUnitIds.filter((x) => x !== u.id) : [...reviewUnitIds, u.id],
                                )
                              }
                              className={`px-2 py-1 rounded border ${
                                checked ? 'bg-sky-600 border-sky-600 text-white' : 'border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              {u.code} · {u.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{tr('Projetos Autorizados', 'Authorized Projects')}</label>
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                        {snapshot.projects.map((p) => {
                          const checked = reviewProjectIds.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() =>
                                setReviewProjectIds(
                                  checked ? reviewProjectIds.filter((x) => x !== p.id) : [...reviewProjectIds, p.id],
                                )
                              }
                              className={`px-2 py-1 rounded border ${
                                checked ? 'bg-[#0F2942] border-[#0F2942] text-white dark:bg-sky-600' : 'border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              {p.code} · {p.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block font-medium mb-1">
                {reviewReq.action === 'REJECTED'
                  ? tr('Justificativa da Rejeição *', 'Rejection Justification *')
                  : tr('Observação da Decisão (opcional)', 'Decision Note (optional)')}
              </label>
              <textarea
                rows={2}
                required={reviewReq.action === 'REJECTED'}
                value={reviewJustification}
                onChange={(e) => setReviewJustification(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReviewReq(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
              >
                {tr('Cancelar', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={reviewSaving}
                className={`px-4 py-2 rounded-lg text-white font-semibold disabled:opacity-50 ${
                  reviewReq.action === 'APPROVED' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {reviewSaving
                  ? tr('Processando...', 'Processing...')
                  : reviewReq.action === 'APPROVED'
                    ? tr('Confirmar Aprovação', 'Confirm Approval')
                    : tr('Confirmar Rejeição', 'Confirm Rejection')}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
