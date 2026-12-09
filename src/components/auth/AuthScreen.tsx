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
  UserPlus,
  Clock,
  ArrowLeft,
} from 'lucide-react';
import { getFirebaseDiagnostics } from '../../lib/firebase';
import { formatDateTimeBR } from '../../lib/formatters';
import { useLanguage } from '../../lib/i18n';
import {
  confirmFirebasePasswordReset,
  ensureSandboxWorkspaceInFirestore,
  formatReadableFirebaseError,
  registerOrganizationInFirebase,
  reloadFirebaseUser,
  resendVerificationEmail,
  sendFirebasePasswordReset,
  signInWithEmailFirebase,
  signInWithGoogleFirebase,
  signOutFirebase,
  submitAccessRequestToExistingOrgInFirestore,
  verifyFirebasePasswordResetCode,
} from '../../lib/ppmService';
import type {
  AppEnvironment,
  PendingAccessResolution,
  UserRole,
} from '../../types/ppm';
import { CURRENCIES, ORGANIZATION_TIMEZONES } from '../../types/ppm';

export function AuthScreen({
  env,
  onChangeEnv,
  firebaseUser,
  needsVerification,
  needsOrg,
  accessStatus,
  pendingResolution,
  resetOobCode,
  onClearResetOobCode,
  darkMode,
  onToggleDark,
  serviceError,
  onRetryConnection,
  onSessionSynced,
  externalInfoMessage,
}: {
  env: AppEnvironment;
  onChangeEnv: (env: AppEnvironment) => void;
  firebaseUser: FirebaseUser | null;
  needsVerification: boolean;
  needsOrg: boolean;
  accessStatus?: 'pending_approval' | 'rejected' | 'suspended' | null;
  pendingResolution?: PendingAccessResolution | null;
  resetOobCode?: string | null;
  onClearResetOobCode?: () => void;
  darkMode: boolean;
  onToggleDark: () => void;
  serviceError?: string | null;
  onRetryConnection?: () => Promise<void> | void;
  externalInfoMessage?: string | null;
  onSessionSynced: (opts?: {
    envOverride?: AppEnvironment;
    orgCodeHint?: string;
    sandboxRoleOverride?: UserRole | null;
  }) => Promise<void> | void;
}) {
  const { lang, toggleLang, tr, trEnum } = useLanguage();
  const [retryingConn, setRetryingConn] = useState(false);
  const [mode, setMode] = useState<'login' | 'request_access' | 'register' | 'reset'>(
    resetOobCode ? 'reset' : needsOrg ? 'request_access' : 'login',
  );
  const [bypassStatusGate, setBypassStatusGate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [orgCode, setOrgCode] = useState('');

  // Join existing org (Solicitar Acesso) state
  const [reqOrgCode, setReqOrgCode] = useState('');
  const [reqName, setReqName] = useState(firebaseUser?.displayName || '');
  const [reqEmail, setReqEmail] = useState(firebaseUser?.email || '');
  const [reqPassword, setReqPassword] = useState('');
  const [reqNote, setReqNote] = useState('');

  // Register org state
  const [regOrgCode, setRegOrgCode] = useState('');
  const [regOrgName, setRegOrgName] = useState('');
  const [regTaxId, setRegTaxId] = useState('');
  const [regSegment, setRegSegment] = useState('');
  const [regCurrency, setRegCurrency] = useState('BRL');
  const [regTimezone, setRegTimezone] = useState('America/Sao_Paulo');
  const [regAdminName, setRegAdminName] = useState(firebaseUser?.displayName || '');
  const [regAdminEmail, setRegAdminEmail] = useState(firebaseUser?.email || '');
  const [regPassword, setRegPassword] = useState('');

  // Reset password state
  const [resetEmail, setResetEmail] = useState('');
  const [verifyingResetCode, setVerifyingResetCode] = useState(false);
  const [verifiedResetEmail, setVerifiedResetEmail] = useState<string | null>(null);
  const [resetCodeInvalidReason, setResetCodeInvalidReason] = useState<string | null>(null);
  const [newResetPassword, setNewResetPassword] = useState('');
  const [confirmNewResetPassword, setConfirmNewResetPassword] = useState('');
  const [resetConfirmed, setResetConfirmed] = useState(false);

  const diag = getFirebaseDiagnostics();

  useEffect(() => {
    if (firebaseUser) {
      if (firebaseUser.displayName && !regAdminName) {
        setRegAdminName(firebaseUser.displayName);
      }
      if (firebaseUser.email && !regAdminEmail) {
        setRegAdminEmail(firebaseUser.email);
      }
      if (firebaseUser.displayName && !reqName) {
        setReqName(firebaseUser.displayName);
      }
      if (firebaseUser.email && !reqEmail) {
        setReqEmail(firebaseUser.email);
      }
    }
  }, [firebaseUser, regAdminName, regAdminEmail, reqName, reqEmail]);

  useEffect(() => {
    if (needsOrg && !resetOobCode) {
      setMode('request_access');
    }
  }, [needsOrg, resetOobCode]);

  useEffect(() => {
    if (!resetOobCode) {
      setVerifiedResetEmail(null);
      setResetCodeInvalidReason(null);
      setVerifyingResetCode(false);
      return;
    }
    let active = true;
    setMode('reset');
    setError(null);
    setInfoMsg(null);
    setResetConfirmed(false);
    setResetCodeInvalidReason(null);
    setVerifyingResetCode(true);

    verifyFirebasePasswordResetCode(resetOobCode)
      .then((resolvedEmail) => {
        if (!active) return;
        setVerifiedResetEmail(resolvedEmail);
        setResetEmail(resolvedEmail);
      })
      .catch((err) => {
        if (!active) return;
        console.error('[ActivePMO Verify Reset Code Error]', err);
        setVerifiedResetEmail(null);
        setResetCodeInvalidReason(
          formatReadableFirebaseError(
            err,
            tr(
              'Este link de recuperação expirou ou já foi utilizado. Solicite um novo link.',
              'This reset link has expired or has already been used. Request a new link.',
            ),
          ),
        );
      })
      .finally(() => {
        if (active) setVerifyingResetCode(false);
      });

    return () => {
      active = false;
    };
  }, [resetOobCode, tr]);

  useEffect(() => {
    if (!accessStatus) {
      setBypassStatusGate(false);
    }
  }, [accessStatus]);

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

  const handleRequestAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    if (reqNote.trim().length < 3) {
      setError(
        tr(
          'Informe a justificativa do pedido de acesso (mínimo 3 caracteres).',
          'Enter your access request justification (minimum 3 characters).',
        ),
      );
      return;
    }
    setLoading(true);
    try {
      const res = await submitAccessRequestToExistingOrgInFirestore({
        orgCode: reqOrgCode,
        requesterName: reqName,
        requesterEmail: reqEmail,
        password: firebaseUser ? undefined : reqPassword,
        requesterNote: reqNote,
        authMethod: firebaseUser ? 'google' : 'email',
        env,
        existingUser: firebaseUser,
      });
      setBypassStatusGate(false);
      if (res.needsVerification) {
        setInfoMsg(
          tr(
            `Conta criada e vinculada à solicitação para "${res.orgName}". Confirme seu e-mail através do link enviado e clique em "Já verifiquei meu e-mail" para enviar o pedido automaticamente ao administrador.`,
            `Account created and linked to your request for "${res.orgName}". Verify your email via the link sent and click "I already verified" to submit your request automatically to the administrator.`,
          ),
        );
      } else {
        setInfoMsg(
          tr(
            'Solicitação enviada com sucesso! Seu pedido de acesso foi encaminhado ao administrador da organização e está aguardando aprovação.',
            'Request sent successfully! Your access request has been forwarded to the organization administrator and is awaiting approval.',
          ),
        );
      }
      await onSessionSynced({
        envOverride: res.env ?? env,
        orgCodeHint: reqOrgCode.trim().toUpperCase(),
        sandboxRoleOverride: null,
      });
    } catch (err) {
      console.error('[ActivePMO Request Access Error]', err);
      setError(
        formatReadableFirebaseError(
          err,
          tr('Erro ao enviar solicitação de acesso.', 'Failed to submit access request.'),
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
        timezone: regTimezone,
        adminName: regAdminName,
        adminEmail: regAdminEmail,
        password: firebaseUser ? undefined : regPassword,
        authMethod: firebaseUser ? 'google' : 'email',
        env,
        existingUser: firebaseUser,
      });
      setBypassStatusGate(false);
      if (res.needsVerification) {
        setInfoMsg(
          tr(
            'Conta criada! Enviamos um e-mail de confirmação. Após clicar no link de verificação, clique em "Já verifiquei meu e-mail".',
            'Account created! We sent a confirmation email. After verifying, click "I verified my email".',
          ),
        );
      } else {
        setInfoMsg(
          tr(
            'Cadastro enviado com sucesso! A nova organização e seu primeiro acesso foram registrados como pendentes e aguardam aprovação do Administrador da Plataforma.',
            'Registration submitted! The new organization and initial access were registered as pending and await Platform Administrator approval.',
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
    setResetSent(false);
    setLoading(true);
    try {
      await sendFirebasePasswordReset(resetEmail);
      setResetSent(true);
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

  const handleConfirmPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetOobCode) return;
    setError(null);
    setInfoMsg(null);
    if (newResetPassword.length < 6) {
      setError(tr('A nova senha deve possuir ao menos 6 caracteres.', 'New password must be at least 6 characters.'));
      return;
    }
    if (newResetPassword !== confirmNewResetPassword) {
      setError(tr('A confirmação de senha não confere.', 'Password confirmation does not match.'));
      return;
    }
    setLoading(true);
    try {
      await confirmFirebasePasswordReset(resetOobCode, newResetPassword);
      setResetConfirmed(true);
      setNewResetPassword('');
      setConfirmNewResetPassword('');
      if (onClearResetOobCode) onClearResetOobCode();
      setInfoMsg(
        tr(
          'Senha redefinida com sucesso! Seu perfil, organização e permissões permanecem preservados. Entre com sua nova senha.',
          'Password reset successfully! Your role, organization, and permissions remain preserved. Sign in with your new password.',
        ),
      );
    } catch (err) {
      console.error('[ActivePMO Confirm Password Reset Error]', err);
      const readable = formatReadableFirebaseError(
        err,
        tr('Não foi possível redefinir a senha.', 'Failed to reset password.'),
      );
      setError(readable);
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
        setResetCodeInvalidReason(readable);
      }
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
    setBypassStatusGate(false);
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

  const showApprovalGate = Boolean(
    !resetOobCode && accessStatus && !bypassStatusGate && !(needsVerification && firebaseUser),
  );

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

        {/* Coluna Direita: Formulários Firebase Auth / Aprovação / Cadastro / Recuperação */}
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
          {(infoMsg || externalInfoMessage) && (
            <div className="mb-4 px-4 py-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
              {infoMsg || externalInfoMessage}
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
          ) : showApprovalGate ? (
            /* Gate obrigatório de aprovação pendente / rejeição / suspensão */
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                    accessStatus === 'pending_approval'
                      ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                      : 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300'
                  }`}
                >
                  {accessStatus === 'pending_approval' ? (
                    <Clock className="w-5 h-5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5" />
                  )}
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                    {accessStatus === 'pending_approval'
                      ? tr('Aprovação Pendente', 'Pending Approval')
                      : accessStatus === 'rejected'
                        ? tr('Solicitação Não Aprovada', 'Access Request Rejected')
                        : tr('Acesso ou Organização Suspensa', 'Access or Organization Suspended')}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {accessStatus === 'pending_approval'
                      ? pendingResolution?.orgRequests.some((r) => r.status === 'PENDING')
                        ? tr(
                            'Cadastro enviado com sucesso! A nova organização e seu primeiro acesso estão com status PENDENTE aguardando aprovação do Administrador da Plataforma.',
                            'Registration submitted! Your new organization and initial access remain PENDING awaiting Platform Administrator approval.',
                          )
                        : tr(
                            'Solicitação enviada com sucesso! Seu pedido de acesso foi encaminhado ao administrador da organização e está aguardando aprovação.',
                            'Request sent successfully! Your access request has been forwarded to the organization administrator and is awaiting approval.',
                          )
                      : pendingResolution?.reason ||
                        tr(
                          'Seu acesso ao ambiente corporativo encontra-se bloqueado no momento. Entre em contato com o administrador da organização ou da plataforma.',
                          'Your access to this workspace is currently blocked. Contact your organization or platform administrator.',
                        )}
                  </p>
                </div>
              </div>

              {(pendingResolution?.orgName || pendingResolution?.orgCode) && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {pendingResolution.orgCode ? `${pendingResolution.orgCode} · ` : ''}
                    {pendingResolution.orgName}
                  </div>
                  {pendingResolution.reason && accessStatus === 'pending_approval' && (
                    <div className="text-slate-500">{pendingResolution.reason}</div>
                  )}
                  {firebaseUser?.email && (
                    <div className="text-[11px] text-slate-500">
                      {tr('Conta autenticada:', 'Signed-in account:')} {firebaseUser.email}
                    </div>
                  )}
                </div>
              )}

              {pendingResolution &&
                (pendingResolution.orgRequests.length > 0 || pendingResolution.accessRequests.length > 0) && (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {pendingResolution.orgRequests.map((orq) => (
                      <div
                        key={orq.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-semibold">
                            {tr('Nova Organização:', 'New Organization:')} {orq.orgCode} · {orq.orgName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatDateTimeBR(orq.createdAt, lang)}
                            {orq.decisionJustification ? ` · ${orq.decisionJustification}` : ''}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded border text-[11px] font-semibold">
                          {trEnum(orq.status)}
                        </span>
                      </div>
                    ))}
                    {pendingResolution.accessRequests.map((arq) => (
                      <div
                        key={arq.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold">
                            {arq.requestType === 'NEW_ORG_FIRST_ACCESS'
                              ? tr('Primeiro Acesso:', 'First Access:')
                              : tr('Acesso à Organização:', 'Join Organization:')}{' '}
                            {arq.orgCode} · {arq.orgName}
                          </div>
                          {arq.requesterNote && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                              {arq.requesterNote}
                            </div>
                          )}
                          <div className="text-[11px] text-slate-500">
                            {formatDateTimeBR(arq.createdAt, lang)}
                            {arq.decisionJustification ? ` · ${arq.decisionJustification}` : ''}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded border text-[11px] font-semibold shrink-0">
                          {trEnum(arq.status)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onSessionSynced({ envOverride: env, sandboxRoleOverride: null })}
                  className="py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                  {tr('Atualizar Status', 'Refresh Status')}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setBypassStatusGate(true);
                    setMode('request_access');
                    setError(null);
                  }}
                  className="py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <UserPlus className="w-4 h-4" />
                  {tr('Solicitar Acesso / Nova Organização', 'Request Access / New Organization')}
                </button>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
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
              {accessStatus && bypassStatusGate && (
                <div className="mb-3 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setBypassStatusGate(false)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    {tr('Voltar para status da solicitação', 'Back to request status')}
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-4 mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setResetSent(false);
                  }}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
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
                    setMode('request_access');
                    setError(null);
                  }}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    mode === 'request_access'
                      ? 'bg-[#0F2942] text-white dark:bg-sky-600'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {tr('Solicitar Acesso', 'Request Access')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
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
                    setResetSent(false);
                  }}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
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
                        `Nenhuma organização ativa vinculada no ambiente ${env}. Solicite acesso a uma organização existente ou cadastre uma nova.`,
                        `No active organization linked in ${env}. Request access to an existing organization or register a new one.`,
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
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          {tr('Senha', 'Password')}
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setResetEmail(email);
                            setError(null);
                            setInfoMsg(null);
                            setResetSent(false);
                            setMode('reset');
                          }}
                          className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          {tr('Esqueci minha senha', 'Forgot password?')}
                        </button>
                      </div>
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

              {mode === 'request_access' && (
                <form onSubmit={handleRequestAccess} className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                      {tr(`Solicitar Acesso à Organização (${env})`, `Request Organization Access (${env})`)}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {tr(
                        'Informe o código da organização cadastrada. Um administrador revisará sua solicitação e definirá seu perfil de acesso.',
                        'Enter the registered organization code. An administrator will review your request and assign your role.',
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
                        {tr('Código da Organização *', 'Organization Code *')}
                      </label>
                      <input
                        type="text"
                        required
                        value={reqOrgCode}
                        onChange={(e) => setReqOrgCode(e.target.value.toUpperCase())}
                        placeholder="Ex: EMP01"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {tr('Nome Completo *', 'Full Name *')}
                      </label>
                      <input
                        type="text"
                        required
                        value={reqName}
                        onChange={(e) => setReqName(e.target.value)}
                        placeholder={tr('Seu nome completo', 'Your full name')}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {tr('E-mail Corporativo *', 'Corporate Email *')}
                      </label>
                      <input
                        type="email"
                        required
                        disabled={Boolean(firebaseUser?.email)}
                        value={reqEmail}
                        onChange={(e) => setReqEmail(e.target.value)}
                        placeholder="nome@empresa.com"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white disabled:opacity-70"
                      />
                    </div>
                    {!firebaseUser && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {tr('Senha de Acesso (mín. 6 caracteres) *', 'Password (min 6 chars) *')}
                        </label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={reqPassword}
                          onChange={(e) => setReqPassword(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {tr('Justificativa / Área / Projeto de atuação *', 'Justification / Department / Project *')}
                    </label>
                    <textarea
                      rows={2}
                      required
                      minLength={3}
                      maxLength={1000}
                      value={reqNote}
                      onChange={(e) => setReqNote(e.target.value)}
                      placeholder={tr('Ex: Gerente de Projetos da Unidade Industrial...', 'Ex: Project Manager for Operations Unit...')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <UserPlus className="w-4 h-4" />
                    {loading
                      ? tr('Enviando solicitação...', 'Submitting request...')
                      : tr('Enviar Solicitação de Acesso', 'Submit Access Request')}
                  </button>
                </form>
              )}

              {mode === 'register' && (
                <form onSubmit={handleRegisterOrg} className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                      {tr('Nova Organização / Primeiro Acesso', 'New Organization / First Access')}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {tr(
                        'Cadastre uma organização ainda não existente no Firestore. A organização e o acesso inicial permanecem pendentes até aprovação do Administrador da Plataforma.',
                        'Register a new organization not yet in Firestore. Both the organization and initial user access remain pending until approved by the Platform Administrator.',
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
                        minLength={2}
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
                        minLength={2}
                        value={regOrgName}
                        onChange={(e) => setRegOrgName(e.target.value)}
                        placeholder="Ex: Atlantic Engineering Corp."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {tr('CNPJ / ID Fiscal *', 'Tax ID *')}
                      </label>
                      <input
                        type="text"
                        required
                        minLength={4}
                        value={regTaxId}
                        onChange={(e) => setRegTaxId(e.target.value)}
                        placeholder="00.000.000/0001-00"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {tr('Segmento *', 'Industry *')}
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={regSegment}
                        onChange={(e) => setRegSegment(e.target.value)}
                        placeholder={tr('Indústria, Energia, TI...', 'Manufacturing, Energy, IT...')}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {tr('Moeda Base *', 'Base Currency *')}
                      </label>
                      <select
                        required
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
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {tr('Fuso Horário', 'Timezone')}
                      </label>
                      <select
                        value={regTimezone}
                        onChange={(e) => setRegTimezone(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      >
                        {ORGANIZATION_TIMEZONES.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {tr('Nome Completo do Solicitante *', 'Requester Full Name *')}
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={regAdminName}
                        onChange={(e) => setRegAdminName(e.target.value)}
                        placeholder={tr('Seu nome completo', 'Full name')}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {tr('E-mail Corporativo *', 'Corporate Email *')}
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

                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    {tr(
                      'Governança de Acesso: a nova organização e seu acesso inicial permanecerão com status PENDENTE e sem acesso operacional até análise, aprovação e definição de perfil pelo Administrador da Plataforma.',
                      'Access Governance: the new organization and your initial access remain PENDING without operational access until reviewed, approved, and assigned a role by the Platform Administrator.',
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <Building2 className="w-4 h-4" />
                    {loading
                      ? tr('Registrando organização...', 'Registering organization...')
                      : tr('Solicitar Cadastro da Organização', 'Submit Organization Registration')}
                  </button>
                </form>
              )}

              {mode === 'reset' && (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                      {tr('Recuperação de Senha (Firebase)', 'Password Recovery (Firebase)')}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {resetOobCode
                        ? tr(
                            'Validação do link oficial do Firebase Authentication e definição da nova senha.',
                            'Validating official Firebase Authentication link and setting a new password.',
                          )
                        : tr(
                            'Informe seu e-mail corporativo cadastrado (qualquer domínio válido) para receber o link de redefinição de senha.',
                            'Enter your registered corporate email (any valid domain) to receive a password reset link.',
                          )}
                    </p>
                  </div>

                  {resetOobCode && verifyingResetCode ? (
                    <div className="p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
                      <RefreshCw className="w-4 h-4 animate-spin text-sky-600 shrink-0" />
                      {tr('Validando código de recuperação no Firebase Authentication...', 'Validating reset code in Firebase Authentication...')}
                    </div>
                  ) : resetOobCode && resetCodeInvalidReason ? (
                    <div className="space-y-4">
                      <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200 space-y-1.5">
                        <div className="font-semibold flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          {tr('Link expirado ou já utilizado', 'Link expired or already used')}
                        </div>
                        <p className="leading-relaxed">{resetCodeInvalidReason}</p>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (onClearResetOobCode) onClearResetOobCode();
                            setResetCodeInvalidReason(null);
                            setVerifiedResetEmail(null);
                            setError(null);
                            setInfoMsg(null);
                            setResetSent(false);
                          }}
                          className="flex-1 py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 text-white text-sm font-semibold flex items-center justify-center gap-2"
                        >
                          <RefreshCw className="w-4 h-4" />
                          {tr('Solicitar novo link', 'Request new link')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onClearResetOobCode) onClearResetOobCode();
                            setResetCodeInvalidReason(null);
                            setMode('login');
                            setError(null);
                            setInfoMsg(null);
                          }}
                          className="py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          {tr('Voltar para o login', 'Back to Login')}
                        </button>
                      </div>
                    </div>
                  ) : resetOobCode && verifiedResetEmail ? (
                    <form onSubmit={handleConfirmPasswordReset} className="space-y-4">
                      <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
                        {tr('Conta validada:', 'Verified account:')} <strong>{verifiedResetEmail}</strong>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {tr('Nova Senha (mínimo 6 caracteres) *', 'New Password (min 6 chars) *')}
                        </label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={newResetPassword}
                          onChange={(e) => setNewResetPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {tr('Confirmar Nova Senha *', 'Confirm New Password *')}
                        </label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={confirmNewResetPassword}
                          onChange={(e) => setConfirmNewResetPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <button
                          type="submit"
                          disabled={loading}
                          className="flex-1 py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                        >
                          <KeyRound className="w-4 h-4" />
                          {loading
                            ? tr('Salvando nova senha...', 'Saving new password...')
                            : tr('Confirmar Nova Senha', 'Confirm New Password')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onClearResetOobCode) onClearResetOobCode();
                            setVerifiedResetEmail(null);
                            setError(null);
                            setInfoMsg(null);
                          }}
                          className="py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                        >
                          {tr('Solicitar novo link', 'Request new link')}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <form onSubmit={handlePasswordReset} className="space-y-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {tr('E-mail Cadastrado', 'Registered Email')}
                        </label>
                        <input
                          type="email"
                          required
                          value={resetEmail}
                          onChange={(e) => {
                            setResetEmail(e.target.value);
                            setResetSent(false);
                            setResetConfirmed(false);
                          }}
                          placeholder="name@company.com"
                          className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                        />
                      </div>

                      {(resetSent || resetConfirmed) && (
                        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
                          {resetConfirmed
                            ? tr(
                                'Senha atualizada com sucesso sem alterar sua organização ou perfil. Retorne ao login para entrar.',
                                'Password updated successfully without changing your organization or role. Return to sign in.',
                              )
                            : tr(
                                'Link enviado! Após definir sua nova senha pelo e-mail recebido, retorne ao login para entrar.',
                                'Reset link sent! After setting your new password via the email received, return to sign in.',
                              )}
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <button
                          type="submit"
                          disabled={loading}
                          className="flex-1 py-2.5 px-4 rounded-lg bg-[#0F2942] hover:bg-[#173a5c] dark:bg-sky-600 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                        >
                          <KeyRound className="w-4 h-4" />
                          {loading
                            ? tr('Enviando link...', 'Sending link...')
                            : resetSent
                              ? tr('Solicitar Novo Link', 'Request New Link')
                              : tr('Enviar Link de Recuperação', 'Send Password Reset Link')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMode('login');
                            setError(null);
                            setInfoMsg(null);
                            setResetSent(false);
                            setResetConfirmed(false);
                          }}
                          className="py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          {tr('Voltar para o login', 'Back to Login')}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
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
