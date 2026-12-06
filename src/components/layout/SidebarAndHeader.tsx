import React, { useState } from 'react';
import {
  LayoutDashboard,
  FolderKanban,
  Layers3,
  ClipboardCheck,
  ListChecks,
  AlertTriangle,
  Gavel,
  Wallet,
  FileBarChart2,
  History,
  Settings,
  Sun,
  Moon,
  Globe,
  LogOut,
  Menu,
  X,
  Layers,
} from 'lucide-react';
import { useLanguage } from '../../lib/i18n';
import type { AppEnvironment, Organization, UserAccount } from '../../types/ppm';

export type NavModule =
  | 'dashboard'
  | 'projects'
  | 'programs'
  | 'weekly'
  | 'actions'
  | 'critical'
  | 'decisions'
  | 'financial'
  | 'reports'
  | 'history'
  | 'admin';

const NAV_ITEMS: Array<{
  id: NavModule;
  labelPt: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}> = [
  { id: 'dashboard', labelPt: 'Visão Executiva', labelEn: 'Executive Overview', icon: LayoutDashboard },
  { id: 'projects', labelPt: 'Projetos', labelEn: 'Projects', icon: FolderKanban },
  { id: 'programs', labelPt: 'Programas', labelEn: 'Programs', icon: Layers3 },
  { id: 'weekly', labelPt: 'Reporte Semanal', labelEn: 'Weekly Report', icon: ClipboardCheck },
  { id: 'actions', labelPt: 'Plano de Ação', labelEn: 'Action Plan', icon: ListChecks },
  { id: 'critical', labelPt: 'Pontos Críticos', labelEn: 'Critical Points', icon: AlertTriangle },
  { id: 'decisions', labelPt: 'Decisões', labelEn: 'Decisions', icon: Gavel },
  { id: 'financial', labelPt: 'Financeiro', labelEn: 'Financials', icon: Wallet },
  { id: 'reports', labelPt: 'Relatórios', labelEn: 'Reports', icon: FileBarChart2 },
  { id: 'history', labelPt: 'Histórico', labelEn: 'Audit History', icon: History },
  { id: 'admin', labelPt: 'Administração', labelEn: 'Administration', icon: Settings, adminOnly: true },
];

export function AppShell({
  activeModule,
  onSelectModule,
  user,
  organization,
  env,
  darkMode,
  onToggleDark,
  onLogout,
  children,
}: {
  activeModule: NavModule;
  onSelectModule: (m: NavModule) => void;
  user: UserAccount;
  organization: Organization;
  env: AppEnvironment;
  darkMode: boolean;
  onToggleDark: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { lang, toggleLang, tr, trEnum } = useLanguage();

  const visibleItems = NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'ADMINISTRATIVO');
  const activeItem = NAV_ITEMS.find((i) => i.id === activeModule);
  const activeLabel = activeItem ? tr(activeItem.labelPt, activeItem.labelEn) : '';

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0F2942] dark:bg-slate-900 text-white border-r border-slate-800">
      <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-400/30 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-sky-300" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-base font-bold tracking-tight truncate">ActivePMO</div>
            <div className="text-[11px] text-slate-300 truncate">{organization.code} · {env}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 text-slate-300 hover:text-white"
          aria-label={tr('Fechar menu', 'Close menu')}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectModule(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{tr(item.labelPt, item.labelEn)}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 space-y-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white truncate">{user.name}</div>
          <div className="text-[11px] text-slate-300 truncate">{trEnum(user.role)} · {user.email}</div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          {tr('Encerrar Sessão', 'Sign Out')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div className="flex-1 bg-slate-950/60" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              aria-label={tr('Abrir navegação', 'Open navigation')}
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="truncate">{organization.name}</span>
                <span aria-hidden="true">/</span>
                <span className="font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  {activeLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline text-xs font-mono text-slate-500 dark:text-slate-400 px-2">
              {tr('Período', 'Period')} {organization.currentPeriod} · {env}
            </span>
            <button
              type="button"
              onClick={toggleLang}
              title={lang === 'pt' ? 'Switch to English' : 'Mudar para Português'}
              aria-label={lang === 'pt' ? 'Switch to English' : 'Mudar para Português'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{lang === 'pt' ? 'English' : 'Português'}</span>
              <span className="sm:hidden">{lang === 'pt' ? 'EN' : 'PT'}</span>
            </button>
            <button
              type="button"
              onClick={onToggleDark}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">
                {darkMode ? tr('Claro', 'Light') : tr('Escuro', 'Dark')}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
