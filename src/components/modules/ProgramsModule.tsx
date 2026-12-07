import React, { useState } from 'react';
import { Plus, Edit3, Trash2 } from 'lucide-react';
import { convertToBaseCurrency, formatCurrency, formatDateBR, getStatusBadgeClass } from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import {
  createProgramInFirestore,
  deleteProgramInFirestore,
  formatReadableFirebaseError,
  updateProgramInFirestore,
} from '../../lib/ppmService';
import type { PortfolioSnapshot, Program, ProgramStatus, UserAccount } from '../../types/ppm';
import { CURRENCIES, PROGRAM_STATUSES } from '../../types/ppm';
import { Modal } from '../ui/ToastAndModal';

export function ProgramsModule({
  snapshot,
  user,
  onOpenProject,
  onRefresh,
  onNotify,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  onOpenProject: (projectId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const isAdmin = user.role === 'ADMINISTRATIVO';
  const activeUnits = snapshot.units.filter((u) => u.status === 'Ativa');
  const unitMap = new Map(snapshot.units.map((u) => [u.id, u]));
  const finMap = new Map(snapshot.financials.map((f) => [f.projectId, f]));

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Program | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    code: '',
    name: '',
    description: '',
    unitId: activeUnits[0]?.id ?? '',
    sponsor: '',
    managerName: '',
    startDate: '',
    expectedEndDate: '',
    status: 'Em andamento' as ProgramStatus,
    approvedBudget: '0',
    currency: snapshot.organization.baseCurrency,
  });

  const openCreate = () => {
    if (activeUnits.length === 0) {
      onNotify(
        'error',
        tr(
          'Cadastre e ative ao menos uma unidade antes de cadastrar programas.',
          'Register and activate at least one unit before creating programs.',
        ),
      );
      return;
    }
    setEditing(null);
    setForm({
      code: '',
      name: '',
      description: '',
      unitId: activeUnits[0]?.id ?? '',
      sponsor: '',
      managerName: user.name,
      startDate: new Date().toISOString().slice(0, 10),
      expectedEndDate: '',
      status: 'Em andamento',
      approvedBudget: '0',
      currency: snapshot.organization.baseCurrency,
    });
    setModalOpen(true);
  };

  const openEdit = (p: Program) => {
    setEditing(p);
    setForm({
      code: p.code,
      name: p.name,
      description: p.description,
      unitId: p.unitId,
      sponsor: p.sponsor,
      managerName: p.managerName,
      startDate: p.startDate,
      expectedEndDate: p.expectedEndDate,
      status: p.status,
      approvedBudget: String(p.approvedBudget),
      currency: p.currency,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { ...form, approvedBudget: Number(form.approvedBudget) || 0 };
      if (editing) {
        await updateProgramInFirestore(
          snapshot.organization.id,
          editing.id,
          payload,
          snapshot.programs,
          user,
        );
        onNotify('success', tr('Programa atualizado.', 'Program updated.'));
      } else {
        await createProgramInFirestore(snapshot.organization.id, payload, snapshot.programs, user);
        onNotify('success', tr('Programa cadastrado.', 'Program created.'));
      }
      await onRefresh();
      setModalOpen(false);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar programa.', 'Failed to save program.')));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: Program) => {
    try {
      await deleteProgramInFirestore(snapshot.organization.id, p, snapshot.projects, user);
      await onRefresh();
      onNotify(
        'success',
        tr(
          'Programa removido; projetos vinculados mantidos como independentes.',
          'Program deleted; linked projects remain as standalone projects.',
        ),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao remover programa.', 'Failed to delete program.')));
    }
  };

  const baseCurrency = snapshot.organization.baseCurrency;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
            {tr('Programas Corporativos', 'Corporate Programs')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tr(
              'Agrupamento estratégico opcional com indicadores consolidados dos projetos vinculados.',
              'Optional strategic grouping with rolled-up indicators across linked projects.',
            )}
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            {tr('Novo Programa', 'New Program')}
          </button>
        )}
      </div>

      {snapshot.programs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
          {tr(
            'Nenhum programa cadastrado. Os projetos podem operar de forma independente ou serem vinculados a programas aqui.',
            'No programs registered. Projects may run independently or be grouped into programs here.',
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {snapshot.programs.map((prg) => {
            const linked = snapshot.projects.filter((x) => x.programId === prg.id && !x.archived);
            const avgPhys =
              linked.length > 0
                ? Math.round(linked.reduce((acc, x) => acc + x.physicalProgress, 0) / linked.length)
                : 0;
            const totalForecastBase = linked.reduce((acc, x) => {
              const f = finMap.get(x.id);
              return (
                acc +
                convertToBaseCurrency(
                  f?.forecast ?? x.approvedBudget,
                  f?.currency ?? x.currency,
                  baseCurrency,
                  snapshot.exchangeRates,
                )
              );
            }, 0);
            const critCount = linked.filter((x) => x.status === 'Crítico' || x.status === 'Atrasado').length;

            return (
              <div
                key={prg.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-slate-500">
                      {prg.code} · {unitMap.get(prg.unitId)?.name ?? '—'}
                    </div>
                    <h2 className="font-display text-lg font-bold text-[#0F2942] dark:text-white mt-0.5">
                      {prg.name}
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(prg.status)}`}>
                      {trEnum(prg.status)}
                    </span>
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEdit(prg)}
                          className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(prg)}
                          className="p-1 text-slate-500 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {prg.description && <p className="text-xs text-slate-600 dark:text-slate-400">{prg.description}</p>}

                <div className="grid grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-slate-500">{tr('Projetos', 'Projects')}</div>
                    <div className="font-bold tabular-figures mt-0.5">{linked.length}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">{tr('Avanço Médio', 'Avg. Progress')}</div>
                    <div className="font-bold tabular-figures mt-0.5">{avgPhys}%</div>
                  </div>
                  <div>
                    <div className="text-slate-500">{tr('Críticos', 'Critical')}</div>
                    <div className={`font-bold tabular-figures mt-0.5 ${critCount > 0 ? 'text-red-600' : ''}`}>
                      {critCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Forecast ({baseCurrency})</div>
                    <div className="font-bold tabular-figures mt-0.5">{formatCurrency(totalForecastBase, baseCurrency, lang)}</div>
                  </div>
                </div>

                <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                  <span>{tr('Gerente:', 'Manager:')} {prg.managerName || '—'}</span>
                  <span>Sponsor: {prg.sponsor || '—'}</span>
                  <span>{tr('Término previsto:', 'Target end:')} {formatDateBR(prg.expectedEndDate, lang)}</span>
                </div>

                {linked.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {tr('Projetos Associados', 'Linked Projects')}
                    </div>
                    {linked.map((prj) => (
                      <div key={prj.id} className="flex items-center justify-between text-xs">
                        <button
                          type="button"
                          onClick={() => onOpenProject(prj.id)}
                          className="text-sky-600 dark:text-sky-400 hover:underline font-medium"
                        >
                          {prj.code} · {prj.name}
                        </button>
                        <span className="tabular-figures text-slate-500">
                          {prj.physicalProgress}% · {trEnum(prj.status)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        title={editing ? tr(`Editar Programa ${editing.code}`, `Edit Program ${editing.code}`) : tr('Cadastrar Programa', 'Create Program')}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Código Único *', 'Unique Code *')}</label>
              <input
                type="text"
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">{tr('Nome do Programa *', 'Program Name *')}</label>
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
              <label className="block text-xs font-medium mb-1">{tr('Unidade Responsável *', 'Business Unit *')}</label>
              <select
                required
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
              <label className="block text-xs font-medium mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ProgramStatus })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {PROGRAM_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {trEnum(st)}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Sponsor</label>
              <input
                type="text"
                value={form.sponsor}
                onChange={(e) => setForm({ ...form, sponsor: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Gerente do Programa', 'Program Manager')}</label>
              <input
                type="text"
                value={form.managerName}
                onChange={(e) => setForm({ ...form, managerName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Início', 'Start Date')}</label>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Conclusão Prevista', 'Expected End')}</label>
              <input
                type="date"
                value={form.expectedEndDate}
                onChange={(e) => setForm({ ...form, expectedEndDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Orçamento Aprovado', 'Approved Budget')}</label>
              <input
                type="number"
                min="0"
                value={form.approvedBudget}
                onChange={(e) => setForm({ ...form, approvedBudget: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Moeda', 'Currency')}</label>
              <select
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
              {saving ? tr('Salvando...', 'Saving...') : tr('Salvar Programa', 'Save Program')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
