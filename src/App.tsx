import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { Layers } from 'lucide-react';
import { AuthScreen } from './components/auth/AuthScreen';
import { AppShell, type NavModule } from './components/layout/SidebarAndHeader';
import { ExecutiveDashboard } from './components/modules/ExecutiveDashboard';
import { FinancialModule } from './components/modules/FinancialModule';
import {
  ActionPlanModule,
  CriticalPointsModule,
  DecisionsModule,
} from './components/modules/GovernanceModules';
import { ProgramsModule } from './components/modules/ProgramsModule';
import { ProjectsModule } from './components/modules/ProjectsModule';
import {
  AdministrationModule,
  HistoryAuditModule,
  ReportsModule,
} from './components/modules/ReportsHistoryAdminModules';
import { PlatformAdminModule, type PlatformTab } from './components/modules/PlatformAdminModule';
import { WeeklyReportModule } from './components/modules/WeeklyReportModule';
import { OnboardingWizard } from './components/onboarding/OnboardingWizard';
import { ToastContainer, type ToastMessage } from './components/ui/ToastAndModal';
import { auth, firebaseInitError, testConnection } from './lib/firebase';
import { getCurrentIsoWeekKey } from './lib/formatters';
import { LanguageProvider, useLanguage } from './lib/i18n';
import {
  formatReadableFirebaseError,
  loadPlatformConsoleSnapshot,
  loadPortfolioSnapshotFromFirestore,
  markOrgNotificationReadInFirestore,
  markPlatformNotificationReadInFirestore,
  resolveUserSession,
  signOutFirebase,
  subscribeOrgAccessRequests,
  subscribeOrgNotifications,
  subscribePlatformLiveUpdates,
  switchActiveOrganization,
  type MembershipSummary,
} from './lib/ppmService';
import type {
  AppEnvironment,
  DashboardFilters,
  Organization,
  OrgNotification,
  PendingAccessResolution,
  PlatformNotification,
  PortfolioSnapshot,
  UserAccount,
  UserRole,
} from './types/ppm';

