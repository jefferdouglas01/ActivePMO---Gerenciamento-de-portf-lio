import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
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
  MailCheck,
  LogOut,
  CheckCircle2,
} from 'lucide-react';
import { getFirebaseDiagnostics } from '../../lib/firebase';
import { useLanguage } from '../../lib/i18n';
import {
  ensureSandboxWorkspaceInFirestore,
  formatReadableFirebaseError,
  registerOrganizationInFirebase,
  reloadFirebaseUser,
  resendVerificationEmail,
  sendFirebasePasswordReset,
  signInWithEmailFirebase,
  signInWithGoogleFirebase,
  signOutFirebase,
} from '../../lib/ppmService';
import type { AppEnvironment, UserRole } from '../../types/ppm';
import { CURRENCIES } from '../../types/ppm';

export function AuthScreen({
  env,
  onChangeEnv,
  firebaseUser,
  needsVerification,
  needsOrg,
  darkMode,
  onToggleDark,
  serviceError,
  onRetryConnection,
  onSessionSynced,
}: {
  env: AppEnvironment;
  onChangeEnv: (env: AppEnvironment) => void;
  firebaseUser: FirebaseUser | null;
  needsVerification: boolean;
  needsOrg: boolean;
  darkMode: boolean;
  onToggleDark: () => void;
  serviceError?: string | null;
  onRetryConnection?: () => Promise<void> | void;
  onSessionSynced: (opts?: {
    envOverride?: AppEnvironment;
    orgCodeHint?: string;
    sandboxRoleOverride?: UserRole | null;
  }) => Promise<void> | void;
}) {
  const { lang, toggleLang, tr } = useLanguage();
  const [retryingConn, setRetryingConn] = useState(false);
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>(
    needsOrg ? 'register' : 'login',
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
  const [regAdminName, setRegAdminName] = useState(firebaseUser?.displayName || '');
  const [regAdminEmail, setRegAdminEmail] = useState(firebaseUser?.email || '');
  const [regPassword, setRegPassword] = useState('');

  // Reset password state
  const [resetEmail, setResetEmail] = useState('');

  const diag = getFirebaseDiagnostics();

  useEffect(() => {
    if (firebaseUser) {
      if (firebaseUser.displayName && !regAdminName) {
        setRegAdminName(firebaseUser.displayName);
      }
      if (firebaseUser.email && !regAdminEmail) {
        setRegAdminEmail(firebaseUser.email);
      }
    }
  }, [firebaseUser, regAdminName, regAdminEmail]);

  useEffect(() => {
    if (needsOrg) {
      setMode('register');
    }
  }, [needsOrg]);

  const switchEnv = (nextEnv: AppEnvironment) => {
    onChangeEnv(nextEnv);
    setError(null);
    setInfoMsg(null);
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await signInWithGoogleFirebase();
      await onSessionSynced({ envOverride: env, sandboxRoleOverride: null });
    } catch (err) {
      console.error('[ActivePMO Google Sign-In Error]', err);
      setError(
        formatReadableFirebaseError(
          err,
          tr('Falha ao autenticar com Google.', 'Google authentication failed.'),
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const signedUser = await signInWithEmailFirebase(email, password);
      await onSessionSynced({
        envOverride: env,
        orgCodeHint: orgCode.trim() || undefined,
        sandboxRoleOverride: null,
      });
      if (!signedUser.emailVerified) {
        setInfoMsg(
          tr(
            'Seu e-mail ainda aguarda verificação. Confira sua caixa de entrada ou use o login com Google.',
            'Your email still awaits verification. Check your inbox or sign in with Google.',
          ),
        );
      }
    } catch (err) {
      console.error('[ActivePMO Login Error]', err);
      setError(
        formatReadableFirebaseError(err, tr('Falha ao autenticar.', 'Authentication failed.')),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSandboxAccess = async (role: UserRole) => {
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      let activeUser = firebaseUser;
      if (!activeUser || !activeUser.emailVerified) {
        activeUser = await signInWithGoogleFirebase();
      }
      await ensureSandboxWorkspaceInFirestore(activeUser);
      await onSessionSynced({
        envOverride: 'TEST',
        sandboxRoleOverride: role,
      });
    } catch (err) {
      console.error('[ActivePMO Sandbox Access Error]', err);
      setError(
        formatReadableFirebaseError(
          err,
          tr('Falha ao iniciar o ambiente Sandbox TEST.', 'Failed to initialize Sandbox TEST.'),
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await registerOrganizationInFirebase({
        orgCode: regOrgCode,
        orgName: regOrgName,
        taxId: regTaxId,
        segment: regSegment,
        baseCurrency: regCurrency,
        adminName: regAdminName,
        adminEmail: regAdminEmail,
        password: firebaseUser ? undefined : regPassword,
        env,
        existingUser: firebaseUser,
      });
      if (res.needsVerification) {
        setInfoMsg(
          tr(
            'Conta criada! Enviamos um e-mail de confirmação. Após clicar no link de verificação, clique em "Já verifiquei meu e-mail".',
            'Account created! We sent a confirmation email. After verifying, click "I verified my email".',
          ),
        );
      }
      await onSessionSynced({
        envOverride: env,
        orgCodeHint: regOrgCode.trim().toUpperCase(),
        sandboxRoleOverride: null,
      });
    } catch (err) {
      console.error('[ActivePMO Register Organization Error]', err);
      setError(
        formatReadableFirebaseError(
          err,
          tr('Erro ao registrar organização.', 'Failed to register organization.'),
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await sendFirebasePasswordReset(resetEmail);
      setInfoMsg(
        tr(
          `E-mail de recuperação enviado para ${resetEmail.trim().toLowerCase()}. Verifique sua caixa de entrada e spam para definir uma nova senha.`,
          `Password reset email sent to ${resetEmail.trim().toLowerCase()}. Check your inbox and spam folder to set a new password.`,
        ),
      );
    } catch (err) {
      console.error('[ActivePMO Reset Request Error]', err);
      setError(
        formatReadableFirebaseError(
          err,
          tr('Erro ao enviar e-mail de recuperação.', 'Failed to send reset email.'),
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleReloadVerification = async () => {
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const refreshed = await reloadFirebaseUser();
      if (refreshed?.emailVerified) {
        await onSessionSynced({ envOverride: env, sandboxRoleOverride: null });
      } else {
        setInfoMsg(
          tr(
            'O e-mail ainda não foi marcado como verificado no Firebase. Clique no link enviado para sua caixa de entrada.',
            'Email is not verified in Firebase yet. Click the link sent to your inbox.',
          ),
        );
      }
    } catch (err) {
      setError(formatReadableFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await resendVerificationEmail();
      setInfoMsg(
        tr(
          'Novo e-mail de verificação enviado! Verifique também a pasta de spam.',
          'Verification email resent! Please also check your spam folder.',
        ),
      );
    } catch (err) {
      setError(formatReadableFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchAccount = async () => {
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await signOutFirebase();
      await onSessionSynced({ envOverride: env, sandboxRoleOverride: null });
    } catch (err) {
      setError(formatReadableFirebaseError(err));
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
                      'Ambiente TEST isolado no Cloud Firestore com organização demonstrativa pronta para validar todos os fluxos, filtros, relatórios e permissões.',
                      'Isolated TEST workspace in Cloud Firestore ready to validate all workflows, filters, reports, and permissions.',
                    )
                  : tr(
                      'Ambiente OFFICIAL em produção conectado diretamente ao Firebase Authentication e Cloud Firestore, sem dados fictícios pré-cadastrados.',
                      'OFFICIAL production environment connected directly to Firebase Authentication and Cloud Firestore, with zero pre-seeded mock data.',
                    )}
              </p>
            </div>
          </div>

          {env === 'TEST' && (
            <div className="mt-8 pt-6 border-t border-white/15">
              <p className="text-xs font-semibold text-sky-200 mb-1.5">
                {tr('ACESSO RÁPIDO SANDBOX (CLOUD FIRESTORE)', 'SANDBOX QUICK ACCESS (CLOUD FIRESTORE)')}
              </p>
              <p className="text-[11px] text-slate-300 mb-2.5">
                {tr(
                  'Provisiona um ambiente real de testes vinculado à sua conta verificada no Firebase.',
                  'Provisions a real test workspace linked to your verified Firebase account.',
                )}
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
                    onClick={() => handleSandboxAccess(item.role)}
                    className="w-full text-left px-3.5 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 transition-colors flex items-center justify-between gap-2 disabled:opacity-60"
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

        {/* Coluna Direita: Formulários Firebase Auth / Cadastro / Recuperação */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col justify-center">
          {serviceError && (
            <div className="mb-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1">
                  <div className="font-semibold">
                    {tr('Falha na conexão com Firebase', 'Firebase connection error')}
                  </div>
                  <p className="leading-relaxed">{serviceError}</p>
                  <p className="text-[11px] opacity-80 font-mono">
                    Project: {diag.projectId || '—'} · AuthDomain: {diag.authDomain || '—'} · DB: {diag.databaseId}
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
                      : tr('Verificar Conexão Firebase', 'Retry Firebase Connection')}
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

          {/* Tela de Verificação de E-mail pendente */}
          {needsVerification && firebaseUser ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                  <MailCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                    {tr('Confirme seu E-mail no Firebase', 'Verify Your Email in Firebase')}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                    {tr(
                      `Você está conectado como ${firebaseUser.email}, mas o endereço ainda não foi verificado. Abra o link enviado para sua caixa de entrada para liberar o acesso ao Cloud Firestore.`,
                      `You are signed in as ${firebaseUser.email}, but your address is not verified yet. Click the link sent to your inbox to unlock Cloud Firestore access.`,
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleReloadVerification}
                  className="py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {tr('Já verifiquei meu e-mail', 'I already verified')}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleResendVerification}
                  className="py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <RefreshCw className="w-4 h-4" />
                  {tr('Reenviar e-mail de verificação', 'Resend verification email')}
                </button>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGoogleLogin}
                  className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                >
                  {tr('Ou entrar com Google (verificação automática)', 'Or sign in with Google (instant verification)')}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleSwitchAccount}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  {tr('Sair / Trocar conta', 'Sign Out / Switch account')}
                </button>
              </div>
            </div>
          ) : (
            <>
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

              {firebaseUser && (
                <div className="mb-4 px-4 py-3 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-900 dark:text-sky-200">
                  <div>
                    {tr('Conectado no Firebase como', 'Signed in to Firebase as')}{' '}
                    <strong>{firebaseUser.email}</strong>.{' '}
                    {needsOrg &&
                      tr(
                        `Nenhuma organização vinculada no ambiente ${env}. Crie sua organização abaixo.`,
                        `No organization linked in ${env} yet. Create your organization below.`,
                      )}
                  </div>
                  <button
                    type="button"
                    onClick={handleSwitchAccount}
                    className="inline-flex items-center gap-1 font-semibold underline"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {tr('Trocar conta', 'Switch account')}
                  </button>
                </div>
              )}

              {mode === 'login' && (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                      {tr(`Autenticação Corporativa (${env})`, `Enterprise Sign In (${env})`)}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {tr(
                        'Autenticação direta via Firebase Authentication.',
                        'Direct authentication via Firebase Authentication.',
                      )}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleLogin}
                    className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2.5 disabled:opacity-60"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    {tr('Entrar com Google', 'Sign in with Google')}
                  </button>

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                    <span className="shrink mx-3 text-[11px] text-slate-400 uppercase">
                      {tr('ou e-mail e senha', 'or email & password')}
                    </span>
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                  </div>

                  <form onSubmit={handleLogin} className="space-y-4">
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
                        {tr('Código da Empresa (opcional)', 'Organization Code (optional)')}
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
                        ? tr('Autenticando...', 'Signing in...')
                        : tr(`Acessar Ambiente ${env}`, `Sign In to ${env}`)}
                    </button>
                  </form>
                </div>
              )}

              {mode === 'register' && (
                <form onSubmit={handleRegisterOrg} className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                      {tr(`Configurar Nova Organização (${env})`, `Create New Organization (${env})`)}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {tr(
                        'Cria um ambiente isolado no Cloud Firestore para sua empresa e abre o assistente inicial.',
                        'Creates an isolated tenant workspace in Cloud Firestore and launches the setup wizard.',
                      )}
                    </p>
                  </div>

                  {!firebaseUser && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleGoogleLogin}
                      className="w-full py-2 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white flex items-center justify-center gap-2"
                    >
                      {tr('Autenticar primeiro com Google (opcional)', 'Sign in with Google first (optional)')}
                    </button>
                  )}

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
                        disabled={Boolean(firebaseUser?.email)}
                        value={regAdminEmail}
                        onChange={(e) => setRegAdminEmail(e.target.value)}
                        placeholder="admin@company.com"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white disabled:opacity-70"
                      />
                    </div>
                  </div>

                  {!firebaseUser && (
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
                  )}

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
                <form onSubmit={handlePasswordReset} className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                      {tr('Recuperação de Senha (Firebase)', 'Password Recovery (Firebase)')}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {tr(
                        'Informe seu e-mail cadastrado para receber o link oficial de redefinição de senha do Firebase Authentication.',
                        'Enter your registered email to receive the official Firebase Authentication password reset link.',
                      )}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {tr('E-mail Cadastrado', 'Registered Email')}
                    </label>
                    <input
                      type="email"
                      required
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <KeyRound className="w-4 h-4" />
                    {loading
                      ? tr('Enviando link...', 'Sending link...')
                      : tr('Enviar Link de Recuperação', 'Send Password Reset Link')}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>

      <div className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500 dark:text-slate-400">
        {tr(
          'ActivePMO · Firebase Authentication, Cloud Firestore & Storage com isolamento por organização',
          'ActivePMO · Firebase Authentication, Cloud Firestore & Storage with multi-tenant isolation',
        )}
      </div>
    </div>
  );
}
