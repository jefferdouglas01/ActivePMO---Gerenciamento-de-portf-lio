import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  calculateExpectedDeviation,
  type DashboardFilters,
  type GeneratedReportRecord,
  type PortfolioSnapshot,
  type Project,
  type ReportTypeId,
} from '../types/ppm';
import {
  calculateScheduleVarianceDays,
  convertToBaseCurrency,
  formatCurrency,
  formatDateBR,
  formatDateTimeBR,
  formatExpectedDeviation,
  getCurrentIsoWeekKey,
  parseBrazilianNumber,
} from './formatters';
import { translateEnum, type Language } from './i18n';

export interface FilteredReportBundle {
  snapshot: PortfolioSnapshot;
  filters: DashboardFilters;
  filteredProjects: Project[];
  reportTitle: string;
  reportType?: ReportTypeId;
  lang?: Language;
  /** Usado para reexportar relatórios históricos preservando a identidade da data original */
  frozenIdentity?: {
    documentCode: string;
    generatedAt: string;
    clientCompanyName: string;
    clientLogoDataUrl: string;
    managingCompanyName: string;
    managingLogoDataUrl: string;
    unitLabel?: string;
  };
}

export interface GeneratedReportArtifact {
  documentCode: string;
  reportType: ReportTypeId;
  reportTitle: string;
  referencePeriod: string;
  unitId: string;
  unitLabel: string;
  generatedAt: string;
  payloadJson: string;
}

