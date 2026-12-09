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
  Bell,
} from 'lucide-react';
import { formatDateTimeBR, formatIsoWeekLabel } from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import type { MembershipSummary } from '../../lib/ppmService';
import type { AppEnvironment, Organization, OrgNotification, UserAccount } from '../../types/ppm';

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
  | 'admin'
  | 'platform';

const NAV_ITEMS: Array<{
  id: NavModule;
  labelPt: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
  hideForViewer?: boolean;
  platformOnly?: boolean;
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
  { id: 'history', labelPt: 'Histórico', labelEn: 'Audit History', icon: History, hideForViewer: true },
  { id: 'admin', labelPt: 'Administração', labelEn: 'Administration', icon: Settings, adminOnly: true },
  { id: 'platform', labelPt: 'Console Plataforma', labelEn: 'Platform Console', icon: Layers, platformOnly: true },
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
  isPlatformAdmin = false,
  platformOnlyMode = false,
  platformAdminName = '',
  platformAdminEmail = '',
  pendingAccessCount = 0,
  pendingPlatformCount = 0,
  notifications = [],
  onMarkNotificationRead,
  onNotificationClick,
  availableOrgs = [],
  onSwitchOrg,
  children,
}: {
  activeModule: NavModule;
  onSelectModule: (m: NavModule) => void;
  user: UserAccount | null;
  organization: Organization | null;
  env: AppEnvironment;
  darkMode: boolean;
  onToggleDark: () => void;
  onLogout: () => void;
  isPlatformAdmin?: boolean;
  platformOnlyMode?: boolean;
  platformAdminName?: string;
  platformAdminEmail?: string;
  pendingAccessCount?: number;
  pendingPlatformCount?: number;
  notifications?: OrgNotification[];
  onMarkNotificationRead?: (id: string) => Promise<void> | void;
  onNotificationClick?: (notif: OrgNotification) => Promise<void> | void;
  availableOrgs?: MembershipSummary[];
  onSwitchOrg?: (orgId: string, orgEnv: AppEnvironment) => Promise<void> | void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const { lang, toggleLang, tr, trEnum } = useLanguage();

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (platformOnlyMode) return item.id === 'platform';
    if (item.platformOnly) return isPlatformAdmin;
    if (item.adminOnly && user?.role !== 'ADMINISTRATIVO') return false;
    if (item.hideForViewer && user?.role === 'VISUALIZADOR') return false;
    return true;
  });

  const activeItem = NAV_ITEMS.find((i) => i.id === activeModule);
  const activeLabel = activeItem ? tr(activeItem.labelPt, activeItem.labelEn) : '';
  const unreadNotifs = notifications.filter((n) => !n.read);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0F2942] dark:bg-slate-900 text-white border-r border-slate-800">
      <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-400/30 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-sky-300" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-base font-bold tracking-tight truncate">ActivePMO</div>
            <div className="text-[11px] text-slate-300 truncate">
              {organization ? `${organization.code} · ${env}` : tr('Plataforma Global', 'Global Platform')}
            </div>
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

      {availableOrgs.length > 1 && organization && onSwitchOrg && (
        <div className="px-3 pt-3">
          <select
            value={organization.id}
            onChange={(e) => {
              const target = availableOrgs.find((o) => o.organizationId === e.target.value);
              if (target) {
                void onSwitchOrg(target.organizationId, target.env);
              }
            }}
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950/60 border border-white/15 text-[11px] text-slate-100"
          >
            {availableOrgs.map((o) => (
              <option key={o.organizationId} value={o.organizationId}>
                {o.orgCode} · {o.orgName} ({o.env})
              </option>
            ))}
          </select>
        </div>
      )}

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeModule === item.id;
          const badgeCount =
            item.id === 'admin' ? pendingAccessCount : item.id === 'platform' ? pendingPlatformCount : 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectModule(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{tr(item.labelPt, item.labelEn)}</span>
              </span>
              {badgeCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold shrink-0">
                  {badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 space-y-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white truncate">
            {user?.name || platformAdminName || tr('Administrador da Plataforma', 'Platform Admin')}
          </div>
          <div className="text-[11px] text-slate-300 truncate">
            {user ? `${trEnum(user.role)} · ${user.email}` : `PLATFORM ADMIN · ${platformAdminEmail}`}
          </div>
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
                <span className="truncate">
                  {organization?.name || tr('ActivePMO · Administração Global', 'ActivePMO · Global Administration')}
                </span>
                <span aria-hidden="true">/</span>
                <span className="font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  {activeLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            {organization && (
              <span className="hidden md:inline text-xs font-mono text-slate-500 dark:text-slate-400 px-2">
                {formatIsoWeekLabel(organization.currentPeriod, lang)} · {env}
              </span>
            )}

            {(organization || platformOnlyMode || notifications.length > 0) && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((o) => !o)}
                  aria-label={tr('Notificações', 'Notifications')}
                  className="relative inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {unreadNotifs.length > 0 && (
                    <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded-full bg-amber-500 text-white text-[10px] font-bold flex items-center justify-center">
                      {unreadNotifs.length}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 max-h-96 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg z-40">
                    <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-semibold">
                      <span>{tr('Notificações', 'Notifications')}</span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {notifications.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        {tr('Nenhuma notificação recente.', 'No recent notifications.')}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {notifications.slice(0, 12).map((n) => (
                          <div
                            key={n.id}
                            onClick={() => {
                              setNotifOpen(false);
                              if (onNotificationClick) {
                                void onNotificationClick(n);
                              } else if (!n.read && onMarkNotificationRead) {
                                void onMarkNotificationRead(n.id);
                              }
                            }}
                            className={`p-3 text-xs space-y-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${n.read ? 'opacity-65' : 'bg-sky-50/50 dark:bg-sky-950/20'}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-semibold text-[#0F2942] dark:text-white">{n.title}</span>
                              {!n.read && onMarkNotificationRead && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void onMarkNotificationRead(n.id);
                                  }}
                                  className="text-[10px] text-sky-600 font-semibold shrink-0 hover:underline"
                                >
                                  {tr('Lida', 'Read')}
                                </button>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">{n.message}</p>
                            <div className="text-[10px] text-slate-400">{formatDateTimeBR(n.createdAt, lang)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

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
