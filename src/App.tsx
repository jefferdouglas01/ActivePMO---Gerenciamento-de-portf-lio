import React, { useCallback, useEffect, useState } from 'react';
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
import { apiFetch, setActiveEnvironment, setInMemoryAuthToken } from './lib/api';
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

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const session = await apiFetch<{
          authenticated: boolean;
          env: AppEnvironment;
          user: UserAccount | null;
          organization: Organization | null;
        }>('/api/auth/session');

        if (!mounted) return;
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
            `/api/env-status?env=${env}`,
            { envOverride: env },
          );
          if (mounted) setHasOrganizations(status.hasOrganizations);
        }
      } catch {
        // Ignora erro inicial e exibe tela de autenticação
      } finally {
        if (mounted) setBooting(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChangeEnv = async (nextEnv: AppEnvironment) => {
    setEnv(nextEnv);
    setActiveEnvironment(nextEnv);
    try {
      const status = await apiFetch<{ hasOrganizations: boolean }>(`/api/env-status?env=${nextEnv}`, {
        envOverride: nextEnv,
      });
      setHasOrganizations(status.hasOrganizations);
    } catch {
      setHasOrganizations(false);
    }
  };

  const handleAuthenticated = async (res: {
    token: string;
    env: AppEnvironment;
    user: UserAccount;
    organization: Organization;
  }) => {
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
    await loadPortfolio(res.env);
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
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm text-slate-600 dark:text-slate-300 font-medium">
          {tr('Carregando plataforma ActivePMO...', 'Loading ActivePMO platform...')}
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
