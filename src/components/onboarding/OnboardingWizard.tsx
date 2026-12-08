import React, { useState } from 'react';
import { Check, ChevronRight, Building2, Network, Users, Shield, FolderKanban } from 'lucide-react';
import { DEFAULT_TIMEZONE, getCurrentIsoWeekKey } from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import {
  createOrgUserInFirestore,
  createProgramInFirestore,
  createProjectInFirestore,
  createUnitInFirestore,
  formatReadableFirebaseError,
  updateOrganizationSettings,
} from '../../lib/ppmService';
import type { AppEnvironment, PortfolioSnapshot, UserAccount, UserRole } from '../../types/ppm';
import { CURRENCIES, ORGANIZATION_TIMEZONES } from '../../types/ppm';
import { DecimalInput } from '../ui/DecimalInput';

export function OnboardingWizard({
  snapshot,
  user,
  env,
  onRefresh,
  onNotify,
  onComplete,
}: {
  snapshot: PortfolioSnapshot;
  user: UserAccount;
  env: AppEnvironment;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onComplete: () => void;
}) {
  const { tr, trEnum } = useLanguage();
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);

  // Step 1: Empresa
  const [orgName, setOrgName] = useState(snapshot.organization.name);
  const [taxId, setTaxId] = useState(snapshot.organization.taxId);
  const [segment, setSegment] = useState(snapshot.organization.segment);
  const [baseCurrency, setBaseCurrency] = useState(snapshot.organization.baseCurrency);
  const [timezone, setTimezone] = useState(snapshot.organization.timezone || DEFAULT_TIMEZONE);
  const [currentPeriod, setCurrentPeriod] = useState(
    snapshot.organization.currentPeriod || getCurrentIsoWeekKey(snapshot.organization.timezone || DEFAULT_TIMEZONE),
  );

  // Step 2: Nova Unidade
  const [unitCode, setUnitCode] = useState('');
  const [unitName, setUnitName] = useState('');
  const [unitResp, setUnitResp] = useState('');

  // Step 3: Novo Usuário
  const [usrName, setUsrName] = useState('');
  const [usrEmail, setUsrEmail] = useState('');
  const [usrPass, setUsrPass] = useState('');
  const [usrRole, setUsrRole] = useState<UserRole>('USUÁRIO');
  const [usrUnits, setUsrUnits] = useState<string[]>([]);

  // Step 5: Programa (Opcional) & Projeto
  const [progCode, setProgCode] = useState('');
  const [progName, setProgName] = useState('');
  const [progUnitId, setProgUnitId] = useState(snapshot.units[0]?.id ?? '');

  const [prjCode, setPrjCode] = useState('');
  const [prjName, setPrjName] = useState('');
  const [prjUnitId, setPrjUnitId] = useState(snapshot.units[0]?.id ?? '');
  const [prjProgramId, setPrjProgramId] = useState('');
  const [prjBudget, setPrjBudget] = useState<number>(0);

  const saveCompany = async () => {
    setSaving(true);
    try {
      await updateOrganizationSettings(
        snapshot.organization.id,
        {
          name: orgName,
          taxId,
          segment,
          baseCurrency,
          timezone,
          currentPeriod,
        },
        user,
      );
      await onRefresh();
      onNotify('success', tr('Dados da empresa salvos.', 'Company profile saved.'));
      setStep(2);
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao salvar empresa.', 'Failed to save company.')));
    } finally {
      setSaving(false);
    }
  };

  const addUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const created = await createUnitInFirestore(
        snapshot.organization.id,
        {
          code: unitCode,
          name: unitName,
          responsibleName: unitResp,
          status: 'Ativa',
        },
        snapshot.units,
        user,
      );
      setUnitCode('');
      setUnitName('');
      setUnitResp('');
      if (!prjUnitId) setPrjUnitId(created.id);
      if (!progUnitId) setProgUnitId(created.id);
      await onRefresh();
      onNotify('success', tr('Unidade cadastrada com sucesso.', 'Business unit created.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao cadastrar unidade.', 'Failed to create unit.')));
    } finally {
      setSaving(false);
    }
  };

  const addUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await createOrgUserInFirestore(
        snapshot.organization,
        env,
        {
          name: usrName,
          email: usrEmail,
          password: usrPass,
          role: usrRole,
          unitIds: usrUnits,
          canExport: true,
        },
        user,
      );
      setUsrName('');
      setUsrEmail('');
      setUsrPass('');
      setUsrUnits([]);
      await onRefresh();
      onNotify(
        res.warning ? 'info' : 'success',
        res.warning || tr('Usuário cadastrado com perfil atribuído.', 'User created with assigned role.'),
      );
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao cadastrar usuário.', 'Failed to create user.')));
    } finally {
      setSaving(false);
    }
  };

  const addProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const created = await createProgramInFirestore(
        snapshot.organization.id,
        {
          code: progCode,
          name: progName,
          unitId: progUnitId || snapshot.units[0]?.id,
          status: 'Em andamento',
          currency: baseCurrency,
        },
        snapshot.programs,
        user,
      );
      setProgCode('');
      setProgName('');
      setPrjProgramId(created.id);
      await onRefresh();
      onNotify('success', tr('Programa criado.', 'Program created.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao criar programa.', 'Failed to create program.')));
    } finally {
      setSaving(false);
    }
  };

  const addProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await createProjectInFirestore(
        snapshot.organization.id,
        {
          code: prjCode,
          name: prjName,
          unitId: prjUnitId || snapshot.units[0]?.id,
          programId: prjProgramId || null,
          approvedBudget: prjBudget,
          currency: baseCurrency,
          status: 'No prazo',
        },
        snapshot.projects,
        user,
      );
      setPrjCode('');
      setPrjName('');
      setPrjBudget(0);
      await onRefresh();
      onNotify('success', tr('Projeto cadastrado no portfólio.', 'Project added to portfolio.'));
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao cadastrar projeto.', 'Failed to create project.')));
    } finally {
      setSaving(false);
    }
  };

  const finishWizard = async () => {
    setSaving(true);
    try {
      await updateOrganizationSettings(snapshot.organization.id, { onboardingCompleted: true }, user);
      await onRefresh();
      onComplete();
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err, tr('Erro ao concluir assistente.', 'Failed to complete setup.')));
    } finally {
      setSaving(false);
    }
  };

  const steps = [
    { id: 1, title: tr('Dados da Empresa', 'Company Info'), icon: Building2 },
    { id: 2, title: tr('Unidades', 'Business Units'), icon: Network },
    { id: 3, title: tr('Usuários', 'Users'), icon: Users },
    { id: 4, title: tr('Perfis de Acesso', 'Access Roles'), icon: Shield },
    { id: 5, title: tr('Programas e Projetos', 'Programs & Projects'), icon: FolderKanban },
  ];

  return (
    <div className="max-w-5xl mx-auto py-6 px-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
          <div>
            <p className="text-xs font-semibold text-sky-600 dark:text-sky-400">
              {tr('ASSISTENTE DE CONFIGURAÇÃO INICIAL', 'INITIAL SETUP WIZARD')}
            </p>
            <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1">
              {tr(`Parametrização Organizacional — ${snapshot.organization.name}`, `Organization Setup — ${snapshot.organization.name}`)}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {tr(
                'Configure a estrutura própria da sua empresa antes de iniciar o acompanhamento executivo.',
                'Configure your company structure before starting executive portfolio tracking.',
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={finishWizard}
            disabled={saving}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {tr('Concluir e ir ao Dashboard', 'Finish & Go to Dashboard')}
          </button>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 my-6">
          {steps.map((s) => {
            const Icon = s.icon;
            const active = step === s.id;
            const done = step > s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id)}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-left transition-colors ${
                  active
                    ? 'bg-[#0F2942] border-[#0F2942] text-white dark:bg-sky-600 dark:border-sky-600'
                    : done
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {done ? <Check className="w-4 h-4 shrink-0" /> : <Icon className="w-4 h-4 shrink-0" />}
                <span className="text-xs font-medium truncate">
                  {s.id}. {s.title}
                </span>
              </button>
            );
          })}
        </div>

        {/* Step 1 */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Nome da Empresa', 'Company Name')}
                </label>
                <input
                  type="text"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('CNPJ / Identificação Fiscal', 'Tax ID')}
                </label>
                <input
                  type="text"
                  value={taxId}
                  onChange={(e) => setTaxId(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Segmento de Atuação', 'Industry Segment')}
                </label>
                <input
                  type="text"
                  value={segment}
                  onChange={(e) => setSegment(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Moeda Base', 'Base Currency')}
                  </label>
                  <select
                    value={baseCurrency}
                    onChange={(e) => setBaseCurrency(e.target.value)}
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Fuso Horário', 'Timezone')}
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => {
                      const nextTz = e.target.value;
                      setTimezone(nextTz);
                      setCurrentPeriod(getCurrentIsoWeekKey(nextTz));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    {ORGANIZATION_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Semana ISO Atual (Automática)', 'Current ISO Week (Auto)')}
                </label>
                <input
                  type="text"
                  value={currentPeriod}
                  onChange={(e) => setCurrentPeriod(e.target.value)}
                  placeholder={getCurrentIsoWeekKey(timezone)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end pt-4">
              <button
                type="button"
                disabled={saving}
                onClick={saveCompany}
                className="px-5 py-2.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                {tr('Salvar e Avançar', 'Save & Continue')}
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Unidades */}
        {step === 2 && (
          <div className="space-y-6">
            <form onSubmit={addUnit} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Código Único *', 'Unique Code *')}
                </label>
                <input
                  type="text"
                  required
                  value={unitCode}
                  onChange={(e) => setUnitCode(e.target.value.toUpperCase())}
                  placeholder="Ex: UN-01"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Nome da Unidade *', 'Unit Name *')}
                </label>
                <input
                  type="text"
                  required
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  placeholder={tr('Ex: Operações Industriais', 'Ex: Industrial Operations')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Responsável', 'Unit Lead')}
                </label>
                <input
                  type="text"
                  value={unitResp}
                  onChange={(e) => setUnitResp(e.target.value)}
                  placeholder={tr('Nome do gestor', 'Manager name')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold"
              >
                {tr('Adicionar Unidade', 'Add Unit')}
              </button>
            </form>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
                  <tr>
                    <th className="text-left px-4 py-2.5">{tr('Código', 'Code')}</th>
                    <th className="text-left px-4 py-2.5">{tr('Unidade', 'Unit')}</th>
                    <th className="text-left px-4 py-2.5">{tr('Responsável', 'Lead')}</th>
                    <th className="text-left px-4 py-2.5">{tr('Situação', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {snapshot.units.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-xs text-slate-500">
                        {tr(
                          'Nenhuma unidade cadastrada ainda. A opção consolidada ALL será habilitada automaticamente assim que houver unidades.',
                          'No units registered yet. The consolidated ALL option is automatically enabled as soon as units exist.',
                        )}
                      </td>
                    </tr>
                  ) : (
                    snapshot.units.map((u) => (
                      <tr key={u.id}>
                        <td className="px-4 py-2.5 font-mono text-xs font-semibold">{u.code}</td>
                        <td className="px-4 py-2.5">{u.name}</td>
                        <td className="px-4 py-2.5 text-slate-500">{u.responsibleName || '—'}</td>
                        <td className="px-4 py-2.5 text-emerald-600 text-xs font-medium">{trEnum(u.status)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {tr('Voltar', 'Back')}
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="px-5 py-2.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                {tr('Avançar para Usuários', 'Next: Users')}
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Usuários */}
        {step === 3 && (
          <div className="space-y-6">
            <form onSubmit={addUser} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Nome *', 'Name *')}
                </label>
                <input
                  type="text"
                  required
                  value={usrName}
                  onChange={(e) => setUsrName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('E-mail *', 'Email *')}
                </label>
                <input
                  type="email"
                  required
                  value={usrEmail}
                  onChange={(e) => setUsrEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Senha *', 'Password *')}
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={usrPass}
                  onChange={(e) => setUsrPass(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Perfil *', 'Role *')}
                </label>
                <select
                  value={usrRole}
                  onChange={(e) => setUsrRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="ADMINISTRATIVO">{trEnum('ADMINISTRATIVO')}</option>
                  <option value="USUÁRIO">{trEnum('USUÁRIO')}</option>
                  <option value="VISUALIZADOR">{trEnum('VISUALIZADOR')}</option>
                </select>
              </div>
              {snapshot.units.length > 0 && (
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Unidades Autorizadas (opcional para ADMINISTRATIVO)', 'Authorized Units (optional for Administrator)')}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {snapshot.units.map((u) => {
                      const checked = usrUnits.includes(u.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() =>
                            setUsrUnits((prev) =>
                              checked ? prev.filter((x) => x !== u.id) : [...prev, u.id],
                            )
                          }
                          className={`px-2.5 py-1 rounded text-xs border ${
                            checked
                              ? 'bg-sky-600 border-sky-600 text-white'
                              : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {u.code} · {u.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold"
              >
                {tr('Adicionar Usuário', 'Add User')}
              </button>
            </form>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
                  <tr>
                    <th className="text-left px-4 py-2.5">{tr('Nome', 'Name')}</th>
                    <th className="text-left px-4 py-2.5">{tr('E-mail', 'Email')}</th>
                    <th className="text-left px-4 py-2.5">{tr('Perfil', 'Role')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {snapshot.users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-2.5 font-medium">{u.name}</td>
                      <td className="px-4 py-2.5 text-slate-500">{u.email}</td>
                      <td className="px-4 py-2.5 text-xs font-semibold">{trEnum(u.role)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {tr('Voltar', 'Back')}
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                className="px-5 py-2.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                {tr('Revisar Perfis de Acesso', 'Review Access Roles')}
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Matriz de Perfis */}
        {step === 4 && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                <h4 className="font-semibold text-sm text-[#0F2942] dark:text-sky-400">
                  {tr('ADMINISTRATIVO (PMO)', 'ADMINISTRATOR (PMO)')}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                  {tr(
                    'Acesso integral à organização: cadastra unidades, usuários, permissões, programas, projetos, indicadores financeiros, decisões e auditoria.',
                    'Full organization access: configures units, users, permissions, programs, projects, financials, decisions, and audit trails.',
                  )}
                </p>
              </div>
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                <h4 className="font-semibold text-sm text-emerald-700 dark:text-emerald-400">
                  {tr('USUÁRIO (Gerente)', 'USER (Project Manager)')}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                  {tr(
                    'Atualiza projetos autorizados, envia reporte semanal, registra fatos, pontos críticos, riscos, ações e solicita decisões da Diretoria.',
                    'Updates authorized projects, submits weekly reports, logs facts, critical points, risks, actions, and requests board decisions.',
                  )}
                </p>
              </div>
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                <h4 className="font-semibold text-sm text-amber-700 dark:text-amber-400">
                  {tr('VISUALIZADOR (Diretoria)', 'VIEWER (Executive Board)')}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                  {tr(
                    'Consulta dashboards executivos, projetos, indicadores, ações e decisões com filtros dinâmicos e exportação em PDF/Excel quando habilitada.',
                    'Views executive dashboards, projects, KPIs, actions, and decisions with dynamic filters and PDF/Excel exports when enabled.',
                  )}
                </p>
              </div>
            </div>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {tr('Voltar', 'Back')}
              </button>
              <button
                type="button"
                onClick={() => setStep(5)}
                className="px-5 py-2.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                {tr('Avançar para Programas e Projetos', 'Next: Programs & Projects')}
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 5: Programas (Opcional) & Projetos */}
        {step === 5 && (
          <div className="space-y-6">
            {snapshot.units.length === 0 ? (
              <div className="p-4 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/50 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                {tr(
                  'Cadastre ao menos uma unidade ativa na etapa 2 antes de criar programas ou projetos.',
                  'Register at least one active unit in step 2 before creating programs or projects.',
                )}
              </div>
            ) : (
              <>
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                    {tr('Cadastro de Programa (Opcional)', 'Create Program (Optional)')}
                  </h4>
                  <p className="text-xs text-slate-500 mb-3">
                    {tr(
                      'Você pode utilizar o sistema sem cadastrar programas; projetos podem ser independentes.',
                      'Programs are optional; projects can run independently without a parent program.',
                    )}
                  </p>
                  <form onSubmit={addProgram} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                    <input
                      type="text"
                      required
                      value={progCode}
                      onChange={(e) => setProgCode(e.target.value.toUpperCase())}
                      placeholder={tr('Código (Ex: PRG-01)', 'Code (Ex: PRG-01)')}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={progName}
                      onChange={(e) => setProgName(e.target.value)}
                      placeholder={tr('Nome do Programa', 'Program Name')}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                    <select
                      value={progUnitId || snapshot.units[0]?.id}
                      onChange={(e) => setProgUnitId(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    >
                      {snapshot.units
                        .filter((u) => u.status === 'Ativa')
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.code} - {u.name}
                          </option>
                        ))}
                    </select>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {tr('Criar Programa', 'Create Program')}
                    </button>
                  </form>
                </div>

                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
                    {tr('Cadastrar Primeiro Projeto', 'Create First Project')}
                  </h4>
                  <form onSubmit={addProject} className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
                    <input
                      type="text"
                      required
                      value={prjCode}
                      onChange={(e) => setPrjCode(e.target.value.toUpperCase())}
                      placeholder={tr('Código (PRJ-01)', 'Code (PRJ-01)')}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={prjName}
                      onChange={(e) => setPrjName(e.target.value)}
                      placeholder={tr('Nome do Projeto', 'Project Name')}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                    <select
                      value={prjUnitId || snapshot.units[0]?.id}
                      onChange={(e) => setPrjUnitId(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    >
                      {snapshot.units
                        .filter((u) => u.status === 'Ativa')
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.code} - {u.name}
                          </option>
                        ))}
                    </select>
                    <DecimalInput
                      value={prjBudget}
                      onChange={setPrjBudget}
                      placeholder={tr(`Orçamento (${baseCurrency}) ex: 1.150.585,40`, `Budget (${baseCurrency})`)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold"
                    >
                      {tr('Cadastrar Projeto', 'Create Project')}
                    </button>
                  </form>
                </div>
              </>
            )}

            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(4)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {tr('Voltar', 'Back')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={finishWizard}
                className="px-6 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
              >
                {tr('Finalizar Configuração Inicial', 'Complete Initial Setup')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
