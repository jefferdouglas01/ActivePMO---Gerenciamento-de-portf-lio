import { deleteApp, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  signOut,
  updateProfile,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

interface LocalAppletFirebaseConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
}

const localConfigModules = import.meta.glob<{ default?: LocalAppletFirebaseConfig }>(
  '../../firebase-applet-config.json',
  { eager: true },
);
const appletConfig: LocalAppletFirebaseConfig =
  Object.values(localConfigModules)[0]?.default ?? {};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function readEnv(key: string): string {
  const val = (import.meta.env as Record<string, string | undefined> | undefined)?.[key];
  return typeof val === 'string' ? val.trim() : '';
}

export const firebaseConfig: FirebaseOptions & { firestoreDatabaseId?: string } = {
  apiKey: readEnv('VITE_FIREBASE_API_KEY') || appletConfig.apiKey || '',
  authDomain: readEnv('VITE_FIREBASE_AUTH_DOMAIN') || appletConfig.authDomain || '',
  projectId: readEnv('VITE_FIREBASE_PROJECT_ID') || appletConfig.projectId || '',
  storageBucket: readEnv('VITE_FIREBASE_STORAGE_BUCKET') || appletConfig.storageBucket || '',
  messagingSenderId:
    readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') || appletConfig.messagingSenderId || '',
  appId: readEnv('VITE_FIREBASE_APP_ID') || appletConfig.appId || '',
  firestoreDatabaseId:
    readEnv('VITE_FIREBASE_DATABASE_ID') || appletConfig.firestoreDatabaseId || '(default)',
};

export function getFirebaseMissingEnvKeys(): string[] {
  const missing: string[] = [];
  if (!firebaseConfig.apiKey) missing.push('VITE_FIREBASE_API_KEY');
  if (!firebaseConfig.authDomain) missing.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!firebaseConfig.projectId) missing.push('VITE_FIREBASE_PROJECT_ID');
  if (!firebaseConfig.storageBucket) missing.push('VITE_FIREBASE_STORAGE_BUCKET');
  if (!firebaseConfig.messagingSenderId) missing.push('VITE_FIREBASE_MESSAGING_SENDER_ID');
  if (!firebaseConfig.appId) missing.push('VITE_FIREBASE_APP_ID');
  return missing;
}

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let storageInstance: FirebaseStorage | null = null;
let initError: string | null = null;

try {
  const missingKeys = getFirebaseMissingEnvKeys();
  if (missingKeys.length > 0) {
    initError = `Configuração Firebase incompleta. Variáveis ausentes: ${missingKeys.join(', ')}.`;
    console.error('[ActivePMO Firebase Init Error]', initError);
  } else {
    appInstance = initializeApp(firebaseConfig);
    dbInstance =
      firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
        ? getFirestore(appInstance, firebaseConfig.firestoreDatabaseId)
        : getFirestore(appInstance);
    authInstance = getAuth(appInstance);
    storageInstance = getStorage(appInstance);
  }
} catch (err) {
  initError =
    err instanceof Error
      ? `Erro ao inicializar Firebase: ${err.message}`
      : 'Erro desconhecido ao inicializar Firebase.';
  console.error('[ActivePMO Firebase Init Exception]', err);
}

