import React from 'react';
import { RotateCcw } from 'lucide-react';
import { useLanguage } from '../../lib/i18n';
import type { DashboardFilters, PortfolioSnapshot } from '../../types/ppm';
import { PROJECT_STATUSES } from '../../types/ppm';
import { formatIsoWeekLabel, getAvailablePeriods } from '../../lib/formatters';

export function FilterBar({
  snapshot,
  filters,
  onChange,
  onReset,
}: {
  snapshot: PortfolioSnapshot;
  filters: DashboardFilters;
  onChange: (next: DashboardFilters) => void;
  onReset: () => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const periods = getAvailablePeriods(snapshot);
  const responsibles = Array.from(
    new Set(snapshot.projects.map((p) => p.managerName).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  const projectsForDropdown = snapshot.projects.filter(
    (p) =>
      !p.archived &&
      (filters.unitId === 'ALL' || p.unitId === filters.unitId) &&
      (filters.programId === 'ALL' || p.programId === filters.programId),
  );

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            {tr('Período de Referência', 'Reference Period')}
          </label>
          <select
            value={filters.referencePeriod}
            onChange={(e) => onChange({ ...filters, referencePeriod: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-800 dark:text-slate-100"
          >
            {periods.map((per) => (
              <option key={per} value={per}>
                {formatIsoWeekLabel(per, lang)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            {tr('Unidade', 'Business Unit')}
          </label>
          <select
            value={filters.unitId}
            onChange={(e) => onChange({ ...filters, unitId: e.target.value, projectId: 'ALL' })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="ALL">{tr('ALL (Todas as Unidades)', 'ALL (All Units)')}</option>
            {snapshot.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} · {u.name}
                {u.status === 'Inativa' ? ` (${trEnum('Inativa')})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            {tr('Programa', 'Program')}
          </label>
          <select
            value={filters.programId}
            onChange={(e) => onChange({ ...filters, programId: e.target.value, projectId: 'ALL' })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="ALL">{tr('Todos os Programas', 'All Programs')}</option>
            {snapshot.programs.map((prg) => (
              <option key={prg.id} value={prg.id}>
                {prg.code} · {prg.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            {tr('Projeto', 'Project')}
          </label>
          <select
            value={filters.projectId}
            onChange={(e) => onChange({ ...filters, projectId: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="ALL">{tr('Todos os Projetos', 'All Projects')}</option>
            {projectsForDropdown.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            {tr('Responsável', 'Project Manager')}
          </label>
          <select
            value={filters.responsible}
            onChange={(e) => onChange({ ...filters, responsible: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="ALL">{tr('Todos os Responsáveis', 'All Managers')}</option>
            {responsibles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Status
            </label>
            <select
              value={filters.status}
              onChange={(e) => onChange({ ...filters, status: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
            >
              <option value="ALL">{tr('Todos', 'All')}</option>
              {PROJECT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {trEnum(st)}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={onReset}
            title={tr('Limpar filtros', 'Clear filters')}
            className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
