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
import { WeeklyReportModule } from './components/modules/WeeklyReportModule';
import { OnboardingWizard } from './components/onboarding/OnboardingWizard';
import { ToastContainer, type ToastMessage } from './components/ui/ToastAndModal';
import { auth, firebaseInitError, testConnection } from './lib/firebase';
import { LanguageProvider, useLanguage } from './lib/i18n';
import {
  formatReadableFirebaseError,
  loadPortfolioSnapshotFromFirestore,
  resolveUserSession,
  signOutFirebase,
} from './lib/ppmService';
import type {
  AppEnvironment,
  DashboardFilters,
  Organization,
  PortfolioSnapshot,
  UserAccount,
  UserRole,
} from './types/ppm';

function AppContent() {
  const { tr } = useLanguage();
  const [env, setEnv] = useState<AppEnvironment>('TEST');
  const [booting, setBooting] = useState(true);
  const [serviceError, setServiceError] = useState<string | null>(firebaseInitError);

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [needsOrg, setNeedsOrg] = useState(false);

  const [user, setUser] = useState<UserAccount | null>(null);
  const [sandboxRoleOverride, setSandboxRoleOverride] = useState<UserRole | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [snapshot, setSnapshot] = useState<PortfolioSnapshot | null>(null);

  const [activeModule, setActiveModule] = useState<NavModule>('dashboard');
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
      setFilters((prev) => ({
        ...prev,
        referencePeriod: prev.referencePeriod || data.organization.currentPeriod,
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

        if (session.status === 'authenticated' && session.user && session.organization) {
          setEnv(session.env);
          setUser(session.user);
          setOrganization(session.organization);
          setShowOnboarding(
            session.user.role === 'ADMINISTRATIVO' && !session.organization.onboardingCompleted,
          );
          setFilters((prev) => ({
            referencePeriod: prev.referencePeriod || session.organization!.currentPeriod,
            unitId: prev.unitId || 'ALL',
            programId: prev.programId || 'ALL',
            projectId: prev.projectId || 'ALL',
            responsible: prev.responsible || 'ALL',
            status: prev.status || 'ALL',
          }));
          await loadPortfolio(session.organization.id, session.user);
        } else {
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
  };

  const resetFilters = () => {
    setFilters({
      referencePeriod: organization?.currentPeriod ?? '',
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

  if (!user || !organization || !snapshot || needsVerification || needsOrg) {
    return (
      <>
        <AuthScreen
          env={env}
          onChangeEnv={handleChangeEnv}
          firebaseUser={firebaseUser}
          needsVerification={needsVerification}
          needsOrg={needsOrg}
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

  return (
    <>
      <AppShell
        activeModule={activeModule}
        onSelectModule={(m) => {
          setActiveModule(m);
          if (m !== 'projects') setSelectedProjectId(null);
        }}
        user={effectiveUser}
        organization={organization}
        env={env}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onLogout={handleLogout}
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

        {activeModule === 'history' && <HistoryAuditModule snapshot={snapshot} />}

        {activeModule === 'admin' && effectiveUser.role === 'ADMINISTRATIVO' && (
          <AdministrationModule
            snapshot={snapshot}
            user={effectiveUser}
            env={env}
            onOpenWizard={() => setShowOnboarding(true)}
            onRefresh={refreshActivePortfolio}
            onNotify={notify}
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
