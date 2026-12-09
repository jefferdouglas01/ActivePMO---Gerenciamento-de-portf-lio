import React, { useState } from 'react';
import { Plus, ArrowLeft, Archive, Trash2, Edit3, CheckCircle2 } from 'lucide-react';
import {
  calculateScheduleVarianceDays,
  formatCurrency,
  formatDateBR,
  formatDateTimeBR,
  formatExpectedDeviation,
  getStatusBadgeClass,
} from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import {
  createDeliverableInFirestore,
  createProjectInFirestore,
  createRiskInFirestore,
  formatReadableFirebaseError,
  softDeleteProjectInFirestore,
  updateDeliverableInFirestore,
  updateProjectInFirestore,
} from '../../lib/ppmService';
import type { PortfolioSnapshot, Project, ProjectPriority, ProjectStatus, UserAccount } from '../../types/ppm';
import { calculateExpectedDeviation, CURRENCIES, PROJECT_STATUSES } from '../../types/ppm';
import { DecimalInput } from '../ui/DecimalInput';
import { Modal } from '../ui/ToastAndModal';

export function ProjectsModule({
  snapshot,
  user,
  selectedProjectId,
  onSelectProject,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const isAdmin = user.role === 'ADMINISTRATIVO';
  const canEdit = user.role !== 'VISUALIZADOR';

  const [search, setSearch] = useState('');
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [showArchived, setShowArchived] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [saving, setSaving] = useState(false);
  const [trashTarget, setTrashTarget] = useState<Project | null>(null);
  const [trashing, setTrashing] = useState(false);

  const activeUnits = snapshot.units.filter((u) => u.status === 'Ativa');
  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));
  const progMap = new Map(snapshot.programs.map((p) => [p.id, p]));
  const finMap = new Map(snapshot.financials.map((f) => [f.projectId, f]));

  const [form, setForm] = useState({
    code: '',
    name: '',
    unitId: activeUnits[0]?.id ?? '',
    programId: '',
    description: '',
    managerId: '',
    managerName: '',
    sponsor: '',
    startDate: '',
    expectedEndDate: '',
    baselineStartDate: '',
    baselineEndDate: '',
    approvedBudget: 0,
    currency: snapshot.organization.baseCurrency,
    priority: 'Média' as ProjectPriority,
    status: 'Não iniciado' as ProjectStatus,
    physicalProgress: '0',
    financialProgress: '0',
  });

  const openCreate = () => {
    if (activeUnits.length === 0) {
      onNotify(
        'error',
        tr(
          'Cadastre e ative ao menos uma unidade organizacional antes de criar projetos.',
          'Register and activate at least one organizational unit before creating projects.',
        ),
      );
      return;
    }
    setEditing(null);
    setForm({
      code: '',
      name: '',
      unitId: activeUnits[0]?.id ?? '',
      programId: '',
      description: '',
      managerId: '',
      managerName: user.name,
      sponsor: '',
      startDate: new Date().toISOString().slice(0, 10),
      expectedEndDate: '',
      baselineStartDate: '',
      baselineEndDate: '',
      approvedBudget: 0,
      currency: snapshot.organization.baseCurrency,
      priority: 'Média',
      status: 'Não iniciado',
      physicalProgress: '0',
      financialProgress: '0',
    });
    setModalOpen(true);
  };

  const openEdit = (p: Project) => {
    setEditing(p);
    setForm({
      code: p.code,
      name: p.name,
      unitId: p.unitId,
      programId: p.programId ?? '',
      description: p.description,
      managerId: p.managerId ?? '',
      managerName: p.managerName,
      sponsor: p.sponsor,
      startDate: p.startDate,
      expectedEndDate: p.expectedEndDate,
      baselineStartDate: p.baselineStartDate ?? '',
      baselineEndDate: p.baselineEndDate ?? '',
      approvedBudget: p.approvedBudget,
      currency: p.currency,
      priority: p.priority,
      status: p.status,
      physicalProgress: String(p.physicalProgress),
      financialProgress: String(p.financialProgress),
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        programId: form.programId || null,
        managerId: form.managerId || null,
        baselineStartDate: form.baselineStartDate || undefined,
        baselineEndDate: form.baselineEndDate || undefined,
        approvedBudget: Number(form.approvedBudget) || 0,
        physicalProgress: Number(form.physicalProgress) || 0,
        financialProgress: Number(form.financialProgress) || 0,
      };
      if (editing) {
        await updateProjectInFirestore(
          snapshot.organization.id,
          editing.id,
          payload,
          snapshot.projects,
          user,
        );
        onNotify('success', tr('Projeto atualizado com sucesso.', 'Project updated successfully.'));
      } else {
        await createProjectInFirestore(
          snapshot.organization.id,
          payload,
          snapshot.projects,
          user,
        );
        onNotify('success', tr('Projeto cadastrado com sucesso.', 'Project created successfully.'));
      }
      await onRefresh();
      setModalOpen(false);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar projeto.', 'Error saving project.')));
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (p: Project) => {
    try {
      await updateProjectInFirestore(
        snapshot.organization.id,
        p.id,
        { archived: !p.archived },
        snapshot.projects,
        user,
      );
      await onRefresh();
      onNotify(
        'success',
        p.archived
          ? tr('Projeto restaurado.', 'Project unarchived.')
          : tr('Projeto arquivado.', 'Project archived.'),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao arquivar projeto.', 'Error archiving project.')));
    }
  };

  const confirmMoveToTrash = async () => {
    if (!trashTarget) return;
    setTrashing(true);
    try {
      await softDeleteProjectInFirestore(snapshot.organization.id, trashTarget, user);
      if (selectedProjectId === trashTarget.id) onSelectProject(null);
      setTrashTarget(null);
      await onRefresh();
      onNotify(
        'success',
        tr(
          'Projeto enviado para a Lixeira. Todos os dados e históricos foram preservados.',
          'Project moved to Trash. All data and history have been preserved.',
        ),
      );
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao enviar projeto para a Lixeira.', 'Error moving project to Trash.')),
      );
    } finally {
      setTrashing(false);
    }
  };

  // Página Individual do Projeto (10 seções)
  const selectedProject = selectedProjectId
    ? snapshot.projects.find((p) => p.id === selectedProjectId) ?? null
    : null;

  if (selectedProject) {
    return (
      <>
        <ProjectDetailPage
          project={selectedProject}
          snapshot={snapshot}
          user={user}
          onBack={() => onSelectProject(null)}
          onEdit={() => openEdit(selectedProject)}
          onRequestTrash={isAdmin ? () => setTrashTarget(selectedProject) : undefined}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
        <TrashConfirmModal
          project={trashTarget}
          loading={trashing}
          onClose={() => setTrashTarget(null)}
          onConfirm={confirmMoveToTrash}
        />
      </>
    );
  }

  const visibleProjects = snapshot.projects.filter((p) => {
    if (!showArchived && p.archived) return false;
    if (unitFilter !== 'ALL' && p.unitId !== unitFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.managerName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Portfólio de Projetos', 'Project Portfolio')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              'Gerenciamento completo com vínculo obrigatório a unidade ativa e página individual de 10 seções.',
              'Full portfolio management with mandatory active unit assignment and 10-section project detail page.',
            )}
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 text-white text-xs font-semibold whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {tr('Novo Projeto', 'New Project')}
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tr('Buscar por código, nome ou gerente...', 'Search by code, name, or manager...')}
          className="flex-1 min-w-[220px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        />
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
        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="rounded border-slate-300"
          />
          {tr('Exibir arquivados', 'Show archived')}
        </label>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">{tr('Código / Projeto', 'Code / Project')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Unidade', 'Unit')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Programa', 'Program')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Gerente', 'Manager')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Linha de Base / Prev.', 'Baseline / Forecast')}</th>
                <th className="text-right px-4 py-3 font-semibold">{tr('Orçamento', 'Budget')}</th>
                <th className="text-right px-4 py-3 font-semibold whitespace-nowrap">{tr('Desvio Esperado', 'Expected Dev.')}</th>
                <th className="text-right px-4 py-3 font-semibold">{tr('Físico', 'Physical')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Status', 'Status')}</th>
                <th className="text-right px-4 py-3 font-semibold">{tr('Ações', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {visibleProjects.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                    {tr('Nenhum projeto cadastrado para os critérios selecionados.', 'No projects match the selected criteria.')}
                  </td>
                </tr>
              ) : (
                visibleProjects.map((p) => {
                  const schedVar = calculateScheduleVarianceDays(p.expectedEndDate, p.baselineEndDate);
                  const pf = finMap.get(p.id);
                  const projBudget = pf?.budget ?? p.approvedBudget;
                  const projForecast = pf?.forecast ?? projBudget;
                  const projDevFmt = formatExpectedDeviation(
                    calculateExpectedDeviation(projBudget, projForecast),
                    pf?.currency ?? p.currency,
                    lang,
                    0,
                  );
                  return (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onSelectProject(p.id)}
                        className="text-left font-semibold text-[#0F2942] dark:text-sky-400 hover:underline"
                      >
                        <span className="font-mono text-[11px] mr-1.5">{p.code}</span>
                        {p.name}
                        {p.archived && <span className="ml-2 text-[11px] text-slate-400">{tr('(Arquivado)', '(Archived)')}</span>}
                      </button>
                    </td>
                    <td className="px-4 py-3">{unitMap.get(p.unitId)?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-500">
                      {p.programId ? progMap.get(p.programId)?.name ?? '—' : tr('Independente', 'Independent')}
                    </td>
                    <td className="px-4 py-3">{p.managerName || '—'}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-mono text-[11px]">
                        {p.baselineEndDate ? `LB: ${formatDateBR(p.baselineEndDate, lang)}` : 'LB: —'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {p.expectedEndDate ? `Prev: ${formatDateBR(p.expectedEndDate, lang)}` : 'Prev: —'}
                        {schedVar !== null && (
                          <span
                            className={`ml-1.5 font-semibold ${
                              schedVar > 0
                                ? 'text-red-600 dark:text-red-400'
                                : schedVar < 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            ({schedVar > 0 ? `+${schedVar}d` : `${schedVar}d`})
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-figures whitespace-nowrap">
                      {formatCurrency(projBudget, pf?.currency ?? p.currency, lang, 0)}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono tabular-figures font-semibold whitespace-nowrap ${projDevFmt.colorClass}`}>
                      {projDevFmt.text}
                    </td>
                    <td className="px-4 py-3 text-right tabular-figures font-semibold">{p.physicalProgress}%</td>
                    <td className="px-4 py-3">
                      <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(p.status)}`}>
                        {trEnum(p.status)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectProject(p.id)}
                          className="text-sky-600 dark:text-sky-400 font-semibold hover:underline"
                        >
                          {tr('Detalhes', 'Details')}
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                            title={tr('Editar projeto', 'Edit project')}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => toggleArchive(p)}
                              className="p-1 text-slate-500 hover:text-amber-600"
                              title={p.archived ? tr('Desarquivar', 'Unarchive') : tr('Arquivar', 'Archive')}
                            >
                              <Archive className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setTrashTarget(p)}
                              className="p-1 text-slate-500 hover:text-red-600"
                              title={tr('Enviar projeto para a Lixeira', 'Move project to Trash')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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

      {/* Modal Cadastro / Edição de Projeto */}
      <Modal
        open={modalOpen}
        title={editing ? tr(`Editar Projeto ${editing.code}`, `Edit Project ${editing.code}`) : tr('Cadastrar Novo Projeto', 'Register New Project')}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Código Único *', 'Unique Code *')}</label>
              <input
                type="text"
                required
                disabled={!isAdmin && Boolean(editing)}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="PRJ-001"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">{tr('Nome do Projeto *', 'Project Name *')}</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Unidade Ativa *', 'Active Unit *')}</label>
              <select
                required
                disabled={!isAdmin && Boolean(editing)}
                value={form.unitId}
                onChange={(e) => setForm({ ...form, unitId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {activeUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} · {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Programa (Opcional)', 'Program (Optional)')}</label>
              <select
                value={form.programId}
                onChange={(e) => setForm({ ...form, programId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">{tr('Projeto Independente', 'Independent Project')}</option>
                {snapshot.programs.map((prg) => (
                  <option key={prg.id} value={prg.id}>
                    {prg.code} · {prg.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">{tr('Descrição', 'Description')}</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Gerente / Responsável', 'Manager / Owner')}</label>
              <input
                type="text"
                value={form.managerName}
                onChange={(e) => setForm({ ...form, managerName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Sponsor', 'Sponsor')}</label>
              <input
                type="text"
                value={form.sponsor}
                onChange={(e) => setForm({ ...form, sponsor: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Usuário Vinculado', 'Linked User')}</label>
              <select
                value={form.managerId}
                onChange={(e) => {
                  const u = snapshot.users.find((x) => x.id === e.target.value);
                  setForm({
                    ...form,
                    managerId: e.target.value,
                    managerName: u ? u.name : form.managerName,
                  });
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">{tr('Sem vínculo específico', 'No specific link')}</option>
                {snapshot.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({trEnum(u.role)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Data Início', 'Start Date')}</label>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Previsão Conclusão', 'Expected Completion')}</label>
              <input
                type="date"
                value={form.expectedEndDate}
                onChange={(e) => setForm({ ...form, expectedEndDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Orçamento Aprovado', 'Approved Budget')}</label>
              <DecimalInput
                disabled={!isAdmin && Boolean(editing)}
                value={form.approvedBudget}
                onChange={(val) => setForm({ ...form, approvedBudget: val })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Moeda', 'Currency')}</label>
              <select
                disabled={!isAdmin && Boolean(editing)}
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div>
              <label className="block text-xs font-medium mb-1">
                {tr('Linha de Base — Data de Início', 'Baseline — Start Date')}
              </label>
              <input
                type="date"
                disabled={!isAdmin}
                value={form.baselineStartDate}
                onChange={(e) => setForm({ ...form, baselineStartDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {tr('Linha de Base — Data de Término', 'Baseline — End Date')}
              </label>
              <input
                type="date"
                disabled={!isAdmin}
                value={form.baselineEndDate}
                onChange={(e) => setForm({ ...form, baselineEndDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Prioridade', 'Priority')}</label>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value as ProjectPriority })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {(['Baixa', 'Média', 'Alta', 'Crítica'] as const).map((pr) => (
                  <option key={pr} value={pr}>
                    {trEnum(pr)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Status', 'Status')}</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ProjectStatus })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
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
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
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
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
            >
              {tr('Cancelar', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
            >
              {saving ? tr('Salvando...', 'Saving...') : tr('Salvar Projeto', 'Save Project')}
            </button>
          </div>
        </form>
      </Modal>

      <TrashConfirmModal
        project={trashTarget}
        loading={trashing}
        onClose={() => setTrashTarget(null)}
        onConfirm={confirmMoveToTrash}
      />
    </div>
  );
}

function TrashConfirmModal({
  project,
  loading,
  onClose,
  onConfirm,
}: {
  project: Project | null;
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { tr } = useLanguage();
  return (
    <Modal
      open={Boolean(project)}
      title={
        project
          ? tr(`Enviar ${project.code} para a Lixeira`, `Move ${project.code} to Trash`)
          : tr('Enviar Projeto para a Lixeira', 'Move Project to Trash')
      }
      onClose={onClose}
      maxWidth="max-w-md"
    >
      {project && (
        <div className="space-y-4 text-xs">
          <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 leading-relaxed">
            {tr('O projeto', 'Project')} <strong>{project.code} · {project.name}</strong>{' '}
            {tr('será movido para a', 'will be moved to')}{' '}
            <strong>{tr('Lixeira', 'Trash')}</strong> ({tr('Administração → Lixeira', 'Administration → Trash')}).
          </div>
          <ul className="space-y-1.5 text-slate-600 dark:text-slate-300 list-disc pl-4">
            <li>
              {tr(
                'Ele deixará de aparecer nos dashboards, relatórios e filtros operacionais.',
                'It will no longer appear in dashboards, reports, or operational filters.',
              )}
            </li>
            <li>
              {tr(
                'Todo o histórico, atualizações semanais, ações, decisões e dados financeiros serão preservados.',
                'All history, weekly updates, actions, decisions, and financial records will be preserved.',
              )}
            </li>
            <li>
              {tr(
                'Você poderá consultar e restaurar o projeto a qualquer momento na Lixeira.',
                'You can inspect and restore the project at any time from Trash.',
              )}
            </li>
          </ul>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
            >
              {tr('Cancelar', 'Cancel')}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={onConfirm}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold"
            >
              {loading ? tr('Enviando...', 'Moving...') : tr('Enviar para Lixeira', 'Move to Trash')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/**
 * Página Individual do Projeto — Todas as 10 Seções Obrigatórias
 */
function ProjectDetailPage({
  project,
  snapshot,
  user,
  onBack,
  onEdit,
  onRequestTrash,
  onRefresh,
  onNotify,
}: {
  project: Project;
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  onBack: () => void;
  onEdit: () => void;
  onRequestTrash?: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const canEdit = user.role !== 'VISUALIZADOR';
  const unit = snapshot.units.find((u) => u.id === project.unitId);
  const program = project.programId
    ? snapshot.programs.find((p) => p.id === project.programId)
    : undefined;
  const fin = snapshot.financials.find((f) => f.projectId === project.id);
  const deliverables = snapshot.deliverables.filter((d) => d.projectId === project.id);
  const risks = snapshot.risks.filter((r) => r.projectId === project.id);
  const updates = snapshot.weeklyUpdates.filter((u) => u.projectId === project.id);
  const criticalPoints = snapshot.criticalPoints.filter((c) => c.projectId === project.id);
  const actions = snapshot.actions.filter((a) => a.projectId === project.id);
  const decisions = snapshot.decisions.filter((d) => d.projectId === project.id);

  const [delTitle, setDelTitle] = useState('');
  const [delDue, setDelDue] = useState('');
  const [rskTitle, setRskTitle] = useState('');
  const [rskMitigation, setRskMitigation] = useState('');

  const addDeliverable = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createDeliverableInFirestore(snapshot.organization.id, project.id, {
        title: delTitle,
        dueDate: delDue,
        status: 'Em andamento',
      });
      setDelTitle('');
      setDelDue('');
      await onRefresh();
      onNotify('success', tr('Entrega adicionada.', 'Deliverable added.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao adicionar entrega.', 'Error adding deliverable.')));
    }
  };

  const toggleDeliverableDone = async (id: string, currentStatus: string) => {
    try {
      await updateDeliverableInFirestore(snapshot.organization.id, id, {
        status: currentStatus === 'Concluída' ? 'Em andamento' : 'Concluída',
        completionPct: currentStatus === 'Concluída' ? 50 : 100,
      });
      await onRefresh();
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao atualizar entrega.', 'Error updating deliverable.')));
    }
  };

  const addRisk = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createRiskInFirestore(snapshot.organization.id, project.id, {
        title: rskTitle,
        mitigationPlan: rskMitigation,
        probability: 'Média',
        impact: 'Alto',
      });
      setRskTitle('');
      setRskMitigation('');
      await onRefresh();
      onNotify('success', tr('Risco registrado.', 'Risk recorded.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao registrar risco.', 'Error recording risk.')));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            className="mt-1 p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-semibold">{project.code}</span>
              <span aria-hidden="true">·</span>
              <span>{unit?.name ?? '—'}</span>
              {program && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{tr('Programa', 'Program')} {program.name}</span>
                </>
              )}
            </div>
            <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white mt-0.5">
              {project.name}
            </h1>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`px-3 py-1 rounded border text-xs font-semibold ${getStatusBadgeClass(project.status)}`}>
            {trEnum(project.status)}
          </span>
          {canEdit && (
            <button
              type="button"
              onClick={onEdit}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {tr('Editar Cadastro', 'Edit Project')}
            </button>
          )}
          {onRequestTrash && (
            <button
              type="button"
              onClick={onRequestTrash}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
              title={tr('Enviar projeto para a Lixeira', 'Move project to Trash')}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {tr('Lixeira', 'Trash')}
            </button>
          )}
        </div>
      </div>

      {/* 1. Informações Gerais & 2. Indicadores de Andamento */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">{tr('1. Informações Gerais', '1. General Information')}</h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {project.description || tr('Sem descrição cadastrada.', 'No description provided.')}
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div>
              <div className="text-slate-500">{tr('Gerente', 'Manager')}</div>
              <div className="font-semibold">{project.managerName || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">{tr('Sponsor', 'Sponsor')}</div>
              <div className="font-semibold">{project.sponsor || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">{tr('Início', 'Start Date')}</div>
              <div className="font-mono">{formatDateBR(project.startDate, lang)}</div>
            </div>
            <div>
              <div className="text-slate-500">{tr('Previsão Término', 'Expected End')}</div>
              <div className="font-mono">{formatDateBR(project.expectedEndDate, lang)}</div>
            </div>
            <div>
              <div className="text-slate-500">{tr('Linha de Base (Início)', 'Baseline Start')}</div>
              <div className="font-mono">{formatDateBR(project.baselineStartDate, lang)}</div>
            </div>
            <div>
              <div className="text-slate-500">{tr('Linha de Base (Término)', 'Baseline End')}</div>
              <div className="font-mono">
                {formatDateBR(project.baselineEndDate, lang)}
                {(() => {
                  const sv = calculateScheduleVarianceDays(project.expectedEndDate, project.baselineEndDate);
                  if (sv === null) return null;
                  return (
                    <span
                      className={`ml-1.5 text-[11px] font-semibold ${
                        sv > 0
                          ? 'text-red-600 dark:text-red-400'
                          : sv < 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500'
                      }`}
                    >
                      ({sv > 0 ? `+${sv}d` : `${sv}d`})
                    </span>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">{tr('2. Indicadores de Andamento', '2. Progress Indicators')}</h2>
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span>{tr('Avanço Físico', 'Physical Progress')}</span>
              <span className="font-mono font-bold">{project.physicalProgress}%</span>
            </div>
            <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-[#0F2942] dark:bg-sky-500 rounded-full" style={{ width: `${project.physicalProgress}%` }} />
            </div>
          </div>
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span>{tr('Avanço Financeiro', 'Financial Progress')}</span>
              <span className="font-mono font-bold">{project.financialProgress}%</span>
            </div>
            <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${project.financialProgress}%` }} />
            </div>
          </div>
          <div className="text-[11px] text-slate-500 pt-1">
            {tr('Prioridade', 'Priority')}: <strong className="text-slate-800 dark:text-slate-200">{trEnum(project.priority)}</strong> · {tr('Atualizado em', 'Updated at')}{' '}
            {formatDateTimeBR(project.updatedAt, lang)}
          </div>
        </div>
      </div>

      {/* 3. Situação Financeira */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <h2 className="text-sm font-bold text-[#0F2942] dark:text-white mb-4">
          {tr('3. Situação Financeira', '3. Financial Status')} ({fin?.currency ?? project.currency})
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 text-xs">
          {[
            ['Budget', fin?.budget ?? project.approvedBudget, 'text-slate-900 dark:text-white'],
            ['YTD (Booked)', fin?.ytdBooked ?? 0, 'text-slate-700 dark:text-slate-200'],
            ['Committed', fin?.committed ?? 0, 'text-sky-700 dark:text-sky-400'],
            ['Remaining to Commit', fin?.remainingToCommit ?? 0, 'text-slate-700 dark:text-slate-200'],
            ['Forecast', fin?.forecast ?? project.approvedBudget, 'text-[#0F2942] dark:text-white font-bold'],
          ].map(([label, val, cls]) => (
            <div key={String(label)} className="min-w-0 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 truncate">{label}</div>
              <div className={`text-sm sm:text-base font-mono tabular-nums whitespace-nowrap mt-1 ${cls}`}>
                {formatCurrency(Number(val), fin?.currency ?? project.currency, lang)}
              </div>
            </div>
          ))}
          {(() => {
            const detailBudget = fin?.budget ?? project.approvedBudget;
            const detailForecast = fin?.forecast ?? project.approvedBudget;
            const dev = formatExpectedDeviation(
              calculateExpectedDeviation(detailBudget, detailForecast),
              fin?.currency ?? project.currency,
              lang,
            );
            return (
              <div className="min-w-0 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 truncate">{tr('Desvio Esperado', 'Expected Deviation')}</div>
                <div className={`text-sm sm:text-base font-mono tabular-nums whitespace-nowrap font-bold mt-1 ${dev.colorClass}`}>
                  {dev.text}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* 4. Principais Entregas & 5. Fatos Relevantes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">{tr('4. Principais Entregas', '4. Key Deliverables')}</h2>
          {canEdit && (
            <form onSubmit={addDeliverable} className="flex gap-2">
              <input
                type="text"
                required
                value={delTitle}
                onChange={(e) => setDelTitle(e.target.value)}
                placeholder={tr('Nova entrega / marco...', 'New deliverable / milestone...')}
                className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <input
                type="date"
                value={delDue}
                onChange={(e) => setDelDue(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
                {tr('Adicionar', 'Add')}
              </button>
            </form>
          )}
          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {deliverables.length === 0 ? (
              <p className="text-slate-500 py-3">{tr('Nenhuma entrega cadastrada.', 'No deliverables registered.')}</p>
            ) : (
              deliverables.map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => toggleDeliverableDone(d.id, d.status)}
                        className={d.status === 'Concluída' ? 'text-emerald-600' : 'text-slate-400 hover:text-emerald-600'}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                    )}
                    <span className={d.status === 'Concluída' ? 'line-through text-slate-400' : 'font-medium'}>
                      {d.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-slate-500">{formatDateBR(d.dueDate, lang)}</span>
                    <span className={`px-2 py-0.5 rounded border text-[11px] ${getStatusBadgeClass(d.status)}`}>
                      {trEnum(d.status)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">{tr('5. Fatos Relevantes', '5. Key Highlights')}</h2>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {updates.filter((u) => u.relevantFacts).length === 0 ? (
              <p className="text-slate-500 py-3">{tr('Nenhum fato relevante reportado ainda.', 'No key highlights reported yet.')}</p>
            ) : (
              updates
                .filter((u) => u.relevantFacts)
                .map((u) => (
                  <div key={u.id} className="py-2.5">
                    <div className="font-mono text-[11px] text-slate-500">
                      {u.referencePeriod} · {formatDateBR(u.referenceDate, lang)} · {u.updatedByName}
                    </div>
                    <p className="mt-1 text-slate-700 dark:text-slate-200">{u.relevantFacts}</p>
                  </div>
                ))
            )}
          </div>
        </div>
      </div>

      {/* 6. Pontos Críticos & 7. Principais Riscos */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">{tr('6. Pontos Críticos', '6. Critical Points')}</h2>
          {criticalPoints.length === 0 ? (
            <p className="text-xs text-slate-500">{tr('Sem pontos críticos registrados para este projeto.', 'No critical points recorded for this project.')}</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {criticalPoints.map((c) => (
                <div key={c.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex justify-between font-semibold">
                    <span>{trEnum(c.category)}</span>
                    <span className={`px-2 py-0.5 rounded border text-[11px] ${getStatusBadgeClass(c.status)}`}>{trEnum(c.status)}</span>
                  </div>
                  <p className="mt-1">{c.description}</p>
                  <p className="text-slate-500 mt-1">{tr('Contenção', 'Containment')}: {c.containmentAction || '—'}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">{tr('7. Principais Riscos', '7. Key Risks')}</h2>
          {canEdit && (
            <form onSubmit={addRisk} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={rskTitle}
                onChange={(e) => setRskTitle(e.target.value)}
                placeholder={tr('Descrição do risco...', 'Risk description...')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <input
                type="text"
                value={rskMitigation}
                onChange={(e) => setRskMitigation(e.target.value)}
                placeholder={tr('Plano de mitigação...', 'Mitigation plan...')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
                {tr('Registrar Risco', 'Log Risk')}
              </button>
            </form>
          )}
          <div className="space-y-2 text-xs">
            {risks.length === 0 ? (
              <p className="text-slate-500">{tr('Nenhum risco cadastrado.', 'No risks registered.')}</p>
            ) : (
              risks.map((r) => (
                <div key={r.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="font-semibold">{r.title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {tr('Probabilidade', 'Probability')}: {trEnum(r.probability)} · {tr('Impacto', 'Impact')}: {trEnum(r.impact)} · Status: {trEnum(r.status)}
                  </div>
                  {r.mitigationPlan && <p className="text-slate-600 dark:text-slate-300 mt-1">{tr('Mitigação', 'Mitigation')}: {r.mitigationPlan}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 8. Plano de Ação & 9. Decisões Pendentes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white mb-3">{tr('8. Plano de Ação', '8. Action Plan')}</h2>
          {actions.length === 0 ? (
            <p className="text-xs text-slate-500">{tr('Sem ações cadastradas.', 'No actions registered.')}</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {actions.map((a) => (
                <div key={a.id} className="py-2.5 flex justify-between gap-3">
                  <div>
                    <span className="font-mono text-slate-500 mr-1.5">{a.code}</span>
                    <span className="font-medium">{a.description}</span>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {a.responsibleName} · {tr('Prazo', 'Due')} {formatDateBR(a.dueDate, lang)}
                    </div>
                  </div>
                  <span className={`h-fit px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(a.status)}`}>
                    {trEnum(a.status)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-bold text-[#0F2942] dark:text-white mb-3">{tr('9. Decisões Pendentes', '9. Pending Decisions')}</h2>
          {decisions.length === 0 ? (
            <p className="text-xs text-slate-500">{tr('Nenhuma decisão registrada.', 'No decisions registered.')}</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {decisions.map((d) => (
                <div key={d.id} className="py-2.5 flex justify-between gap-3">
                  <div>
                    <div className="font-medium">{d.description}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {tr('Solicitante', 'Requester')}: {d.requesterName} · {tr('Prazo', 'Deadline')} {formatDateBR(d.deliberationDeadline, lang)}
                    </div>
                  </div>
                  <span className={`h-fit px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(d.status)}`}>
                    {trEnum(d.status)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 10. Histórico de Atualizações */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <h2 className="text-sm font-bold text-[#0F2942] dark:text-white mb-4">
          {tr('10. Histórico Completo de Atualizações Semanais', '10. Full Weekly Update History')}
        </h2>
        {updates.length === 0 ? (
          <p className="text-xs text-slate-500">{tr('Nenhuma atualização semanal registrada.', 'No weekly updates recorded.')}</p>
        ) : (
          <div className="space-y-3">
            {updates.map((u) => (
              <div key={u.id} className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <div className="font-semibold">
                    {tr('Período', 'Period')} {u.referencePeriod} · {formatDateBR(u.referenceDate, lang)} · {tr('por', 'by')} {u.updatedByName}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono">{tr('Físico', 'Physical')} {u.physicalProgress}% · {tr('Financeiro', 'Financial')} {u.financialProgress}%</span>
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(u.status)}`}>
                      {trEnum(u.status)}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                  <div>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{tr('Realizado:', 'Completed:')} </span>
                    <span className="text-slate-600 dark:text-slate-400">{u.activitiesDone || '—'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{tr('Próximas atividades:', 'Next activities:')} </span>
                    <span className="text-slate-600 dark:text-slate-400">{u.nextActivities || '—'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{tr('Dificuldades:', 'Challenges:')} </span>
                    <span className="text-slate-600 dark:text-slate-400">{u.difficulties || '—'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">PMO: </span>
                    <span className="text-slate-600 dark:text-slate-400">{u.pmoComment || tr('Sem observações', 'No remarks')}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
