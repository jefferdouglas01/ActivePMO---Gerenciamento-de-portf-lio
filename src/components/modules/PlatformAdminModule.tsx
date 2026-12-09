import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  Building2,
  UserCheck,
  Bell,
  Settings,
  History,
  CheckCircle2,
  XCircle,
  PauseCircle,
  PlayCircle,
  Users,
  RefreshCw,
  Eye,
  Unlock,
} from 'lucide-react';
import { formatDateTimeBR, getStatusBadgeClass } from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import {
  approvePendingOrgAndDesignateFirstUserInFirestore,
  formatReadableFirebaseError,
  loadPlatformConsoleSnapshot,
  markPlatformNotificationReadInFirestore,
  rejectPendingOrgInFirestore,
  reviewAccessRequestInFirestore,
  setOrganizationStatusInFirestore,
  subscribePlatformLiveUpdates,
  updateOrgUserInFirestore,
  updatePlatformSettingsInFirestore,
} from '../../lib/ppmService';
import type {
  AccessRequest,
  OrgApprovalRequest,
  Organization,
  PlatformConsoleSnapshot,
  UserAccount,
  UserRole,
} from '../../types/ppm';
import { ORGANIZATION_TIMEZONES } from '../../types/ppm';
import { Modal } from '../ui/ToastAndModal';

export type PlatformTab = 'pending' | 'organizations' | 'requests' | 'notifications' | 'settings' | 'audit';