function AppContent() {
  const { tr } = useLanguage();
  const [env, setEnv] = useState<AppEnvironment>('TEST');
  const [booting, setBooting] = useState(true);
  const [serviceError, setServiceError] = useState<string | null>(firebaseInitError);
  const [resetOobCode, setResetOobCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get('mode');
    const codeParam = params.get('oobCode');
    return modeParam === 'resetPassword' && codeParam ? codeParam : null;
  });

  const clearResetOobCode = useCallback(() => {
    setResetOobCode(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('mode');
      url.searchParams.delete('oobCode');
      url.searchParams.delete('apiKey');
      url.searchParams.delete('lang');
      window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
    }
  }, []);

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [needsOrg, setNeedsOrg] = useState(false);
  const [accessStatus, setAccessStatus] = useState<'pending_approval' | 'rejected' | 'suspended' | null>(null);
  const [pendingResolution, setPendingResolution] = useState<PendingAccessResolution | null>(null);

  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [pendingPlatformCount, setPendingPlatformCount] = useState(0);
  const [availableOrgs, setAvailableOrgs] = useState<MembershipSummary[]>([]);

  const [user, setUser] = useState<UserAccount | null>(null);
  const [sandboxRoleOverride, setSandboxRoleOverride] = useState<UserRole | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [snapshot, setSnapshot] = useState<PortfolioSnapshot | null>(null);

  const [activeModule, setActiveModule] = useState<NavModule>('dashboard');
  const [adminTabFocus, setAdminTabFocus] = useState<{
    tab: 'company' | 'units' | 'users' | 'requests' | 'trash' | 'general';
    nonce: number;
  } | undefined>(undefined);
  const [platformTabFocus, setPlatformTabFocus] = useState<{
    tab: PlatformTab;
    nonce: number;
  } | undefined>(undefined);
  const [authExternalInfo, setAuthExternalInfo] = useState<string | null>(null);
  const [livePlatformNotifs, setLivePlatformNotifs] = useState<PlatformNotification[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);

  const [darkMode, setDarkMode] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [filters, setFilters] = useState<DashboardFilters>({
    referencePeriod: '',
    unitId: 'ALL',
    programId: 'ALL',
    projectId: 'ALL',
    responsible: 'ALL',
    status: 'ALL',
  });

  const envRef = useRef(env);
  envRef.current = env;
  const seenOrgReqIdsRef = useRef<Set<string> | null>(null);
  const seenPlatReqIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    setToasts((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, type, text }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadPortfolio = useCallback(
    async (orgId: string, account: UserAccount) => {
      const data = await loadPortfolioSnapshotFromFirestore(orgId, account.role, account.id);
      setSnapshot(data);
      setOrganization(data.organization);
      const fallbackWeek = data.organization.currentPeriod || getCurrentIsoWeekKey(data.organization.timezone);
      setFilters((prev) => ({
        ...prev,
        referencePeriod: prev.referencePeriod || fallbackWeek,
      }));
      return data;
    },
    [],
  );

  const syncFirebaseSession = useCallback(
    async (
      fbUser: FirebaseUser | null,
      opts?: {
        envOverride?: AppEnvironment;
        orgCodeHint?: string;
        sandboxRoleOverride?: UserRole | null;
      },
    ) => {
      const targetEnv = opts?.envOverride ?? envRef.current;
      if (opts?.envOverride) {
        setEnv(opts.envOverride);
      }
      if (opts && 'sandboxRoleOverride' in opts) {
        setSandboxRoleOverride(opts.sandboxRoleOverride ?? null);
      }

      setFirebaseUser(fbUser);

      if (firebaseInitError) {
        setServiceError(firebaseInitError);
        setBooting(false);
        return;
      }

      try {
        const session = await resolveUserSession(fbUser, targetEnv, opts?.orgCodeHint);
        setNeedsVerification(session.status === 'needs_verification');
        setNeedsOrg(session.status === 'needs_org');
        setIsPlatformAdmin(session.isPlatformAdmin);
        setAvailableOrgs(session.availableOrgs || []);

        if (session.autoSubmittedRequest?.kind === 'access_request') {
          const sentMsg = tr(
            'Solicitação enviada com sucesso! Seu pedido de acesso foi encaminhado ao administrador da organização e está aguardando aprovação.',
            'Request sent successfully! Your access request has been forwarded to the organization administrator and is awaiting approval.',
          );
          setAuthExternalInfo(sentMsg);
          notify('success', sentMsg);
        } else if (session.autoSubmittedRequest?.kind === 'org_registration') {
          const orgMsg = tr(
            `Solicitação de nova organização (${session.autoSubmittedRequest.orgCode}) enviada com sucesso! Aguarde a aprovação do Administrador da Plataforma.`,
            `New organization registration request (${session.autoSubmittedRequest.orgCode}) sent! Please await Platform Administrator approval.`,
          );
          setAuthExternalInfo(orgMsg);
          notify('info', orgMsg);
        } else if (!fbUser || session.status === 'authenticated') {
          setAuthExternalInfo(null);
        }

        if (session.isPlatformAdmin) {
          try {
            const pSnap = await loadPlatformConsoleSnapshot();
            const pCount =
              pSnap.orgRequests.filter((r) => r.status === 'PENDING').length +
              pSnap.accessRequests.filter((r) => r.status === 'PENDING').length;
            setPendingPlatformCount(pCount);
            setLivePlatformNotifs(pSnap.notifications);
          } catch {
            setPendingPlatformCount(0);
          }
        } else {
          setPendingPlatformCount(0);
          setLivePlatformNotifs([]);
        }

        if (session.status === 'platform_only') {
          setAccessStatus(null);
          setPendingResolution(null);
          setUser(null);
          setOrganization(null);
          setSnapshot(null);
          setShowOnboarding(false);
          setActiveModule('platform');
        } else if (
          session.status === 'pending_approval' ||
          session.status === 'rejected' ||
          session.status === 'suspended'
        ) {
          setAccessStatus(session.status);
          setPendingResolution(session.pendingResolution ?? null);
          setUser(null);
          setOrganization(null);
          setSnapshot(null);
          setShowOnboarding(false);
        } else if (session.status === 'authenticated' && session.user && session.organization) {
          setAccessStatus(null);
          setPendingResolution(null);
          setEnv(session.env);
          setUser(session.user);
          setOrganization(session.organization);
          setShowOnboarding(
            session.user.role === 'ADMINISTRATIVO' && !session.organization.onboardingCompleted,
          );
          const fallbackWeek =
            session.organization.currentPeriod || getCurrentIsoWeekKey(session.organization.timezone);
          setFilters((prev) => ({
            referencePeriod: prev.referencePeriod || fallbackWeek,
            unitId: prev.unitId || 'ALL',
            programId: prev.programId || 'ALL',
            projectId: prev.projectId || 'ALL',
            responsible: prev.responsible || 'ALL',
            status: prev.status || 'ALL',
          }));
          await loadPortfolio(session.organization.id, session.user);
        } else {
          setAccessStatus(null);
          setPendingResolution(null);
          setUser(null);
          setOrganization(null);
          setSnapshot(null);
          setShowOnboarding(false);
        }
      } catch (err) {
        console.error('[ActivePMO Session Resolution Error]', err);
        const msg = formatReadableFirebaseError(
          err,
          tr(
            'Não foi possível carregar sua sessão no Cloud Firestore.',
            'Failed to load your session from Cloud Firestore.',
          ),
        );
        setServiceError(msg);
        notify('error', msg);
      } finally {
        setBooting(false);
      }
    },
    [loadPortfolio, notify, tr],
  );

  const checkFirebaseConnectivity = useCallback(async () => {
    setServiceError(null);
    const probe = await testConnection();
    if (!probe.ok) {
      setServiceError(probe.error || tr('Falha na conexão com Firebase.', 'Firebase connection failed.'));
    }
    return probe.ok;
  }, [tr]);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    const boot = async () => {
      setBooting(true);
      await checkFirebaseConnectivity();
      if (firebaseInitError || !auth) {
        if (active) setBooting(false);
        return;
      }

      unsubscribe = onAuthStateChanged(
        auth,
        async (fbUser) => {
          if (!active) return;
          await syncFirebaseSession(fbUser);
        },
        (authErr) => {
          console.error('[ActivePMO Auth Listener Error]', authErr);
          if (active) {
            setServiceError(formatReadableFirebaseError(authErr));
            setBooting(false);
          }
        },
      );
    };

    void boot();
    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const effectiveRoleForGuard: UserRole | null =
    user ? (env === 'TEST' && sandboxRoleOverride ? sandboxRoleOverride : user.role) : null;

  // Assinaturas em tempo real: solicitações de acesso & notificações da organização
  useEffect(() => {
    const orgId = organization?.id;
    const uid = user?.id;
    if (!orgId || !uid || !effectiveRoleForGuard) {
      seenOrgReqIdsRef.current = null;
      return;
    }

    const unsubNotifs = subscribeOrgNotifications(
      orgId,
      effectiveRoleForGuard,
      uid,
      (rows) => {
        setSnapshot((prev) => (prev ? { ...prev, notifications: rows } : prev));
      },
      (err) => {
        console.error('[ActivePMO Org Notifications Live Error]', err);
      },
    );

    let unsubReqs: (() => void) | undefined;
    if (effectiveRoleForGuard === 'ADMINISTRATIVO') {
      seenOrgReqIdsRef.current = null;
      unsubReqs = subscribeOrgAccessRequests(
        orgId,
        (rows) => {
          setSnapshot((prev) => (prev ? { ...prev, accessRequests: rows } : prev));
          const pendingRows = rows.filter((r) => r.status === 'PENDING');
          if (seenOrgReqIdsRef.current === null) {
            seenOrgReqIdsRef.current = new Set(pendingRows.map((r) => r.id));
          } else {
            for (const r of pendingRows) {
              if (!seenOrgReqIdsRef.current.has(r.id)) {
                seenOrgReqIdsRef.current.add(r.id);
                notify(
                  'info',
                  tr(
                    `Nova solicitação de acesso: ${r.requesterName} (${r.orgCode})`,
                    `New access request: ${r.requesterName} (${r.orgCode})`,
                  ),
                );
              }
            }
          }
        },
        (err) => {
          console.error('[ActivePMO Org AccessRequests Live Error]', err);
        },
      );
    }

    return () => {
      unsubNotifs();
      if (unsubReqs) unsubReqs();
    };
  }, [organization?.id, user?.id, effectiveRoleForGuard, notify, tr]);

  // Assinatura em tempo real do Console da Plataforma (notificações e contadores globais)
  useEffect(() => {
    if (!isPlatformAdmin || !firebaseUser) {
      seenPlatReqIdsRef.current = null;
      return;
    }

    let pendingOrgsCount = 0;
    let pendingAccsCount = 0;
    seenPlatReqIdsRef.current = null;

    const unsub = subscribePlatformLiveUpdates(
      (update) => {
        if (update.orgRequests) {
          pendingOrgsCount = update.orgRequests.filter((r) => r.status === 'PENDING').length;
        }
        if (update.accessRequests) {
          const pendingRows = update.accessRequests.filter((r) => r.status === 'PENDING');
          pendingAccsCount = pendingRows.length;
          if (seenPlatReqIdsRef.current === null) {
            seenPlatReqIdsRef.current = new Set(pendingRows.map((r) => r.id));
          } else {
            for (const r of pendingRows) {
              if (!seenPlatReqIdsRef.current.has(r.id)) {
                seenPlatReqIdsRef.current.add(r.id);
                notify(
                  'info',
                  tr(
                    `Nova solicitação de acesso (${r.orgCode}): ${r.requesterName}`,
                    `New access request (${r.orgCode}): ${r.requesterName}`,
                  ),
                );
              }
            }
          }
        }
        if (update.orgRequests || update.accessRequests) {
          setPendingPlatformCount(pendingOrgsCount + pendingAccsCount);
        }
        if (update.notifications) {
          setLivePlatformNotifs(update.notifications);
        }
      },
      (err) => {
        console.error('[ActivePMO Platform Live Header Error]', err);
      },
    );

    return () => unsub();
  }, [isPlatformAdmin, firebaseUser, notify, tr]);

  useEffect(() => {
    if (isPlatformAdmin && (!user || !organization)) {
      if (activeModule !== 'platform') setActiveModule('platform');
      return;
    }
    if (!effectiveRoleForGuard) return;
    if (activeModule === 'history' && effectiveRoleForGuard === 'VISUALIZADOR') {
      setActiveModule('dashboard');
      notify('error', tr('O perfil Visualizador não possui acesso ao módulo Histórico.', 'Viewer role cannot access History module.'));
    } else if (activeModule === 'admin' && effectiveRoleForGuard !== 'ADMINISTRATIVO') {
      setActiveModule('dashboard');
      notify('error', tr('Acesso restrito a administradores da organização.', 'Restricted to organization administrators.'));
    } else if (activeModule === 'platform' && !isPlatformAdmin) {
      setActiveModule('dashboard');
      notify('error', tr('Acesso restrito ao Administrador da Plataforma.', 'Restricted to Platform Administrator.'));
    }
  }, [activeModule, effectiveRoleForGuard, isPlatformAdmin, notify, organization, tr, user]);

  const handleRetryConnection = async () => {
    setBooting(true);
    const ok = await checkFirebaseConnectivity();
    if (ok && auth) {
      await syncFirebaseSession(auth.currentUser);
    } else {
      setBooting(false);
    }
  };

  const handleChangeEnv = async (nextEnv: AppEnvironment) => {
    setEnv(nextEnv);
    setServiceError(null);
    setSandboxRoleOverride(null);
    if (auth?.currentUser) {
      await syncFirebaseSession(auth.currentUser, { envOverride: nextEnv, sandboxRoleOverride: null });
    }
  };

  const handleLogout = async () => {
    try {
      await signOutFirebase();
    } catch {
      // ignore
    }
    setUser(null);
    setSandboxRoleOverride(null);
    setOrganization(null);
    setSnapshot(null);
    setShowOnboarding(false);
    setNeedsOrg(false);
    setNeedsVerification(false);
    setAccessStatus(null);
    setPendingResolution(null);
    setIsPlatformAdmin(false);
    setPendingPlatformCount(0);
    setLivePlatformNotifs([]);
    setAuthExternalInfo(null);
    setAdminTabFocus(undefined);
    setPlatformTabFocus(undefined);
    setAvailableOrgs([]);
    setActiveModule('dashboard');
  };

  const resetFilters = () => {
    setFilters({
      referencePeriod:
        organization?.currentPeriod || getCurrentIsoWeekKey(organization?.timezone),
      unitId: 'ALL',
      programId: 'ALL',
      projectId: 'ALL',
      responsible: 'ALL',
      status: 'ALL',
    });
  };

  const openProjectFromElsewhere = (projectId: string) => {
    setSelectedProjectId(projectId);
    setActiveModule('projects');
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-sm w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-8 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-xl bg-[#0F2942] text-white flex items-center justify-center">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <div className="font-display text-lg font-bold text-[#0F2942] dark:text-white">ActivePMO</div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {tr(
                'Inicializando Firebase Authentication e Cloud Firestore...',
                'Initializing Firebase Authentication and Cloud Firestore...',
              )}
            </p>
          </div>
          <div className="flex justify-center pt-1">
            <div className="w-6 h-6 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-[#0F2942] dark:border-t-sky-400 animate-spin" />
          </div>
        </div>
      </div>
    );
  }

  const mappedPlatformNotifs: OrgNotification[] = livePlatformNotifs.map((n) => ({
    id: n.id,
    organizationId: n.organizationId || 'platform',
    targetUid: null,
    targetRole: null,
    type: n.type,
    title: n.title,
    message: n.message,
    relatedId: n.relatedId,
    actorName: n.actorName,
    read: n.read,
    readAt: n.readAt ?? null,
    createdAt: n.createdAt,
  }));

  // Modo exclusivo Console da Plataforma (Platform Admin sem vínculo obrigatório com tenant)
  if (isPlatformAdmin && firebaseUser && (!user || !organization || !snapshot)) {
    return (
      <>
        <AppShell
          activeModule="platform"
          onSelectModule={setActiveModule}
          user={null}
          organization={null}
          env={env}
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
          onLogout={handleLogout}
          isPlatformAdmin
          platformOnlyMode
          platformAdminName={firebaseUser.displayName || 'Administrador da Plataforma'}
          platformAdminEmail={firebaseUser.email || ''}
          pendingPlatformCount={pendingPlatformCount}
          notifications={mappedPlatformNotifs}
          onMarkNotificationRead={async (notifId) => {
            await markPlatformNotificationReadInFirestore(notifId, firebaseUser.uid);
          }}
          onNotificationClick={async (n) => {
            if (!n.read) {
              void markPlatformNotificationReadInFirestore(n.id, firebaseUser.uid);
            }
            setPlatformTabFocus({
              tab: n.type.includes('ACCESS_REQUEST') ? 'requests' : 'pending',
              nonce: Date.now(),
            });
          }}
        >
          <PlatformAdminModule
            actor={{
              uid: firebaseUser.uid,
              name: firebaseUser.displayName || firebaseUser.email || 'Administrador da Plataforma',
              email: firebaseUser.email || '',
            }}
            initialTab={platformTabFocus?.tab}
            focusTabNonce={platformTabFocus?.nonce}
            onRefreshSession={async () => {
              await syncFirebaseSession(auth?.currentUser ?? firebaseUser);
            }}
            onNotify={notify}
            onPendingCountChange={setPendingPlatformCount}
          />
        </AppShell>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (resetOobCode || !user || !organization || !snapshot || needsVerification || needsOrg || accessStatus) {
    return (
      <>
        <AuthScreen
          env={env}
          onChangeEnv={handleChangeEnv}
          firebaseUser={firebaseUser}
          needsVerification={needsVerification}
          needsOrg={needsOrg}
          accessStatus={accessStatus}
          pendingResolution={pendingResolution}
          externalInfoMessage={authExternalInfo}
          resetOobCode={resetOobCode}
          onClearResetOobCode={clearResetOobCode}
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
          serviceError={serviceError}
          onRetryConnection={handleRetryConnection}
          onSessionSynced={async (opts) => {
            await syncFirebaseSession(auth?.currentUser ?? null, opts);
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const effectiveUser: UserAccount =
    env === 'TEST' && sandboxRoleOverride ? { ...user, role: sandboxRoleOverride } : user;

  const refreshActivePortfolio = async () => {
    await loadPortfolio(organization.id, user);
  };

  const pendingAccessCount = (snapshot.accessRequests ?? []).filter((r) => r.status === 'PENDING').length;

  const handleSelectModule = (m: NavModule) => {
    if (m === 'history' && effectiveUser.role === 'VISUALIZADOR') {
      notify('error', tr('O perfil Visualizador não possui acesso ao módulo Histórico.', 'Viewer role cannot access History module.'));
      return;
    }
    if (m === 'admin' && effectiveUser.role !== 'ADMINISTRATIVO') {
      notify('error', tr('Acesso restrito a administradores da organização.', 'Restricted to organization administrators.'));
      return;
    }
    if (m === 'platform' && !isPlatformAdmin) {
      notify('error', tr('Acesso restrito ao Administrador da Plataforma.', 'Restricted to Platform Administrator.'));
      return;
    }
    setActiveModule(m);
    if (m !== 'projects') setSelectedProjectId(null);
  };

  if (showOnboarding && effectiveUser.role === 'ADMINISTRATIVO') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
        <OnboardingWizard
          snapshot={snapshot}
          user={effectiveUser}
          env={env}
          onRefresh={refreshActivePortfolio}
          onNotify={notify}
          onComplete={() => {
            setShowOnboarding(false);
            setActiveModule('dashboard');
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  const orgNotifIds = new Set((snapshot.notifications ?? []).map((n) => n.id));
  const combinedHeaderNotifications: OrgNotification[] = isPlatformAdmin
    ? [
        ...(snapshot.notifications ?? []),
        ...mappedPlatformNotifs.filter((pn) => !orgNotifIds.has(pn.id)),
      ].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : (snapshot.notifications ?? []);

  return (
    <>
      <AppShell
        activeModule={activeModule}
        onSelectModule={handleSelectModule}
        user={effectiveUser}
        organization={organization}
        env={env}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onLogout={handleLogout}
        isPlatformAdmin={isPlatformAdmin}
        platformAdminName={firebaseUser?.displayName || effectiveUser.name}
        platformAdminEmail={firebaseUser?.email || effectiveUser.email}
        pendingAccessCount={effectiveUser.role === 'ADMINISTRATIVO' ? pendingAccessCount : 0}
        pendingPlatformCount={pendingPlatformCount}
        notifications={combinedHeaderNotifications}
        onMarkNotificationRead={async (notifId) => {
          if (orgNotifIds.has(notifId)) {
            await markOrgNotificationReadInFirestore(organization.id, notifId);
          } else if (isPlatformAdmin && firebaseUser) {
            await markPlatformNotificationReadInFirestore(notifId, firebaseUser.uid);
          }
        }}
        onNotificationClick={async (n) => {
          const isOrgNotif = orgNotifIds.has(n.id);
          if (!n.read) {
            if (isOrgNotif) {
              void markOrgNotificationReadInFirestore(organization.id, n.id);
            } else if (isPlatformAdmin && firebaseUser) {
              void markPlatformNotificationReadInFirestore(n.id, firebaseUser.uid);
            }
          }
          if (isOrgNotif && n.type.includes('ACCESS_REQUEST') && effectiveUser.role === 'ADMINISTRATIVO') {
            setAdminTabFocus({ tab: 'requests', nonce: Date.now() });
            setActiveModule('admin');
          } else if (!isOrgNotif && isPlatformAdmin) {
            setPlatformTabFocus({
              tab: n.type.includes('ACCESS_REQUEST') ? 'requests' : 'pending',
              nonce: Date.now(),
            });
            setActiveModule('platform');
          }
        }}
        availableOrgs={availableOrgs}
        onSwitchOrg={async (orgId, targetEnv) => {
          if (!firebaseUser) return;
          await switchActiveOrganization(firebaseUser.uid, orgId, targetEnv);
          await syncFirebaseSession(firebaseUser, { envOverride: targetEnv, sandboxRoleOverride: null });
        }}
      >
        {activeModule === 'dashboard' && (
          <ExecutiveDashboard
            snapshot={snapshot}
            user={effectiveUser}
            filters={filters}
            onChangeFilters={setFilters}
            onResetFilters={resetFilters}
            onOpenProject={openProjectFromElsewhere}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'projects' && (
          <ProjectsModule
            snapshot={snapshot}
            user={effectiveUser}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'programs' && (
          <ProgramsModule
            snapshot={snapshot}
            user={effectiveUser}
            onOpenProject={openProjectFromElsewhere}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'weekly' && (
          <WeeklyReportModule
            snapshot={snapshot}
            user={effectiveUser}
            filters={filters}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'actions' && (
          <ActionPlanModule
            snapshot={snapshot}
            user={effectiveUser}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'critical' && (
          <CriticalPointsModule
            snapshot={snapshot}
            user={effectiveUser}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'decisions' && (
          <DecisionsModule
            snapshot={snapshot}
            user={effectiveUser}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'financial' && (
          <FinancialModule
            snapshot={snapshot}
            user={effectiveUser}
            filters={filters}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'reports' && (
          <ReportsModule
            snapshot={snapshot}
            user={effectiveUser}
            filters={filters}
            onChangeFilters={setFilters}
            onResetFilters={resetFilters}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'history' && effectiveUser.role !== 'VISUALIZADOR' && (
          <HistoryAuditModule snapshot={snapshot} user={effectiveUser} />
        )}

        {activeModule === 'admin' && effectiveUser.role === 'ADMINISTRATIVO' && (
          <AdministrationModule
            snapshot={snapshot}
            user={effectiveUser}
            env={env}
            initialTab={adminTabFocus?.tab}
            focusTabNonce={adminTabFocus?.nonce}
            onOpenWizard={() => setShowOnboarding(true)}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
          />
        )}

        {activeModule === 'platform' && isPlatformAdmin && firebaseUser && (
          <PlatformAdminModule
            actor={{
              uid: firebaseUser.uid,
              name: firebaseUser.displayName || effectiveUser.name,
              email: firebaseUser.email || effectiveUser.email,
            }}
            initialTab={platformTabFocus?.tab}
            focusTabNonce={platformTabFocus?.nonce}
            onRefreshSession={async () => {
              await syncFirebaseSession(auth?.currentUser ?? firebaseUser);
            }}
            onNotify={notify}
            onPendingCountChange={setPendingPlatformCount}
          />
        )}
      </AppShell>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <AppContent />
    </LanguageProvider>
  );
}
