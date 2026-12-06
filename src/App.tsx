import React, { useCallback, useEffect, useState } from 'react';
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
import {
  ApiError,
  apiFetch,
  checkBackendHealth,
  setActiveEnvironment,
  setInMemoryAuthToken,
} from './lib/api';
import { LanguageProvider, useLanguage } from './lib/i18n';
import type {
  AppEnvironment,
  DashboardFilters,
  Organization,
  PortfolioSnapshot,
  UserAccount,
} from './types/ppm';

function AppContent() {
  const { tr } = useLanguage();
  const [env, setEnv] = useState<AppEnvironment>('TEST');
  const [hasOrganizations, setHasOrganizations] = useState(true);
  const [booting, setBooting] = useState(true);
  const [serviceError, setServiceError] = useState<string | null>(null);

  const [user, setUser] = useState<UserAccount | null>(null);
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

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    setToasts((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, type, text }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadPortfolio = useCallback(async (targetEnv?: AppEnvironment) => {
    const data = await apiFetch<PortfolioSnapshot>('/api/portfolio', {
      envOverride: targetEnv,
    });
    setSnapshot(data);
    setOrganization(data.organization);
    setFilters((prev) => ({
      ...prev,
      referencePeriod: prev.referencePeriod || data.organization.currentPeriod,
    }));
    return data;
  }, []);

  const initializeServices = useCallback(
    async (targetEnv: AppEnvironment = env) => {
      setBooting(true);
      setServiceError(null);
      try {
        await checkBackendHealth(targetEnv);

        const session = await apiFetch<{
          authenticated: boolean;
          env: AppEnvironment;
          user: UserAccount | null;
          organization: Organization | null;
        }>('/api/auth/session', { envOverride: targetEnv });

        if (session.authenticated && session.user && session.organization) {
          setEnv(session.env);
          setActiveEnvironment(session.env);
          setUser(session.user);
          setOrganization(session.organization);
          setShowOnboarding(
            session.user.role === 'ADMINISTRATIVO' && !session.organization.onboardingCompleted,
          );
          await loadPortfolio(session.env);
        } else {
          const status = await apiFetch<{ env: AppEnvironment; hasOrganizations: boolean }>(
            `/api/env-status?env=${targetEnv}`,
            { envOverride: targetEnv },
          );
          setHasOrganizations(Boolean(status.hasOrganizations));
        }
      } catch (err) {
        console.error('[ActivePMO Initialization Error]', err);
        const message =
          err instanceof ApiError
            ? err.message
            : tr(
                'Não foi possível conectar aos serviços da aplicação. Verifique a conexão com o servidor e o banco de dados.',
                'Unable to connect to application services. Check server and database connectivity.',
              );
        setServiceError(message);
      } finally {
        setBooting(false);
      }
    },
    [env, loadPortfolio, tr],
  );

  useEffect(() => {
    void initializeServices('TEST');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChangeEnv = async (nextEnv: AppEnvironment) => {
    setEnv(nextEnv);
    setActiveEnvironment(nextEnv);
    setServiceError(null);
    try {
      const status = await apiFetch<{ hasOrganizations: boolean }>(`/api/env-status?env=${nextEnv}`, {
        envOverride: nextEnv,
      });
      setHasOrganizations(Boolean(status.hasOrganizations));
    } catch (err) {
      console.error('[ActivePMO Env Switch Error]', nextEnv, err);
      setHasOrganizations(false);
      if (err instanceof ApiError && (err.code === 'SERVICE_UNAVAILABLE' || err.code === 'NETWORK_UNAVAILABLE')) {
        setServiceError(err.message);
      }
    }
  };

  const handleAuthenticated = async (res: {
    token: string;
    env: AppEnvironment;
    user: UserAccount;
    organization: Organization;
  }) => {
    if (!res || !res.user || !res.organization || !res.token) {
      const invalidMsg = tr(
        'Resposta de autenticação inválida recebida do servidor.',
        'Invalid authentication response received from server.',
      );
      console.error('[ActivePMO Auth Payload Error]', res);
      setServiceError(invalidMsg);
      throw new Error(invalidMsg);
    }

    setServiceError(null);
    setEnv(res.env);
    setActiveEnvironment(res.env);
    setInMemoryAuthToken(res.token);
    setUser(res.user);
    setOrganization(res.organization);
    setFilters({
      referencePeriod: res.organization.currentPeriod,
      unitId: 'ALL',
      programId: 'ALL',
      projectId: 'ALL',
      responsible: 'ALL',
      status: 'ALL',
    });
    setActiveModule('dashboard');
    setSelectedProjectId(null);
    setShowOnboarding(
      res.user.role === 'ADMINISTRATIVO' && !res.organization.onboardingCompleted,
    );
    try {
      await loadPortfolio(res.env);
    } catch (err) {
      console.error('[ActivePMO Portfolio Load Error]', err);
      setInMemoryAuthToken(null);
      setUser(null);
      setOrganization(null);
      setSnapshot(null);
      notify(
        'error',
        err instanceof Error
          ? err.message
          : tr('Falha ao carregar dados do portfólio após login.', 'Failed to load portfolio after login.'),
      );
      throw err;
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setInMemoryAuthToken(null);
    setUser(null);
    setOrganization(null);
    setSnapshot(null);
    setShowOnboarding(false);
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
                'Inicializando serviços, autenticação e conexão com a base de dados...',
                'Initializing services, authentication, and database connection...',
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

  if (!user || !organization || !snapshot) {
    return (
      <>
        <AuthScreen
          env={env}
          onChangeEnv={handleChangeEnv}
          hasOrganizations={hasOrganizations}
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
          serviceError={serviceError}
          onRetryConnection={() => initializeServices(env)}
          onAuthenticated={handleAuthenticated}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (showOnboarding && user.role === 'ADMINISTRATIVO') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
        <OnboardingWizard
          snapshot={snapshot}
          onRefresh={async () => {
            await loadPortfolio(env);
          }}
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
        user={user}
        organization={organization}
        env={env}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onLogout={handleLogout}
      >
        {activeModule === 'dashboard' && (
          <ExecutiveDashboard
            snapshot={snapshot}
            user={user}
            filters={filters}
            onChangeFilters={setFilters}
            onResetFilters={resetFilters}
            onOpenProject={openProjectFromElsewhere}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'projects' && (
          <ProjectsModule
            snapshot={snapshot}
            user={user}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'programs' && (
          <ProgramsModule
            snapshot={snapshot}
            user={user}
            onOpenProject={openProjectFromElsewhere}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'weekly' && (
          <WeeklyReportModule
            snapshot={snapshot}
            user={user}
            filters={filters}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'actions' && (
          <ActionPlanModule
            snapshot={snapshot}
            user={user}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'critical' && (
          <CriticalPointsModule
            snapshot={snapshot}
            user={user}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'decisions' && (
          <DecisionsModule
            snapshot={snapshot}
            user={user}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'financial' && (
          <FinancialModule
            snapshot={snapshot}
            user={user}
            filters={filters}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'reports' && (
          <ReportsModule
            snapshot={snapshot}
            user={user}
            filters={filters}
            onChangeFilters={setFilters}
            onResetFilters={resetFilters}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
            onNotify={notify}
          />
        )}

        {activeModule === 'history' && <HistoryAuditModule snapshot={snapshot} />}

        {activeModule === 'admin' && user.role === 'ADMINISTRATIVO' && (
          <AdministrationModule
            snapshot={snapshot}
            env={env}
            onOpenWizard={() => setShowOnboarding(true)}
            onRefresh={async () => {
              await loadPortfolio(env);
            }}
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