export function PlatformAdminModule({
  actor,
  initialTab,
  focusTabNonce,
  onRefreshSession,
  onNotify,
  onPendingCountChange,
}: {
  actor: { uid: string; name: string; email: string };
  initialTab?: PlatformTab;
  focusTabNonce?: number;
  onRefreshSession?: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onPendingCountChange?: (count: number) => void;
}) {
  const { lang, tr, trEnum } = useLanguage();
  const [tab, setTab] = useState<PlatformTab>(initialTab || 'pending');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PlatformConsoleSnapshot | null>(null);
  const [search, setSearch] = useState('');
  const [orgStatusFilter, setOrgStatusFilter] = useState<'ALL' | 'ACTIVE' | 'PENDING' | 'SUSPENDED' | 'REJECTED'>('ALL');
  const [reqFilter, setReqFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [reqSearch, setReqSearch] = useState('');
  const [inspectingAccReq, setInspectingAccReq] = useState<AccessRequest | null>(null);

  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab, focusTabNonce]);

  // Approve Org Modal
  const [approvingOrgReq, setApprovingOrgReq] = useState<OrgApprovalRequest | null>(null);
  const [designatedRole, setDesignatedRole] = useState<UserRole | ''>('');
  const [approveJustification, setApproveJustification] = useState('');
  const [submittingOrgDecision, setSubmittingOrgDecision] = useState(false);

  // Reject Org Modal
  const [rejectingOrgReq, setRejectingOrgReq] = useState<OrgApprovalRequest | null>(null);
  const [rejectJustification, setRejectJustification] = useState('');

  // Org Suspend/Reactivate Modal
  const [statusTargetOrg, setStatusTargetOrg] = useState<Organization | null>(null);
  const [statusActionReason, setStatusActionReason] = useState('');
  const [submittingOrgStatus, setSubmittingOrgStatus] = useState(false);

  // Inspect Members Modal (including emergency admin override)
  const [inspectingOrg, setInspectingOrg] = useState<Organization | null>(null);
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);

  // Access Request Review Modal
  const [reviewingReq, setReviewingReq] = useState<AccessRequest | null>(null);
  const [reqDecision, setReqDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [reqRole, setReqRole] = useState<UserRole | ''>('');
  const [reqCanExport, setReqCanExport] = useState(true);
  const [reqJustification, setReqJustification] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);

  // Global settings draft
  const [settingsDraft, setSettingsDraft] = useState({
    platformName: 'ActivePMO',
    supportEmail: '',
    defaultTimezone: 'America/Sao_Paulo',
    allowPublicOrgRegistration: true,
    allowPublicAccessRequests: true,
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const loadConsole = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await loadPlatformConsoleSnapshot();
      setData(snap);
      setSettingsDraft({
        platformName: snap.settings.platformName || 'ActivePMO',
        supportEmail: snap.settings.supportEmail || '',
        defaultTimezone: snap.settings.defaultTimezone || 'America/Sao_Paulo',
        allowPublicOrgRegistration: snap.settings.allowPublicOrgRegistration,
        allowPublicAccessRequests: snap.settings.allowPublicAccessRequests,
      });
      const pendingOrgs = snap.orgRequests.filter((r) => r.status === 'PENDING').length;
      const pendingAccs = snap.accessRequests.filter((r) => r.status === 'PENDING').length;
      if (onPendingCountChange) {
        onPendingCountChange(pendingOrgs + pendingAccs);
      }
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao carregar console da plataforma.', 'Error loading platform console.')),
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify, onPendingCountChange, tr]);

  useEffect(() => {
    void loadConsole();
  }, [loadConsole]);

  useEffect(() => {
    const unsub = subscribePlatformLiveUpdates(
      (update) => {
        setData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            ...(update.orgRequests ? { orgRequests: update.orgRequests } : {}),
            ...(update.accessRequests ? { accessRequests: update.accessRequests } : {}),
            ...(update.notifications ? { notifications: update.notifications } : {}),
          };
        });
      },
      (err) => {
        console.error('[ActivePMO Platform Live Listener Error]', err);
      },
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!data || !onPendingCountChange) return;
    const pendingOrgs = data.orgRequests.filter((r) => r.status === 'PENDING').length;
    const pendingAccs = data.accessRequests.filter((r) => r.status === 'PENDING').length;
    onPendingCountChange(pendingOrgs + pendingAccs);
  }, [data, onPendingCountChange]);

  const kpis = useMemo(() => {
    if (!data) {
      return {
        totalOrgs: 0,
        activeOrgs: 0,
        pendingOrgs: 0,
        suspendedOrgs: 0,
        pendingAccessReqs: 0,
        activeUsers: 0,
      };
    }
    const totalOrgs = data.organizations.length;
    const activeOrgs = data.organizations.filter((o) => (o.status || 'ACTIVE') === 'ACTIVE').length;
    const pendingOrgs = data.orgRequests.filter((r) => r.status === 'PENDING').length;
    const suspendedOrgs = data.organizations.filter((o) => o.status === 'SUSPENDED').length;
    const pendingAccessReqs = data.accessRequests.filter((r) => r.status === 'PENDING').length;
    const activeUsers = Object.values(data.membersByOrg)
      .flat()
      .filter((m) => m.active && (m.status || 'ACTIVE') === 'ACTIVE').length;
    return { totalOrgs, activeOrgs, pendingOrgs, suspendedOrgs, pendingAccessReqs, activeUsers };
  }, [data]);

  const unreadNotifs = useMemo(
    () => (data?.notifications ?? []).filter((n) => !n.read).length,
    [data],
  );

  const handleApproveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvingOrgReq) return;
    if (!designatedRole) {
      onNotify(
        'error',
        tr('Selecione o perfil inicial a ser atribuído antes de aprovar.', 'Select an initial role before approving.'),
      );
      return;
    }
    setSubmittingOrgDecision(true);
    try {
      await approvePendingOrgAndDesignateFirstUserInFirestore({
        orgRequest: approvingOrgReq,
        designatedRole,
        justification: approveJustification,
        actor: { uid: actor.uid, name: actor.name },
      });
      onNotify(
        'success',
        tr(
          `Organização ${approvingOrgReq.orgName} ativada e usuário ${approvingOrgReq.requesterEmail} designado como ${designatedRole}.`,
          `Organization ${approvingOrgReq.orgName} activated with ${approvingOrgReq.requesterEmail} assigned as ${designatedRole}.`,
        ),
      );
      setApprovingOrgReq(null);
      setDesignatedRole('');
      setApproveJustification('');
      await loadConsole();
      if (onRefreshSession) await onRefreshSession();
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao aprovar organização.', 'Error approving organization.')),
      );
    } finally {
      setSubmittingOrgDecision(false);
    }
  };

  const handleRejectOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingOrgReq) return;
    if (!rejectJustification.trim()) {
      onNotify('error', tr('Informe a justificativa da rejeição.', 'Enter rejection justification.'));
      return;
    }
    setSubmittingOrgDecision(true);
    try {
      await rejectPendingOrgInFirestore({
        orgRequest: rejectingOrgReq,
        justification: rejectJustification,
        actor: { uid: actor.uid, name: actor.name },
      });
      onNotify(
        'info',
        tr(`Solicitação de ${rejectingOrgReq.orgName} rejeitada.`, `Request for ${rejectingOrgReq.orgName} rejected.`),
      );
      setRejectingOrgReq(null);
      setRejectJustification('');
      await loadConsole();
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao rejeitar organização.', 'Error rejecting organization.')),
      );
    } finally {
      setSubmittingOrgDecision(false);
    }
  };

  const handleToggleOrgStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusTargetOrg) return;
    const isSuspended = statusTargetOrg.status === 'SUSPENDED';
    const nextStatus = isSuspended ? 'ACTIVE' : 'SUSPENDED';
    setSubmittingOrgStatus(true);
    try {
      await setOrganizationStatusInFirestore({
        org: statusTargetOrg,
        nextStatus,
        reason: statusActionReason,
        actor: { uid: actor.uid, name: actor.name },
      });
      onNotify(
        'success',
        nextStatus === 'SUSPENDED'
          ? tr(`Organização ${statusTargetOrg.name} suspensa.`, `Organization ${statusTargetOrg.name} suspended.`)
          : tr(`Organização ${statusTargetOrg.name} reativada.`, `Organization ${statusTargetOrg.name} reactivated.`),
      );
      setStatusTargetOrg(null);
      setStatusActionReason('');
      await loadConsole();
      if (onRefreshSession) await onRefreshSession();
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao alterar status da organização.', 'Error updating organization status.')),
      );
    } finally {
      setSubmittingOrgStatus(false);
    }
  };

  const handlePlatformMemberOverride = async (
    org: Organization,
    member: UserAccount,
    nextRole: UserRole,
    nextActive: boolean,
  ) => {
    setUpdatingMemberId(member.id);
    try {
      await updateOrgUserInFirestore(
        org.id,
        member,
        {
          name: member.name,
          role: nextRole,
          active: nextActive,
          canExport: member.canExport,
          unitIds: member.unitIds,
          projectIds: member.projectIds,
          suspensionReason: nextActive ? undefined : 'Suspenso via Console da Plataforma.',
          isPlatformAdminOverride: true,
        },
        {
          id: actor.uid,
          organizationId: org.id,
          name: actor.name,
          email: actor.email,
          role: 'ADMINISTRATIVO',
          active: true,
          canExport: true,
          unitIds: [],
          projectIds: [],
          lastAccess: null,
          createdAt: '',
        },
      );
      onNotify(
        'success',
        tr(
          `Membro ${member.name} atualizado (${nextRole} · ${nextActive ? 'Ativo' : 'Suspenso'}).`,
          `Member ${member.name} updated (${nextRole} · ${nextActive ? 'Active' : 'Suspended'}).`,
        ),
      );
      await loadConsole();
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao atualizar membro.', 'Error updating member.')),
      );
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const handleReviewAccessReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingReq) return;
    if (reviewingReq.requesterUid === actor.uid) {
      onNotify('error', tr('Autoaprovação não é permitida. Outro administrador deve analisar esta solicitação.', 'Self-approval is not allowed. Another administrator must review this request.'));
      return;
    }
    if (reqDecision === 'APPROVED' && !reqRole) {
      onNotify('error', tr('Selecione explicitamente o perfil antes de aprovar.', 'Select a role before approving.'));
      return;
    }
    if (reqDecision === 'REJECTED' && !reqJustification.trim()) {
      onNotify('error', tr('Informe a justificativa da rejeição.', 'Enter rejection justification.'));
      return;
    }
    setSubmittingReq(true);
    try {
      await reviewAccessRequestInFirestore({
        request: reviewingReq,
        decision: reqDecision,
        assignedRole: reqDecision === 'APPROVED' ? (reqRole as UserRole) : undefined,
        canExport: reqCanExport,
        unitIds: [],
        projectIds: [],
        justification: reqJustification,
        actor: { uid: actor.uid, name: actor.name, role: 'PLATFORM_ADMIN' },
      });
      onNotify(
        reqDecision === 'APPROVED' ? 'success' : 'info',
        reqDecision === 'APPROVED'
          ? tr(`Acesso de ${reviewingReq.requesterEmail} aprovado como ${reqRole}.`, `Access for ${reviewingReq.requesterEmail} approved as ${reqRole}.`)
          : tr(`Solicitação de ${reviewingReq.requesterEmail} rejeitada.`, `Request from ${reviewingReq.requesterEmail} rejected.`),
      );
      setReviewingReq(null);
      setReqRole('');
      setReqJustification('');
      await loadConsole();
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao analisar solicitação.', 'Error reviewing request.')),
      );
    } finally {
      setSubmittingReq(false);
    }
  };

  const handleSaveGlobalSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await updatePlatformSettingsInFirestore(settingsDraft, { uid: actor.uid, name: actor.name });
      onNotify('success', tr('Parâmetros globais da plataforma atualizados.', 'Global platform settings updated.'));
      await loadConsole();
    } catch (err) {
      onNotify(
        'error',
        formatReadableFirebaseError(err, tr('Erro ao salvar configurações globais.', 'Error saving global settings.')),
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleMarkNotifRead = async (id: string) => {
    try {
      await markPlatformNotificationReadInFirestore(id, actor.uid);
      await loadConsole();
    } catch (err) {
      onNotify('error', formatReadableFirebaseError(err));
    }
  };

  const pendingOrgReqs = (data?.orgRequests ?? []).filter((r) => r.status === 'PENDING');
  const decidedOrgReqs = (data?.orgRequests ?? []).filter((r) => r.status !== 'PENDING');
  const filteredOrgs = (data?.organizations ?? []).filter((o) => {
    const st = o.status || 'ACTIVE';
    if (orgStatusFilter !== 'ALL' && st !== orgStatusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        o.code.toLowerCase().includes(q) ||
        o.name.toLowerCase().includes(q) ||
        (o.taxId || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const allAccReqs = data?.accessRequests ?? [];
  const pendingAccReqs = allAccReqs.filter((r) => r.status === 'PENDING');
  const approvedAccReqs = allAccReqs.filter((r) => r.status === 'APPROVED');
  const rejectedAccReqs = allAccReqs.filter((r) => r.status === 'REJECTED');
  const filteredAccReqs = allAccReqs.filter((r) => {
    if (reqFilter !== 'ALL' && r.status !== reqFilter) return false;
    if (reqSearch.trim()) {
      const q = reqSearch.trim().toLowerCase();
      return (
        r.orgCode.toLowerCase().includes(q) ||
        r.orgName.toLowerCase().includes(q) ||
        r.requesterName.toLowerCase().includes(q) ||
        r.requesterEmail.toLowerCase().includes(q) ||
        (r.requesterNote || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeAdminCountByOrg = useMemo(() => {
    const map: Record<string, number> = {};
    if (!data?.membersByOrg) return map;
    for (const [oid, members] of Object.entries(data.membersByOrg)) {
      map[oid] = members.filter((m) => m.role === 'ADMINISTRATIVO' && m.active).length;
    }
    return map;
  }, [data?.membersByOrg]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0F2942] dark:bg-sky-600 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-[#0F2942] dark:text-white">
              {tr('Console de Administração da Plataforma', 'Platform Administration Console')}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {tr(
                `Governança global SaaS · Operando como Administrador da Plataforma (${actor.email})`,
                `Global SaaS Governance · Operating as Platform Administrator (${actor.email})`,
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => loadConsole()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {tr('Atualizar Dados', 'Refresh Data')}
        </button>
      </div>

      {/* KPIs Globais */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: tr('Total Organizações', 'Total Orgs'), value: kpis.totalOrgs, tone: 'text-[#0F2942] dark:text-white' },
          { label: tr('Orgs Ativas', 'Active Orgs'), value: kpis.activeOrgs, tone: 'text-emerald-600 dark:text-emerald-400' },
          { label: tr('Orgs Pendentes', 'Pending Orgs'), value: kpis.pendingOrgs, tone: 'text-amber-600 dark:text-amber-400' },
          { label: tr('Orgs Suspensas', 'Suspended Orgs'), value: kpis.suspendedOrgs, tone: 'text-red-600 dark:text-red-400' },
          { label: tr('Solicitações Acesso', 'Access Requests'), value: kpis.pendingAccessReqs, tone: 'text-sky-600 dark:text-sky-400' },
          { label: tr('Usuários Ativos', 'Active Users'), value: kpis.activeUsers, tone: 'text-slate-700 dark:text-slate-200' },
        ].map((card) => (
          <div key={card.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-[11px] text-slate-500 font-medium">{card.label}</div>
            <div className={`text-2xl font-display font-bold mt-1 tabular-figures ${card.tone}`}>{card.value}</div>
          </div>
        ))}
      </div>

      {/* Navegação por Abas */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg">
        {(
          [
            ['pending', tr('Aprovações Pendentes', 'Pending Approvals'), kpis.pendingOrgs, Building2],
            ['organizations', tr('Organizações', 'Organizations'), 0, Users],
            ['requests', tr('Solicitações de Acesso', 'Access Requests'), kpis.pendingAccessReqs, UserCheck],
            ['notifications', tr('Notificações', 'Notifications'), unreadNotifs, Bell],
            ['settings', tr('Parâmetros Globais', 'Global Settings'), 0, Settings],
            ['audit', tr('Auditoria Global', 'Global Audit'), 0, History],
          ] as const
        ).map(([id, label, count, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              tab === id
                ? 'bg-white dark:bg-slate-800 text-[#0F2942] dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
            {count > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                {count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab 1: Organizações Pendentes de Aprovação */}
      {tab === 'pending' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">
                  {tr('Novas Organizações Aguardando Aprovação (OFFICIAL)', 'New Organizations Awaiting Approval (OFFICIAL)')}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {tr(
                    'Nenhuma organização oficial é ativada automaticamente. Aprove e designe explicitamente o perfil inicial do primeiro usuário.',
                    'No official organization activates automatically. Approve and explicitly assign the initial user role.',
                  )}
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">{pendingOrgReqs.length}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Código / Empresa', 'Code / Company')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('CNPJ / Segmento', 'Tax ID / Industry')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Solicitante', 'Requester')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Moeda / Fuso', 'Currency / TZ')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Data', 'Date')}</th>
                    <th className="text-right px-4 py-3 font-semibold">{tr('Decisão', 'Decision')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pendingOrgReqs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        {tr('Nenhuma solicitação de nova organização pendente.', 'No pending organization requests.')}
                      </td>
                    </tr>
                  ) : (
                    pendingOrgReqs.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#0F2942] dark:text-white">
                            <span className="font-mono mr-1.5">{r.orgCode}</span>
                            {r.orgName}
                          </div>
                          <div className="text-[11px] text-slate-500">{r.env}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono">{r.taxId || '—'}</div>
                          <div className="text-[11px] text-slate-500">{r.segment || '—'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{r.requesterName}</div>
                          <div className="text-[11px] text-slate-500">{r.requesterEmail} · {r.authMethod || 'firebase'}</div>
                        </td>
                        <td className="px-4 py-3 text-[11px] font-mono">
                          {r.baseCurrency} · {r.timezone}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap tabular-figures text-slate-500">
                          {formatDateTimeBR(r.createdAt, lang)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setApprovingOrgReq(r);
                                setDesignatedRole('');
                                setApproveJustification('');
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {tr('Aprovar e Designar', 'Approve & Assign')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingOrgReq(r);
                                setRejectJustification('');
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 font-semibold"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              {tr('Rejeitar', 'Reject')}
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

          {/* Resumo rápido de Solicitações de Acesso de Usuários na aba Aprovações */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#0F2942] dark:text-white flex items-center gap-2">
                  <span>{tr('Solicitações de Acesso a Organizações Existentes', 'Access Requests to Existing Organizations')}</span>
                  {pendingAccReqs.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                      {pendingAccReqs.length} {tr('pendente(s)', 'pending')}
                    </span>
                  )}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {tr(
                    'Pedidos de ingresso enviados por usuários informando o código da organização. Organizações sem administrador ativo exigem atenção prioritária.',
                    'Join requests submitted with an organization code. Organizations without an active administrator require priority review.',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReqFilter('PENDING');
                  setTab('requests');
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold self-start sm:self-auto"
              >
                {tr('Abrir Central de Solicitações', 'Open Access Requests Center')}
              </button>
            </div>
            {pendingAccReqs.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs text-slate-500">
                {tr('Nenhuma solicitação de ingresso pendente no momento.', 'No pending join requests at the moment.')}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {pendingAccReqs.slice(0, 6).map((req) => {
                  const orgAdmins = activeAdminCountByOrg[req.organizationId] ?? 0;
                  const isSelf = req.requesterUid === actor.uid;
                  return (
                    <div key={req.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#0F2942] dark:text-white">{req.requesterName}</span>
                          <span className="text-slate-500">({req.requesterEmail})</span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px] font-semibold">
                            {req.orgCode} · {req.orgName}
                          </span>
                          {orgAdmins === 0 && (
                            <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 text-[10px] font-bold">
                              {tr('Org sem Admin ativo', 'Org has 0 active Admins')}
                            </span>
                          )}
                        </div>
                        {req.requesterNote && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 line-clamp-1">{req.requesterNote}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setInspectingAccReq(req)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {tr('Visualizar', 'Inspect')}
                        </button>
                        <button
                          type="button"
                          disabled={isSelf}
                          title={isSelf ? tr('Autoaprovação bloqueada por segurança.', 'Self-approval blocked.') : undefined}
                          onClick={() => {
                            setReviewingReq(req);
                            setReqDecision('APPROVED');
                            setReqRole('');
                            setReqCanExport(true);
                            setReqJustification('');
                          }}
                          className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold"
                        >
                          {tr('Aprovar', 'Approve')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {decidedOrgReqs.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300">
                {tr('Histórico de Decisões de Organizações', 'Organization Decision History')}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-2.5">{tr('Organização', 'Organization')}</th>
                      <th className="text-left px-4 py-2.5">{tr('Solicitante', 'Requester')}</th>
                      <th className="text-left px-4 py-2.5">Status</th>
                      <th className="text-left px-4 py-2.5">{tr('Perfil Atribuído', 'Assigned Role')}</th>
                      <th className="text-left px-4 py-2.5">{tr('Analisado por / Data', 'Reviewed By / Date')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {decidedOrgReqs.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-medium">{r.orgCode} · {r.orgName}</td>
                        <td className="px-4 py-2.5">{r.requesterName} ({r.requesterEmail})</td>
                        <td className="px-4 py-2.5">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(r.status)}`}>
                            {trEnum(r.status)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-semibold">{r.designatedAdminRole ? trEnum(r.designatedAdminRole) : '—'}</td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {r.reviewedByName || '—'} · {formatDateTimeBR(r.reviewedAt, lang)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Organizações & Desbloqueio de Emergência */}
      {tab === 'organizations' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-3">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr('Buscar por código, razão social ou CNPJ...', 'Search code, company name, or Tax ID...')}
              className="flex-1 min-w-[220px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <select
              value={orgStatusFilter}
              onChange={(e) => setOrgStatusFilter(e.target.value as typeof orgStatusFilter)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="ALL">{tr('Todos os Status', 'All Statuses')}</option>
              <option value="ACTIVE">{trEnum('ACTIVE')}</option>
              <option value="PENDING">{trEnum('PENDING')}</option>
              <option value="SUSPENDED">{trEnum('SUSPENDED')}</option>
              <option value="REJECTED">{trEnum('REJECTED')}</option>
            </select>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Organização', 'Organization')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Ambiente / Fuso', 'Env / Timezone')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Membros', 'Members')}</th>
                    <th className="text-left px-4 py-3 font-semibold">Status</th>
                    <th className="text-right px-4 py-3 font-semibold">{tr('Ações', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredOrgs.map((org) => {
                    const orgStatus = org.status || 'ACTIVE';
                    const members = data?.membersByOrg[org.id] ?? [];
                    const activeAdmins = members.filter((m) => m.role === 'ADMINISTRATIVO' && m.active).length;
                    return (
                      <tr key={org.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#0F2942] dark:text-white">
                            <span className="font-mono mr-1.5">{org.code}</span>
                            {org.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {org.taxId || '—'} · {org.segment || '—'} · {org.baseCurrency}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px]">
                          <div>{org.env || 'OFFICIAL'}</div>
                          <div className="text-slate-500">{org.timezone || 'America/Sao_Paulo'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold">{members.length} {tr('usuário(s)', 'user(s)')}</div>
                          <div className={`text-[11px] ${activeAdmins === 0 && orgStatus === 'ACTIVE' ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
                            {activeAdmins} {tr('Admin(s) ativo(s)', 'active Admin(s)')}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(orgStatus)}`}>
                            {trEnum(orgStatus)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setInspectingOrg(org)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {tr('Membros / Desbloqueio', 'Members / Unlock')}
                            </button>
                            {(orgStatus === 'ACTIVE' || orgStatus === 'SUSPENDED') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStatusTargetOrg(org);
                                  setStatusActionReason('');
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold ${
                                  orgStatus === 'SUSPENDED'
                                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                    : 'border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                }`}
                              >
                                {orgStatus === 'SUSPENDED' ? (
                                  <>
                                    <PlayCircle className="w-3.5 h-3.5" />
                                    {tr('Reativar', 'Reactivate')}
                                  </>
                                ) : (
                                  <>
                                    <PauseCircle className="w-3.5 h-3.5" />
                                    {tr('Suspender', 'Suspend')}
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Central Unificada de Solicitações de Acesso */}
      {tab === 'requests' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">
                {tr('Central de Solicitações de Acesso (Todas as Organizações)', 'Access Requests Center (All Organizations)')}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {tr(
                  `${pendingAccReqs.length} pendente(s) · ${approvedAccReqs.length} aprovada(s) · ${rejectedAccReqs.length} rejeitada(s)`,
                  `${pendingAccReqs.length} pending · ${approvedAccReqs.length} approved · ${rejectedAccReqs.length} rejected`,
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={reqSearch}
                onChange={(e) => setReqSearch(e.target.value)}
                placeholder={tr('Filtrar por código, organização, nome ou e-mail...', 'Filter by code, org, name, or email...')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs min-w-[230px]"
              />
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    ['ALL', tr('Todas', 'All'), allAccReqs.length],
                    ['PENDING', tr('Pendentes', 'Pending'), pendingAccReqs.length],
                    ['APPROVED', tr('Aprovadas', 'Approved'), approvedAccReqs.length],
                    ['REJECTED', tr('Rejeitadas', 'Rejected'), rejectedAccReqs.length],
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
                    <th className="text-left px-4 py-3 font-semibold">{tr('Justificativa / Decisão', 'Justification / Decision')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{tr('Status / Perfil', 'Status / Role')}</th>
                    <th className="text-right px-4 py-3 font-semibold">{tr('Ações', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredAccReqs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        {tr('Nenhuma solicitação de acesso encontrada para os filtros selecionados.', 'No access requests found for the selected filters.')}
                      </td>
                    </tr>
                  ) : (
                    filteredAccReqs.map((req) => {
                      const isSelf = req.requesterUid === actor.uid;
                      const isPending = req.status === 'PENDING';
                      const orgAdmins = activeAdminCountByOrg[req.organizationId] ?? 0;
                      return (
                        <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[#0F2942] dark:text-white">{req.requesterName}</div>
                            <div className="text-[11px] text-slate-500">{req.requesterEmail}</div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {trEnum(req.requestType)} · {req.authMethod || 'email'}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold">
                              <span className="font-mono mr-1">{req.orgCode}</span>
                              {req.orgName}
                            </div>
                            {orgAdmins === 0 && (
                              <span className="inline-block mt-1 px-2 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 text-[10px] font-bold">
                                {tr('Org sem Admin', 'Org without Admin')}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap tabular-figures text-slate-500">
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
                              <div className="text-[10px] text-slate-400">{req.reviewedByName}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setInspectingAccReq(req)}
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
                                    title={isSelf ? tr('Autoaprovação bloqueada por segurança.', 'Self-approval blocked.') : undefined}
                                    onClick={() => {
                                      setReviewingReq(req);
                                      setReqDecision('APPROVED');
                                      setReqRole('');
                                      setReqCanExport(true);
                                      setReqJustification('');
                                    }}
                                    className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold"
                                  >
                                    {tr('Aprovar', 'Approve')}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSelf}
                                    title={isSelf ? tr('Autoaprovação bloqueada por segurança.', 'Self-approval blocked.') : undefined}
                                    onClick={() => {
                                      setReviewingReq(req);
                                      setReqDecision('REJECTED');
                                      setReqRole('');
                                      setReqJustification('');
                                    }}
                                    className="px-3 py-1 rounded border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 disabled:opacity-40 disabled:cursor-not-allowed font-semibold"
                                  >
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

      {/* Tab 4: Notificações */}
      {tab === 'notifications' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {(data?.notifications ?? []).length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {tr('Nenhuma notificação registrada na plataforma.', 'No platform notifications recorded.')}
            </div>
          ) : (
            (data?.notifications ?? []).map((n) => (
              <div
                key={n.id}
                onClick={() => {
                  if (!n.read) void handleMarkNotifRead(n.id);
                  if (n.type.includes('ACCESS_REQUEST')) {
                    setReqFilter('PENDING');
                    setTab('requests');
                  } else if (n.type.includes('ORG')) {
                    setTab('pending');
                  }
                }}
                className={`p-4 flex items-start justify-between gap-4 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${n.read ? 'opacity-70' : 'bg-sky-50/40 dark:bg-sky-950/20'}`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    {!n.read && <span className="w-2 h-2 rounded-full bg-sky-600" />}
                    <span className="font-semibold text-[#0F2942] dark:text-white">{n.title}</span>
                    {n.orgName && <span className="text-[11px] text-slate-500">· {n.orgName}</span>}
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 mt-1">{n.message}</p>
                  <div className="text-[11px] text-slate-400 mt-1">{formatDateTimeBR(n.createdAt, lang)}</div>
                </div>
                {!n.read && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleMarkNotifRead(n.id);
                    }}
                    className="px-3 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-semibold shrink-0 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {tr('Marcar como lida', 'Mark as read')}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 5: Parâmetros Globais */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveGlobalSettings} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 max-w-2xl">
          <div>
            <h2 className="text-sm font-bold text-[#0F2942] dark:text-white">
              {tr('Parâmetros Globais do SaaS ActivePMO', 'ActivePMO SaaS Global Settings')}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {tr(
                'Configurações válidas para toda a plataforma. Apenas o Administrador da Plataforma pode alterar estes parâmetros.',
                'Platform-wide governance parameters. Only the Platform Administrator may modify these settings.',
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">{tr('Nome da Plataforma', 'Platform Name')}</label>
              <input
                type="text"
                required
                value={settingsDraft.platformName}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, platformName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{tr('E-mail de Suporte', 'Support Email')}</label>
              <input
                type="email"
                value={settingsDraft.supportEmail}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, supportEmail: e.target.value })}
                placeholder="suporte@empresa.com"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">{tr('Fuso Horário Padrão (ISO Week)', 'Default Timezone (ISO Week)')}</label>
            <select
              value={settingsDraft.defaultTimezone}
              onChange={(e) => setSettingsDraft({ ...settingsDraft, defaultTimezone: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            >
              {ORGANIZATION_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsDraft.allowPublicOrgRegistration}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, allowPublicOrgRegistration: e.target.checked })}
              />
              {tr('Permitir solicitações de cadastro de novas organizações na tela inicial', 'Allow new organization registration requests on auth screen')}
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsDraft.allowPublicAccessRequests}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, allowPublicAccessRequests: e.target.checked })}
              />
              {tr('Permitir solicitações públicas de ingresso a organizações existentes', 'Allow public access requests to existing organizations')}
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingSettings}
              className="px-5 py-2.5 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-xs font-semibold disabled:opacity-60"
            >
              {savingSettings ? tr('Salvando...', 'Saving...') : tr('Salvar Parâmetros Globais', 'Save Global Settings')}
            </button>
          </div>
        </form>
      )}

      {/* Tab 6: Auditoria Global */}
      {tab === 'audit' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Data / Hora', 'Date / Time')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Ator', 'Actor')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Evento', 'Event')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Alvo', 'Target')}</th>
                  <th className="text-left px-4 py-3 font-semibold">{tr('Detalhes / Justificativa', 'Details / Justification')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {(data?.auditLogs ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      {tr('Nenhum evento global registrado.', 'No global audit events recorded.')}
                    </td>
                  </tr>
                ) : (
                  (data?.auditLogs ?? []).map((a) => (
                    <tr key={a.id}>
                      <td className="px-4 py-3 tabular-figures whitespace-nowrap">{formatDateTimeBR(a.createdAt, lang)}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{a.actorName}</div>
                        <div className="text-[11px] text-slate-500">{a.actorRole}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] whitespace-nowrap">{a.actionType}</td>
                      <td className="px-4 py-3 font-medium">{a.entityLabel}</td>
                      <td className="px-4 py-3">
                        <div>{a.details}</div>
                        {a.justification && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {tr('Justificativa:', 'Justification:')} {a.justification}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Aprovar Organização + Designação Explícita de Perfil */}
      <Modal
        open={Boolean(approvingOrgReq)}
        title={approvingOrgReq ? tr(`Aprovar Organização — ${approvingOrgReq.orgName}`, `Approve Organization — ${approvingOrgReq.orgName}`) : ''}
        onClose={() => setApprovingOrgReq(null)}
        maxWidth="max-w-lg"
      >
        {approvingOrgReq && (
          <form onSubmit={handleApproveOrg} className="space-y-4 text-xs">
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <div>
                <strong>{approvingOrgReq.orgCode}</strong> · {approvingOrgReq.orgName} ({approvingOrgReq.taxId || 'sem CNPJ'})
              </div>
              <div className="text-slate-500">
                {tr('Solicitante:', 'Requester:')} <strong>{approvingOrgReq.requesterName}</strong> ({approvingOrgReq.requesterEmail})
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1.5">
                {tr('Perfil inicial obrigatório do solicitante *', 'Mandatory initial role for requester *')}
              </label>
              <select
                required
                value={designatedRole}
                onChange={(e) => setDesignatedRole(e.target.value as UserRole | '')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">{tr('Selecione explicitamente o perfil...', 'Explicitly select role...')}</option>
                <option value="ADMINISTRATIVO">{trEnum('ADMINISTRATIVO')}</option>
                <option value="USUÁRIO">{trEnum('USUÁRIO')}</option>
                <option value="VISUALIZADOR">{trEnum('VISUALIZADOR')}</option>
              </select>
            </div>

            <div>
              <label className="block font-medium mb-1">{tr('Justificativa / Observação', 'Justification / Notes')}</label>
              <textarea
                rows={2}
                value={approveJustification}
                onChange={(e) => setApproveJustification(e.target.value)}
                placeholder={tr('Opcional — registrada na trilha de auditoria global.', 'Optional — logged in global audit trail.')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setApprovingOrgReq(null)} className="px-4 py-2 rounded-lg border font-semibold">
                {tr('Cancelar', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingOrgDecision || !designatedRole}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
              >
                {submittingOrgDecision ? tr('Ativando...', 'Activating...') : tr('Ativar Organização', 'Activate Organization')}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Rejeitar Organização */}
      <Modal
        open={Boolean(rejectingOrgReq)}
        title={rejectingOrgReq ? tr(`Rejeitar Solicitação — ${rejectingOrgReq.orgName}`, `Reject Request — ${rejectingOrgReq.orgName}`) : ''}
        onClose={() => setRejectingOrgReq(null)}
        maxWidth="max-w-md"
      >
        {rejectingOrgReq && (
          <form onSubmit={handleRejectOrg} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">{tr('Justificativa da Rejeição *', 'Rejection Justification *')}</label>
              <textarea
                rows={3}
                required
                value={rejectJustification}
                onChange={(e) => setRejectJustification(e.target.value)}
                placeholder={tr('Informe o motivo exibido ao solicitante.', 'Provide reason shown to requester.')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRejectingOrgReq(null)} className="px-4 py-2 rounded-lg border font-semibold">
                {tr('Cancelar', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingOrgDecision}
                className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-50"
              >
                {submittingOrgDecision ? tr('Rejeitando...', 'Rejecting...') : tr('Confirmar Rejeição', 'Confirm Rejection')}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Suspender / Reativar Organização */}
      <Modal
        open={Boolean(statusTargetOrg)}
        title={
          statusTargetOrg
            ? statusTargetOrg.status === 'SUSPENDED'
              ? tr(`Reativar Organização — ${statusTargetOrg.name}`, `Reactivate Organization — ${statusTargetOrg.name}`)
              : tr(`Suspender Organização — ${statusTargetOrg.name}`, `Suspend Organization — ${statusTargetOrg.name}`)
            : ''
        }
        onClose={() => setStatusTargetOrg(null)}
        maxWidth="max-w-md"
      >
        {statusTargetOrg && (
          <form onSubmit={handleToggleOrgStatus} className="space-y-4 text-xs">
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              {statusTargetOrg.status === 'SUSPENDED'
                ? tr(
                    'A reativação restabelece imediatamente o acesso dos membros ativos desta organização.',
                    'Reactivating immediately restores access for active members of this organization.',
                  )
                : tr(
                    'A suspensão bloqueia o acesso de todos os membros desta organização, preservando integralmente seus dados.',
                    'Suspending blocks access for all members of this organization while preserving all its data.',
                  )}
            </p>
            <div>
              <label className="block font-medium mb-1">{tr('Motivo / Registro em Auditoria', 'Reason / Audit Note')}</label>
              <textarea
                rows={2}
                value={statusActionReason}
                onChange={(e) => setStatusActionReason(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setStatusTargetOrg(null)} className="px-4 py-2 rounded-lg border font-semibold">
                {tr('Cancelar', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingOrgStatus}
                className={`px-5 py-2 rounded-lg text-white font-semibold disabled:opacity-50 ${
                  statusTargetOrg.status === 'SUSPENDED' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {submittingOrgStatus ? tr('Salvando...', 'Saving...') : tr('Confirmar', 'Confirm')}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Inspecionar Membros e Desbloqueio Emergencial */}
      <Modal
        open={Boolean(inspectingOrg)}
        title={inspectingOrg ? tr(`Membros & Desbloqueio — ${inspectingOrg.code} · ${inspectingOrg.name}`, `Members & Unlock — ${inspectingOrg.code} · ${inspectingOrg.name}`) : ''}
        onClose={() => setInspectingOrg(null)}
        maxWidth="max-w-3xl"
      >
        {inspectingOrg && (
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200 flex items-center gap-2">
              <Unlock className="w-4 h-4 shrink-0" />
              <span>
                {tr(
                  'Como Administrador da Plataforma, você pode promover, reativar ou suspender qualquer membro para desbloqueio emergencial ou governança.',
                  'As Platform Administrator, you can promote, reactivate, or suspend any member for emergency unlock or governance.',
                )}
              </span>
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-3 py-2.5">{tr('Usuário', 'User')}</th>
                    <th className="text-left px-3 py-2.5">{tr('Perfil', 'Role')}</th>
                    <th className="text-left px-3 py-2.5">Status</th>
                    <th className="text-right px-3 py-2.5">{tr('Intervenção Plataforma', 'Platform Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(data?.membersByOrg[inspectingOrg.id] ?? []).map((m) => (
                    <tr key={m.id}>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold">{m.name}</div>
                        <div className="text-[11px] text-slate-500">{m.email}</div>
                      </td>
                      <td className="px-3 py-2.5 font-semibold">{trEnum(m.role)}</td>
                      <td className="px-3 py-2.5">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(m.active ? 'ACTIVE' : 'SUSPENDED')}`}>
                          {m.active ? tr('Ativo', 'Active') : tr('Suspenso', 'Suspended')}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {m.role !== 'ADMINISTRATIVO' && (
                            <button
                              type="button"
                              disabled={updatingMemberId === m.id}
                              onClick={() => handlePlatformMemberOverride(inspectingOrg, m, 'ADMINISTRATIVO', true)}
                              className="px-2.5 py-1 rounded bg-[#0F2942] dark:bg-sky-600 text-white font-semibold disabled:opacity-50"
                            >
                              {tr('Promover a Admin', 'Promote to Admin')}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={updatingMemberId === m.id}
                            onClick={() => handlePlatformMemberOverride(inspectingOrg, m, m.role, !m.active)}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 font-semibold disabled:opacity-50"
                          >
                            {m.active ? tr('Suspender', 'Suspend') : tr('Reativar', 'Reactivate')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Analisar Solicitação de Acesso */}
      <Modal
        open={Boolean(reviewingReq)}
        title={reviewingReq ? tr(`Analisar Solicitação — ${reviewingReq.requesterName}`, `Review Request — ${reviewingReq.requesterName}`) : ''}
        onClose={() => setReviewingReq(null)}
        maxWidth="max-w-lg"
      >
        {reviewingReq && (
          <form onSubmit={handleReviewAccessReq} className="space-y-4 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="font-semibold">{reviewingReq.orgCode} · {reviewingReq.orgName}</div>
              <div className="text-slate-500">{reviewingReq.requesterName} ({reviewingReq.requesterEmail})</div>
              {reviewingReq.requesterNote && <div className="text-slate-600 dark:text-slate-300 pt-1">{reviewingReq.requesterNote}</div>}
            </div>

            {reqDecision === 'APPROVED' && (
              <>
                <div>
                  <label className="block font-semibold mb-1">{tr('Perfil atribuído *', 'Assigned Role *')}</label>
                  <select
                    required
                    value={reqRole}
                    onChange={(e) => setReqRole(e.target.value as UserRole | '')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    <option value="">{tr('Selecione o perfil...', 'Select role...')}</option>
                    <option value="ADMINISTRATIVO">{trEnum('ADMINISTRATIVO')}</option>
                    <option value="USUÁRIO">{trEnum('USUÁRIO')}</option>
                    <option value="VISUALIZADOR">{trEnum('VISUALIZADOR')}</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={reqCanExport} onChange={(e) => setReqCanExport(e.target.checked)} />
                  {tr('Permitir exportar relatórios', 'Allow exporting reports')}
                </label>
              </>
            )}

            <div>
              <label className="block font-medium mb-1">
                {reqDecision === 'REJECTED' ? tr('Justificativa obrigatória *', 'Mandatory justification *') : tr('Justificativa / Observação', 'Justification / Notes')}
              </label>
              <textarea
                rows={2}
                required={reqDecision === 'REJECTED'}
                value={reqJustification}
                onChange={(e) => setReqJustification(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReviewingReq(null)} className="px-4 py-2 rounded-lg border font-semibold">
                {tr('Cancelar', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingReq || (reqDecision === 'APPROVED' && !reqRole)}
                className={`px-5 py-2 rounded-lg text-white font-semibold disabled:opacity-50 ${
                  reqDecision === 'APPROVED' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {submittingReq
                  ? tr('Salvando...', 'Saving...')
                  : reqDecision === 'APPROVED'
                    ? tr('Aprovar Acesso', 'Approve Access')
                    : tr('Rejeitar Acesso', 'Reject Access')}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Visualizar Solicitação de Acesso */}
      <Modal
        open={Boolean(inspectingAccReq)}
        title={
          inspectingAccReq
            ? tr(`Detalhes da Solicitação — ${inspectingAccReq.requesterName}`, `Request Details — ${inspectingAccReq.requesterName}`)
            : ''
        }
        onClose={() => setInspectingAccReq(null)}
        maxWidth="max-w-lg"
      >
        {inspectingAccReq && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-[11px] text-slate-400">{tr('Solicitante', 'Requester')}</div>
                <div className="font-semibold">{inspectingAccReq.requesterName}</div>
                <div className="text-slate-500">{inspectingAccReq.requesterEmail}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">{tr('Organização', 'Organization')}</div>
                <div className="font-semibold font-mono">{inspectingAccReq.orgCode}</div>
                <div className="text-slate-500">{inspectingAccReq.orgName} ({inspectingAccReq.env})</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">{tr('Data da Solicitação', 'Submitted At')}</div>
                <div className="font-medium">{formatDateTimeBR(inspectingAccReq.createdAt, lang)}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Status</div>
                <span className={`inline-block mt-0.5 px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClass(inspectingAccReq.status)}`}>
                  {trEnum(inspectingAccReq.status)}
                </span>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-slate-500 mb-1">{tr('Justificativa informada', 'Submitted justification')}</div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 whitespace-pre-wrap">
                {inspectingAccReq.requesterNote || '—'}
              </div>
            </div>

            {inspectingAccReq.decisionJustification && (
              <div>
                <div className="text-[11px] font-semibold text-slate-500 mb-1">{tr('Parecer da Decisão', 'Decision Rationale')}</div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                  {inspectingAccReq.decisionJustification}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInspectingAccReq(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
              >
                {tr('Fechar', 'Close')}
              </button>
              {inspectingAccReq.status === 'PENDING' && inspectingAccReq.requesterUid !== actor.uid && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = inspectingAccReq;
                      setInspectingAccReq(null);
                      setReviewingReq(target);
                      setReqDecision('REJECTED');
                      setReqRole('');
                      setReqJustification('');
                    }}
                    className="px-4 py-2 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 font-semibold"
                  >
                    {tr('Rejeitar', 'Reject')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = inspectingAccReq;
                      setInspectingAccReq(null);
                      setReviewingReq(target);
                      setReqDecision('APPROVED');
                      setReqRole('');
                      setReqCanExport(true);
                      setReqJustification('');
                    }}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    {tr('Aprovar', 'Approve')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