interface PreparedPdfLogo {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

function generateDocumentCode(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `DOC-${y}${m}${d}-${rand}`;
}

async function prepareLogoForPdf(logoUrl: string | undefined | null): Promise<PreparedPdfLogo | null> {
  if (!logoUrl || typeof logoUrl !== 'string') {
    return null;
  }
  const trimmed = logoUrl.trim();
  const isDataUrl = trimmed.startsWith('data:image/');
  const isHttpUrl = /^https?:\/\//i.test(trimmed);
  if (!isDataUrl && !isHttpUrl) {
    return null;
  }

  let resolvedSrc = trimmed;
  let objectUrlToRevoke: string | null = null;

  if (isHttpUrl) {
    try {
      const resp = await fetch(trimmed, { mode: 'cors' });
      if (resp.ok) {
        const blob = await resp.blob();
        objectUrlToRevoke = URL.createObjectURL(blob);
        resolvedSrc = objectUrlToRevoke;
      }
    } catch {
      // Fall back to direct Image loading with crossOrigin='anonymous'
    }
  }

  return new Promise((resolve) => {
    const img = new Image();
    if (isHttpUrl && !objectUrlToRevoke) {
      img.crossOrigin = 'anonymous';
    }
    const cleanup = () => {
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
    const timeout = window.setTimeout(() => {
      cleanup();
      resolve(null);
    }, 6000);

    img.onload = () => {
      window.clearTimeout(timeout);
      const naturalW = img.naturalWidth || img.width || 300;
      const naturalH = img.naturalHeight || img.height || 120;
      if (naturalW <= 0 || naturalH <= 0) {
        cleanup();
        resolve(null);
        return;
      }

      if (trimmed.startsWith('data:image/jpeg;base64,')) {
        cleanup();
        resolve({
          dataUrl: trimmed,
          format: 'JPEG',
          width: naturalW,
          height: naturalH,
        });
        return;
      }

      try {
        const targetMaxW = 640;
        const scale = naturalW > targetMaxW ? targetMaxW / naturalW : Math.min(2, Math.max(1, targetMaxW / naturalW));
        const canvasW = Math.max(1, Math.round(naturalW * scale));
        const canvasH = Math.max(1, Math.round(naturalH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = canvasW;
        canvas.height = canvasH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          resolve(
            trimmed.startsWith('data:image/png;base64,')
              ? { dataUrl: trimmed, format: 'PNG', width: naturalW, height: naturalH }
              : null,
          );
          return;
        }
        ctx.clearRect(0, 0, canvasW, canvasH);
        ctx.drawImage(img, 0, 0, canvasW, canvasH);
        const pngDataUrl = canvas.toDataURL('image/png');
        cleanup();
        resolve({
          dataUrl: pngDataUrl,
          format: 'PNG',
          width: naturalW,
          height: naturalH,
        });
      } catch {
        cleanup();
        resolve(
          trimmed.startsWith('data:image/png;base64,')
            ? { dataUrl: trimmed, format: 'PNG', width: naturalW, height: naturalH }
            : null,
        );
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeout);
      cleanup();
      resolve(null);
    };

    img.src = resolvedSrc;
  });
}

function fitLogoBox(naturalW: number, naturalH: number, maxW: number, maxH: number): { w: number; h: number } {
  const ratio = naturalW / Math.max(1, naturalH);
  let w = maxW;
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  return { w, h };
}

function drawStandardPageChrome(params: {
  doc: jsPDF;
  pageNum: number;
  totalPages: number;
  reportTitle: string;
  referencePeriod: string;
  unitLabel: string;
  clientCompanyName: string;
  managingCompanyName: string;
  clientLogo: PreparedPdfLogo | null;
  managingLogo: PreparedPdfLogo | null;
  documentCode: string;
  generatedAt: string;
  lang: Language;
}) {
  const {
    doc,
    pageNum,
    totalPages,
    reportTitle,
    referencePeriod,
    unitLabel,
    clientCompanyName,
    managingCompanyName,
    clientLogo,
    managingLogo,
    documentCode,
    generatedAt,
    lang,
  } = params;

  const tr = (pt: string, en: string) => (lang === 'en' ? en : pt);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;

  // Faixa superior executiva azul-marinho discreta
  doc.setFillColor(15, 41, 66);
  doc.rect(0, 0, pageWidth, 2.5, 'F');

  // Limpa região do cabeçalho antes de desenhar
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 2.5, pageWidth, 36.5, 'F');

  const logoBoxMaxW = 46;
  const logoBoxMaxH = 14.5;
  const logoTopY = 5.5;

  // Logomarca do Cliente — Canto superior esquerdo (espaço vazio se não cadastrada)
  if (clientLogo) {
    const fitted = fitLogoBox(clientLogo.width, clientLogo.height, logoBoxMaxW, logoBoxMaxH);
    const yOffset = logoTopY + (logoBoxMaxH - fitted.h) / 2;
    doc.addImage(clientLogo.dataUrl, clientLogo.format, marginX, yOffset, fitted.w, fitted.h, undefined, 'FAST');
  }

  // Logomarca da Empresa Gerenciadora — Canto superior direito (espaço vazio se não cadastrada)
  if (managingLogo) {
    const fitted = fitLogoBox(managingLogo.width, managingLogo.height, logoBoxMaxW, logoBoxMaxH);
    const yOffset = logoTopY + (logoBoxMaxH - fitted.h) / 2;
    const xPos = pageWidth - marginX - fitted.w;
    doc.addImage(managingLogo.dataUrl, managingLogo.format, xPos, yOffset, fitted.w, fitted.h, undefined, 'FAST');
  }

  // Título centralizado abaixo das logomarcas + período de referência + unidade selecionada / ALL
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 41, 66);
  doc.text(reportTitle, pageWidth / 2, 26, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${tr('Período de Referência', 'Reference Period')}: ${referencePeriod}   |   ${tr('Unidade', 'Unit')}: ${unitLabel}`,
    pageWidth / 2,
    31.8,
    { align: 'center' },
  );

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(marginX, 36.5, pageWidth - marginX, 36.5);

  // Rodapé padronizado em todas as páginas
  const footerLineY = pageHeight - 13.5;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(marginX, footerLineY, pageWidth - marginX, footerLineY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);

  const leftFooter = `${tr('Cliente', 'Client')}: ${clientCompanyName || '—'}   |   ${tr('Gerenciadora', 'Managing Co.')}: ${
    managingCompanyName || '—'
  }`;
  doc.text(leftFooter.slice(0, 92), marginX, pageHeight - 7.5);

  const centerFooter = `${documentCode}   |   ${tr('Gerado em', 'Generated')}: ${formatDateTimeBR(generatedAt, lang)}`;
  doc.text(centerFooter, pageWidth / 2 + 22, pageHeight - 7.5, { align: 'center' });

  const pageCounter = tr(`Página ${pageNum} de ${totalPages}`, `Page ${pageNum} of ${totalPages}`);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 41, 66);
  doc.text(pageCounter, pageWidth - marginX, pageHeight - 7.5, { align: 'right' });
}

function getLastTableY(doc: jsPDF, fallback: number): number {
  const last = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
  return last?.finalY ? last.finalY : fallback;
}

function drawKpiRow(
  doc: jsPDF,
  startY: number,
  kpis: Array<{ label: string; value: string }>,
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const gap = 5;
  const cardW = (pageWidth - marginX * 2 - gap * (kpis.length - 1)) / kpis.length;
  let cardX = marginX;

  for (const kpi of kpis) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(cardX, startY, cardW, 16.5, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, cardX + 4, startY + 5.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 41, 66);
    doc.text(kpi.value, cardX + 4, startY + 13);
    cardX += cardW + gap;
  }
  doc.setFont('helvetica', 'normal');
  return startY + 23;
}

function drawSectionHeading(doc: jsPDF, y: number, title: string): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  let nextY = y;
  if (nextY > pageHeight - 36) {
    doc.addPage();
    nextY = 43;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 41, 66);
  doc.text(title, 14, nextY);
  return nextY + 3.5;
}

const PDF_TABLE_MARGIN = { top: 41, bottom: 18, left: 14, right: 14 };

export async function exportPortfolioToPDF(bundle: FilteredReportBundle): Promise<GeneratedReportArtifact> {
  const {
    snapshot,
    filters,
    filteredProjects,
    reportTitle,
    reportType = 'weekly-consolidated',
    lang = 'pt',
    frozenIdentity,
  } = bundle;

  const tr = (pt: string, en: string) => (lang === 'en' ? en : pt);
  const org = snapshot.organization;
  const projectIds = new Set(filteredProjects.map((p) => p.id));
  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));
  const progMap = new Map(snapshot.programs.map((p) => [p.id, p]));
  const finMap = new Map(snapshot.financials.map((f) => [f.projectId, f]));

  const referencePeriod = filters.referencePeriod || org.currentPeriod || getCurrentIsoWeekKey(org.timezone);
  const unitLabel =
    frozenIdentity?.unitLabel ??
    (filters.unitId === 'ALL'
      ? tr('ALL (Todas as Unidades)', 'ALL (All Units)')
      : (() => {
          const u = unitMap.get(filters.unitId);
          return u ? `${u.code} · ${u.name}` : filters.unitId;
        })());

  const documentCode = frozenIdentity?.documentCode ?? generateDocumentCode();
  const generatedAt = frozenIdentity?.generatedAt ?? new Date().toISOString();

  const clientCompanyName =
    frozenIdentity?.clientCompanyName ?? (org.clientCompanyName?.trim() || org.name);
  const managingCompanyName =
    frozenIdentity?.managingCompanyName ?? (org.managingCompanyName?.trim() || '');
  const clientLogoRaw =
    frozenIdentity !== undefined ? frozenIdentity.clientLogoDataUrl : org.clientLogoDataUrl;
  const managingLogoRaw =
    frozenIdentity !== undefined ? frozenIdentity.managingLogoDataUrl : org.managingLogoDataUrl;

  const [clientLogo, managingLogo] = await Promise.all([
    prepareLogoForPdf(clientLogoRaw),
    prepareLogoForPdf(managingLogoRaw),
  ]);

  const updatesInPeriod = snapshot.weeklyUpdates.filter(
    (u) => projectIds.has(u.projectId) && (!referencePeriod || u.referencePeriod === referencePeriod),
  );
  const latestUpdateByProj = new Map<string, (typeof snapshot.weeklyUpdates)[number]>();
  for (const u of snapshot.weeklyUpdates) {
    if (!projectIds.has(u.projectId)) continue;
    if (!latestUpdateByProj.has(u.projectId)) latestUpdateByProj.set(u.projectId, u);
  }

  const allCriticalPoints = snapshot.criticalPoints.filter((c) => projectIds.has(c.projectId));
  const openCriticalPoints = allCriticalPoints.filter((c) => c.status !== 'Resolvido');
  const allActions = snapshot.actions.filter((a) => projectIds.has(a.projectId));
  const pendingActions = allActions.filter((a) => a.status !== 'Concluída' && a.status !== 'Cancelada');
  const overdueActions = pendingActions.filter((a) => a.status === 'Vencida');
  const allDecisions = snapshot.decisions.filter((d) => projectIds.has(d.projectId));
  const pendingDecisions = allDecisions.filter((d) => d.status === 'Pendente' || d.status === 'Em andamento');
  const criticalProjectsCount = filteredProjects.filter(
    (p) => p.status === 'Crítico' || p.status === 'Atrasado',
  ).length;
  const execSummary = snapshot.executiveSummaries.find((s) => s.referencePeriod === referencePeriod);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  let cursorY = 42;

  if (reportType === 'financial-portfolio') {
    let totalBudgetBase = 0;
    let totalCommittedBase = 0;
    let totalForecastBase = 0;
    let totalDeviationBase = 0;

    for (const p of filteredProjects) {
      const f = finMap.get(p.id);
      const curr = f?.currency ?? p.currency;
      const budget = f?.budget ?? p.approvedBudget;
      const committed = f?.committed ?? 0;
      const remaining = f?.remainingToCommit ?? Math.max(0, budget - committed);
      const forecast = f?.forecast ?? committed + remaining;
      const deviation = calculateExpectedDeviation(budget, forecast);

      totalBudgetBase += convertToBaseCurrency(budget, curr, org.baseCurrency, snapshot.exchangeRates);
      totalCommittedBase += convertToBaseCurrency(committed, curr, org.baseCurrency, snapshot.exchangeRates);
      totalForecastBase += convertToBaseCurrency(forecast, curr, org.baseCurrency, snapshot.exchangeRates);
      totalDeviationBase += convertToBaseCurrency(deviation, curr, org.baseCurrency, snapshot.exchangeRates);
    }

    const totalDevPres = formatExpectedDeviation(totalDeviationBase, org.baseCurrency, lang);
    cursorY = drawKpiRow(doc, cursorY, [
      { label: tr(`BUDGET TOTAL (${org.baseCurrency})`, `TOTAL BUDGET (${org.baseCurrency})`), value: formatCurrency(totalBudgetBase, org.baseCurrency, lang) },
      { label: tr(`COMMITTED (${org.baseCurrency})`, `COMMITTED (${org.baseCurrency})`), value: formatCurrency(totalCommittedBase, org.baseCurrency, lang) },
      { label: tr(`FORECAST (${org.baseCurrency})`, `FORECAST (${org.baseCurrency})`), value: formatCurrency(totalForecastBase, org.baseCurrency, lang) },
      { label: tr(`DESVIO ESPERADO (${org.baseCurrency})`, `EXPECTED DEVIATION (${org.baseCurrency})`), value: totalDevPres.text },
    ]);

    const rowDevColors = filteredProjects.map((p) => {
      const f = finMap.get(p.id);
      const curr = f?.currency ?? p.currency;
      const budget = f?.budget ?? p.approvedBudget;
      const committed = f?.committed ?? 0;
      const remaining = f?.remainingToCommit ?? Math.max(0, budget - committed);
      const forecast = f?.forecast ?? committed + remaining;
      const deviation = calculateExpectedDeviation(budget, forecast);
      return formatExpectedDeviation(deviation, curr, lang).pdfColor;
    });

    cursorY = drawSectionHeading(doc, cursorY, tr('A. QUADRO FINANCEIRO CONSOLIDADO POR PROJETO', 'A. CONSOLIDATED PROJECT FINANCIALS'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [15, 41, 66], textColor: 255 },
      head: [[
        tr('Projeto', 'Project'),
        tr('Unidade', 'Unit'),
        tr('Moeda', 'Currency'),
        'Budget',
        'YTD (Booked)',
        'Committed',
        'Remaining',
        'Forecast',
        tr('Desvio', 'Deviation'),
        `Forecast (${org.baseCurrency})`,
      ]],
      body: filteredProjects.length
        ? filteredProjects.map((p) => {
            const f = finMap.get(p.id);
            const curr = f?.currency ?? p.currency;
            const budget = f?.budget ?? p.approvedBudget;
            const ytd = f?.ytdBooked ?? 0;
            const committed = f?.committed ?? 0;
            const remaining = f?.remainingToCommit ?? Math.max(0, budget - committed);
            const forecast = f?.forecast ?? committed + remaining;
            const deviation = calculateExpectedDeviation(budget, forecast);
            const forecastBase = convertToBaseCurrency(forecast, curr, org.baseCurrency, snapshot.exchangeRates);
            return [
              `${p.code} - ${p.name}`,
              unitMap.get(p.unitId)?.code ?? '—',
              curr,
              formatCurrency(budget, curr, lang),
              formatCurrency(ytd, curr, lang),
              formatCurrency(committed, curr, lang),
              formatCurrency(remaining, curr, lang),
              formatCurrency(forecast, curr, lang),
              formatExpectedDeviation(deviation, curr, lang).text,
              formatCurrency(forecastBase, org.baseCurrency, lang),
            ];
          })
        : [[tr('Nenhum projeto financeiro no filtro.', 'No financial records for selected filters.'), '', '', '', '', '', '', '', '', '']],
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 8 && rowDevColors[data.row.index]) {
          data.cell.styles.textColor = rowDevColors[data.row.index];
          data.cell.styles.fontStyle = 'bold';
        }
      },
    });
  } else if (reportType === 'critical-points') {
    const escalated = allCriticalPoints.filter((c) => c.status === 'Escalado').length;
    const mitigating = allCriticalPoints.filter((c) => c.status === 'Em mitigação').length;
    const resolved = allCriticalPoints.filter((c) => c.status === 'Resolvido').length;

    cursorY = drawKpiRow(doc, cursorY, [
      { label: tr('TOTAL DE PONTOS CRÍTICOS', 'TOTAL CRITICAL POINTS'), value: String(allCriticalPoints.length) },
      { label: tr('ABERTOS / ESCALADOS', 'OPEN / ESCALATED'), value: String(allCriticalPoints.filter((c) => c.status === 'Aberto' || c.status === 'Escalado').length) },
      { label: tr('EM MITIGAÇÃO', 'IN MITIGATION'), value: String(mitigating) },
      { label: tr('RESOLVIDOS', 'RESOLVED'), value: String(resolved) },
    ]);

    cursorY = drawSectionHeading(doc, cursorY, tr('A. REGISTRO COMPLETO DE PONTOS CRÍTICOS', 'A. FULL CRITICAL POINTS REGISTER'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [185, 28, 28], textColor: 255 },
      head: [[
        tr('Projeto', 'Project'),
        tr('Unidade', 'Unit'),
        tr('Categoria', 'Category'),
        tr('Descrição', 'Description'),
        tr('Impacto', 'Impact'),
        tr('Ação de Contenção', 'Containment Action'),
        tr('Responsável', 'Owner'),
        tr('Prazo', 'Deadline'),
        'Status',
      ]],
      body: allCriticalPoints.length
        ? allCriticalPoints.map((c) => {
            const p = filteredProjects.find((x) => x.id === c.projectId);
            return [
              p ? `${p.code} - ${p.name}` : '—',
              unitMap.get(c.unitId)?.code ?? '—',
              translateEnum(c.category, lang),
              c.description,
              c.impact || '—',
              c.containmentAction || '—',
              c.responsibleName || '—',
              formatDateBR(c.resolutionDeadline, lang),
              translateEnum(c.status, lang),
            ];
          })
        : [[tr('Nenhum ponto crítico para os filtros selecionados.', 'No critical points for selected filters.'), '', '', '', '', '', '', '', '']],
    });
  } else if (reportType === 'action-plan') {
    const completed = allActions.filter((a) => a.status === 'Concluída').length;
    const inProgress = allActions.filter((a) => a.status === 'Em andamento').length;

    cursorY = drawKpiRow(doc, cursorY, [
      { label: tr('TOTAL DE AÇÕES', 'TOTAL ACTIONS'), value: String(allActions.length) },
      { label: tr('VENCIDAS', 'OVERDUE'), value: String(overdueActions.length) },
      { label: tr('EM ANDAMENTO', 'IN PROGRESS'), value: String(inProgress) },
      { label: tr('CONCLUÍDAS', 'COMPLETED'), value: String(completed) },
    ]);

    cursorY = drawSectionHeading(doc, cursorY, tr('A. PLANO DE AÇÃO DETALHADO', 'A. DETAILED ACTION PLAN'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [15, 41, 66], textColor: 255 },
      head: [[
        tr('Código', 'Code'),
        tr('Projeto', 'Project'),
        tr('Unidade', 'Unit'),
        tr('Descrição da Ação', 'Action Description'),
        tr('Responsável', 'Owner'),
        tr('Prioridade', 'Priority'),
        tr('Prazo', 'Due Date'),
        '%',
        'Status',
      ]],
      body: allActions.length
        ? allActions.map((a) => {
            const p = filteredProjects.find((x) => x.id === a.projectId);
            return [
              a.code,
              p ? `${p.code} - ${p.name}` : '—',
              unitMap.get(a.unitId)?.code ?? '—',
              a.description,
              a.responsibleName || '—',
              translateEnum(a.priority, lang),
              formatDateBR(a.dueDate, lang),
              `${a.completionPct}%`,
              translateEnum(a.status, lang),
            ];
          })
        : [[tr('Nenhuma ação para os filtros selecionados.', 'No actions for selected filters.'), '', '', '', '', '', '', '', '']],
    });
  } else if (reportType === 'board-decisions') {
    const approved = allDecisions.filter((d) => d.status === 'Aprovada' || d.status === 'Concluída').length;
    const rejected = allDecisions.filter((d) => d.status === 'Rejeitada').length;

    cursorY = drawKpiRow(doc, cursorY, [
      { label: tr('TOTAL DE DECISÕES', 'TOTAL DECISIONS'), value: String(allDecisions.length) },
      { label: tr('PENDENTES / EM ANDAMENTO', 'PENDING / IN PROGRESS'), value: String(pendingDecisions.length) },
      { label: tr('APROVADAS / CONCLUÍDAS', 'APPROVED / COMPLETED'), value: String(approved) },
      { label: tr('REJEITADAS', 'REJECTED'), value: String(rejected) },
    ]);

    cursorY = drawSectionHeading(doc, cursorY, tr('A. DELIBERAÇÕES E DECISÕES DA DIRETORIA', 'A. BOARD DELIBERATIONS & DECISIONS'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.3, cellPadding: 2 },
      headStyles: { fillColor: [30, 58, 138], textColor: 255 },
      head: [[
        tr('Projeto', 'Project'),
        tr('Decisão Necessária', 'Decision Required'),
        tr('Justificativa', 'Rationale'),
        tr('Impacto Não Decisão', 'Non-Decision Impact'),
        tr('Solicitante', 'Requester'),
        tr('Prazo', 'Deadline'),
        tr('Decisor / Deliberação', 'Decider / Outcome'),
        'Status',
      ]],
      body: allDecisions.length
        ? allDecisions.map((d) => {
            const p = filteredProjects.find((x) => x.id === d.projectId);
            const outcome = d.decisionTaken ? `${d.deciderName}: ${d.decisionTaken}` : '—';
            return [
              p ? `${p.code} - ${p.name}` : '—',
              d.description,
              d.justification || '—',
              d.nonDecisionImpact || '—',
              d.requesterName || '—',
              formatDateBR(d.deliberationDeadline, lang),
              outcome,
              translateEnum(d.status, lang),
            ];
          })
        : [[tr('Nenhuma decisão registrada para os filtros selecionados.', 'No decisions recorded for selected filters.'), '', '', '', '', '', '', '']],
    });
  } else if (reportType === 'by-unit') {
    const involvedUnitIds = Array.from(new Set(filteredProjects.map((p) => p.unitId)));
    const involvedUnits = snapshot.units.filter((u) => involvedUnitIds.includes(u.id));

    cursorY = drawKpiRow(doc, cursorY, [
      { label: tr('UNIDADES NO RECORTE', 'UNITS IN SCOPE'), value: String(involvedUnits.length) },
      { label: tr('PROJETOS MONITORADOS', 'MONITORED PROJECTS'), value: String(filteredProjects.length) },
      { label: tr('PROJETOS CRÍTICOS', 'CRITICAL PROJECTS'), value: String(criticalProjectsCount) },
      { label: tr('AÇÕES VENCIDAS', 'OVERDUE ACTIONS'), value: String(overdueActions.length) },
    ]);

    cursorY = drawSectionHeading(doc, cursorY, tr('A. SÍNTESE POR UNIDADE ORGANIZACIONAL', 'A. ORGANIZATIONAL UNIT SUMMARY'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'grid',
      styles: { fontSize: 7.8, cellPadding: 2.2 },
      headStyles: { fillColor: [15, 41, 66], textColor: 255 },
      head: [[
        tr('Código', 'Code'),
        tr('Unidade', 'Unit'),
        tr('Responsável', 'Owner'),
        tr('Projetos', 'Projects'),
        tr('Críticos', 'Critical'),
        tr('Avanço Médio', 'Avg Progress'),
        `Budget (${org.baseCurrency})`,
        `Forecast (${org.baseCurrency})`,
      ]],
      body: involvedUnits.length
        ? involvedUnits.map((u) => {
            const uProjs = filteredProjects.filter((p) => p.unitId === u.id);
            const avgProg = uProjs.length
              ? Math.round(uProjs.reduce((s, p) => s + p.physicalProgress, 0) / uProjs.length)
              : 0;
            const critCount = uProjs.filter((p) => p.status === 'Crítico' || p.status === 'Atrasado').length;
            let uBudget = 0;
            let uForecast = 0;
            for (const p of uProjs) {
              const f = finMap.get(p.id);
              const curr = f?.currency ?? p.currency;
              const b = f?.budget ?? p.approvedBudget;
              const fc = f?.forecast ?? b;
              uBudget += convertToBaseCurrency(b, curr, org.baseCurrency, snapshot.exchangeRates);
              uForecast += convertToBaseCurrency(fc, curr, org.baseCurrency, snapshot.exchangeRates);
            }
            return [
              u.code,
              u.name,
              u.responsibleName || '—',
              String(uProjs.length),
              String(critCount),
              `${avgProg}%`,
              formatCurrency(uBudget, org.baseCurrency, lang),
              formatCurrency(uForecast, org.baseCurrency, lang),
            ];
          })
        : [[tr('Nenhuma unidade com projetos no recorte.', 'No units with projects in scope.'), '', '', '', '', '', '', '']],
    });
    cursorY = getLastTableY(doc, cursorY) + 8;

    cursorY = drawSectionHeading(doc, cursorY, tr('B. CARTEIRA DETALHADA POR UNIDADE', 'B. DETAILED PORTFOLIO BY UNIT'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [15, 41, 66], textColor: 255 },
      head: [[
        tr('Unidade', 'Unit'),
        tr('Projeto', 'Project'),
        tr('Programa', 'Program'),
        'Status',
        tr('Físico', 'Physical'),
        tr('Financeiro', 'Financial'),
        tr('Responsável', 'Manager'),
      ]],
      body: filteredProjects.map((p) => [
        unitMap.get(p.unitId)?.name ?? '—',
        `${p.code} - ${p.name}`,
        p.programId ? progMap.get(p.programId)?.name ?? '—' : tr('Independente', 'Standalone'),
        translateEnum(p.status, lang),
        `${p.physicalProgress}%`,
        `${p.financialProgress}%`,
        p.managerName || '—',
      ]),
    });
  } else if (reportType === 'by-project') {
    cursorY = drawKpiRow(doc, cursorY, [
      { label: tr('PROJETOS NO RELATÓRIO', 'PROJECTS IN REPORT'), value: String(filteredProjects.length) },
      { label: tr('PONTOS CRÍTICOS ABERTOS', 'OPEN CRITICAL POINTS'), value: String(openCriticalPoints.length) },
      { label: tr('AÇÕES PENDENTES', 'PENDING ACTIONS'), value: String(pendingActions.length) },
      { label: tr('DECISÕES PENDENTES', 'PENDING DECISIONS'), value: String(pendingDecisions.length) },
    ]);

    for (let idx = 0; idx < filteredProjects.length; idx += 1) {
      const p = filteredProjects[idx];
      if (idx > 0) {
        doc.addPage();
        cursorY = 42;
      }
      const u = unitMap.get(p.unitId);
      const prg = p.programId ? progMap.get(p.programId) : undefined;
      const f = finMap.get(p.id);
      const upd = updatesInPeriod.find((x) => x.projectId === p.id) || latestUpdateByProj.get(p.id);

      const projBudget = f?.budget ?? p.approvedBudget;
      const projForecast = f?.forecast ?? p.approvedBudget;
      const projDevPres = formatExpectedDeviation(
        calculateExpectedDeviation(projBudget, projForecast),
        f?.currency ?? p.currency,
        lang,
      );
      const baselineStr =
        p.baselineStartDate || p.baselineEndDate
          ? `${formatDateBR(p.baselineStartDate, lang)} → ${formatDateBR(p.baselineEndDate, lang)}`
          : '—';
      const varDays = calculateScheduleVarianceDays(p.expectedEndDate, p.baselineEndDate);
      const varStr =
        varDays === null
          ? '—'
          : varDays > 0
            ? `+${varDays}d (${tr('atraso vs LB', 'delay vs BL')})`
            : varDays < 0
              ? `${varDays}d (${tr('adiantado', 'ahead')})`
              : tr('No prazo (0d)', 'On baseline (0d)');

      cursorY = drawSectionHeading(doc, cursorY, `${p.code} — ${p.name}`);
      autoTable(doc, {
        startY: cursorY,
        margin: PDF_TABLE_MARGIN,
        theme: 'grid',
        styles: { fontSize: 7.8, cellPadding: 2.2 },
        headStyles: { fillColor: [15, 41, 66], textColor: 255 },
        head: [[tr('Atributo', 'Attribute'), tr('Valor', 'Value'), tr('Atributo', 'Attribute'), tr('Valor', 'Value')]],
        body: [
          [tr('Unidade', 'Unit'), u ? `${u.code} · ${u.name}` : '—', tr('Programa', 'Program'), prg ? `${prg.code} · ${prg.name}` : tr('Independente', 'Standalone')],
          [tr('Gerente / Sponsor', 'Manager / Sponsor'), `${p.managerName || '—'} / ${p.sponsor || '—'}`, 'Status / Prioridade', `${translateEnum(p.status, lang)} / ${translateEnum(p.priority, lang)}`],
          [tr('Avanço Físico / Financeiro', 'Physical / Financial'), `${p.physicalProgress}% / ${p.financialProgress}%`, tr('Prazo Previsto', 'Expected Schedule'), `${formatDateBR(p.startDate, lang)} → ${formatDateBR(p.expectedEndDate, lang)}`],
          [tr('Linha de Base (Datas)', 'Baseline Dates'), baselineStr, tr('Desvio de Prazo (vs LB)', 'Schedule Variance'), varStr],
          ['Budget / Forecast', `${formatCurrency(f?.budget ?? p.approvedBudget, f?.currency ?? p.currency, lang)} / ${formatCurrency(f?.forecast ?? p.approvedBudget, f?.currency ?? p.currency, lang)}`, tr('Desvio Esperado', 'Expected Deviation'), projDevPres.text],
          [tr('Atividades Realizadas', 'Completed Activities'), upd?.activitiesDone || '—', tr('Próximos Passos', 'Next Steps'), upd?.nextActivities || '—'],
          [tr('Fatos Relevantes', 'Key Highlights'), upd?.relevantFacts || '—', tr('Dificuldades / Pontos Críticos', 'Difficulties / Issues'), upd?.criticalPointsSummary || upd?.difficulties || '—'],
        ],
        didParseCell: (data) => {
          if (data.section === 'body' && data.row.index === 4 && data.column.index === 3) {
            data.cell.styles.textColor = projDevPres.pdfColor;
            data.cell.styles.fontStyle = 'bold';
          }
        },
      });
      cursorY = getLastTableY(doc, cursorY) + 7;

      const projActions = allActions.filter((a) => a.projectId === p.id);
      if (projActions.length > 0) {
        cursorY = drawSectionHeading(doc, cursorY, tr('PLANO DE AÇÃO DO PROJETO', 'PROJECT ACTION PLAN'));
        autoTable(doc, {
          startY: cursorY,
          margin: PDF_TABLE_MARGIN,
          theme: 'striped',
          styles: { fontSize: 7.4, cellPadding: 2 },
          headStyles: { fillColor: [15, 41, 66], textColor: 255 },
          head: [[tr('Código', 'Code'), tr('Ação', 'Action'), tr('Responsável', 'Owner'), tr('Prazo', 'Due Date'), 'Status']],
          body: projActions.map((a) => [a.code, a.description, a.responsibleName, formatDateBR(a.dueDate, lang), translateEnum(a.status, lang)]),
        });
        cursorY = getLastTableY(doc, cursorY) + 7;
      }

      const projDecisions = allDecisions.filter((d) => d.projectId === p.id);
      if (projDecisions.length > 0) {
        cursorY = drawSectionHeading(doc, cursorY, tr('DECISÕES DA DIRETORIA DO PROJETO', 'PROJECT BOARD DECISIONS'));
        autoTable(doc, {
          startY: cursorY,
          margin: PDF_TABLE_MARGIN,
          theme: 'striped',
          styles: { fontSize: 7.4, cellPadding: 2 },
          headStyles: { fillColor: [30, 58, 138], textColor: 255 },
          head: [[tr('Decisão Necessária', 'Decision Required'), tr('Solicitante', 'Requester'), tr('Prazo', 'Deadline'), tr('Deliberação', 'Outcome'), 'Status']],
          body: projDecisions.map((d) => [d.description, d.requesterName, formatDateBR(d.deliberationDeadline, lang), d.decisionTaken || '—', translateEnum(d.status, lang)]),
        });
        cursorY = getLastTableY(doc, cursorY) + 7;
      }
    }
  } else {
    // 'weekly-consolidated' & 'portfolio-consolidated'
    cursorY = drawKpiRow(doc, cursorY, [
      { label: tr('PROJETOS MONITORADOS', 'MONITORED PROJECTS'), value: String(filteredProjects.length) },
      { label: tr('PROJETOS CRÍTICOS', 'CRITICAL PROJECTS'), value: String(criticalProjectsCount) },
      { label: tr('AÇÕES VENCIDAS', 'OVERDUE ACTIONS'), value: String(overdueActions.length) },
      { label: tr('DECISÕES DA DIRETORIA', 'BOARD DECISIONS'), value: String(pendingDecisions.length) },
    ]);

    if (execSummary) {
      cursorY = drawSectionHeading(doc, cursorY, tr('A. RESUMO EXECUTIVO', 'A. EXECUTIVE SUMMARY'));
      autoTable(doc, {
        startY: cursorY,
        margin: PDF_TABLE_MARGIN,
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2.3 },
        headStyles: { fillColor: [15, 41, 66], textColor: 255 },
        head: [[tr('Dimensão Executiva', 'Executive Dimension'), tr('Síntese do Período', 'Period Synthesis')]],
        body: [
          [tr('Principais Acontecimentos', 'Key Events'), execSummary.mainEvents || '—'],
          [tr('Avanços Relevantes', 'Key Milestones'), execSummary.keyAdvances || '—'],
          [tr('Desvios Identificados', 'Identified Deviations'), execSummary.deviations || '—'],
          [tr('Prioridades Gerenciais', 'Management Priorities'), execSummary.managementPriorities || '—'],
          [tr('Intervenção da Diretoria', 'Board Intervention'), execSummary.boardInterventions || '—'],
        ],
      });
      cursorY = getLastTableY(doc, cursorY) + 7;
    }

    cursorY = drawSectionHeading(doc, cursorY, tr('B. STATUS DO PORTFÓLIO', 'B. PORTFOLIO STATUS'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.4, cellPadding: 2 },
      headStyles: { fillColor: [15, 41, 66], textColor: 255 },
      head: [[
        tr('Projeto', 'Project'),
        tr('Unidade', 'Unit'),
        'Status',
        tr('Avanço', 'Progress'),
        tr('Fato Relevante', 'Highlight'),
        tr('Ponto Crítico', 'Critical Point'),
        tr('Responsável', 'Manager'),
        tr('Atualização', 'Updated'),
      ]],
      body: filteredProjects.length
        ? filteredProjects.map((p) => {
            const upd = updatesInPeriod.find((u) => u.projectId === p.id) || latestUpdateByProj.get(p.id);
            return [
              `${p.code} - ${p.name}`,
              unitMap.get(p.unitId)?.name ?? '—',
              translateEnum(p.status, lang),
              `${p.physicalProgress}%`,
              upd?.relevantFacts || '—',
              upd?.criticalPointsSummary || '—',
              p.managerName || '—',
              formatDateBR(p.updatedAt, lang),
            ];
          })
        : [[tr('Nenhum projeto no filtro selecionado.', 'No projects in selected filter.'), '', '', '', '', '', '', '']],
    });
    cursorY = getLastTableY(doc, cursorY) + 7;

    if (reportType === 'portfolio-consolidated') {
      const b2DevColors = filteredProjects.map((p) => {
        const f = finMap.get(p.id);
        const curr = f?.currency ?? p.currency;
        const b = f?.budget ?? p.approvedBudget;
        const fc = f?.forecast ?? b;
        const dev = calculateExpectedDeviation(b, fc);
        return formatExpectedDeviation(dev, curr, lang).pdfColor;
      });
      cursorY = drawSectionHeading(doc, cursorY, tr('B2. RESUMO FINANCEIRO DO PORTFÓLIO', 'B2. PORTFOLIO FINANCIAL SUMMARY'));
      autoTable(doc, {
        startY: cursorY,
        margin: PDF_TABLE_MARGIN,
        theme: 'striped',
        styles: { fontSize: 7.4, cellPadding: 2 },
        headStyles: { fillColor: [15, 41, 66], textColor: 255 },
        head: [[tr('Projeto', 'Project'), tr('Moeda', 'Currency'), 'Budget', 'Committed', 'Forecast', tr('Desvio', 'Deviation')]],
        body: filteredProjects.map((p) => {
          const f = finMap.get(p.id);
          const curr = f?.currency ?? p.currency;
          const b = f?.budget ?? p.approvedBudget;
          const cm = f?.committed ?? 0;
          const fc = f?.forecast ?? b;
          const dev = calculateExpectedDeviation(b, fc);
          return [
            `${p.code} - ${p.name}`,
            curr,
            formatCurrency(b, curr, lang),
            formatCurrency(cm, curr, lang),
            formatCurrency(fc, curr, lang),
            formatExpectedDeviation(dev, curr, lang).text,
          ];
        }),
        didParseCell: (data) => {
          if (data.section === 'body' && data.column.index === 5 && b2DevColors[data.row.index]) {
            data.cell.styles.textColor = b2DevColors[data.row.index];
            data.cell.styles.fontStyle = 'bold';
          }
        },
      });
      cursorY = getLastTableY(doc, cursorY) + 7;
    }

    cursorY = drawSectionHeading(doc, cursorY, tr('C. PONTOS CRÍTICOS ATIVOS', 'C. ACTIVE CRITICAL POINTS'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.4, cellPadding: 2 },
      headStyles: { fillColor: [185, 28, 28], textColor: 255 },
      head: [[
        tr('Projeto', 'Project'),
        tr('Categoria', 'Category'),
        tr('Descrição', 'Description'),
        tr('Impacto', 'Impact'),
        tr('Ação de Contenção', 'Containment'),
        tr('Prazo', 'Deadline'),
        'Status',
      ]],
      body: openCriticalPoints.length
        ? openCriticalPoints.map((c) => {
            const p = filteredProjects.find((x) => x.id === c.projectId);
            return [
              p ? `${p.code} - ${p.name}` : '—',
              translateEnum(c.category, lang),
              c.description,
              c.impact,
              c.containmentAction,
              formatDateBR(c.resolutionDeadline, lang),
              translateEnum(c.status, lang),
            ];
          })
        : [[tr('Sem pontos críticos abertos para os filtros selecionados.', 'No open critical points for selected filters.'), '', '', '', '', '', '']],
    });
    cursorY = getLastTableY(doc, cursorY) + 7;

    cursorY = drawSectionHeading(doc, cursorY, tr('D. AÇÕES PENDENTES POR RESPONSÁVEL', 'D. PENDING ACTIONS BY OWNER'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.4, cellPadding: 2 },
      headStyles: { fillColor: [15, 41, 66], textColor: 255 },
      head: [[
        tr('Código', 'Code'),
        tr('Responsável', 'Owner'),
        tr('Ação', 'Action'),
        tr('Projeto', 'Project'),
        tr('Prazo', 'Due Date'),
        tr('Situação', 'Status'),
      ]],
      body: pendingActions.length
        ? pendingActions.map((a) => {
            const p = filteredProjects.find((x) => x.id === a.projectId);
            return [
              a.code,
              a.responsibleName,
              a.description,
              p ? `${p.code} - ${p.name}` : '—',
              formatDateBR(a.dueDate, lang),
              translateEnum(a.status, lang),
            ];
          })
        : [[tr('Sem ações pendentes para os filtros selecionados.', 'No pending actions for selected filters.'), '', '', '', '', '']],
    });
    cursorY = getLastTableY(doc, cursorY) + 7;

    cursorY = drawSectionHeading(doc, cursorY, tr('E. DECISÕES DA DIRETORIA', 'E. BOARD DECISIONS'));
    autoTable(doc, {
      startY: cursorY,
      margin: PDF_TABLE_MARGIN,
      theme: 'striped',
      styles: { fontSize: 7.4, cellPadding: 2 },
      headStyles: { fillColor: [30, 58, 138], textColor: 255 },
      head: [[
        tr('Projeto', 'Project'),
        tr('Decisão Necessária', 'Decision Needed'),
        tr('Impacto da Não Decisão', 'Non-Decision Impact'),
        tr('Solicitante', 'Requester'),
        tr('Prazo', 'Deadline'),
        'Status',
      ]],
      body: pendingDecisions.length
        ? pendingDecisions.map((d) => {
            const p = filteredProjects.find((x) => x.id === d.projectId);
            return [
              p ? `${p.code} - ${p.name}` : '—',
              d.description,
              d.nonDecisionImpact,
              d.requesterName,
              formatDateBR(d.deliberationDeadline, lang),
              translateEnum(d.status, lang),
            ];
          })
        : [[tr('Sem decisões pendentes para os filtros selecionados.', 'No pending decisions for selected filters.'), '', '', '', '', '']],
    });
  }

  // Aplica cabeçalho com logomarcas e rodapé padronizado em TODAS as páginas
  const totalPages = doc.getNumberOfPages();
  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    doc.setPage(pageNum);
    drawStandardPageChrome({
      doc,
      pageNum,
      totalPages,
      reportTitle,
      referencePeriod,
      unitLabel,
      clientCompanyName,
      managingCompanyName,
      clientLogo,
      managingLogo,
      documentCode,
      generatedAt,
      lang,
    });
  }

  const safeSlug = reportTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`${org.code.toLowerCase()}-${safeSlug}-${referencePeriod}-${documentCode.toLowerCase()}.pdf`);

  // Constrói payload enxuto preservado para reimpressão histórica fiel
  const compactSnapshot: PortfolioSnapshot = {
    organization: {
      ...org,
      clientCompanyName,
      clientLogoDataUrl: '',
      managingCompanyName,
      managingLogoDataUrl: '',
    },
    units: snapshot.units,
    users: [],
    exchangeRates: snapshot.exchangeRates,
    programs: snapshot.programs,
    projects: filteredProjects,
    trashedProjects: [],
    deliverables: snapshot.deliverables.filter((x) => projectIds.has(x.projectId)),
    risks: snapshot.risks.filter((x) => projectIds.has(x.projectId)),
    weeklyUpdates: snapshot.weeklyUpdates.filter((x) => projectIds.has(x.projectId)).slice(0, 60),
    executiveSummaries: snapshot.executiveSummaries.filter((s) => s.referencePeriod === referencePeriod),
    criticalPoints: allCriticalPoints,
    actions: allActions,
    actionReprogrammings: [],
    decisions: allDecisions,
    financials: snapshot.financials.filter((x) => projectIds.has(x.projectId)),
    financialHistory: [],
    auditLogs: [],
  };

  return {
    documentCode,
    reportType,
    reportTitle,
    referencePeriod,
    unitId: filters.unitId,
    unitLabel,
    generatedAt,
    payloadJson: JSON.stringify({
      filters,
      lang,
      snapshot: compactSnapshot,
    }),
  };
}

export async function reexportHistoricalReportPDF(
  record: GeneratedReportRecord,
  langOverride?: Language,
): Promise<void> {
  const parsed = JSON.parse(record.payloadJson) as {
    filters: DashboardFilters;
    lang?: Language;
    snapshot: PortfolioSnapshot;
  };
  await exportPortfolioToPDF({
    snapshot: parsed.snapshot,
    filters: parsed.filters,
    filteredProjects: parsed.snapshot.projects,
    reportTitle: record.reportTitle,
    reportType: record.reportType,
    lang: langOverride ?? parsed.lang ?? 'pt',
    frozenIdentity: {
      documentCode: record.documentCode,
      generatedAt: record.generatedAt,
      clientCompanyName: record.clientCompanyName,
      clientLogoDataUrl: record.clientLogoDataUrl,
      managingCompanyName: record.managingCompanyName,
      managingLogoDataUrl: record.managingLogoDataUrl,
      unitLabel: record.unitLabel,
    },
  });
}

export function exportPortfolioToExcel(bundle: FilteredReportBundle): void {
  const { snapshot, filters, filteredProjects, reportTitle, lang = 'pt' } = bundle;
  const tr = (pt: string, en: string) => (lang === 'en' ? en : pt);
  const org = snapshot.organization;
  const projectIds = new Set(filteredProjects.map((p) => p.id));
  const unitMap = new Map(snapshot.units.map((u) => [u.id, u.name]));
  const progMap = new Map(snapshot.programs.map((p) => [p.id, p.name]));
  const finMap = new Map(snapshot.financials.map((f) => [f.projectId, f]));

  const wb = XLSX.utils.book_new();

  // Aba 1: Projetos
  const projRows = filteredProjects.map((p) => {
    const varDays = calculateScheduleVarianceDays(p.expectedEndDate, p.baselineEndDate);
    return {
      [tr('Código', 'Code')]: p.code,
      [tr('Projeto', 'Project')]: p.name,
      [tr('Unidade', 'Unit')]: unitMap.get(p.unitId) ?? '—',
      [tr('Programa', 'Program')]: p.programId ? progMap.get(p.programId) ?? '—' : tr('Independente', 'Standalone'),
      [tr('Responsável', 'Manager')]: p.managerName,
      [tr('Início Previsto', 'Planned Start')]: formatDateBR(p.startDate, lang),
      [tr('Término Previsto', 'Planned End')]: formatDateBR(p.expectedEndDate, lang),
      [tr('Início Linha de Base', 'Baseline Start')]: formatDateBR(p.baselineStartDate, lang),
      [tr('Término Linha de Base', 'Baseline End')]: formatDateBR(p.baselineEndDate, lang),
      [tr('Variação de Prazo (dias)', 'Schedule Variance (days)')]: varDays === null ? '—' : varDays,
      Status: translateEnum(p.status, lang),
      [tr('Prioridade', 'Priority')]: translateEnum(p.priority, lang),
      [tr('Avanço Físico (%)', 'Physical Progress (%)')]: p.physicalProgress,
      [tr('Avanço Financeiro (%)', 'Financial Progress (%)')]: p.financialProgress,
      [tr('Última Atualização', 'Last Updated')]: formatDateBR(p.updatedAt, lang),
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(projRows), tr('Portfólio', 'Portfolio'));

  // Aba 2: Financeiro
  const finRows = filteredProjects.map((p) => {
    const f = finMap.get(p.id);
    const curr = f?.currency ?? p.currency;
    const budget = f?.budget ?? p.approvedBudget;
    const ytd = f?.ytdBooked ?? 0;
    const committed = f?.committed ?? 0;
    const remaining = f?.remainingToCommit ?? Math.max(0, budget - committed);
    const forecast = f?.forecast ?? committed + remaining;
    const deviation = calculateExpectedDeviation(budget, forecast);
    return {
      [tr('Código', 'Code')]: p.code,
      [tr('Projeto', 'Project')]: p.name,
      [tr('Unidade', 'Unit')]: unitMap.get(p.unitId) ?? '—',
      [tr('Moeda', 'Currency')]: curr,
      Budget: Number(budget.toFixed(2)),
      'YTD (Booked)': Number(ytd.toFixed(2)),
      Committed: Number(committed.toFixed(2)),
      'Remaining to Commit': Number(remaining.toFixed(2)),
      Forecast: Number(forecast.toFixed(2)),
      'Expected Deviation': Number(deviation.toFixed(2)),
      [tr('Desvio Esperado (Formatado)', 'Expected Deviation (Formatted)')]: formatExpectedDeviation(deviation, curr, lang).text,
      [`Forecast (${org.baseCurrency})`]: Number(
        convertToBaseCurrency(forecast, curr, org.baseCurrency, snapshot.exchangeRates).toFixed(2),
      ),
    };
  });
  const finSheet = XLSX.utils.json_to_sheet(finRows);
  XLSX.utils.book_append_sheet(wb, finSheet, tr('Financeiro', 'Financials'));

  // Aba 3: Pontos Críticos
  const cpRows = snapshot.criticalPoints
    .filter((c) => projectIds.has(c.projectId))
    .map((c) => {
      const p = filteredProjects.find((x) => x.id === c.projectId);
      return {
        [tr('Projeto', 'Project')]: p ? `${p.code} - ${p.name}` : '—',
        [tr('Categoria', 'Category')]: translateEnum(c.category, lang),
        [tr('Descrição', 'Description')]: c.description,
        [tr('Impacto', 'Impact')]: c.impact,
        [tr('Ação de Contenção', 'Containment Action')]: c.containmentAction,
        [tr('Responsável', 'Owner')]: c.responsibleName,
        [tr('Prazo', 'Deadline')]: formatDateBR(c.resolutionDeadline, lang),
        Status: translateEnum(c.status, lang),
      };
    });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cpRows), tr('Pontos Críticos', 'Critical Points'));

  // Aba 4: Plano de Ação
  const actRows = snapshot.actions
    .filter((a) => projectIds.has(a.projectId))
    .map((a) => {
      const p = filteredProjects.find((x) => x.id === a.projectId);
      return {
        [tr('Código', 'Code')]: a.code,
        [tr('Ação', 'Action')]: a.description,
        [tr('Projeto', 'Project')]: p ? `${p.code} - ${p.name}` : '—',
        [tr('Responsável', 'Owner')]: a.responsibleName,
        [tr('Prioridade', 'Priority')]: translateEnum(a.priority, lang),
        [tr('Prazo', 'Due Date')]: formatDateBR(a.dueDate, lang),
        Status: translateEnum(a.status, lang),
        [tr('Conclusão (%)', 'Completion (%)')]: a.completionPct,
      };
    });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(actRows), tr('Plano de Ação', 'Action Plan'));

  // Aba 5: Decisões
  const decRows = snapshot.decisions
    .filter((d) => projectIds.has(d.projectId))
    .map((d) => {
      const p = filteredProjects.find((x) => x.id === d.projectId);
      return {
        [tr('Projeto', 'Project')]: p ? `${p.code} - ${p.name}` : '—',
        [tr('Decisão Necessária', 'Decision Needed')]: d.description,
        [tr('Justificativa', 'Justification')]: d.justification,
        [tr('Impacto da Não Decisão', 'Non-Decision Impact')]: d.nonDecisionImpact,
        [tr('Solicitante', 'Requester')]: d.requesterName,
        [tr('Prazo', 'Deadline')]: formatDateBR(d.deliberationDeadline, lang),
        Status: translateEnum(d.status, lang),
        [tr('Decisão Tomada', 'Decision Taken')]: d.decisionTaken,
      };
    });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(decRows), tr('Decisões', 'Decisions'));

  const safeSlug = reportTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  XLSX.writeFile(wb, `${org.code.toLowerCase()}-${safeSlug}-${filters.referencePeriod || org.currentPeriod}.xlsx`);
}

export function downloadFinancialTemplateExcel(projects: Project[], snapshot: PortfolioSnapshot): void {
  const finMap = new Map(snapshot.financials.map((f) => [f.projectId, f]));
  const rows = projects.map((p) => {
    const f = finMap.get(p.id);
    return {
      projectCode: p.code,
      projectName: p.name,
      currency: f?.currency ?? p.currency,
      budget: f?.budget ?? p.approvedBudget,
      ytdBooked: f?.ytdBooked ?? 0,
      committed: f?.committed ?? 0,
      remainingToCommit: f?.remainingToCommit ?? Math.max(0, p.approvedBudget - (f?.committed ?? 0)),
    };
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'ModeloFinanceiro');
  XLSX.writeFile(wb, `modelo-importacao-financeira-${snapshot.organization.code.toLowerCase()}.xlsx`);
}

export async function parseFinancialExcelFile(file: File): Promise<
  Array<{
    projectCode: string;
    currency: string;
    budget: number;
    ytdBooked: number;
    committed: number;
    remainingToCommit?: number;
  }>
> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return [];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheetName]);
  return rawRows
    .map((r) => {
      const code = String(r.projectCode ?? r.Codigo ?? r.Código ?? r.codigo ?? '').trim().toUpperCase();
      if (!code) return null;
      const toNum = (v: unknown) =>
        typeof v === 'number' ? v : parseBrazilianNumber(v == null ? '' : String(v));
      const remRaw = r.remainingToCommit ?? r['Remaining to Commit'] ?? r.Remaining;
      return {
        projectCode: code,
        currency: String(r.currency ?? r.Moeda ?? 'BRL').trim().toUpperCase(),
        budget: toNum(r.budget ?? r.Budget ?? 0),
        ytdBooked: toNum(r.ytdBooked ?? r['YTD (Booked)'] ?? r.YTD ?? 0),
        committed: toNum(r.committed ?? r.Committed ?? 0),
        remainingToCommit:
          remRaw !== undefined && remRaw !== null && remRaw !== '' ? toNum(remRaw) : undefined,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export function formatBaseSummaryText(amount: number, currency: string): string {
  return formatCurrency(amount, currency);
}
