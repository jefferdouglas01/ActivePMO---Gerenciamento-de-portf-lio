import React, { useState } from 'react';
import { Plus, CalendarClock, CheckCircle2, Edit3, Trash2 } from 'lucide-react';
import { formatDateBR, getStatusBadgeClass } from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import {
  createActionInFirestore,
  createCriticalPointInFirestore,
  createDecisionInFirestore,
  deleteActionInFirestore,
  deleteCriticalPointInFirestore,
  formatReadableFirebaseError,
  updateActionInFirestore,
  updateCriticalPointInFirestore,
  updateDecisionInFirestore,
} from '../../lib/ppmService';
import type {
  ActionPlan,
  ActionStatus,
  BoardDecision,
  CriticalPoint,
  CriticalPointCategory,
  CriticalPointStatus,
  DecisionStatus,
  PortfolioSnapshot,
  ProjectPriority,
  UserAccount,
} from '../../types/ppm';
import {
  ACTION_STATUSES,
  CRITICAL_CATEGORIES,
  DECISION_STATUSES,
} from '../../types/ppm';
import { Modal } from '../ui/ToastAndModal';

/* ============================================================================
 * 1. PLANO DE AÇÃO
 * ==========================================================================*/
export function ActionPlanModule({
  snapshot,
  user,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const isAdmin = user.role === 'ADMINISTRATIVO';
  const canEdit = user.role !== 'VISUALIZADOR';
  const activeProjects = snapshot.projects.filter((p) => !p.archived);
  const projMap = new Map(snapshot.projects.map((p) => [p.id, p]));
  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));

  const [unitFilter, setUnitFilter] = useState('ALL');
  const [projFilter, setProjFilter] = useState('ALL');
  const [respFilter, setRespFilter] = useState('ALL');
  const [onlyOverdue, setOnlyOverdue] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ActionPlan | null>(null);
  const [form, setForm] = useState({
    projectId: activeProjects[0]?.id ?? '',
    description: '',
    responsibleName: user.name,
    priority: 'Média' as ProjectPriority,
    dueDate: new Date().toISOString().slice(0, 10),
    status: 'Não iniciada' as ActionStatus,
    completionPct: '0',
    comments: '',
    evidence: '',
    reprogrammingJustification: '',
  });

  const responsibles = Array.from(new Set(snapshot.actions.map((a) => a.responsibleName).filter(Boolean)));
  const filteredActions = snapshot.actions.filter((a) => {
    if (unitFilter !== 'ALL' && a.unitId !== unitFilter) return false;
    if (projFilter !== 'ALL' && a.projectId !== projFilter) return false;
    if (respFilter !== 'ALL' && a.responsibleName !== respFilter) return false;
    if (onlyOverdue && a.status !== 'Vencida') return false;
    return true;
  });

  const openCreate = () => {
    if (activeProjects.length === 0) {
      onNotify('error', tr('Cadastre um projeto antes de registrar ações.', 'Create a project before adding actions.'));
      return;
    }
    setEditing(null);
    setForm({
      projectId: activeProjects[0]?.id ?? '',
      description: '',
      responsibleName: user.name,
      priority: 'Média',
      dueDate: new Date().toISOString().slice(0, 10),
      status: 'Não iniciada',
      completionPct: '0',
      comments: '',
      evidence: '',
      reprogrammingJustification: '',
    });
    setModalOpen(true);
  };

  const openEdit = (a: ActionPlan) => {
    setEditing(a);
    setForm({
      projectId: a.projectId,
      description: a.description,
      responsibleName: a.responsibleName,
      priority: a.priority,
      dueDate: a.dueDate,
      status: a.status === 'Vencida' ? 'Em andamento' : a.status,
      completionPct: String(a.completionPct),
      comments: a.comments,
      evidence: a.evidence,
      reprogrammingJustification: '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await updateActionInFirestore(
          snapshot.organization.id,
          editing,
          {
            ...form,
            completionPct: Number(form.completionPct) || 0,
          },
          user,
        );
        onNotify('success', tr('Ação atualizada.', 'Action updated.'));
      } else {
        await createActionInFirestore(
          snapshot.organization.id,
          {
            ...form,
            completionPct: Number(form.completionPct) || 0,
          },
          snapshot,
          user,
        );
        onNotify('success', tr('Ação cadastrada.', 'Action created.'));
      }
      await onRefresh();
      setModalOpen(false);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar ação.', 'Failed to save action.')));
    }
  };

  const completeAction = async (a: ActionPlan) => {
    try {
      await updateActionInFirestore(
        snapshot.organization.id,
        a,
        { status: 'Concluída', completionPct: 100 },
        user,
      );
      await onRefresh();
      onNotify('success', tr(`Ação ${a.code} concluída.`, `Action ${a.code} completed.`));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao concluir ação.', 'Failed to complete action.')));
    }
  };

  const deleteAction = async (id: string) => {
    try {
      await deleteActionInFirestore(snapshot.organization.id, id);
      await onRefresh();
      onNotify('success', tr('Ação removida.', 'Action deleted.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao excluir.', 'Failed to delete action.')));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Plano de Ação', 'Action Plan')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              'Detecção automática de ações vencidas, sincronização via Reporte Semanal e histórico de reprogramações.',
              'Automatic overdue detection, Weekly Report sync, and auditable schedule reprogramming history.',
            )}
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            {tr('Nova Ação', 'New Action')}
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-3 items-center">
        <select
          value={unitFilter}
          onChange={(e) => setUnitFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        >
          <option value="ALL">{tr('ALL (Todas Unidades)', 'ALL (All Units)')}</option>
          {snapshot.units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.code} · {u.name}
            </option>
          ))}
        </select>
        <select
          value={projFilter}
          onChange={(e) => setProjFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        >
          <option value="ALL">{tr('Todos os Projetos', 'All Projects')}</option>
          {activeProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </select>
        <select
          value={respFilter}
          onChange={(e) => setRespFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        >
          <option value="ALL">{tr('Todos Responsáveis', 'All Owners')}</option>
          {responsibles.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
          <input
            type="checkbox"
            checked={onlyOverdue}
            onChange={(e) => setOnlyOverdue(e.target.checked)}
          />
          {tr('Somente ações vencidas', 'Overdue actions only')}
        </label>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">{tr('Código', 'Code')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Descrição', 'Description')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Projeto / Unidade', 'Project / Unit')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Responsável', 'Owner')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Prazo', 'Due Date')}</th>
                <th className="text-right px-4 py-3 font-semibold">%</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                {canEdit && <th className="text-right px-4 py-3 font-semibold">{tr('Gerir', 'Manage')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredActions.length === 0 ? (
                <tr>
                  <td colSpan={canEdit ? 8 : 7} className="px-4 py-8 text-center text-slate-500">
                    {tr('Nenhuma ação encontrada.', 'No actions found.')}
                  </td>
                </tr>
              ) : (
                filteredActions.map((a) => {
                  const prj = projMap.get(a.projectId);
                  const reprogs = snapshot.actionReprogrammings.filter((r) => r.actionId === a.id);
                  return (
                    <tr key={a.id}>
                      <td className="px-4 py-3 font-mono font-semibold whitespace-nowrap">{a.code}</td>
                      <td className="px-4 py-3 max-w-[280px]">
                        <div className="font-medium">{a.description}</div>
                        {a.comments && <div className="text-[11px] text-slate-500 mt-0.5">{a.comments}</div>}
                        {a.evidence && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {tr('Evidência:', 'Evidence:')} {a.evidence}
                          </div>
                        )}
                        {reprogs.length > 0 && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5 flex items-center gap-1">
                            <CalendarClock className="w-3 h-3" />
                            {tr('Reprogramada', 'Rescheduled')} {reprogs.length}x ({reprogs[0].justification})
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div>{prj ? `${prj.code} · ${prj.name}` : '—'}</div>
                        <div className="text-[11px] text-slate-500">{unitMap.get(a.unitId)?.name ?? '—'}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{a.responsibleName}</td>
                      <td className="px-4 py-3 tabular-figures whitespace-nowrap">{formatDateBR(a.dueDate, lang)}</td>
                      <td className="px-4 py-3 text-right tabular-figures font-semibold">{a.completionPct}%</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(a.status)}`}>
                          {trEnum(a.status)}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {a.status !== 'Concluída' && (
                              <button
                                type="button"
                                onClick={() => completeAction(a)}
                                className="p-1 text-emerald-600 hover:text-emerald-800"
                                title={tr('Concluir ação', 'Complete action')}
                              >
                                <CheckCircle2 className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEdit(a)}
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                              title={tr('Editar / Reprogramar', 'Edit / Reschedule')}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => deleteAction(a.id)}
                                className="p-1 text-slate-500 hover:text-red-600"
                                title={tr('Excluir', 'Delete')}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={modalOpen}
        title={editing ? tr(`Atualizar Ação ${editing.code}`, `Update Action ${editing.code}`) : tr('Nova Ação do Portfólio', 'New Portfolio Action')}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {!editing && (
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Projeto Relacionado *', 'Related Project *')}</label>
              <select
                required
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium mb-1">{tr('Descrição da Ação *', 'Action Description *')}</label>
            <textarea
              rows={2}
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Responsável *', 'Owner *')}</label>
              <input
                type="text"
                required
                value={form.responsibleName}
                onChange={(e) => setForm({ ...form, responsibleName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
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
              <label className="block text-xs font-medium mb-1">{tr('Prazo *', 'Due Date *')}</label>
              <input
                type="date"
                required
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>

          {editing && form.dueDate !== editing.dueDate && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800">
              <label className="block text-xs font-semibold text-amber-900 dark:text-amber-200 mb-1">
                {tr(
                  'Justificativa Obrigatória para Reprogramação de Prazo *',
                  'Required Justification for Rescheduling Due Date *',
                )}
              </label>
              <input
                type="text"
                required
                value={form.reprogrammingJustification}
                onChange={(e) => setForm({ ...form, reprogrammingJustification: e.target.value })}
                placeholder={tr('Explique o motivo da alteração do prazo...', 'Explain reason for due date change...')}
                className="w-full px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ActionStatus })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {ACTION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {trEnum(st)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Conclusão (%)', 'Completion (%)')}</label>
              <input
                type="number"
                min="0"
                max="100"
                value={form.completionPct}
                onChange={(e) => setForm({ ...form, completionPct: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Evidência / Referência', 'Evidence / Reference')}</label>
              <input
                type="text"
                value={form.evidence}
                onChange={(e) => setForm({ ...form, evidence: e.target.value })}
                placeholder={tr('Protocolo, link ou documento', 'Ticket, link, or document')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{tr('Comentários', 'Comments')}</label>
            <textarea
              rows={2}
              value={form.comments}
              onChange={(e) => setForm({ ...form, comments: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border text-xs font-semibold">
              {tr('Cancelar', 'Cancel')}
            </button>
            <button type="submit" className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar Ação', 'Save Action')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/* ============================================================================
 * 2. PONTOS CRÍTICOS
 * ==========================================================================*/
export function CriticalPointsModule({
  snapshot,
  user,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const isAdmin = user.role === 'ADMINISTRATIVO';
  const canEdit = user.role !== 'VISUALIZADOR';
  const activeProjects = snapshot.projects.filter((p) => !p.archived);
  const projMap = new Map(snapshot.projects.map((p) => [p.id, p]));

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CriticalPoint | null>(null);
  const [form, setForm] = useState({
    projectId: activeProjects[0]?.id ?? '',
    category: 'Prazo' as CriticalPointCategory,
    description: '',
    impact: '',
    responsibleName: user.name,
    identifiedDate: new Date().toISOString().slice(0, 10),
    resolutionDeadline: '',
    containmentAction: '',
    status: 'Aberto' as CriticalPointStatus,
  });

  const openCreate = () => {
    if (activeProjects.length === 0) {
      onNotify('error', tr('Cadastre um projeto antes de registrar pontos críticos.', 'Create a project before adding critical points.'));
      return;
    }
    setEditing(null);
    setForm({
      projectId: activeProjects[0]?.id ?? '',
      category: 'Prazo',
      description: '',
      impact: '',
      responsibleName: user.name,
      identifiedDate: new Date().toISOString().slice(0, 10),
      resolutionDeadline: '',
      containmentAction: '',
      status: 'Aberto',
    });
    setModalOpen(true);
  };

  const openEdit = (c: CriticalPoint) => {
    setEditing(c);
    setForm({
      projectId: c.projectId,
      category: c.category,
      description: c.description,
      impact: c.impact,
      responsibleName: c.responsibleName,
      identifiedDate: c.identifiedDate,
      resolutionDeadline: c.resolutionDeadline,
      containmentAction: c.containmentAction,
      status: c.status,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await updateCriticalPointInFirestore(snapshot.organization.id, editing.id, form);
        onNotify('success', tr('Ponto crítico atualizado.', 'Critical point updated.'));
      } else {
        await createCriticalPointInFirestore(snapshot.organization.id, form, snapshot, user);
        onNotify('success', tr('Ponto crítico registrado.', 'Critical point created.'));
      }
      await onRefresh();
      setModalOpen(false);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar ponto crítico.', 'Failed to save critical point.')));
    }
  };

  const deletePoint = async (id: string) => {
    try {
      await deleteCriticalPointInFirestore(snapshot.organization.id, id);
      await onRefresh();
      onNotify('success', tr('Ponto crítico removido.', 'Critical point deleted.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao excluir.', 'Failed to delete.')));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Pontos Críticos', 'Critical Points')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              'Bloqueios operacionais, desvios, sincronização via Reporte Semanal e planos de contenção.',
              'Operational blockers, deviations, Weekly Report sync, and containment plans.',
            )}
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            {tr('Registrar Ponto Crítico', 'Add Critical Point')}
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">{tr('Projeto', 'Project')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Categoria', 'Category')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Descrição & Impacto', 'Description & Impact')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Contenção', 'Containment')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Responsável', 'Owner')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Prazo', 'Deadline')}</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                {canEdit && <th className="text-right px-4 py-3 font-semibold">{tr('Ações', 'Actions')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {snapshot.criticalPoints.length === 0 ? (
                <tr>
                  <td colSpan={canEdit ? 8 : 7} className="px-4 py-8 text-center text-slate-500">
                    {tr('Nenhum ponto crítico registrado.', 'No critical points registered.')}
                  </td>
                </tr>
              ) : (
                snapshot.criticalPoints.map((c) => {
                  const prj = projMap.get(c.projectId);
                  return (
                    <tr key={c.id}>
                      <td className="px-4 py-3 font-semibold whitespace-nowrap">{prj ? `${prj.code} · ${prj.name}` : '—'}</td>
                      <td className="px-4 py-3 font-medium">{trEnum(c.category)}</td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <div>{c.description}</div>
                        {c.impact && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {tr('Impacto:', 'Impact:')} {c.impact}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-[220px] text-slate-600 dark:text-slate-300">{c.containmentAction || '—'}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{c.responsibleName}</td>
                      <td className="px-4 py-3 tabular-figures whitespace-nowrap">{formatDateBR(c.resolutionDeadline, lang)}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(c.status)}`}>
                          {trEnum(c.status)}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button type="button" onClick={() => openEdit(c)} className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white">
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {isAdmin && (
                              <button type="button" onClick={() => deletePoint(c.id)} className="p-1 text-slate-500 hover:text-red-600">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={modalOpen}
        title={editing ? tr('Editar Ponto Crítico', 'Edit Critical Point') : tr('Registrar Ponto Crítico', 'Add Critical Point')}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {!editing && (
              <div>
                <label className="block text-xs font-medium mb-1">{tr('Projeto *', 'Project *')}</label>
                <select
                  required
                  value={form.projectId}
                  onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Categoria *', 'Category *')}</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as CriticalPointCategory })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {CRITICAL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {trEnum(cat)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{tr('Descrição do Problema *', 'Issue Description *')}</label>
            <textarea
              rows={2}
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Impacto', 'Impact')}</label>
              <textarea
                rows={2}
                value={form.impact}
                onChange={(e) => setForm({ ...form, impact: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Ação de Contenção', 'Containment Action')}</label>
              <textarea
                rows={2}
                value={form.containmentAction}
                onChange={(e) => setForm({ ...form, containmentAction: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Responsável', 'Owner')}</label>
              <input
                type="text"
                value={form.responsibleName}
                onChange={(e) => setForm({ ...form, responsibleName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Identificado em', 'Identified Date')}</label>
              <input
                type="date"
                value={form.identifiedDate}
                onChange={(e) => setForm({ ...form, identifiedDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Prazo Resolução', 'Target Resolution')}</label>
              <input
                type="date"
                value={form.resolutionDeadline}
                onChange={(e) => setForm({ ...form, resolutionDeadline: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as CriticalPointStatus })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {(['Aberto', 'Em mitigação', 'Escalado', 'Resolvido'] as const).map((st) => (
                  <option key={st} value={st}>
                    {trEnum(st)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border text-xs font-semibold">
              {tr('Cancelar', 'Cancel')}
            </button>
            <button type="submit" className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar', 'Save')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/* ============================================================================
 * 3. DECISÕES DA DIRETORIA
 * ==========================================================================*/
export function DecisionsModule({
  snapshot,
  user,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const isAdmin = user.role === 'ADMINISTRATIVO';
  const canEdit = user.role !== 'VISUALIZADOR';
  const activeProjects = snapshot.projects.filter((p) => !p.archived);
  const projMap = new Map(snapshot.projects.map((p) => [p.id, p]));

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BoardDecision | null>(null);
  const [form, setForm] = useState({
    projectId: activeProjects[0]?.id ?? '',
    description: '',
    justification: '',
    nonDecisionImpact: '',
    requesterName: user.name,
    deliberationDeadline: '',
    deciderName: 'Diretoria Executiva',
    decisionTaken: '',
    decisionDate: '',
    status: 'Pendente' as DecisionStatus,
  });

  const openCreate = () => {
    if (activeProjects.length === 0) {
      onNotify('error', tr('Cadastre um projeto antes de solicitar decisões.', 'Create a project before requesting decisions.'));
      return;
    }
    setEditing(null);
    setForm({
      projectId: activeProjects[0]?.id ?? '',
      description: '',
      justification: '',
      nonDecisionImpact: '',
      requesterName: user.name,
      deliberationDeadline: '',
      deciderName: tr('Diretoria Executiva', 'Executive Board'),
      decisionTaken: '',
      decisionDate: '',
      status: 'Pendente',
    });
    setModalOpen(true);
  };

  const openEdit = (d: BoardDecision) => {
    setEditing(d);
    setForm({
      projectId: d.projectId,
      description: d.description,
      justification: d.justification,
      nonDecisionImpact: d.nonDecisionImpact,
      requesterName: d.requesterName || user.name,
      deliberationDeadline: d.deliberationDeadline,
      deciderName: d.deciderName,
      decisionTaken: d.decisionTaken,
      decisionDate: d.decisionDate,
      status: d.status,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await updateDecisionInFirestore(snapshot.organization.id, editing.id, form);
        onNotify('success', tr('Decisão atualizada.', 'Decision updated.'));
      } else {
        await createDecisionInFirestore(snapshot.organization.id, form, user);
        onNotify('success', tr('Solicitação de decisão registrada.', 'Decision request recorded.'));
      }
      await onRefresh();
      setModalOpen(false);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar decisão.', 'Failed to save decision.')));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Decisões da Diretoria', 'Board Decisions')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              'Registro formal de solicitações executivas, sincronização via Reporte Semanal e deliberações.',
              'Formal tracking of executive requests, Weekly Report sync, and board deliberations.',
            )}
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            {tr('Solicitar Decisão', 'Request Decision')}
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">{tr('Projeto', 'Project')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Decisão Necessária & Justificativa', 'Decision Needed & Rationale')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Impacto da Não Decisão', 'Non-Decision Impact')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Solicitante / Prazo', 'Requester / Deadline')}</th>
                <th className="text-left px-4 py-3 font-semibold">{tr('Deliberação', 'Deliberation')}</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                {canEdit && <th className="text-right px-4 py-3 font-semibold">{tr('Ação', 'Action')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {snapshot.decisions.length === 0 ? (
                <tr>
                  <td colSpan={canEdit ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                    {tr('Nenhuma decisão registrada.', 'No decisions registered.')}
                  </td>
                </tr>
              ) : (
                snapshot.decisions.map((d) => {
                  const prj = projMap.get(d.projectId);
                  return (
                    <tr key={d.id}>
                      <td className="px-4 py-3 font-semibold whitespace-nowrap">{prj ? `${prj.code} · ${prj.name}` : '—'}</td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <div className="font-medium">{d.description}</div>
                        {d.justification && <div className="text-[11px] text-slate-500 mt-0.5">{d.justification}</div>}
                      </td>
                      <td className="px-4 py-3 max-w-[220px] text-slate-600 dark:text-slate-300">
                        {d.nonDecisionImpact || '—'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div>{d.requesterName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {tr('Prazo:', 'Due:')} {formatDateBR(d.deliberationDeadline, lang)}
                        </div>
                      </td>
                      <td className="px-4 py-3 max-w-[220px]">
                        {d.decisionTaken ? (
                          <div>
                            <div>{d.decisionTaken}</div>
                            <div className="text-[11px] text-slate-500">
                              {d.deciderName} · {formatDateBR(d.decisionDate, lang)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">{tr('Aguardando deliberação', 'Awaiting deliberation')}</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(d.status)}`}>
                          {trEnum(d.status)}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openEdit(d)}
                            className="text-sky-600 dark:text-sky-400 font-semibold hover:underline"
                          >
                            {isAdmin ? tr('Deliberar / Editar', 'Review / Edit') : tr('Editar', 'Edit')}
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
      </div>

      <Modal
        open={modalOpen}
        title={editing ? tr('Atualizar / Deliberar Decisão', 'Update / Review Decision') : tr('Solicitar Decisão da Diretoria', 'Request Board Decision')}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {!editing && (
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Projeto *', 'Project *')}</label>
              <select
                required
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium mb-1">{tr('Descrição da Decisão Necessária *', 'Decision Description *')}</label>
            <textarea
              rows={2}
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Justificativa', 'Justification')}</label>
              <textarea
                rows={2}
                value={form.justification}
                onChange={(e) => setForm({ ...form, justification: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Impacto da Não Decisão', 'Non-Decision Impact')}</label>
              <textarea
                rows={2}
                value={form.nonDecisionImpact}
                onChange={(e) => setForm({ ...form, nonDecisionImpact: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Solicitante *', 'Requester *')}</label>
              <input
                type="text"
                required
                list="decision-requester-suggestions"
                value={form.requesterName}
                onChange={(e) => setForm({ ...form, requesterName: e.target.value })}
                placeholder={tr('Nome do solicitante', 'Requester name')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
              <datalist id="decision-requester-suggestions">
                {snapshot.users
                  .filter((u) => u.active)
                  .map((u) => (
                    <option key={u.id} value={u.name} />
                  ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Prazo para Deliberação', 'Deliberation Deadline')}</label>
              <input
                type="date"
                value={form.deliberationDeadline}
                onChange={(e) => setForm({ ...form, deliberationDeadline: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            {isAdmin && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">{tr('Status da Deliberação', 'Deliberation Status')}</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as DecisionStatus })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  {DECISION_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {trEnum(st)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {isAdmin && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label className="block text-xs font-medium mb-1">{tr('Decisor', 'Decision Maker')}</label>
                <input
                  type="text"
                  value={form.deciderName}
                  onChange={(e) => setForm({ ...form, deciderName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{tr('Data da Decisão', 'Decision Date')}</label>
                <input
                  type="date"
                  value={form.decisionDate}
                  onChange={(e) => setForm({ ...form, decisionDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">{tr('Decisão Tomada', 'Decision Taken')}</label>
                <textarea
                  rows={2}
                  value={form.decisionTaken}
                  onChange={(e) => setForm({ ...form, decisionTaken: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border text-xs font-semibold">
              {tr('Cancelar', 'Cancel')}
            </button>
            <button type="submit" className="px-5 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold">
              {tr('Salvar Decisão', 'Save Decision')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