export const firebaseApp = appInstance;
export const auth = authInstance as Auth;
export const db = dbInstance as Firestore;
export const storage = storageInstance as FirebaseStorage;
export const firebaseInitError = initError;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function getFirebaseDiagnostics() {
  return {
    initialized: Boolean(appInstance && authInstance && dbInstance && !initError),
    projectId: firebaseConfig.projectId || '',
    authDomain: firebaseConfig.authDomain || '',
    storageBucket: firebaseConfig.storageBucket || '',
    databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
    initError,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: rawMessage,
    authInfo: {
      userId: authInstance?.currentUser?.uid ?? null,
      email: authInstance?.currentUser?.email ?? null,
      emailVerified: authInstance?.currentUser?.emailVerified ?? null,
      isAnonymous: authInstance?.currentUser?.isAnonymous ?? null,
      tenantId: authInstance?.currentUser?.tenantId ?? null,
      providerInfo:
        authInstance?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatReadableFirebaseError(err: unknown, fallback = 'Erro no serviço Firebase.'): string {
  if (!err) return fallback;
  const raw = err instanceof Error ? err.message : String(err);

  // Tenta extrair erro estruturado de handleFirestoreError
  if (raw.startsWith('{') && raw.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(raw) as FirestoreErrorInfo;
      if (parsed.error.includes('Missing or insufficient permissions') || parsed.error.includes('permission-denied')) {
        return `Permissão insuficiente no Cloud Firestore (${parsed.operationType} em ${parsed.path ?? 'documento'}). Verifique se seu e-mail está verificado e se seu perfil possui permissão para esta operação.`;
      }
      if (parsed.error.includes('the client is offline') || parsed.error.includes('unavailable')) {
        return 'Cloud Firestore inacessível ou cliente offline. Verifique sua conexão e as variáveis do Firebase.';
      }
      return parsed.error || fallback;
    } catch {
      // ignore parse failure
    }
  }

  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Credenciais inválidas. Verifique e-mail e senha.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'Este e-mail já está cadastrado no Firebase Authentication.';
  }
  if (code === 'auth/weak-password') {
    return 'A senha deve possuir ao menos 6 caracteres.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Login com Google cancelado antes da conclusão.';
  }
  if (code === 'auth/popup-blocked') {
    return 'O pop-up de login foi bloqueado pelo navegador. Habilite pop-ups para este domínio e tente novamente.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `Domínio atual (${window.location.hostname}) não autorizado no Firebase Authentication. Adicione este domínio em Authentication > Settings > Authorized domains no Console do Firebase.`;
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
    return 'Provedor E-mail/Senha não habilitado no Firebase Authentication. Habilite em Authentication > Sign-in method no Console do Firebase ou utilize "Entrar com Google".';
  }
  if (raw.includes('the client is offline')) {
    return 'Não foi possível conectar ao Cloud Firestore (cliente offline ou configuração Firebase incorreta).';
  }
  return raw || fallback;
}

export async function testConnection(): Promise<{ ok: boolean; error?: string }> {
  if (initError || !dbInstance || !authInstance) {
    return {
      ok: false,
      error: initError || 'Serviços Firebase Authentication e Cloud Firestore não inicializados.',
    };
  }
  try {
    await getDocFromServer(doc(dbInstance, 'test', 'connection'));
    return { ok: true };
  } catch (error) {
    console.error('[ActivePMO Firestore Connection Probe Error]', error);
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline') || msg.includes('Failed to get document because the client is offline')) {
      return {
        ok: false,
        error:
          'Cloud Firestore não respondeu (client is offline). Verifique as variáveis VITE_FIREBASE_* e se o banco Firestore está ativo no projeto.',
      };
    }
    if (msg.includes('not-found') || msg.includes('PERMISSION_DENIED') || msg.includes('permission-denied')) {
      // Se o servidor respondeu com not-found/permission-denied, a conexão com o Firestore está ativa
      return { ok: true };
    }
    return {
      ok: false,
      error: `Falha ao validar conexão com Cloud Firestore: ${msg}`,
    };
  }
}

/**
 * Cria usuário no Firebase Authentication via instância secundária isolada,
 * preservando a sessão atual do administrador autenticado.
 */
export async function createSecondaryUserAuthAccount(
  email: string,
  password: string,
  displayName: string,
): Promise<{ uid: string | null; warning?: string }> {
  if (!firebaseConfig.apiKey) {
    return { uid: null, warning: 'Configuração Firebase ausente.' };
  }
  const secondaryName = `activepmo-provision-${Date.now()}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    if (displayName) {
      await updateProfile(cred.user, { displayName });
    }
    try {
      await sendEmailVerification(cred.user);
    } catch {
      // non-fatal if email verification throttle occurs
    }
    const uid = cred.user.uid;
    await signOut(secondaryAuth);
    return { uid };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    return {
      uid: null,
      warning:
        code === 'auth/email-already-in-use'
          ? 'E-mail já possui conta no Firebase Authentication; convite organizacional vinculado.'
          : formatReadableFirebaseError(err, 'Convite criado na organização; o usuário poderá entrar com Google ou E-mail.'),
    };
  } finally {
    try {
      await deleteApp(secondaryApp);
    } catch {
      // ignore cleanup
    }
  }
}
