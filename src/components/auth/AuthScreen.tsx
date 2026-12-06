import React, { useState } from 'react';
import {
  ShieldCheck,
  Building2,
  KeyRound,
  Sun,
  Moon,
  Globe,
  ArrowRight,
  Layers,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, getConfiguredApiBaseUrl, setActiveEnvironment, setInMemoryAuthToken } from '../../lib/api';
import { useLanguage } from '../../lib/i18n';
import type { AppEnvironment, Organization, UserAccount, UserRole } from '../../types/ppm';
import { CURRENCIES } from '../../types/ppm';

interface AuthResult {
  token: string;
  env: AppEnvironment;
  user: UserAccount;
  organization: Organization;
}

export function AuthScreen({
  env,
  onChangeEnv,
  hasOrganizations,
  darkMode,
  onToggleDark,
  serviceError,
  onRetryConnection,
  onAuthenticated,
}: {
  env: AppEnvironment;
  onChangeEnv: (env: AppEnvironment) => void;
  hasOrganizations: boolean;
  darkMode: boolean;
  onToggleDark: () => void;
  serviceError?: string | null;
  onRetryConnection?: () => Promise<void> | void;
  onAuthenticated: (result: AuthResult) => Promise<void> | void;
}) {
  const { lang, toggleLang, tr } = useLanguage();
  const [retryingConn, setRetryingConn] = useState(false);
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>(
    env === 'OFFICIAL' && !hasOrganizations ? 'register' : 'login',
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [orgCode, setOrgCode] = useState('');

  // Register org state
  const [regOrgCode, setRegOrgCode] = useState('');
  const [regOrgName, setRegOrgName] = useState('');
  const [regTaxId, setRegTaxId] = useState('');
  const [regSegment, setRegSegment] = useState('');
  const [regCurrency, setRegCurrency] = useState('BRL');
  const [regAdminName, setRegAdminName] = useState('');
  const [regAdminEmail, setRegAdminEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  // Reset password state
  const [resetEmail, setResetEmail] = useState('');
  const [resetOrgCode, setResetOrgCode] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPass, setResetNewPass] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');

  const switchEnv = (nextEnv: AppEnvironment) => {
    setActiveEnvironment(nextEnv);
    onChangeEnv(nextEnv);
    setError(null);
    setInfoMsg(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<AuthResult>('/api/auth/login', {
        method: 'POST',
        envOverride: env,
        body: JSON.stringify({ email, password, orgCode }),
      });
      setInMemoryAuthToken(res.token);
      await onAuthenticated(res);
    } catch (err) {
      console.error('[ActivePMO Login Error]', err);
      setError(err instanceof Error ? err.message : tr('Falha ao autenticar.', 'Authentication failed.'));
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (role: UserRole) => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<AuthResult>('/api/auth/demo-login', {
        method: 'POST',
        envOverride: 'TEST',
        body: JSON.stringify({ role }),
      });
      setInMemoryAuthToken(res.token);
      await onAuthenticated(res);
    } catch (err) {
      console.error('[ActivePMO Sandbox Login Error]', err);
      setError(err instanceof Error ? err.message : tr('Falha no acesso Sandbox.', 'Sandbox login failed.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<AuthResult>('/api/auth/register-org', {
        method: 'POST',
        envOverride: env,
        body: JSON.stringify({
          orgCode: regOrgCode,
          orgName: regOrgName,
          taxId: regTaxId,
          segment: regSegment,
          baseCurrency: regCurrency,
          adminName: regAdminName,
          adminEmail: regAdminEmail,
          password: regPassword,
        }),
      });
      setInMemoryAuthToken(res.token);
      await onAuthenticated(res);
    } catch (err) {
      console.error('[ActivePMO Register Organization Error]', err);
      setError(err instanceof Error ? err.message : tr('Erro ao registrar organização.', 'Failed to register organization.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string; sandboxResetCode?: string }>(
        '/api/auth/request-password-reset',
        {
          method: 'POST',
          envOverride: env,
          body: JSON.stringify({ email: resetEmail, orgCode: resetOrgCode }),
        },
      );
      setInfoMsg(res.message);
      if (res.sandboxResetCode) setResetCode(res.sandboxResetCode);
      setResetStep('confirm');
    } catch (err) {
      console.error('[ActivePMO Reset Request Error]', err);
      setError(err instanceof Error ? err.message : tr('Erro ao solicitar recuperação.', 'Failed to request reset.'));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        envOverride: env,
        body: JSON.stringify({ email: resetEmail, code: resetCode, newPassword: resetNewPass }),
      });
      setInfoMsg(res.message);
      setMode('login');
      setEmail(resetEmail);
      setResetStep('request');
    } catch (err) {
      console.error('[ActivePMO Reset Confirm Error]', err);
      setError(err instanceof Error ? err.message : tr('Erro ao redefinir senha.', 'Failed to reset password.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex flex-col justify-between p-4 sm:p-8">
      <div className="max-w-6xl w-full mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#0F2942] text-white flex items-center justify-center">
            <Layers className="w-5 h-5" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight text-[#0F2942] dark:text-white">
            ActivePMO
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleLang}
            title={lang === 'pt' ? 'Switch to English' : 'Mudar para Português'}
            aria-label={lang === 'pt' ? 'Switch to English' : 'Mudar para Português'}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Globe className="w-4 h-4" />
            {lang === 'pt' ? 'English' : 'Português'}
          </button>
          <button
            type="button"
            onClick={onToggleDark}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {darkMode ? tr('Modo Claro', 'Light Mode') : tr('Modo Escuro', 'Dark Mode')}
          </button>
        </div>
      </div>

      <div className="max-w-5xl w-full mx-auto my-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Coluna Esquerda: Contexto Executivo & Seletor de Ambiente */}
        <div className="lg:col-span-5 bg-[#0F2942] text-white rounded-xl p-8 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-sky-300 tracking-wide">
              {tr('GOVERNANÇA DE PORTFÓLIO', 'PORTFOLIO GOVERNANCE')}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold mt-2 leading-tight">
              {tr(
                'Gestão Executiva e Controle de Projetos',
                'Executive Project Management & Control',
              )}
            </h1>
            <p className="text-sm text-slate-300 mt-4 leading-relaxed">
              {tr(
                'Transformando informações em decisões, e projetos em resultados.',
                'Turning information into decisions, and projects into results.',
              )}
            </p>

            <div className="mt-8 pt-6 border-t border-white/15">
              <p className="text-xs font-semibold text-sky-200 mb-3">
                {tr('AMBIENTE DE OPERAÇÃO', 'OPERATING ENVIRONMENT')}
              </p>
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-900/50 rounded-lg border border-white/10">
                <button
                  type="button"
                  onClick={() => switchEnv('TEST')}
                  className={`px-3 py-2 rounded-md text-xs font-semibold transition-colors ${
                    env === 'TEST'
                      ? 'bg-sky-500 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  TEST (Sandbox)
                </button>
                <button
                  type="button"
                  onClick={() => switchEnv('OFFICIAL')}
                  className={`px-3 py-2 rounded-md text-xs font-semibold transition-colors ${
                    env === 'OFFICIAL'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tr('OFFICIAL (Produção)', 'OFFICIAL (Production)')}
                </button>
              </div>
              <p className="text-xs text-slate-300 mt-3 leading-relaxed">
                {env === 'TEST'
                  ? tr(
                      'Ambiente TEST isolado com organização demonstrativa pronta para validar todos os fluxos, filtros, relatórios e permissões.',
                      'Isolated TEST environment with a demo organization ready to validate all workflows, filters, reports, and permissions.',
                    )
                  : tr(
                      'Ambiente OFFICIAL com banco independente e limpo: zero unidades ou dados fictícios pré-cadastrados.',
                      'OFFICIAL environment with an independent clean database: zero pre-seeded units or sample data.',
                    )}
              </p>
            </div>
          </div>

          {env === 'TEST' && (
            <div className="mt-8 pt-6 border-t border-white/15">
              <p className="text-xs font-semibold text-sky-200 mb-2.5">
                {tr('ACESSO RÁPIDO SANDBOX (APENAS TEST)', 'SANDBOX QUICK ACCESS (TEST ONLY)')}
              </p>
              <div className="space-y-2">
                {(
                  [
                    {
                      role: 'ADMINISTRATIVO' as UserRole,
                      label: tr('PMO / Administrador', 'PMO / Administrator'),
                      desc: tr('Acesso total, unidades, usuários e financeiro', 'Full access, units, users & financials'),
                    },
                    {
                      role: 'USUÁRIO' as UserRole,
                      label: tr('Gerente de Projetos', 'Project Manager'),
                      desc: tr('Projetos autorizados, reporte semanal e ações', 'Authorized projects, weekly reports & actions'),
                    },
                    {
                      role: 'VISUALIZADOR' as UserRole,
                      label: tr('Diretoria (Visualizador)', 'Executive Board (Viewer)'),
                      desc: tr('Dashboards executivos, filtros e exportações', 'Executive dashboards, filters & exports'),
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.role}
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemoLogin(item.role)}
                    className="w-full text-left px-3.5 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 transition-colors flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="text-xs font-semibold text-white">{item.label}</div>
                      <div className="text-[11px] text-slate-300">{item.desc}</div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-sky-300 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Coluna Direita: Formulários de Acesso / Cadastro / Recuperação */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col justify-center">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-4 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'login'
                  ? 'bg-[#0F2942] text-white dark:bg-sky-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tr('Entrar no Sistema', 'Sign In')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'register'
                  ? 'bg-[#0F2942] text-white dark:bg-sky-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tr('Nova Organização / Primeiro Acesso', 'New Organization / Setup')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('reset');
                setError(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'reset'
                  ? 'bg-[#0F2942] text-white dark:bg-sky-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tr('Recuperar Senha', 'Reset Password')}
            </button>
          </div>

          {serviceError && (
            <div className="mb-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1">
                  <div className="font-semibold">
                    {tr('Serviço de dados / autenticação indisponível no momento', 'Data / authentication service currently unavailable')}
                  </div>
                  <p className="leading-relaxed">{serviceError}</p>
                  <p className="text-[11px] opacity-80">
                    {getConfiguredApiBaseUrl()
                      ? `${tr('Endpoint configurado:', 'Configured endpoint:')} ${getConfiguredApiBaseUrl()}`
                      : tr(
                          'Se publicado de forma estática no Netlify, configure a variável de ambiente VITE_API_BASE_URL com a URL do servidor backend.',
                          'If deployed statically on Netlify, set the VITE_API_BASE_URL environment variable to your backend server URL.',
                        )}
                  </p>
                </div>
              </div>
              {onRetryConnection && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={retryingConn}
                    onClick={async () => {
                      setRetryingConn(true);
                      try {
                        await onRetryConnection();
                      } finally {
                        setRetryingConn(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-[11px] font-semibold"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${retryingConn ? 'animate-spin' : ''}`} />
                    {retryingConn
                      ? tr('Verificando...', 'Checking...')
                      : tr('Verificar Conexão Novamente', 'Retry Connection')}
                  </button>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="mb-4 px-4 py-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="mb-4 px-4 py-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
              {infoMsg}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                  {tr(`Autenticação Corporativa (${env})`, `Enterprise Sign In (${env})`)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {env === 'OFFICIAL' && !hasOrganizations
                    ? tr(
                        'Nenhuma organização configurada ainda no ambiente OFFICIAL. Utilize "Nova Organização" para iniciar.',
                        'No organization configured in OFFICIAL yet. Use "New Organization" to get started.',
                      )
                    : tr('Acesse com suas credenciais organizacionais.', 'Sign in with your organizational credentials.')}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {tr('E-mail Corporativo', 'Corporate Email')}
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {tr('Senha', 'Password')}
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {tr('Código da Empresa (opcional se seu e-mail for único)', 'Organization Code (optional if email is unique)')}
                </label>
                <input
                  type="text"
                  value={orgCode}
                  onChange={(e) => setOrgCode(e.target.value.toUpperCase())}
                  placeholder="Ex: ACME"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <ShieldCheck className="w-4 h-4" />
                {loading
                  ? tr('Validando acesso...', 'Validating access...')
                  : tr(`Acessar Ambiente ${env}`, `Sign In to ${env}`)}
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegisterOrg} className="space-y-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                  {tr(`Configurar Nova Organização (${env})`, `Create New Organization (${env})`)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {tr(
                    'Cria um ambiente isolado para sua empresa e abre o assistente de configuração inicial.',
                    'Creates an isolated tenant workspace for your company and launches the initial setup wizard.',
                  )}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Código Único *', 'Unique Code *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={regOrgCode}
                    onChange={(e) => setRegOrgCode(e.target.value.toUpperCase())}
                    placeholder="Ex: EMP01"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Razão Social / Nome da Empresa *', 'Company Name *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={regOrgName}
                    onChange={(e) => setRegOrgName(e.target.value)}
                    placeholder="Ex: Atlantic Engineering Corp."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('CNPJ / ID Fiscal', 'Tax ID')}
                  </label>
                  <input
                    type="text"
                    value={regTaxId}
                    onChange={(e) => setRegTaxId(e.target.value)}
                    placeholder="00.000.000/0001-00"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Segmento', 'Industry')}
                  </label>
                  <input
                    type="text"
                    value={regSegment}
                    onChange={(e) => setRegSegment(e.target.value)}
                    placeholder={tr('Indústria, Energia, TI...', 'Manufacturing, Energy, IT...')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Moeda Base', 'Base Currency')}
                  </label>
                  <select
                    value={regCurrency}
                    onChange={(e) => setRegCurrency(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Nome do Administrador (PMO) *', 'Administrator Name (PMO) *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={regAdminName}
                    onChange={(e) => setRegAdminName(e.target.value)}
                    placeholder={tr('Seu nome completo', 'Full name')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('E-mail do Administrador *', 'Administrator Email *')}
                  </label>
                  <input
                    type="email"
                    required
                    value={regAdminEmail}
                    onChange={(e) => setRegAdminEmail(e.target.value)}
                    placeholder="admin@company.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Senha de Acesso (mínimo 6 caracteres) *', 'Password (minimum 6 characters) *')}
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <Building2 className="w-4 h-4" />
                {loading
                  ? tr('Criando organização...', 'Creating organization...')
                  : tr('Criar Organização e Iniciar Assistente', 'Create Organization & Start Wizard')}
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <div className="space-y-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                  {tr(`Recuperação de Senha (${env})`, `Password Recovery (${env})`)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {tr(
                    'Solicite um código de verificação de uso único ou insira o código fornecido pelo administrador.',
                    'Request a one-time verification code or enter the code provided by your administrator.',
                  )}
                </p>
              </div>

              {resetStep === 'request' ? (
                <form onSubmit={handleRequestReset} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {tr('E-mail Cadastrado', 'Registered Email')}
                    </label>
                    <input
                      type="email"
                      required
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {tr('Código da Empresa (opcional)', 'Organization Code (optional)')}
                    </label>
                    <input
                      type="text"
                      value={resetOrgCode}
                      onChange={(e) => setResetOrgCode(e.target.value.toUpperCase())}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={loading}
                      className="flex-1 py-2.5 px-4 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold flex items-center justify-center gap-2"
                    >
                      <KeyRound className="w-4 h-4" />
                      {tr('Gerar Código de Recuperação', 'Generate Recovery Code')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetStep('confirm')}
                      className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      {tr('Já tenho um código', 'I already have a code')}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleConfirmReset} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {tr('E-mail', 'Email')}
                    </label>
                    <input
                      type="email"
                      required
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {tr('Código de Verificação', 'Verification Code')}
                    </label>
                    <input
                      type="text"
                      required
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value.toUpperCase())}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {tr('Nova Senha (mínimo 6 caracteres)', 'New Password (minimum 6 characters)')}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={resetNewPass}
                      onChange={(e) => setResetNewPass(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#0F2942] dark:bg-sky-600 text-white text-sm font-semibold"
                  >
                    {tr('Confirmar Nova Senha', 'Confirm New Password')}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500 dark:text-slate-400">
        {tr(
          'ActivePMO · Isolamento lógico por organização e separação completa entre ambientes TEST e OFFICIAL',
          'ActivePMO · Logical isolation by organization with complete separation between TEST and OFFICIAL environments',
        )}
      </div>
    </div>
  );
}
