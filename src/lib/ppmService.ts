import {
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  verifyPasswordResetCode,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import {
  calculateExpectedDeviation,
  calculateFinancialMetrics,
  CURRENCIES,
  resolveEffectiveActionStatus,
  type AccessRequest,
  type ActionPlan,
  type ActionReprogramming,
  type AppEnvironment,
  type AuditLog,
  type BoardDecision,
  type CriticalPoint,
  type ExchangeRate,
  type ExecutiveSummary,
  type FinancialHistoryEntry,
  type GeneratedReportRecord,
  type MemberStatus,
  type OrgApprovalRequest,
  type Organization,
  type OrganizationStatus,
  type OrgNotification,
  type PendingAccessResolution,
  type PlatformAuditLog,
  type PlatformConsoleSnapshot,
  type PlatformNotification,
  type PlatformSettings,
  type PortfolioSnapshot,
  type Program,
  type Project,
  type ProjectDeliverable,
  type ProjectFinancial,
  type ProjectRisk,
  type TrashedProjectDetails,
  type Unit,
  type UserAccount,
  type UserRole,
  type WeeklyUpdate,
} from '../types/ppm';
import type { GeneratedReportArtifact } from './exports';
import {
  DEFAULT_TIMEZONE,
  getCurrentIsoWeekKey,
} from './formatters';
import {
  auth,
  createSecondaryUserAuthAccount,
  db,
  formatReadableFirebaseError,
  googleProvider,
  handleFirestoreError,
  OperationType,
  storage,
} from './firebase';
import { syncExchangeRatesInFirestore } from './fxClient';

export function makeId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${raw}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function toIsoString(val: unknown, fallback = ''): string {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date })?.toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return fallback;
}

function addDaysIso(baseDateIso: string, days: number): string {
  const parsed = /^\d{4}-\d{2}-\d{2}/.test(baseDateIso)
    ? new Date(`${baseDateIso.slice(0, 10)}T12:00:00Z`)
    : new Date();
  if (Number.isNaN(parsed.getTime())) {
    return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  }
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function parseWeeklyGovernanceItems(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const ignoredSet = new Set([
    '-', '—', '.', 'n/a', 'na', 'none', 'none.', 'nothing', 'no', 'no.',
    'nenhum', 'nenhum.', 'nenhuma', 'nenhuma.', 'nada', 'nada.', 'sem',
    'sem pendencias', 'sem pendências', 'sem desvios', 'sem acoes', 'sem ações',
    'nenhum ponto critico', 'nenhum ponto crítico', 'nenhum ponto critico aberto',
    'nenhum ponto crítico aberto', 'nenhuma decisao pendente', 'nenhuma decisão pendente',
    'encerrados', 'encerrados.',
  ]);
  return raw
    .split(/\r?\n|;/)
    .map((line) => line.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, '').trim())
    .filter((line) => {
      if (!line || line.length < 3) return false;
      const normalized = line.toLowerCase();
      if (ignoredSet.has(normalized)) return false;
      if (
        normalized.length < 40 &&
        /^(nenhum|nenhuma|sem\s+(ponto|aç|ac|decis|pend)|no\s+(pending|critical|action)|none\b)/i.test(
          normalized,
        )
      ) {
        return false;
      }
      return true;
    });
}

function mapOrganization(id: string, data: Record<string, unknown>): Organization {
  const timezone = String(data.timezone || DEFAULT_TIMEZONE);
  const status = (data.status ? String(data.status) : 'ACTIVE') as OrganizationStatus;
  return {
    id,
    code: String(data.code || ''),
    name: String(data.name || ''),
    taxId: String(data.taxId || ''),
    segment: String(data.segment || ''),
    baseCurrency: String(data.baseCurrency || 'BRL'),
    currentPeriod: getCurrentIsoWeekKey(timezone),
    timezone,
    status,
    env: (data.env === 'OFFICIAL' ? 'OFFICIAL' : data.env === 'TEST' ? 'TEST' : undefined),
    ownerUid: data.ownerUid ? String(data.ownerUid) : undefined,
    requestedByUid: data.requestedByUid ? String(data.requestedByUid) : undefined,
    requestedByName: data.requestedByName ? String(data.requestedByName) : undefined,
    requestedByEmail: data.requestedByEmail ? String(data.requestedByEmail) : undefined,
    approvedByUid: data.approvedByUid ? String(data.approvedByUid) : undefined,
    approvedByName: data.approvedByName ? String(data.approvedByName) : undefined,
    approvedAt: data.approvedAt ? String(data.approvedAt) : null,
    rejectedAt: data.rejectedAt ? String(data.rejectedAt) : null,
    rejectionReason: data.rejectionReason ? String(data.rejectionReason) : null,
    suspendedAt: data.suspendedAt ? String(data.suspendedAt) : null,
    suspendedByUid: data.suspendedByUid ? String(data.suspendedByUid) : null,
    suspensionReason: data.suspensionReason ? String(data.suspensionReason) : null,
    onboardingCompleted: Boolean(data.onboardingCompleted),
    clientCompanyName: String(data.clientCompanyName || ''),
    clientLogoDataUrl: String(data.clientLogoDataUrl || ''),
    clientLogoPath: data.clientLogoPath ? String(data.clientLogoPath) : undefined,
    clientLogoUpdatedAt: data.clientLogoUpdatedAt ? String(data.clientLogoUpdatedAt) : null,
    managingCompanyName: String(data.managingCompanyName || ''),
    managingLogoDataUrl: String(data.managingLogoDataUrl || ''),
    managingLogoUpdatedAt: data.managingLogoUpdatedAt ? String(data.managingLogoUpdatedAt) : null,
    createdAt: toIsoString(data.createdAt, new Date().toISOString()),
    updatedAt: toIsoString(data.updatedAt, ''),
  };
}

function mapMember(id: string, data: Record<string, unknown>): UserAccount {
  const active = data.active !== false;
  const status = (data.status ? String(data.status) : active ? 'ACTIVE' : 'SUSPENDED') as MemberStatus;
  return {
    id,
    organizationId: String(data.organizationId || ''),
    name: String(data.name || ''),
    email: String(data.email || ''),
    role: (String(data.role || 'VISUALIZADOR') as UserRole),
    active: active && status === 'ACTIVE',
    status,
    canExport: data.canExport !== false,
    unitIds: Array.isArray(data.unitIds) ? data.unitIds.map(String) : [],
    projectIds: Array.isArray(data.projectIds) ? data.projectIds.map(String) : [],
    lastAccess: data.lastAccess ? String(data.lastAccess) : null,
    approvedByUid: data.approvedByUid ? String(data.approvedByUid) : undefined,
    approvedByName: data.approvedByName ? String(data.approvedByName) : undefined,
    approvedAt: data.approvedAt ? String(data.approvedAt) : null,
    suspendedAt: data.suspendedAt ? String(data.suspendedAt) : null,
    suspendedByUid: data.suspendedByUid ? String(data.suspendedByUid) : null,
    suspensionReason: data.suspensionReason ? String(data.suspensionReason) : null,
    createdAt: toIsoString(data.createdAt, new Date().toISOString()),
  };
}

function orgCodeDirKey(env: AppEnvironment, code: string): string {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
  return `${env}_${clean}`;
}

function normalizeTaxIdDigits(taxId: string): string {
  return taxId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function taxIdDirKey(env: AppEnvironment, taxId: string): string {
  return `${env}_${normalizeTaxIdDigits(taxId)}`;
}

export async function recordAuditEntry(
  orgId: string,
  entry: {
    userId: string;
    userName: string;
    userRole: string;
    actionType: string;
    entityType: string;
    entityId: string;
    entityLabel: string;
    details: string;
    previousValue?: string;
    newValue?: string;
  },
): Promise<void> {
  const auditId = makeId('aud');
  const colPath = `organizations/${orgId}/auditLogs`;
  try {
    await setDoc(doc(db, colPath, auditId), {
      id: auditId,
      organizationId: orgId,
      userId: entry.userId,
      userName: entry.userName.slice(0, 140) || 'Usuário',
      userRole: entry.userRole.slice(0, 40) || 'ADMINISTRATIVO',
      actionType: entry.actionType.slice(0, 80),
      entityType: entry.entityType.slice(0, 80),
      entityId: entry.entityId.slice(0, 128),
      entityLabel: entry.entityLabel.slice(0, 240) || entry.entityId,
      details: entry.details.slice(0, 2000),
      previousValue: (entry.previousValue ?? '').slice(0, 2000),
      newValue: (entry.newValue ?? '').slice(0, 2000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${colPath}/${auditId}`);
  }
}

export interface MembershipSummary {
  organizationId: string;
  orgCode: string;
  orgName: string;
  env: AppEnvironment;
  role: UserRole;
  active: boolean;
  status?: MemberStatus;
}

export interface SessionResolution {
  status:
    | 'authenticated'
    | 'platform_only'
    | 'pending_approval'
    | 'rejected'
    | 'suspended'
    | 'needs_verification'
    | 'needs_org'
    | 'unauthenticated';
  env: AppEnvironment;
  firebaseUser: FirebaseUser | null;
  user: UserAccount | null;
  organization: Organization | null;
  orgOwnerUid: string | null;
  availableOrgs: MembershipSummary[];
  isPlatformAdmin: boolean;
  pendingResolution?: PendingAccessResolution;
  autoSubmittedRequest?: {
    kind: 'access_request' | 'org_registration';
    orgCode: string;
    orgName: string;
  } | null;
}

type PendingRegistrationDraft =
  | {
      kind: 'access_request';
      orgCode: string;
      orgName?: string;
      requesterName: string;
      requesterEmail: string;
      requesterNote: string;
      env: AppEnvironment;
      createdAtIso: string;
    }
  | {
      kind: 'org_registration';
      orgCode: string;
      orgName: string;
      taxId: string;
      segment: string;
      baseCurrency: string;
      timezone: string;
      adminName: string;
      adminEmail: string;
      env: AppEnvironment;
      createdAtIso: string;
    };

function draftStorageKey(uid: string): string {
  return `activepmo_pending_reg_draft_${uid}`;
}

function savePendingRegistrationDraft(uid: string, draft: PendingRegistrationDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(draftStorageKey(uid), JSON.stringify(draft));
  } catch {
    // ignore storage quota failures
  }
}

function readPendingRegistrationDraft(uid: string): PendingRegistrationDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(draftStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingRegistrationDraft;
    if (!parsed || typeof parsed !== 'object' || !parsed.kind) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingRegistrationDraft(uid: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(draftStorageKey(uid));
  } catch {
    // ignore
  }
}

async function ensureOrgDirectoryEntryForOrg(
  org: Organization,
  fallbackOwnerUid?: string,
  allowTaxIdBackfill = false,
): Promise<void> {
  if (!org.id || !org.code) return;
  const orgEnv: AppEnvironment = org.env === 'TEST' ? 'TEST' : 'OFFICIAL';
  const dirKey = orgCodeDirKey(orgEnv, org.code);
  const dirRef = doc(db, 'orgDirectory', dirKey);
  const taxDigits = normalizeTaxIdDigits(org.taxId || '');
  try {
    const existingDir = await getDoc(dirRef);
    if (!existingDir.exists()) {
      await setDoc(dirRef, {
        organizationId: org.id,
        code: org.code.trim().toUpperCase(),
        name: (org.name || org.code).trim().slice(0, 160),
        env: orgEnv,
        ownerUid: (org.ownerUid || fallbackOwnerUid || '').trim() || org.id,
        status: org.status || 'ACTIVE',
        statusReason: org.suspensionReason || org.rejectionReason || '',
        taxId: taxDigits,
        createdAt: serverTimestamp(),
      });
    }
    if (allowTaxIdBackfill && taxDigits.length >= 4) {
      const taxRef = doc(db, 'taxIdDirectory', taxIdDirKey(orgEnv, org.taxId || ''));
      const existingTax = await getDoc(taxRef);
      if (!existingTax.exists()) {
        await setDoc(taxRef, {
          organizationId: org.id,
          code: org.code.trim().toUpperCase(),
          name: (org.name || org.code).trim().slice(0, 160),
          taxId: taxDigits,
          env: orgEnv,
          ownerUid: (org.ownerUid || fallbackOwnerUid || '').trim() || org.id,
          status: org.status || 'ACTIVE',
          createdAt: serverTimestamp(),
        });
      }
    }
  } catch {
    // Best-effort index backfill: non-fatal if another admin or rule guards it
  }
}

const BOOTSTRAP_PLATFORM_ADMIN_EMAIL = 'jdsd38@gmail.com';

export async function checkIsPlatformAdmin(firebaseUser: FirebaseUser | null): Promise<boolean> {
  if (!firebaseUser || !firebaseUser.emailVerified) return false;
  if ((firebaseUser.email || '').trim().toLowerCase() === BOOTSTRAP_PLATFORM_ADMIN_EMAIL) {
    return true;
  }
  try {
    const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
    return adminSnap.exists();
  } catch {
    return false;
  }
}

function mapOrgRequestRow(id: string, d: Record<string, unknown>): OrgApprovalRequest {
  return {
    id,
    organizationId: String(d.organizationId || ''),
    orgCode: String(d.orgCode || ''),
    orgName: String(d.orgName || ''),
    taxId: d.taxId ? String(d.taxId) : '',
    segment: d.segment ? String(d.segment) : '',
    baseCurrency: String(d.baseCurrency || 'BRL'),
    timezone: String(d.timezone || DEFAULT_TIMEZONE),
    env: (d.env === 'OFFICIAL' ? 'OFFICIAL' : 'TEST') as AppEnvironment,
    requesterUid: String(d.requesterUid || ''),
    requesterName: String(d.requesterName || ''),
    requesterEmail: String(d.requesterEmail || ''),
    authMethod: d.authMethod ? String(d.authMethod) : '',
    status: String(d.status || 'PENDING') as OrgApprovalRequest['status'],
    designatedAdminUid: d.designatedAdminUid ? String(d.designatedAdminUid) : null,
    designatedAdminRole: d.designatedAdminRole ? (String(d.designatedAdminRole) as UserRole) : null,
    reviewedByUid: d.reviewedByUid ? String(d.reviewedByUid) : null,
    reviewedByName: d.reviewedByName ? String(d.reviewedByName) : null,
    reviewedAt: d.reviewedAt ? String(d.reviewedAt) : null,
    decisionJustification: d.decisionJustification ? String(d.decisionJustification) : null,
    createdAt: toIsoString(d.createdAt, new Date().toISOString()),
    updatedAt: toIsoString(d.updatedAt, new Date().toISOString()),
  };
}

function mapAccessRequestRow(id: string, d: Record<string, unknown>): AccessRequest {
  return {
    id,
    organizationId: String(d.organizationId || ''),
    orgCode: String(d.orgCode || ''),
    orgName: String(d.orgName || ''),
    env: (d.env === 'OFFICIAL' ? 'OFFICIAL' : 'TEST') as AppEnvironment,
    requestType: String(d.requestType || 'JOIN_EXISTING_ORG'),
    requesterUid: String(d.requesterUid || ''),
    requesterName: String(d.requesterName || ''),
    requesterEmail: String(d.requesterEmail || ''),
    authMethod: d.authMethod ? String(d.authMethod) : '',
    requesterNote: d.requesterNote ? String(d.requesterNote) : '',
    status: String(d.status || 'PENDING') as AccessRequest['status'],
    assignedRole: d.assignedRole ? (String(d.assignedRole) as UserRole) : null,
    canExport: d.canExport !== false,
    unitIds: Array.isArray(d.unitIds) ? d.unitIds.map(String) : [],
    projectIds: Array.isArray(d.projectIds) ? d.projectIds.map(String) : [],
    reviewedByUid: d.reviewedByUid ? String(d.reviewedByUid) : null,
    reviewedByName: d.reviewedByName ? String(d.reviewedByName) : null,
    reviewedAt: d.reviewedAt ? String(d.reviewedAt) : null,
    decisionJustification: d.decisionJustification ? String(d.decisionJustification) : null,
    createdAt: toIsoString(d.createdAt, new Date().toISOString()),
    updatedAt: toIsoString(d.updatedAt, new Date().toISOString()),
  };
}

async function fetchUserRequests(uid: string): Promise<{
  orgRequests: OrgApprovalRequest[];
  accessRequests: AccessRequest[];
}> {
  try {
    const [oSnap, aSnap] = await Promise.all([
      getDocs(query(collection(db, 'orgRequests'), where('requesterUid', '==', uid), limit(25))),
      getDocs(query(collection(db, 'accessRequests'), where('requesterUid', '==', uid), limit(25))),
    ]);
    const orgRequests = oSnap.docs
      .map((d) => mapOrgRequestRow(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const accessRequests = aSnap.docs
      .map((d) => mapAccessRequestRow(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { orgRequests, accessRequests };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'accessRequests');
  }
}

async function claimPendingInvitesForUser(firebaseUser: FirebaseUser): Promise<void> {
  const email = (firebaseUser.email || '').trim().toLowerCase();
  if (!email || !firebaseUser.emailVerified) return;

  try {
    const q = query(collectionGroup(db, 'invites'), where('email', '==', email), limit(10));
    const snap = await getDocs(q);
    for (const inviteDoc of snap.docs) {
      const inv = inviteDoc.data();
      const orgId = String(inv.organizationId || '');
      if (!orgId || inv.active === false) continue;

      const memberRef = doc(db, `organizations/${orgId}/members`, firebaseUser.uid);
      const existingMember = await getDoc(memberRef);
      if (!existingMember.exists()) {
        await setDoc(memberRef, {
          id: firebaseUser.uid,
          organizationId: orgId,
          uid: firebaseUser.uid,
          name: String(inv.name || firebaseUser.displayName || email.split('@')[0]),
          email,
          role: String(inv.role || 'USUÁRIO'),
          active: true,
          canExport: inv.canExport !== false,
          unitIds: Array.isArray(inv.unitIds) ? inv.unitIds : [],
          projectIds: Array.isArray(inv.projectIds) ? inv.projectIds : [],
          lastAccess: new Date().toISOString(),
          inviteId: inviteDoc.id,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(db, `organizations/${orgId}/directory`, firebaseUser.uid), {
          id: firebaseUser.uid,
          organizationId: orgId,
          uid: firebaseUser.uid,
          name: String(inv.name || firebaseUser.displayName || email.split('@')[0]),
          role: String(inv.role || 'USUÁRIO'),
          active: true,
          unitIds: Array.isArray(inv.unitIds) ? inv.unitIds : [],
          projectIds: Array.isArray(inv.projectIds) ? inv.projectIds : [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(db, `userMemberships/${firebaseUser.uid}/orgs`, orgId), {
          organizationId: orgId,
          orgCode: String(inv.orgCode || 'ORG'),
          orgName: String(inv.orgName || 'Organização'),
          env: inv.env === 'OFFICIAL' ? 'OFFICIAL' : 'TEST',
          role: String(inv.role || 'USUÁRIO'),
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await deleteDoc(inviteDoc.ref);
    }
  } catch (err) {
    console.warn('[ActivePMO Invite Claim Notice]', err);
  }
}

export async function resolveUserSession(
  firebaseUser: FirebaseUser | null,
  preferredEnv: AppEnvironment,
  orgCodeHint?: string,
): Promise<SessionResolution> {
  if (!firebaseUser) {
    return {
      status: 'unauthenticated',
      env: preferredEnv,
      firebaseUser: null,
      user: null,
      organization: null,
      orgOwnerUid: null,
      availableOrgs: [],
      isPlatformAdmin: false,
    };
  }

  if (!firebaseUser.emailVerified) {
    return {
      status: 'needs_verification',
      env: preferredEnv,
      firebaseUser,
      user: null,
      organization: null,
      orgOwnerUid: null,
      availableOrgs: [],
      isPlatformAdmin: false,
    };
  }

  const isPlatformAdmin = await checkIsPlatformAdmin(firebaseUser);
  await claimPendingInvitesForUser(firebaseUser);

  let autoSubmittedRequest: SessionResolution['autoSubmittedRequest'] = null;
  const savedDraft = readPendingRegistrationDraft(firebaseUser.uid);
  if (savedDraft) {
    try {
      if (savedDraft.kind === 'access_request') {
        const res = await submitAccessRequestToExistingOrgInFirestore({
          orgCode: savedDraft.orgCode,
          requesterName: savedDraft.requesterName,
          requesterEmail: savedDraft.requesterEmail,
          requesterNote: savedDraft.requesterNote,
          authMethod: 'email',
          env: savedDraft.env,
          existingUser: firebaseUser,
        });
        if (!res.needsVerification) {
          autoSubmittedRequest = {
            kind: 'access_request',
            orgCode: savedDraft.orgCode,
            orgName: res.orgName || savedDraft.orgName || savedDraft.orgCode,
          };
          clearPendingRegistrationDraft(firebaseUser.uid);
        }
      } else if (savedDraft.kind === 'org_registration') {
        const res = await registerOrganizationInFirebase({
          orgCode: savedDraft.orgCode,
          orgName: savedDraft.orgName,
          taxId: savedDraft.taxId,
          segment: savedDraft.segment,
          baseCurrency: savedDraft.baseCurrency,
          timezone: savedDraft.timezone,
          adminName: savedDraft.adminName,
          adminEmail: savedDraft.adminEmail,
          authMethod: 'email',
          env: savedDraft.env,
          existingUser: firebaseUser,
        });
        if (!res.needsVerification) {
          autoSubmittedRequest = {
            kind: 'org_registration',
            orgCode: savedDraft.orgCode,
            orgName: savedDraft.orgName,
          };
          clearPendingRegistrationDraft(firebaseUser.uid);
        }
      }
    } catch (draftErr) {
      // Clear draft so duplicate/validation errors don't trap subsequent logins; propagate real unexpected errors
      clearPendingRegistrationDraft(firebaseUser.uid);
      const errMsg = draftErr instanceof Error ? draftErr.message : '';
      if (!errMsg.includes('já possui') && !errMsg.includes('vínculo ativo')) {
        throw draftErr;
      }
    }
  }

  const membershipsPath = `userMemberships/${firebaseUser.uid}/orgs`;
  let allMemberships: MembershipSummary[] = [];
  try {
    const mSnap = await getDocs(query(collection(db, membershipsPath), limit(25)));
    allMemberships = mSnap.docs.map((d) => {
      const data = d.data();
      const active = data.active !== false;
      const status = (data.status ? String(data.status) : active ? 'ACTIVE' : 'SUSPENDED') as MemberStatus;
      return {
        organizationId: String(data.organizationId || d.id),
        orgCode: String(data.orgCode || ''),
        orgName: String(data.orgName || ''),
        env: (data.env === 'OFFICIAL' ? 'OFFICIAL' : 'TEST') as AppEnvironment,
        role: (String(data.role || 'VISUALIZADOR') as UserRole),
        active: active && status === 'ACTIVE',
        status,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, membershipsPath);
  }

  const activeMemberships = allMemberships.filter((m) => m.active);

  let profileActiveOrgId = '';
  try {
    const profSnap = await getDoc(doc(db, 'userProfiles', firebaseUser.uid));
    if (profSnap.exists()) {
      profileActiveOrgId = String(profSnap.data().activeOrgId || '');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `userProfiles/${firebaseUser.uid}`);
  }

  const cleanHint = (orgCodeHint || '').trim().toUpperCase();
  const chosen =
    (cleanHint
      ? activeMemberships.find((m) => m.orgCode.toUpperCase() === cleanHint && m.env === preferredEnv) ??
        activeMemberships.find((m) => m.orgCode.toUpperCase() === cleanHint)
      : undefined) ||
    activeMemberships.find((m) => m.organizationId === profileActiveOrgId && m.env === preferredEnv) ||
    activeMemberships.find((m) => m.env === preferredEnv) ||
    activeMemberships.find((m) => m.organizationId === profileActiveOrgId) ||
    activeMemberships[0];

  if (!chosen) {
    if (isPlatformAdmin) {
      return {
        status: 'platform_only',
        env: preferredEnv,
        firebaseUser,
        user: null,
        organization: null,
        orgOwnerUid: null,
        availableOrgs: [],
        isPlatformAdmin: true,
      };
    }

    const { orgRequests, accessRequests } = await fetchUserRequests(firebaseUser.uid);
    const pendingOrgReq = orgRequests.find((r) => r.status === 'PENDING');
    const pendingAccReq = accessRequests.find((r) => r.status === 'PENDING');
    if (pendingOrgReq || pendingAccReq) {
      return {
        status: 'pending_approval',
        env: preferredEnv,
        firebaseUser,
        user: null,
        organization: null,
        orgOwnerUid: null,
        availableOrgs: [],
        isPlatformAdmin: false,
        autoSubmittedRequest,
        pendingResolution: {
          status: 'PENDING',
          orgName: pendingOrgReq?.orgName || pendingAccReq?.orgName,
          orgCode: pendingOrgReq?.orgCode || pendingAccReq?.orgCode,
          orgRequests,
          accessRequests,
        },
      };
    }

    const suspendedMembership = allMemberships.find((m) => !m.active || m.status === 'SUSPENDED');
    if (suspendedMembership) {
      return {
        status: 'suspended',
        env: preferredEnv,
        firebaseUser,
        user: null,
        organization: null,
        orgOwnerUid: null,
        availableOrgs: [],
        isPlatformAdmin: false,
        pendingResolution: {
          status: 'SUSPENDED',
          orgName: suspendedMembership.orgName,
          orgCode: suspendedMembership.orgCode,
          memberStatus: 'SUSPENDED',
          reason: 'Seu usuário está com acesso suspenso nesta organização. Contate o administrador da organização ou da plataforma.',
          orgRequests,
          accessRequests,
        },
      };
    }

    const rejectedOrgReq = orgRequests.find((r) => r.status === 'REJECTED');
    const rejectedAccReq = accessRequests.find((r) => r.status === 'REJECTED');
    if (rejectedOrgReq || rejectedAccReq) {
      return {
        status: 'rejected',
        env: preferredEnv,
        firebaseUser,
        user: null,
        organization: null,
        orgOwnerUid: null,
        availableOrgs: [],
        isPlatformAdmin: false,
        pendingResolution: {
          status: 'REJECTED',
          orgName: rejectedOrgReq?.orgName || rejectedAccReq?.orgName,
          orgCode: rejectedOrgReq?.orgCode || rejectedAccReq?.orgCode,
          reason:
            rejectedOrgReq?.decisionJustification ||
            rejectedAccReq?.decisionJustification ||
            'Sua solicitação não foi aprovada.',
          orgRequests,
          accessRequests,
        },
      };
    }

    return {
      status: 'needs_org',
      env: preferredEnv,
      firebaseUser,
      user: null,
      organization: null,
      orgOwnerUid: null,
      availableOrgs: [],
      isPlatformAdmin: false,
    };
  }

  const orgRef = doc(db, 'organizations', chosen.organizationId);
  const memberRef = doc(db, `organizations/${chosen.organizationId}/members`, firebaseUser.uid);

  let orgSnap;
  let memberSnap;
  try {
    [orgSnap, memberSnap] = await Promise.all([getDoc(orgRef), getDoc(memberRef)]);
  } catch (err) {
    // If org became SUSPENDED/PENDING and member cannot read org doc (unless owner/platform admin), check orgDirectory status
    try {
      const dirSnap = await getDoc(doc(db, 'orgDirectory', orgCodeDirKey(chosen.env, chosen.orgCode)));
      if (dirSnap.exists()) {
        const dirData = dirSnap.data();
        const dirStatus = String(dirData.status || 'ACTIVE') as OrganizationStatus;
        if (dirStatus === 'SUSPENDED' || dirStatus === 'REJECTED' || dirStatus === 'PENDING') {
          const { orgRequests, accessRequests } = await fetchUserRequests(firebaseUser.uid);
          if (isPlatformAdmin) {
            return {
              status: 'platform_only',
              env: preferredEnv,
              firebaseUser,
              user: null,
              organization: null,
              orgOwnerUid: null,
              availableOrgs: activeMemberships,
              isPlatformAdmin: true,
            };
          }
          return {
            status:
              dirStatus === 'SUSPENDED'
                ? 'suspended'
                : dirStatus === 'REJECTED'
                  ? 'rejected'
                  : 'pending_approval',
            env: chosen.env,
            firebaseUser,
            user: null,
            organization: null,
            orgOwnerUid: null,
            availableOrgs: [],
            isPlatformAdmin: false,
            pendingResolution: {
              status: dirStatus,
              orgName: chosen.orgName,
              orgCode: chosen.orgCode,
              orgStatus: dirStatus,
              reason: dirData.statusReason ? String(dirData.statusReason) : undefined,
              orgRequests,
              accessRequests,
            },
          };
        }
      }
    } catch {
      // fall through to standard handler
    }
    handleFirestoreError(err, OperationType.GET, `organizations/${chosen.organizationId}`);
  }

  if (!orgSnap.exists() || !memberSnap.exists()) {
    if (isPlatformAdmin) {
      return {
        status: 'platform_only',
        env: preferredEnv,
        firebaseUser,
        user: null,
        organization: null,
        orgOwnerUid: null,
        availableOrgs: activeMemberships,
        isPlatformAdmin: true,
      };
    }
    return {
      status: 'needs_org',
      env: preferredEnv,
      firebaseUser,
      user: null,
      organization: null,
      orgOwnerUid: null,
      availableOrgs: activeMemberships,
      isPlatformAdmin: false,
    };
  }

  const orgData = orgSnap.data();
  const org = mapOrganization(orgSnap.id, orgData);
  const member = mapMember(memberSnap.id, memberSnap.data());

  if (org.status && org.status !== 'ACTIVE') {
    if (isPlatformAdmin) {
      return {
        status: 'platform_only',
        env: preferredEnv,
        firebaseUser,
        user: null,
        organization: null,
        orgOwnerUid: null,
        availableOrgs: activeMemberships,
        isPlatformAdmin: true,
      };
    }
    const { orgRequests, accessRequests } = await fetchUserRequests(firebaseUser.uid);
    return {
      status:
        org.status === 'SUSPENDED'
          ? 'suspended'
          : org.status === 'REJECTED'
            ? 'rejected'
            : 'pending_approval',
      env: chosen.env,
      firebaseUser,
      user: null,
      organization: null,
      orgOwnerUid: String(orgData.ownerUid || ''),
      availableOrgs: [],
      isPlatformAdmin: false,
      pendingResolution: {
        status: org.status,
        orgName: org.name,
        orgCode: org.code,
        orgStatus: org.status,
        reason: org.suspensionReason || org.rejectionReason || undefined,
        orgRequests,
        accessRequests,
      },
    };
  }

  if (!member.active || member.status === 'SUSPENDED' || member.status === 'REJECTED') {
    if (isPlatformAdmin) {
      return {
        status: 'platform_only',
        env: preferredEnv,
        firebaseUser,
        user: null,
        organization: null,
        orgOwnerUid: null,
        availableOrgs: activeMemberships,
        isPlatformAdmin: true,
      };
    }
    const { orgRequests, accessRequests } = await fetchUserRequests(firebaseUser.uid);
    return {
      status: member.status === 'REJECTED' ? 'rejected' : 'suspended',
      env: chosen.env,
      firebaseUser,
      user: null,
      organization: null,
      orgOwnerUid: String(orgData.ownerUid || ''),
      availableOrgs: [],
      isPlatformAdmin: false,
      pendingResolution: {
        status: member.status === 'REJECTED' ? 'REJECTED' : 'SUSPENDED',
        orgName: org.name,
        orgCode: org.code,
        memberStatus: member.status,
        reason: member.suspensionReason || 'Seu acesso nesta organização foi suspenso pelo administrador.',
        orgRequests,
        accessRequests,
      },
    };
  }

  // Atualiza último acesso e ponteiro de sessão
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(memberRef, {
      lastAccess: nowIso,
      updatedAt: serverTimestamp(),
    });
    await setDoc(
      doc(db, 'userProfiles', firebaseUser.uid),
      {
        uid: firebaseUser.uid,
        activeOrgId: org.id,
        env: chosen.env,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch {
    // non-fatal
  }

  return {
    status: 'authenticated',
    env: chosen.env,
    firebaseUser,
    user: { ...member, lastAccess: nowIso },
    organization: org,
    orgOwnerUid: String(orgData.ownerUid || ''),
    availableOrgs: activeMemberships,
    isPlatformAdmin,
  };
}

export async function switchActiveOrganization(
  uid: string,
  orgId: string,
  env: AppEnvironment,
): Promise<void> {
  await setDoc(
    doc(db, 'userProfiles', uid),
    {
      uid,
      activeOrgId: orgId,
      env,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

export async function signInWithGoogleFirebase(): Promise<FirebaseUser> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signInWithEmailFirebase(email: string, password: string): Promise<FirebaseUser> {
  const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  return cred.user;
}

export async function sendFirebasePasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

export async function verifyFirebasePasswordResetCode(oobCode: string): Promise<string> {
  return verifyPasswordResetCode(auth, oobCode);
}

export async function confirmFirebasePasswordReset(oobCode: string, newPassword: string): Promise<void> {
  await confirmPasswordReset(auth, oobCode, newPassword);
}

export async function resendVerificationEmail(): Promise<void> {
  if (!auth.currentUser) throw new Error('Nenhum usuário autenticado.');
  await sendEmailVerification(auth.currentUser);
}

export async function reloadFirebaseUser(): Promise<FirebaseUser | null> {
  if (!auth.currentUser) return null;
  await reload(auth.currentUser);
  return auth.currentUser;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export async function registerOrganizationInFirebase(params: {
  orgCode: string;
  orgName: string;
  taxId?: string;
  segment?: string;
  baseCurrency?: string;
  timezone?: string;
  adminName: string;
  adminEmail: string;
  password?: string;
  authMethod?: 'email' | 'google';
  env: AppEnvironment;
  existingUser?: FirebaseUser | null;
}): Promise<{
  user: FirebaseUser;
  organizationId: string;
  needsVerification: boolean;
  pendingApproval: boolean;
}> {
  const cleanCode = params.orgCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (cleanCode.length < 2) {
    throw new Error('Código da organização inválido (mínimo 2 caracteres alfanuméricos).');
  }
  const cleanOrgName = params.orgName.trim();
  if (cleanOrgName.length < 2) {
    throw new Error('Informe a razão social ou nome empresarial da organização.');
  }
  const cleanTaxId = (params.taxId || '').trim();
  const cleanTaxDigits = normalizeTaxIdDigits(cleanTaxId);
  if (cleanTaxDigits.length < 4) {
    throw new Error('Informe o CNPJ ou identificação fiscal válida (mínimo 4 caracteres alfanuméricos).');
  }
  const cleanSegment = (params.segment || '').trim();
  if (cleanSegment.length < 2) {
    throw new Error('Informe o segmento de atuação da organização.');
  }
  const baseCurrency = (params.baseCurrency || 'BRL').trim().toUpperCase();
  if (!CURRENCIES.includes(baseCurrency as (typeof CURRENCIES)[number])) {
    throw new Error('Selecione uma moeda-base válida.');
  }
  const cleanAdminName = params.adminName.trim();
  if (cleanAdminName.length < 2) {
    throw new Error('Informe o nome completo do solicitante.');
  }
  const cleanAdminEmail = params.adminEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanAdminEmail)) {
    throw new Error('Informe um endereço de e-mail corporativo válido.');
  }

  let firebaseUser = params.existingUser ?? auth.currentUser;
  let createdNewAuthUser = false;
  if (!firebaseUser) {
    if (!params.password || params.password.length < 6) {
      throw new Error('Senha deve possuir no mínimo 6 caracteres.');
    }
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanAdminEmail, params.password);
      await updateProfile(cred.user, { displayName: cleanAdminName });
      firebaseUser = cred.user;
      createdNewAuthUser = true;
    } catch (authErr) {
      const code = (authErr as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        throw new Error(
          'Este e-mail já está cadastrado no Firebase Authentication. Entre primeiro pela aba "Entrar no Sistema" (ou com Google) antes de registrar a nova organização.',
        );
      }
      throw authErr;
    }
  }

  const rollbackOrphanAuthIfNeeded = async () => {
    if (createdNewAuthUser && firebaseUser) {
      try {
        await firebaseUser.delete();
      } catch {
        try {
          await signOut(auth);
        } catch {
          // ignore
        }
      }
    }
  };

  try {
    // Verifica política global da plataforma (quando configurada)
    try {
      const platSettingsSnap = await getDoc(doc(db, 'platformSettings', 'global'));
      if (platSettingsSnap.exists() && platSettingsSnap.data().allowPublicOrgRegistration === false) {
        const isPlat = await checkIsPlatformAdmin(firebaseUser);
        if (!isPlat) {
          throw new Error('O cadastro público de novas organizações está temporariamente desabilitado pelo Administrador da Plataforma.');
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('desabilitado')) throw err;
    }

    // Verifica duplicidade por código e documento fiscal em ambos os ambientes (OFFICIAL e TEST)
    const dirKeyOfficial = orgCodeDirKey('OFFICIAL', cleanCode);
    const dirKeyTest = orgCodeDirKey('TEST', cleanCode);
    const taxKeyOfficial = taxIdDirKey('OFFICIAL', cleanTaxId);
    const taxKeyTest = taxIdDirKey('TEST', cleanTaxId);

    try {
      const [existingDirOff, existingDirTest, existingTaxOff, existingTaxTest] = await Promise.all([
        getDoc(doc(db, 'orgDirectory', dirKeyOfficial)),
        getDoc(doc(db, 'orgDirectory', dirKeyTest)),
        getDoc(doc(db, 'taxIdDirectory', taxKeyOfficial)),
        getDoc(doc(db, 'taxIdDirectory', taxKeyTest)),
      ]);
      if (existingDirOff.exists() || existingDirTest.exists()) {
        throw new Error(`Já existe uma organização cadastrada com o código "${cleanCode}".`);
      }
      if (existingTaxOff.exists() || existingTaxTest.exists()) {
        throw new Error('Já existe uma organização cadastrada com o CNPJ / identificação fiscal informada.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Já existe')) throw err;
      handleFirestoreError(err, OperationType.GET, `orgDirectory/${dirKeyOfficial}`);
    }
  } catch (precheckErr) {
    await rollbackOrphanAuthIfNeeded();
    throw precheckErr;
  }

  const timezone = params.timezone || DEFAULT_TIMEZONE;
  const requesterName = cleanAdminName || firebaseUser.displayName || 'Solicitante';
  const requesterEmail = (firebaseUser.email || cleanAdminEmail).trim().toLowerCase();

  if (!firebaseUser.emailVerified) {
    savePendingRegistrationDraft(firebaseUser.uid, {
      kind: 'org_registration',
      orgCode: cleanCode,
      orgName: cleanOrgName,
      taxId: cleanTaxId,
      segment: cleanSegment,
      baseCurrency,
      timezone,
      adminName: requesterName,
      adminEmail: requesterEmail,
      env: params.env,
      createdAtIso: new Date().toISOString(),
    });
    await sendEmailVerification(firebaseUser);
    return {
      user: firebaseUser,
      organizationId: '',
      needsVerification: true,
      pendingApproval: false,
    };
  }

  // Fluxo A — Nova Organização / Primeiro Acesso: sempre registrada como PENDING sem privilégios automáticos
  const orgId = makeId('org');
  const dirKey = orgCodeDirKey(params.env, cleanCode);
  const taxKey = taxIdDirKey(params.env, cleanTaxId);
  const currentPeriod = getCurrentIsoWeekKey(timezone);
  const authMethod =
    params.authMethod ||
    (firebaseUser.providerData?.[0]?.providerId === 'google.com' ? 'google' : 'email');

  const orgReqId = makeId('oreq');
  const accReqId = makeId('areq');
  const pNotifId = makeId('pnf');
  const pAudId = makeId('paud');

  try {
    await setDoc(doc(db, 'organizations', orgId), {
      id: orgId,
      code: cleanCode,
      name: cleanOrgName,
      taxId: cleanTaxId,
      segment: cleanSegment,
      baseCurrency,
      currentPeriod,
      timezone,
      status: 'PENDING',
      requestedByUid: firebaseUser.uid,
      requestedByName: requesterName.slice(0, 140),
      requestedByEmail: requesterEmail.slice(0, 160),
      onboardingCompleted: false,
      env: params.env,
      ownerUid: firebaseUser.uid,
      clientCompanyName: cleanOrgName.slice(0, 160),
      clientLogoDataUrl: '',
      clientLogoUpdatedAt: null,
      managingCompanyName: '',
      managingLogoDataUrl: '',
      managingLogoUpdatedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const batch = writeBatch(db);

    batch.set(doc(db, 'orgDirectory', dirKey), {
      organizationId: orgId,
      code: cleanCode,
      name: cleanOrgName.slice(0, 160),
      env: params.env,
      ownerUid: firebaseUser.uid,
      status: 'PENDING',
      statusReason: 'Aguardando aprovação do Administrador da Plataforma.',
      taxId: cleanTaxDigits,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'taxIdDirectory', taxKey), {
      organizationId: orgId,
      code: cleanCode,
      name: cleanOrgName.slice(0, 160),
      taxId: cleanTaxDigits,
      env: params.env,
      ownerUid: firebaseUser.uid,
      status: 'PENDING',
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'orgRequests', orgReqId), {
      id: orgReqId,
      organizationId: orgId,
      orgCode: cleanCode,
      orgName: cleanOrgName.slice(0, 160),
      taxId: cleanTaxId.slice(0, 40),
      segment: cleanSegment.slice(0, 100),
      baseCurrency,
      timezone,
      env: params.env,
      requesterUid: firebaseUser.uid,
      requesterName: requesterName.slice(0, 140),
      requesterEmail: requesterEmail.slice(0, 160),
      authMethod,
      status: 'PENDING',
      designatedAdminUid: null,
      designatedAdminRole: null,
      reviewedByUid: null,
      reviewedByName: null,
      reviewedAt: null,
      decisionJustification: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'accessRequests', accReqId), {
      id: accReqId,
      organizationId: orgId,
      orgCode: cleanCode,
      orgName: cleanOrgName.slice(0, 160),
      env: params.env,
      requestType: 'NEW_ORG_FIRST_ACCESS',
      requesterUid: firebaseUser.uid,
      requesterName: requesterName.slice(0, 140),
      requesterEmail: requesterEmail.slice(0, 160),
      authMethod,
      requesterNote: `Solicitação inicial vinculada ao cadastro da organização ${cleanOrgName} (${cleanCode}).`.slice(0, 1000),
      status: 'PENDING',
      assignedRole: null,
      canExport: true,
      unitIds: [],
      projectIds: [],
      reviewedByUid: null,
      reviewedByName: null,
      reviewedAt: null,
      decisionJustification: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'platformNotifications', pNotifId), {
      id: pNotifId,
      type: 'NEW_ORG_REQUEST',
      title: `Nova organização pendente: ${cleanOrgName}`.slice(0, 200),
      message: `${requesterName} (${requesterEmail}) solicitou a criação da organização ${cleanOrgName} (${cleanCode}).`.slice(0, 2000),
      organizationId: orgId,
      orgName: cleanOrgName.slice(0, 160),
      relatedId: orgReqId,
      actorName: requesterName.slice(0, 140),
      read: false,
      readAt: null,
      readByUid: null,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'platformAuditLogs', pAudId), {
      id: pAudId,
      actorUid: firebaseUser.uid,
      actorName: requesterName.slice(0, 140),
      actorRole: 'SOLICITANTE',
      organizationId: orgId,
      orgName: cleanOrgName.slice(0, 160),
      actionType: 'ORG_REGISTRATION_REQUESTED',
      entityType: 'OrgRequest',
      entityId: orgReqId,
      entityLabel: `${cleanCode} · ${cleanOrgName}`.slice(0, 240),
      details: `Solicitação de criação da organização ${cleanOrgName} (${cleanCode}) enviada para aprovação da plataforma.`.slice(0, 2000),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    clearPendingRegistrationDraft(firebaseUser.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `orgRequests/${orgReqId}`);
  }

  return {
    user: firebaseUser,
    organizationId: orgId,
    needsVerification: false,
    pendingApproval: true,
  };
}

export async function submitAccessRequestToExistingOrgInFirestore(params: {
  orgCode: string;
  requesterName: string;
  requesterEmail: string;
  password?: string;
  requesterNote?: string;
  authMethod?: 'email' | 'google';
  env: AppEnvironment;
  existingUser?: FirebaseUser | null;
}): Promise<{
  user: FirebaseUser;
  organizationId: string;
  orgName: string;
  env: AppEnvironment;
  needsVerification: boolean;
  pendingApproval: boolean;
}> {
  const cleanCode = params.orgCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (cleanCode.length < 2) {
    throw new Error('Informe um código de organização válido (mínimo 2 caracteres).');
  }

  const cleanRequesterName = params.requesterName.trim();
  const cleanRequesterEmail = params.requesterEmail.trim().toLowerCase();
  const cleanRequesterNote = (params.requesterNote || '').trim();

  if (cleanRequesterName.length < 2) {
    throw new Error('Informe seu nome completo.');
  }
  if (!cleanRequesterEmail.includes('@') || cleanRequesterEmail.length < 5) {
    throw new Error('Informe um e-mail corporativo válido.');
  }
  if (cleanRequesterNote.length < 3) {
    throw new Error('Informe uma justificativa com pelo menos 3 caracteres.');
  }

  let firebaseUser = params.existingUser ?? auth.currentUser;
  let createdNewAuthUser = false;
  if (!firebaseUser) {
    if (!params.password || params.password.length < 6) {
      throw new Error('Senha deve possuir no mínimo 6 caracteres.');
    }
    try {
      const cred = await createUserWithEmailAndPassword(
        auth,
        cleanRequesterEmail,
        params.password,
      );
      await updateProfile(cred.user, { displayName: cleanRequesterName });
      firebaseUser = cred.user;
      createdNewAuthUser = true;
    } catch (authErr) {
      const code = (authErr as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        throw new Error(
          'Este e-mail já está cadastrado no Firebase Authentication. Entre primeiro pela aba "Entrar no Sistema" (ou com Google) antes de enviar a solicitação.',
        );
      }
      throw authErr;
    }
  }

  const rollbackOrphanAuthIfNeeded = async () => {
    if (createdNewAuthUser && firebaseUser) {
      try {
        await firebaseUser.delete();
      } catch {
        try {
          await signOut(auth);
        } catch {
          // ignore
        }
      }
    }
  };

  let targetOrgId = '';
  let targetOrgName = cleanCode;
  let targetEnv: AppEnvironment = params.env;
  let targetStatus = 'ACTIVE';

  try {
    try {
      const platSettingsSnap = await getDoc(doc(db, 'platformSettings', 'global'));
      if (platSettingsSnap.exists() && platSettingsSnap.data().allowPublicAccessRequests === false) {
        throw new Error('As solicitações públicas de acesso estão desabilitadas pelo Administrador da Plataforma.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('desabilitadas')) throw err;
    }

    // Busca case-insensitive priorizando ambiente atual, com fallback para o outro ambiente
    const preferredKey = orgCodeDirKey(params.env, cleanCode);
    const alternateEnv: AppEnvironment = params.env === 'OFFICIAL' ? 'TEST' : 'OFFICIAL';
    const alternateKey = orgCodeDirKey(alternateEnv, cleanCode);

    let dirSnap;
    try {
      dirSnap = await getDoc(doc(db, 'orgDirectory', preferredKey));
      if (!dirSnap.exists()) {
        dirSnap = await getDoc(doc(db, 'orgDirectory', alternateKey));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `orgDirectory/${preferredKey}`);
    }

    if (!dirSnap || !dirSnap.exists()) {
      throw new Error(`Nenhuma organização encontrada com o código "${cleanCode}". Confira o código com o administrador ou utilize "Nova Organização / Primeiro Acesso".`);
    }

    const dirData = dirSnap.data();
    targetOrgId = String(dirData.organizationId || '');
    targetOrgName = String(dirData.name || cleanCode);
    targetEnv = (dirData.env === 'OFFICIAL' ? 'OFFICIAL' : 'TEST') as AppEnvironment;
    targetStatus = String(dirData.status || 'ACTIVE');

    if (!targetOrgId) {
      throw new Error(`Registro de diretório inválido para o código "${cleanCode}". Contate o Administrador da Plataforma.`);
    }
    if (targetStatus === 'REJECTED') {
      throw new Error(`A organização "${targetOrgName}" encontra-se rejeitada e não aceita novas solicitações.`);
    }
  } catch (lookupErr) {
    await rollbackOrphanAuthIfNeeded();
    throw lookupErr;
  }

  const requesterName = cleanRequesterName || firebaseUser.displayName || 'Solicitante';
  const requesterEmail = (firebaseUser.email || cleanRequesterEmail).trim().toLowerCase();

  // Se o usuário recém-cadastrado ainda precisa confirmar o e-mail no Firebase Auth,
  // persistimos o rascunho da solicitação localmente para envio automático assim que verificar.
  if (!firebaseUser.emailVerified) {
    savePendingRegistrationDraft(firebaseUser.uid, {
      kind: 'access_request',
      orgCode: cleanCode,
      orgName: targetOrgName,
      requesterName,
      requesterEmail,
      requesterNote: cleanRequesterNote,
      env: targetEnv,
      createdAtIso: new Date().toISOString(),
    });
    await sendEmailVerification(firebaseUser);
    return {
      user: firebaseUser,
      organizationId: targetOrgId,
      orgName: targetOrgName,
      env: targetEnv,
      needsVerification: true,
      pendingApproval: false,
    };
  }

  // Verifica se já possui vínculo ativo nesta organização
  try {
    const existingMemberSnap = await getDoc(
      doc(db, `userMemberships/${firebaseUser.uid}/orgs`, targetOrgId),
    );
    if (existingMemberSnap.exists() && existingMemberSnap.data().active !== false) {
      throw new Error(`Você já possui vínculo ativo na organização "${targetOrgName}". Acesse usando "Entrar no Sistema".`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('vínculo ativo')) throw err;
    handleFirestoreError(err, OperationType.GET, `userMemberships/${firebaseUser.uid}/orgs/${targetOrgId}`);
  }

  // Evita duplicidade de solicitação pendente para o mesmo usuário/organização
  try {
    const existingReqs = await getDocs(
      query(collection(db, 'accessRequests'), where('requesterUid', '==', firebaseUser.uid), limit(25)),
    );
    const alreadyPending = existingReqs.docs.some((d) => {
      const x = d.data();
      return x.organizationId === targetOrgId && x.status === 'PENDING';
    });
    if (alreadyPending) {
      throw new Error(`Você já possui uma solicitação de acesso pendente para "${targetOrgName}".`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('já possui')) throw err;
    handleFirestoreError(err, OperationType.LIST, 'accessRequests');
  }

  const reqId = makeId('areq');
  const notifId = makeId('nf');
  const pNotifId = makeId('pnf');
  const pAudId = makeId('paud');
  const authMethod =
    params.authMethod ||
    (firebaseUser.providerData?.[0]?.providerId === 'google.com' ? 'google' : 'email');

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'accessRequests', reqId), {
      id: reqId,
      organizationId: targetOrgId,
      orgCode: cleanCode.slice(0, 32),
      orgName: targetOrgName.slice(0, 160),
      env: targetEnv,
      requestType: 'JOIN_EXISTING_ORG',
      requesterUid: firebaseUser.uid,
      requesterName: requesterName.slice(0, 140),
      requesterEmail: requesterEmail.slice(0, 160),
      authMethod,
      requesterNote: cleanRequesterNote.slice(0, 1000),
      status: 'PENDING',
      assignedRole: null,
      canExport: true,
      unitIds: [],
      projectIds: [],
      reviewedByUid: null,
      reviewedByName: null,
      reviewedAt: null,
      decisionJustification: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `organizations/${targetOrgId}/notifications`, notifId), {
      id: notifId,
      organizationId: targetOrgId,
      targetUid: null,
      targetRole: 'ADMINISTRATIVO',
      type: 'ACCESS_REQUEST_CREATED',
      title: `Nova solicitação de acesso: ${requesterName}`.slice(0, 200),
      message: `${requesterName} (${requesterEmail}) solicitou acesso à organização ${targetOrgName} (${cleanCode}). Justificativa: ${cleanRequesterNote}`.slice(0, 2000),
      relatedId: reqId,
      actorName: requesterName.slice(0, 140),
      read: false,
      readAt: null,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'platformNotifications', pNotifId), {
      id: pNotifId,
      type: 'ACCESS_REQUEST_CREATED',
      title: `Solicitação de acesso (${cleanCode}): ${requesterName}`.slice(0, 200),
      message: `${requesterName} (${requesterEmail}) solicitou ingresso em ${targetOrgName}.`.slice(0, 2000),
      organizationId: targetOrgId,
      orgName: targetOrgName.slice(0, 160),
      relatedId: reqId,
      actorName: requesterName.slice(0, 140),
      read: false,
      readAt: null,
      readByUid: null,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'platformAuditLogs', pAudId), {
      id: pAudId,
      actorUid: firebaseUser.uid,
      actorName: requesterName.slice(0, 140),
      actorRole: 'SOLICITANTE',
      organizationId: targetOrgId,
      orgName: targetOrgName.slice(0, 160),
      actionType: 'ACCESS_REQUEST_CREATED',
      entityType: 'AccessRequest',
      entityId: reqId,
      entityLabel: `${requesterName} → ${cleanCode}`.slice(0, 240),
      details: `Solicitação de ingresso na organização ${targetOrgName} (${cleanCode}) registrada no Firestore.`.slice(0, 2000),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    clearPendingRegistrationDraft(firebaseUser.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `accessRequests/${reqId}`);
  }

  return {
    user: firebaseUser,
    organizationId: targetOrgId,
    orgName: targetOrgName,
    env: targetEnv,
    needsVerification: false,
    pendingApproval: true,
  };
}

/**
 * Cria (uma única vez) uma organização Sandbox TEST real no Cloud Firestore
 * pertencente ao usuário autenticado, caso ele ainda não possua uma.
 */
export async function ensureSandboxWorkspaceInFirestore(
  firebaseUser: FirebaseUser,
): Promise<string> {
  if (!firebaseUser.emailVerified) {
    throw new Error('Verifique seu e-mail ou utilize Login com Google antes de iniciar o Sandbox TEST.');
  }

  const mSnap = await getDocs(
    query(
      collection(db, `userMemberships/${firebaseUser.uid}/orgs`),
      where('env', '==', 'TEST'),
      limit(1),
    ),
  );
  if (!mSnap.empty) {
    const existingOrgId = mSnap.docs[0].id;
    await switchActiveOrganization(firebaseUser.uid, existingOrgId, 'TEST');
    return existingOrgId;
  }

  const orgId = `org-test-${firebaseUser.uid.slice(0, 12).replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const orgCode = `DEMO-${firebaseUser.uid.slice(0, 4).toUpperCase()}`;
  const orgName = 'Horizonte Infraestrutura & Energia (Sandbox TEST)';
  const adminName = firebaseUser.displayName || 'PMO Admin (Sandbox)';
  const adminEmail = (firebaseUser.email || '').toLowerCase();
  const now = new Date();
  const isoNow = now.toISOString();
  const today = isoNow.slice(0, 10);
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86400000).toISOString().slice(0, 10);
  const daysAhead = (n: number) => new Date(now.getTime() + n * 86400000).toISOString().slice(0, 10);
  const currentPeriod = getCurrentIsoWeekKey(DEFAULT_TIMEZONE);

  try {
    await setDoc(doc(db, 'organizations', orgId), {
      id: orgId,
      code: orgCode,
      name: orgName,
      taxId: '12.345.678/0001-90',
      segment: 'Infraestrutura & Energia',
      baseCurrency: 'BRL',
      currentPeriod,
      onboardingCompleted: true,
      env: 'TEST',
      ownerUid: firebaseUser.uid,
      clientCompanyName: orgName,
      clientLogoDataUrl: '',
      clientLogoUpdatedAt: null,
      managingCompanyName: 'ActivePMO Advisory',
      managingLogoDataUrl: '',
      managingLogoUpdatedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'orgDirectory', orgCodeDirKey('TEST', orgCode)), {
      organizationId: orgId,
      code: orgCode,
      name: orgName,
      env: 'TEST',
      ownerUid: firebaseUser.uid,
      status: 'ACTIVE',
      taxId: '12345678000190',
      createdAt: serverTimestamp(),
    });

    await setDoc(doc(db, `organizations/${orgId}/members`, firebaseUser.uid), {
      id: firebaseUser.uid,
      organizationId: orgId,
      uid: firebaseUser.uid,
      name: adminName,
      email: adminEmail,
      role: 'ADMINISTRATIVO',
      active: true,
      canExport: true,
      unitIds: [],
      projectIds: [],
      lastAccess: isoNow,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, `organizations/${orgId}/directory`, firebaseUser.uid), {
      id: firebaseUser.uid,
      organizationId: orgId,
      uid: firebaseUser.uid,
      name: adminName,
      role: 'ADMINISTRATIVO',
      active: true,
      unitIds: [],
      projectIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, `userMemberships/${firebaseUser.uid}/orgs`, orgId), {
      organizationId: orgId,
      orgCode,
      orgName,
      env: 'TEST',
      role: 'ADMINISTRATIVO',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'userProfiles', firebaseUser.uid), {
      uid: firebaseUser.uid,
      activeOrgId: orgId,
      env: 'TEST',
      updatedAt: serverTimestamp(),
    });

    // Batch 1: taxas de câmbio, unidades e resumo executivo (sem dependência de exists em subcoleções)
    const batch1 = writeBatch(db);
    const rates: Array<[string, number]> = [
      ['BRL', 1],
      ['USD', 5.7],
      ['EUR', 6.1],
      ['GBP', 7.2],
    ];
    for (const [curr, rate] of rates) {
      batch1.set(doc(db, `organizations/${orgId}/exchangeRates`, curr), {
        id: `rate-${curr.toLowerCase()}`,
        organizationId: orgId,
        currency: curr,
        rateToBase: rate,
        updatedBy: curr === 'BRL' ? 'Moeda Base' : 'PMO Sandbox',
        updatedAt: serverTimestamp(),
      });
    }

    const units = [
      { id: 'unit-test-1', code: 'U-ENG', name: 'Engenharia e Expansão', responsibleName: 'Mariana Alencar' },
      { id: 'unit-test-2', code: 'U-SUP', name: 'Suprimentos e Logística', responsibleName: 'Ricardo Nogueira' },
      { id: 'unit-test-3', code: 'U-DIG', name: 'Transformação Digital', responsibleName: 'Camila Vasconcelos' },
    ];
    for (const u of units) {
      batch1.set(doc(db, `organizations/${orgId}/units`, u.id), {
        id: u.id,
        organizationId: orgId,
        code: u.code,
        name: u.name,
        description: `Unidade demonstrativa ${u.name}.`,
        responsibleName: u.responsibleName,
        status: 'Ativa',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch1.set(doc(db, `organizations/${orgId}/executiveSummaries`, currentPeriod), {
      id: currentPeriod,
      organizationId: orgId,
      referencePeriod: currentPeriod,
      mainEvents: 'Portfólio Sandbox TEST ativo no Cloud Firestore com 4 projetos monitorados.',
      keyAdvances: 'Adequação Ambiental Planta Norte atingiu 78% de avanço físico.',
      deviations: 'Pressão de prazo aduaneiro no PRJ-001 e produtividade civil no PRJ-003.',
      criticalProjectsNote: 'Subestação Sul 230kV requer deliberação executiva para frete dedicado.',
      managementPriorities: '1) Desembaraço 230kV; 2) Plano de recuperação PRJ-003.',
      boardInterventions: 'Aprovação emergencial de suplementação logística no PRJ-001.',
      updatedByName: adminName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch1.commit();

    // Batch 2: programas, projetos e financeiro (exigem exists(.../units/unitId) nas regras)
    const batch2 = writeBatch(db);
    batch2.set(doc(db, `organizations/${orgId}/programs`, 'prog-test-1'), {
      id: 'prog-test-1',
      organizationId: orgId,
      code: 'PRG-EXP-26',
      name: 'Expansão Capacidade Energética 2026',
      description: 'Investimentos estratégicos em geração e distribuição elétrica.',
      unitId: 'unit-test-1',
      sponsor: 'Diretoria Executiva',
      managerName: 'Mariana Alencar',
      startDate: '2026-01-15',
      expectedEndDate: '2026-12-20',
      status: 'Atenção',
      approvedBudget: 24500000,
      currency: 'BRL',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const projects = [
      {
        id: 'proj-test-1', code: 'PRJ-001', name: 'Subestação Sul 230kV', unitId: 'unit-test-1',
        programId: 'prog-test-1', managerName: adminName, sponsor: 'Diretoria Executiva',
        approvedBudget: 14500000, currency: 'BRL', priority: 'Crítica', status: 'Crítico',
        physicalProgress: 64, financialProgress: 71, ytdBooked: 8420000, committed: 12100000, remaining: 3750000,
      },
      {
        id: 'proj-test-2', code: 'PRJ-002', name: 'Adequação Ambiental Planta Norte', unitId: 'unit-test-1',
        programId: 'prog-test-1', managerName: 'Mariana Alencar', sponsor: 'Diretoria Executiva',
        approvedBudget: 10000000, currency: 'BRL', priority: 'Alta', status: 'No prazo',
        physicalProgress: 78, financialProgress: 74, ytdBooked: 6150000, committed: 8200000, remaining: 1650000,
      },
      {
        id: 'proj-test-3', code: 'PRJ-003', name: 'Terminal Logístico Intermodal', unitId: 'unit-test-2',
        programId: null, managerName: 'Ricardo Nogueira', sponsor: 'Diretoria Executiva',
        approvedBudget: 2100000, currency: 'USD', priority: 'Alta', status: 'Atrasado',
        physicalProgress: 42, financialProgress: 56, ytdBooked: 940000, committed: 1580000, remaining: 690000,
      },
      {
        id: 'proj-test-4', code: 'PRJ-004', name: 'Migração ERP Financeiro S/4', unitId: 'unit-test-3',
        programId: null, managerName: 'Camila Vasconcelos', sponsor: 'Diretoria Executiva',
        approvedBudget: 4800000, currency: 'BRL', priority: 'Alta', status: 'Atenção',
        physicalProgress: 58, financialProgress: 60, ytdBooked: 2450000, committed: 3600000, remaining: 1200000,
      },
    ];

    for (const p of projects) {
      batch2.set(doc(db, `organizations/${orgId}/projects`, p.id), {
        id: p.id,
        organizationId: orgId,
        code: p.code,
        name: p.name,
        unitId: p.unitId,
        programId: p.programId,
        description: `Projeto estratégico ${p.name}.`,
        managerId: firebaseUser.uid,
        managerName: p.managerName,
        sponsor: p.sponsor,
        startDate: '2026-01-20',
        expectedEndDate: '2026-11-30',
        approvedBudget: p.approvedBudget,
        currency: p.currency,
        priority: p.priority,
        status: p.status,
        physicalProgress: p.physicalProgress,
        financialProgress: p.financialProgress,
        archived: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const fin = calculateFinancialMetrics({
        budget: p.approvedBudget,
        ytdBooked: p.ytdBooked,
        committed: p.committed,
        remainingToCommit: p.remaining,
        manualRemainingOverride: true,
      });
      batch2.set(doc(db, `organizations/${orgId}/financials`, p.id), {
        id: `fin-${p.id}`,
        organizationId: orgId,
        projectId: p.id,
        currency: p.currency,
        budget: fin.budget,
        ytdBooked: fin.ytdBooked,
        committed: fin.committed,
        remainingToCommit: fin.remainingToCommit,
        manualRemainingOverride: true,
        forecast: fin.forecast,
        expectedDeviation: fin.expectedDeviation,
        updatedByName: adminName,
        updatedAt: serverTimestamp(),
      });
    }

    await batch2.commit();

    // Batch 3: governança filha de projeto (exige exists(.../projects/projectId) nas regras)
    const batch3 = writeBatch(db);
    batch3.set(doc(db, `organizations/${orgId}/criticalPoints`, 'cp-1'), {
      id: 'cp-1',
      organizationId: orgId,
      projectId: 'proj-test-1',
      unitId: 'unit-test-1',
      category: 'Suprimentos',
      description: 'Disjuntores 230kV retidos em canal vermelho aduaneiro há 12 dias.',
      impact: 'Atraso potencial de 18 dias na energização da subestação.',
      responsibleName: adminName,
      identifiedDate: daysAgo(10),
      resolutionDeadline: daysAhead(4),
      containmentAction: 'Acionamento de despacho prioritário e transporte dedicado.',
      status: 'Escalado',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch3.set(doc(db, `organizations/${orgId}/actions`, 'act-1'), {
      id: 'act-1',
      organizationId: orgId,
      code: 'ACT-001',
      description: 'Protocolar liberação prioritária junto à Receita Federal.',
      projectId: 'proj-test-1',
      unitId: 'unit-test-1',
      responsibleId: firebaseUser.uid,
      responsibleName: adminName,
      priority: 'Crítica',
      openDate: daysAgo(12),
      dueDate: daysAgo(2),
      status: 'Em andamento',
      completionPct: 60,
      comments: 'Documentação protocolada.',
      evidence: 'Protocolo #RF-99412',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch3.set(doc(db, `organizations/${orgId}/decisions`, 'dec-1'), {
      id: 'dec-1',
      organizationId: orgId,
      projectId: 'proj-test-1',
      description: 'Aprovar suplementação logística de R$ 1.350.000 para frete dedicado.',
      justification: 'Evitar multa regulatória da ANEEL.',
      nonDecisionImpact: 'Atraso de 3 semanas no comissionamento.',
      requesterName: adminName,
      requestDate: today,
      deliberationDeadline: daysAhead(3),
      deciderName: 'Diretoria Executiva',
      decisionTaken: '',
      decisionDate: '',
      status: 'Pendente',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch3.commit();

    await recordAuditEntry(orgId, {
      userId: firebaseUser.uid,
      userName: adminName,
      userRole: 'ADMINISTRATIVO',
      actionType: 'SANDBOX_INITIALIZED',
      entityType: 'Organization',
      entityId: orgId,
      entityLabel: orgName,
      details: 'Ambiente Sandbox TEST provisionado diretamente no Cloud Firestore.',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `organizations/${orgId}`);
  }

  return orgId;
}

/* ============================================================================
 * CARREGAMENTO COMPLETO DO PORTFÓLIO (CLOUD FIRESTORE)
 * ==========================================================================*/
export async function loadPortfolioSnapshotFromFirestore(
  orgId: string,
  currentUserRole: UserRole,
  currentUid: string,
): Promise<PortfolioSnapshot> {
  const orgPath = `organizations/${orgId}`;
  let orgSnap;
  try {
    orgSnap = await getDoc(doc(db, 'organizations', orgId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, orgPath);
  }
  if (!orgSnap.exists()) {
    throw new Error('Organização não encontrada no Cloud Firestore.');
  }
  const organization = mapOrganization(orgSnap.id, orgSnap.data());

  async function safeGetCollection(sub: string, maxRows = 250) {
    const p = `organizations/${orgId}/${sub}`;
    try {
      const snap = await getDocs(query(collection(db, p), limit(maxRows)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, p);
    }
  }

  const [
    unitRows,
    dirRows,
    rateRows,
    progRows,
    projRows,
    delRows,
    riskRows,
    updRows,
    execRows,
    cpRows,
    actRows,
    repRows,
    decRows,
    finRows,
    fhRows,
    audRows,
    genRepRows,
  ] = await Promise.all([
    safeGetCollection('units', 100),
    safeGetCollection('directory', 200),
    safeGetCollection('exchangeRates', 20),
    safeGetCollection('programs', 100),
    safeGetCollection('projects', 200),
    safeGetCollection('deliverables', 300),
    safeGetCollection('risks', 300),
    safeGetCollection('weeklyUpdates', 300),
    safeGetCollection('executiveSummaries', 50),
    safeGetCollection('criticalPoints', 200),
    safeGetCollection('actions', 300),
    safeGetCollection('actionReprogrammings', 200),
    safeGetCollection('decisions', 200),
    safeGetCollection('financials', 200),
    safeGetCollection('financialHistory', 300),
    currentUserRole === 'VISUALIZADOR' ? Promise.resolve([]) : safeGetCollection('auditLogs', 250),
    safeGetCollection('generatedReports', 100),
  ]);

  if (currentUserRole === 'ADMINISTRATIVO') {
    void ensureOrgDirectoryEntryForOrg(organization, currentUid);
  }

  let accessRequests: AccessRequest[] = [];
  if (currentUserRole === 'ADMINISTRATIVO') {
    try {
      const reqSnap = await getDocs(
        query(collection(db, 'accessRequests'), where('organizationId', '==', orgId), limit(150)),
      );
      accessRequests = reqSnap.docs
        .map((d) => mapAccessRequestRow(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'accessRequests');
    }
  }

  let notifications: OrgNotification[] = [];
  try {
    const notifQuery =
      currentUserRole === 'ADMINISTRATIVO'
        ? query(collection(db, `organizations/${orgId}/notifications`), limit(80))
        : query(
            collection(db, `organizations/${orgId}/notifications`),
            where('targetUid', '==', currentUid),
            limit(60),
          );
    const notifSnap = await getDocs(notifQuery);
    notifications = notifSnap.docs
      .map((d) => {
        const n = d.data();
        return {
          id: d.id,
          organizationId: orgId,
          targetUid: n.targetUid ? String(n.targetUid) : null,
          targetRole: n.targetRole ? (String(n.targetRole) as UserRole) : null,
          type: String(n.type || ''),
          title: String(n.title || ''),
          message: String(n.message || ''),
          relatedId: n.relatedId ? String(n.relatedId) : undefined,
          actorName: n.actorName ? String(n.actorName) : undefined,
          read: Boolean(n.read),
          readAt: n.readAt ? String(n.readAt) : null,
          createdAt: toIsoString(n.createdAt, new Date().toISOString()),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `organizations/${orgId}/notifications`);
  }

  // Apenas ADMINISTRATIVO lista a coleção privada `members` com PII (emails); outros perfis usam `directory` + próprio doc
  let users: UserAccount[] = [];
  if (currentUserRole === 'ADMINISTRATIVO') {
    const memberRows = await safeGetCollection('members', 200);
    users = memberRows.map((r) => mapMember(String(r.id), r));
  } else {
    let selfEmail = '';
    try {
      const selfMember = await getDoc(doc(db, `organizations/${orgId}/members`, currentUid));
      if (selfMember.exists()) {
        selfEmail = String(selfMember.data().email || '');
      }
    } catch {
      // ignore
    }
    users = dirRows.map((r) => ({
      id: String(r.id),
      organizationId: orgId,
      name: String(r.name || ''),
      email: String(r.id) === currentUid ? selfEmail : '',
      role: String(r.role || 'VISUALIZADOR') as UserRole,
      active: r.active !== false,
      status: (r.status ? String(r.status) : r.active !== false ? 'ACTIVE' : 'SUSPENDED') as MemberStatus,
      canExport: true,
      unitIds: Array.isArray(r.unitIds) ? r.unitIds.map(String) : [],
      projectIds: Array.isArray(r.projectIds) ? r.projectIds.map(String) : [],
      lastAccess: null,
      createdAt: toIsoString(r.createdAt, new Date().toISOString()),
    }));
  }

  let exchangeRates: ExchangeRate[] = rateRows.map((r) => ({
    id: String(r.id),
    organizationId: orgId,
    currency: String(r.currency),
    rateToBase: Number(r.rateToBase ?? 1),
    updatedAt: toIsoString(r.updatedAt, new Date().toISOString()),
    updatedBy: String(r.updatedBy || ''),
  }));

  // Sincronização automática best-effort de câmbio ao abrir portfólio
  try {
    const syncRes = await syncExchangeRatesInFirestore(orgId, organization.baseCurrency, exchangeRates, false);
    if (syncRes.updated) {
      const refreshedRates = await safeGetCollection('exchangeRates', 20);
      exchangeRates = refreshedRates.map((r) => ({
        id: String(r.id),
        organizationId: orgId,
        currency: String(r.currency),
        rateToBase: Number(r.rateToBase ?? 1),
        updatedAt: toIsoString(r.updatedAt, new Date().toISOString()),
        updatedBy: String(r.updatedBy || ''),
      }));
    }
  } catch {
    // FX sync never blocks portfolio loading
  }

  const allProjects: Project[] = projRows
    .map((p) => ({
      id: String(p.id),
      organizationId: orgId,
      code: String(p.code || ''),
      name: String(p.name || ''),
      unitId: String(p.unitId || ''),
      programId: p.programId ? String(p.programId) : null,
      description: String(p.description || ''),
      managerId: p.managerId ? String(p.managerId) : null,
      managerName: String(p.managerName || ''),
      sponsor: String(p.sponsor || ''),
      startDate: String(p.startDate || ''),
      expectedEndDate: String(p.expectedEndDate || ''),
      baselineStartDate: p.baselineStartDate ? String(p.baselineStartDate) : '',
      baselineEndDate: p.baselineEndDate ? String(p.baselineEndDate) : '',
      approvedBudget: Number(p.approvedBudget ?? 0),
      currency: String(p.currency || organization.baseCurrency),
      priority: (String(p.priority || 'Média') as Project['priority']),
      status: (String(p.status || 'Não iniciado') as Project['status']),
      physicalProgress: Number(p.physicalProgress ?? 0),
      financialProgress: Number(p.financialProgress ?? 0),
      archived: Boolean(p.archived),
      deletedAt: p.deletedAt ? String(p.deletedAt) : null,
      deletedById: p.deletedById ? String(p.deletedById) : null,
      deletedByName: p.deletedByName ? String(p.deletedByName) : null,
      updatedAt: toIsoString(p.updatedAt, new Date().toISOString()),
      createdAt: toIsoString(p.createdAt, new Date().toISOString()),
    }))
    .sort((a, b) => a.code.localeCompare(b.code));

  const activeProjects = allProjects.filter((p) => !p.deletedAt);
  const trashedProjects = allProjects
    .filter((p) => Boolean(p.deletedAt))
    .sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
  const activeProjectIdSet = new Set(activeProjects.map((p) => p.id));

  const todayIso = new Date().toISOString().slice(0, 10);

  return {
    organization,
    units: unitRows
      .map((u) => ({
        id: String(u.id),
        organizationId: orgId,
        code: String(u.code || ''),
        name: String(u.name || ''),
        description: String(u.description || ''),
        responsibleName: String(u.responsibleName || ''),
        status: (String(u.status || 'Ativa') as Unit['status']),
        createdAt: toIsoString(u.createdAt, new Date().toISOString()),
      }))
      .sort((a, b) => a.code.localeCompare(b.code)),
    users: users.sort((a, b) => a.name.localeCompare(b.name)),
    exchangeRates: exchangeRates.sort((a, b) => a.currency.localeCompare(b.currency)),
    programs: progRows
      .map((p) => ({
        id: String(p.id),
        organizationId: orgId,
        code: String(p.code || ''),
        name: String(p.name || ''),
        description: String(p.description || ''),
        unitId: String(p.unitId || ''),
        sponsor: String(p.sponsor || ''),
        managerName: String(p.managerName || ''),
        startDate: String(p.startDate || ''),
        expectedEndDate: String(p.expectedEndDate || ''),
        status: (String(p.status || 'Em andamento') as Program['status']),
        approvedBudget: Number(p.approvedBudget ?? 0),
        currency: String(p.currency || organization.baseCurrency),
        createdAt: toIsoString(p.createdAt, new Date().toISOString()),
      }))
      .sort((a, b) => a.code.localeCompare(b.code)),
    projects: activeProjects,
    trashedProjects,
    deliverables: delRows
      .filter((d) => activeProjectIdSet.has(String(d.projectId)))
      .map((d) => ({
        id: String(d.id),
        organizationId: orgId,
        projectId: String(d.projectId),
        title: String(d.title || ''),
        dueDate: String(d.dueDate || ''),
        status: (String(d.status || 'Pendente') as ProjectDeliverable['status']),
        ownerName: String(d.ownerName || ''),
        completionPct: Number(d.completionPct ?? 0),
        createdAt: toIsoString(d.createdAt, new Date().toISOString()),
      })),
    risks: riskRows
      .filter((r) => activeProjectIdSet.has(String(r.projectId)))
      .map((r) => ({
        id: String(r.id),
        organizationId: orgId,
        projectId: String(r.projectId),
        title: String(r.title || ''),
        category: String(r.category || 'Execução'),
        probability: (String(r.probability || 'Média') as ProjectRisk['probability']),
        impact: (String(r.impact || 'Médio') as ProjectRisk['impact']),
        mitigationPlan: String(r.mitigationPlan || ''),
        ownerName: String(r.ownerName || ''),
        status: (String(r.status || 'Ativo') as ProjectRisk['status']),
        createdAt: toIsoString(r.createdAt, new Date().toISOString()),
      })),
    weeklyUpdates: updRows
      .filter((u) => activeProjectIdSet.has(String(u.projectId)))
      .map((u) => ({
        id: String(u.id),
        organizationId: orgId,
        projectId: String(u.projectId),
        referencePeriod: String(u.referencePeriod || ''),
        referenceDate: String(u.referenceDate || ''),
        status: (String(u.status || 'No prazo') as WeeklyUpdate['status']),
        physicalProgress: Number(u.physicalProgress ?? 0),
        financialProgress: Number(u.financialProgress ?? 0),
        activitiesDone: String(u.activitiesDone || ''),
        nextActivities: String(u.nextActivities || ''),
        relevantFacts: String(u.relevantFacts || ''),
        difficulties: String(u.difficulties || ''),
        criticalPointsSummary: String(u.criticalPointsSummary || ''),
        risksSummary: String(u.risksSummary || ''),
        neededActions: String(u.neededActions || ''),
        decisionNeeds: String(u.decisionNeeds || ''),
        updatedById: String(u.updatedById || ''),
        updatedByName: String(u.updatedByName || ''),
        pmoComment: String(u.pmoComment || ''),
        correctionRequested: Boolean(u.correctionRequested),
        correctionNote: String(u.correctionNote || ''),
        createdAt: toIsoString(u.createdAt, new Date().toISOString()),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    executiveSummaries: execRows.map((e) => ({
      id: String(e.id),
      organizationId: orgId,
      referencePeriod: String(e.referencePeriod || e.id),
      mainEvents: String(e.mainEvents || ''),
      keyAdvances: String(e.keyAdvances || ''),
      deviations: String(e.deviations || ''),
      criticalProjectsNote: String(e.criticalProjectsNote || ''),
      managementPriorities: String(e.managementPriorities || ''),
      boardInterventions: String(e.boardInterventions || ''),
      updatedByName: String(e.updatedByName || ''),
      updatedAt: toIsoString(e.updatedAt, new Date().toISOString()),
    })),
    criticalPoints: cpRows
      .filter((c) => activeProjectIdSet.has(String(c.projectId)))
      .map((c) => ({
        id: String(c.id),
        organizationId: orgId,
        projectId: String(c.projectId),
        unitId: String(c.unitId || ''),
        category: (String(c.category || 'Outros') as CriticalPoint['category']),
        description: String(c.description || ''),
        impact: String(c.impact || ''),
        responsibleName: String(c.responsibleName || ''),
        identifiedDate: String(c.identifiedDate || ''),
        resolutionDeadline: String(c.resolutionDeadline || ''),
        containmentAction: String(c.containmentAction || ''),
        status: (String(c.status || 'Aberto') as CriticalPoint['status']),
        createdAt: toIsoString(c.createdAt, new Date().toISOString()),
        updatedAt: toIsoString(c.updatedAt, new Date().toISOString()),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    actions: actRows
      .filter((a) => activeProjectIdSet.has(String(a.projectId)))
      .map((a) => {
        const mapped: ActionPlan = {
          id: String(a.id),
          organizationId: orgId,
          code: String(a.code || ''),
          description: String(a.description || ''),
          projectId: String(a.projectId),
          unitId: String(a.unitId || ''),
          responsibleId: a.responsibleId ? String(a.responsibleId) : null,
          responsibleName: String(a.responsibleName || ''),
          priority: (String(a.priority || 'Média') as ActionPlan['priority']),
          openDate: String(a.openDate || ''),
          dueDate: String(a.dueDate || ''),
          status: (String(a.status || 'Não iniciada') as ActionPlan['status']),
          completionPct: Number(a.completionPct ?? 0),
          comments: String(a.comments || ''),
          evidence: String(a.evidence || ''),
          createdAt: toIsoString(a.createdAt, new Date().toISOString()),
          updatedAt: toIsoString(a.updatedAt, new Date().toISOString()),
        };
        return {
          ...mapped,
          status: resolveEffectiveActionStatus(mapped, todayIso),
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code)),
    actionReprogrammings: repRows
      .map((r) => ({
        id: String(r.id),
        organizationId: orgId,
        actionId: String(r.actionId || ''),
        previousDueDate: String(r.previousDueDate || ''),
        newDueDate: String(r.newDueDate || ''),
        justification: String(r.justification || ''),
        changedByName: String(r.changedByName || ''),
        createdAt: toIsoString(r.createdAt, new Date().toISOString()),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    decisions: decRows
      .filter((d) => activeProjectIdSet.has(String(d.projectId)))
      .map((d) => ({
        id: String(d.id),
        organizationId: orgId,
        projectId: String(d.projectId),
        description: String(d.description || ''),
        justification: String(d.justification || ''),
        nonDecisionImpact: String(d.nonDecisionImpact || ''),
        requesterName: String(d.requesterName || ''),
        requestDate: String(d.requestDate || ''),
        deliberationDeadline: String(d.deliberationDeadline || ''),
        deciderName: String(d.deciderName || ''),
        decisionTaken: String(d.decisionTaken || ''),
        decisionDate: String(d.decisionDate || ''),
        status: (String(d.status || 'Pendente') as BoardDecision['status']),
        createdAt: toIsoString(d.createdAt, new Date().toISOString()),
        updatedAt: toIsoString(d.updatedAt, new Date().toISOString()),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    financials: finRows
      .filter((f) => activeProjectIdSet.has(String(f.projectId)))
      .map((f) => {
        const budget = Number(f.budget ?? 0);
        const forecast = Number(f.forecast ?? 0);
        return {
          id: String(f.id),
          organizationId: orgId,
          projectId: String(f.projectId),
          currency: String(f.currency || organization.baseCurrency),
          budget,
          ytdBooked: Number(f.ytdBooked ?? 0),
          committed: Number(f.committed ?? 0),
          remainingToCommit: Number(f.remainingToCommit ?? 0),
          manualRemainingOverride: Boolean(f.manualRemainingOverride),
          forecast,
          expectedDeviation: calculateExpectedDeviation(budget, forecast),
          updatedByName: String(f.updatedByName || ''),
          updatedAt: toIsoString(f.updatedAt, new Date().toISOString()),
        };
      }),
    financialHistory: fhRows
      .filter((fh) => activeProjectIdSet.has(String(fh.projectId)))
      .map((fh) => {
        const budget = Number(fh.budget ?? 0);
        const forecast = Number(fh.forecast ?? 0);
        return {
          id: String(fh.id),
          organizationId: orgId,
          projectId: String(fh.projectId),
          currency: String(fh.currency || organization.baseCurrency),
          budget,
          ytdBooked: Number(fh.ytdBooked ?? 0),
          committed: Number(fh.committed ?? 0),
          remainingToCommit: Number(fh.remainingToCommit ?? 0),
          forecast,
          expectedDeviation: calculateExpectedDeviation(budget, forecast),
          source: (String(fh.source || 'Manual') as FinancialHistoryEntry['source']),
          changedByName: String(fh.changedByName || ''),
          note: String(fh.note || ''),
          createdAt: toIsoString(fh.createdAt, new Date().toISOString()),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    auditLogs: audRows
      .map((a) => ({
        id: String(a.id),
        organizationId: orgId,
        userId: String(a.userId || ''),
        userName: String(a.userName || ''),
        userRole: String(a.userRole || ''),
        actionType: String(a.actionType || ''),
        entityType: String(a.entityType || ''),
        entityId: String(a.entityId || ''),
        entityLabel: String(a.entityLabel || ''),
        details: String(a.details || ''),
        previousValue: String(a.previousValue || ''),
        newValue: String(a.newValue || ''),
        createdAt: toIsoString(a.createdAt, new Date().toISOString()),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    generatedReports: genRepRows
      .map((g) => ({
        id: String(g.id),
        organizationId: orgId,
        documentCode: String(g.documentCode || ''),
        reportType: String(g.reportType || 'weekly-consolidated') as GeneratedReportRecord['reportType'],
        reportTitle: String(g.reportTitle || ''),
        referencePeriod: String(g.referencePeriod || ''),
        unitId: String(g.unitId || 'ALL'),
        unitLabel: String(g.unitLabel || 'ALL'),
        clientCompanyName: String(g.clientCompanyName || ''),
        clientLogoDataUrl: String(g.clientLogoDataUrl || ''),
        managingCompanyName: String(g.managingCompanyName || ''),
        managingLogoDataUrl: String(g.managingLogoDataUrl || ''),
        payloadJson: String(g.payloadJson || '{}'),
        generatedById: String(g.generatedById || ''),
        generatedByName: String(g.generatedByName || ''),
        generatedAt: String(g.generatedAt || ''),
      }))
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt)),
    accessRequests,
    notifications,
  };
}

/* ============================================================================
 * MUTAÇÕES DIRETAS NO CLOUD FIRESTORE E FIREBASE STORAGE
 * ==========================================================================*/
export async function updateOrganizationSettings(
  orgId: string,
  patch: Partial<{
    name: string;
    taxId: string;
    segment: string;
    baseCurrency: string;
    currentPeriod: string;
    timezone: string;
    onboardingCompleted: boolean;
  }>,
  actor: UserAccount,
): Promise<void> {
  const path = `organizations/${orgId}`;
  const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.name !== undefined) cleanPatch.name = patch.name.trim();
  if (patch.taxId !== undefined) cleanPatch.taxId = patch.taxId.trim();
  if (patch.segment !== undefined) cleanPatch.segment = patch.segment.trim();
  if (patch.baseCurrency !== undefined) cleanPatch.baseCurrency = patch.baseCurrency.toUpperCase();
  if (patch.currentPeriod !== undefined) cleanPatch.currentPeriod = patch.currentPeriod.trim();
  if (patch.timezone !== undefined) cleanPatch.timezone = patch.timezone.trim() || DEFAULT_TIMEZONE;
  if (patch.onboardingCompleted !== undefined) cleanPatch.onboardingCompleted = Boolean(patch.onboardingCompleted);

  try {
    await updateDoc(doc(db, 'organizations', orgId), cleanPatch);
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'ORGANIZATION_UPDATED',
      entityType: 'Organization',
      entityId: orgId,
      entityLabel: String(patch.name || orgId),
      details: 'Configurações organizacionais atualizadas.',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

async function uploadLogoToFirebaseStorage(
  orgId: string,
  target: 'client' | 'managing',
  dataUrl: string,
): Promise<string> {
  const match = /^data:(image\/png|image\/jpeg|image\/svg\+xml);base64,([A-Za-z0-9+/=]+)$/i.exec(
    dataUrl.trim(),
  );
  if (!match) {
    throw new Error('Formato de imagem inválido para envio ao Firebase Storage.');
  }
  const mimeType = match[1].toLowerCase();
  const base64Body = match[2];
  const binaryStr = atob(base64Body);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i += 1) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'svg';
  const fileRef = storageRef(storage, `organizations/${orgId}/branding/${target}-${Date.now()}.${ext}`);
  await uploadBytes(fileRef, blob, { contentType: mimeType });
  return getDownloadURL(fileRef);
}

export async function saveOrganizationVisualIdentity(
  orgId: string,
  params: {
    target: 'client' | 'managing';
    companyName: string;
    logoDataUrl: string;
  },
  actor: UserAccount,
): Promise<{ storedInStorage: boolean }> {
  let finalLogoUrl = params.logoDataUrl.trim();
  let storedInStorage = false;

  if (finalLogoUrl.startsWith('data:image/')) {
    try {
      finalLogoUrl = await uploadLogoToFirebaseStorage(orgId, params.target, finalLogoUrl);
      storedInStorage = true;
    } catch (storageErr) {
      console.warn('[ActivePMO Firebase Storage Fallback]', storageErr);
      if (finalLogoUrl.length > 65000) {
        throw new Error(
          'Não foi possível enviar a logomarca ao Firebase Storage (verifique se o Firebase Storage está ativado com regras de leitura/gravação no Console) e a imagem excede o limite de fallback compacto.',
        );
      }
    }
  }

  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> =
    params.target === 'client'
      ? {
          clientCompanyName: params.companyName.trim(),
          clientLogoDataUrl: finalLogoUrl,
          clientLogoUpdatedAt: nowIso,
          updatedAt: serverTimestamp(),
        }
      : {
          managingCompanyName: params.companyName.trim(),
          managingLogoDataUrl: finalLogoUrl,
          managingLogoUpdatedAt: nowIso,
          updatedAt: serverTimestamp(),
        };

  try {
    await updateDoc(doc(db, 'organizations', orgId), patch);
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'VISUAL_IDENTITY_UPDATED',
      entityType: 'Organization',
      entityId: orgId,
      entityLabel: params.companyName.trim() || (params.target === 'client' ? 'Cliente' : 'Gerenciadora'),
      details: `Identidade visual (${params.target === 'client' ? 'Cliente' : 'Empresa Gerenciadora'}) atualizada${storedInStorage ? ' via Firebase Storage' : ''}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}`);
  }

  return { storedInStorage };
}

export async function createUnitInFirestore(
  orgId: string,
  payload: { code: string; name: string; description?: string; responsibleName?: string; status?: 'Ativa' | 'Inativa' },
  existingUnits: Unit[],
  actor: UserAccount,
): Promise<{ id: string }> {
  const cleanCode = payload.code.trim().toUpperCase();
  if (!cleanCode || !payload.name.trim()) {
    throw new Error('Código e Nome da unidade são obrigatórios.');
  }
  if (existingUnits.some((u) => u.code.toUpperCase() === cleanCode)) {
    throw new Error(`Código duplicado (${cleanCode}). Já existe uma unidade com este código.`);
  }
  const id = makeId('unit');
  const colPath = `organizations/${orgId}/units`;
  try {
    await setDoc(doc(db, colPath, id), {
      id,
      organizationId: orgId,
      code: cleanCode,
      name: payload.name.trim(),
      description: (payload.description || '').trim(),
      responsibleName: (payload.responsibleName || '').trim(),
      status: payload.status || 'Ativa',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'UNIT_CREATED',
      entityType: 'Unit',
      entityId: id,
      entityLabel: `${cleanCode} · ${payload.name.trim()}`,
      details: `Unidade ${cleanCode} cadastrada.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${colPath}/${id}`);
  }
  return { id };
}

export async function updateUnitInFirestore(
  orgId: string,
  unitId: string,
  payload: Partial<{ code: string; name: string; description: string; responsibleName: string; status: 'Ativa' | 'Inativa' }>,
  existingUnits: Unit[],
  actor: UserAccount,
): Promise<void> {
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (payload.code !== undefined) {
    const cleanCode = payload.code.trim().toUpperCase();
    if (existingUnits.some((u) => u.code.toUpperCase() === cleanCode && u.id !== unitId)) {
      throw new Error(`Código duplicado (${cleanCode}).`);
    }
    patch.code = cleanCode;
  }
  if (payload.name !== undefined) patch.name = payload.name.trim();
  if (payload.description !== undefined) patch.description = payload.description.trim();
  if (payload.responsibleName !== undefined) patch.responsibleName = payload.responsibleName.trim();
  if (payload.status !== undefined) patch.status = payload.status;

  try {
    await updateDoc(doc(db, `organizations/${orgId}/units`, unitId), patch);
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'UNIT_UPDATED',
      entityType: 'Unit',
      entityId: unitId,
      entityLabel: String(payload.code || payload.name || unitId),
      details: 'Unidade atualizada.',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/units/${unitId}`);
  }
}

export async function deleteUnitInFirestore(
  orgId: string,
  unit: Unit,
  snapshot: PortfolioSnapshot,
  actor: UserAccount,
): Promise<void> {
  const hasProjects =
    snapshot.projects.some((p) => p.unitId === unit.id) ||
    snapshot.trashedProjects.some((p) => p.unitId === unit.id);
  const hasPrograms = snapshot.programs.some((p) => p.unitId === unit.id);
  if (hasProjects || hasPrograms) {
    throw new Error('Não é possível excluir uma unidade vinculada a programas ou projetos (inclusive na Lixeira).');
  }
  try {
    await deleteDoc(doc(db, `organizations/${orgId}/units`, unit.id));
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'UNIT_DELETED',
      entityType: 'Unit',
      entityId: unit.id,
      entityLabel: `${unit.code} · ${unit.name}`,
      details: `Unidade ${unit.code} removida.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `organizations/${orgId}/units/${unit.id}`);
  }
}

export async function createOrgUserInFirestore(
  org: Organization,
  env: AppEnvironment,
  payload: {
    name: string;
    email: string;
    password?: string;
    role: UserRole;
    canExport?: boolean;
    unitIds?: string[];
    projectIds?: string[];
  },
  actor: UserAccount,
): Promise<{ warning?: string }> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const cleanName = payload.name.trim();
  if (!cleanEmail || !cleanName) throw new Error('Nome e e-mail são obrigatórios.');

  let provisionedUid: string | null = null;
  let warning: string | undefined;

  if (payload.password && payload.password.length >= 6) {
    const sec = await createSecondaryUserAuthAccount(cleanEmail, payload.password, cleanName);
    provisionedUid = sec.uid;
    warning = sec.warning;
  }

  const inviteId = makeId('inv');
  try {
    if (provisionedUid) {
      await setDoc(doc(db, `organizations/${org.id}/members`, provisionedUid), {
        id: provisionedUid,
        organizationId: org.id,
        uid: provisionedUid,
        name: cleanName,
        email: cleanEmail,
        role: payload.role,
        active: true,
        canExport: payload.canExport !== false,
        unitIds: payload.unitIds ?? [],
        projectIds: payload.projectIds ?? [],
        lastAccess: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, `organizations/${org.id}/directory`, provisionedUid), {
        id: provisionedUid,
        organizationId: org.id,
        uid: provisionedUid,
        name: cleanName,
        role: payload.role,
        active: true,
        unitIds: payload.unitIds ?? [],
        projectIds: payload.projectIds ?? [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, `userMemberships/${provisionedUid}/orgs`, org.id), {
        organizationId: org.id,
        orgCode: org.code,
        orgName: org.name,
        env,
        role: payload.role,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, `organizations/${org.id}/invites`, inviteId), {
        id: inviteId,
        organizationId: org.id,
        orgCode: org.code,
        orgName: org.name,
        env,
        email: cleanEmail,
        name: cleanName,
        role: payload.role,
        canExport: payload.canExport !== false,
        unitIds: payload.unitIds ?? [],
        projectIds: payload.projectIds ?? [],
        active: true,
        createdByUid: actor.id,
        createdAt: serverTimestamp(),
      });
    }

    await recordAuditEntry(org.id, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'USER_CREATED',
      entityType: 'User',
      entityId: provisionedUid || inviteId,
      entityLabel: `${cleanName} (${cleanEmail})`,
      details: `Usuário ${cleanEmail} cadastrado com perfil ${payload.role}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `organizations/${org.id}/members`);
  }

  return { warning };
}

export async function updateOrgUserInFirestore(
  orgId: string,
  targetUser: UserAccount,
  payload: {
    name: string;
    role: UserRole;
    active: boolean;
    canExport: boolean;
    unitIds: string[];
    projectIds: string[];
    suspensionReason?: string;
    isPlatformAdminOverride?: boolean;
  },
  actor: UserAccount,
): Promise<void> {
  // Proteção obrigatória contra remoção/rebaixamento/suspensão do último administrador ativo
  const demotingLastAdmin =
    targetUser.role === 'ADMINISTRATIVO' && (payload.role !== 'ADMINISTRATIVO' || !payload.active);
  if (demotingLastAdmin && !payload.isPlatformAdminOverride) {
    const membersSnap = await getDocs(query(collection(db, `organizations/${orgId}/members`), limit(200)));
    const otherActiveAdmins = membersSnap.docs.filter((d) => {
      if (d.id === targetUser.id) return false;
      const m = d.data();
      const status = m.status ? String(m.status) : m.active !== false ? 'ACTIVE' : 'SUSPENDED';
      return m.role === 'ADMINISTRATIVO' && m.active !== false && status === 'ACTIVE';
    });
    if (otherActiveAdmins.length === 0) {
      throw new Error(
        'Não é possível remover, rebaixar ou suspender o último Administrador ativo da organização. Designe outro Administrador ativo antes de prosseguir.',
      );
    }
  }

  const nextStatus: MemberStatus = payload.active ? 'ACTIVE' : 'SUSPENDED';
  const nowIso = new Date().toISOString();

  try {
    await updateDoc(doc(db, `organizations/${orgId}/members`, targetUser.id), {
      name: payload.name.trim(),
      role: payload.role,
      active: payload.active,
      status: nextStatus,
      canExport: payload.canExport,
      unitIds: payload.unitIds,
      projectIds: payload.projectIds,
      suspendedAt: payload.active ? null : nowIso,
      suspendedByUid: payload.active ? null : actor.id,
      suspensionReason: payload.active ? null : (payload.suspensionReason || 'Acesso suspenso pelo administrador.').trim(),
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, `organizations/${orgId}/directory`, targetUser.id), {
      name: payload.name.trim(),
      role: payload.role,
      active: payload.active,
      status: nextStatus,
      unitIds: payload.unitIds,
      projectIds: payload.projectIds,
      updatedAt: serverTimestamp(),
    });
    try {
      await updateDoc(doc(db, `userMemberships/${targetUser.id}/orgs`, orgId), {
        role: payload.role,
        active: payload.active,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore if user hasn't accepted membership doc yet
    }

    const notifId = makeId('nf');
    await setDoc(doc(db, `organizations/${orgId}/notifications`, notifId), {
      id: notifId,
      organizationId: orgId,
      targetUid: targetUser.id,
      targetRole: payload.role,
      type: payload.active ? 'USER_ROLE_OR_STATUS_UPDATED' : 'USER_SUSPENDED',
      title: payload.active ? 'Perfil de acesso atualizado' : 'Acesso suspenso na organização',
      message: payload.active
        ? `Seu perfil foi atualizado para ${payload.role} por ${actor.name}.`
        : `Seu acesso foi suspenso por ${actor.name}. Motivo: ${payload.suspensionReason || 'Não informado'}.`,
      relatedId: targetUser.id,
      actorName: actor.name,
      read: false,
      readAt: null,
      createdAt: serverTimestamp(),
    });

    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: payload.active ? 'USER_UPDATED' : 'USER_SUSPENDED',
      entityType: 'User',
      entityId: targetUser.id,
      entityLabel: payload.name.trim(),
      previousValue: `role=${targetUser.role}, active=${targetUser.active}`,
      newValue: `role=${payload.role}, active=${payload.active}, status=${nextStatus}`,
      details: `Perfil alterado para ${payload.role}, status=${nextStatus}${payload.suspensionReason ? ` · Motivo: ${payload.suspensionReason}` : ''}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/members/${targetUser.id}`);
  }
}

export async function createProgramInFirestore(
  orgId: string,
  payload: Record<string, unknown>,
  existingPrograms: Program[],
  actor: UserAccount,
): Promise<{ id: string }> {
  const cleanCode = String(payload.code || '').trim().toUpperCase();
  const cleanName = String(payload.name || '').trim();
  if (!cleanCode || !cleanName) throw new Error('Código e nome do programa são obrigatórios.');
  if (existingPrograms.some((p) => p.code.toUpperCase() === cleanCode)) {
    throw new Error(`Código duplicado (${cleanCode}).`);
  }
  const id = makeId('prog');
  try {
    await setDoc(doc(db, `organizations/${orgId}/programs`, id), {
      id,
      organizationId: orgId,
      code: cleanCode,
      name: cleanName,
      description: String(payload.description || '').trim(),
      unitId: String(payload.unitId || ''),
      sponsor: String(payload.sponsor || '').trim(),
      managerName: String(payload.managerName || '').trim(),
      startDate: String(payload.startDate || ''),
      expectedEndDate: String(payload.expectedEndDate || ''),
      status: String(payload.status || 'Em andamento'),
      approvedBudget: Number(payload.approvedBudget ?? 0),
      currency: String(payload.currency || 'BRL'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'PROGRAM_CREATED',
      entityType: 'Program',
      entityId: id,
      entityLabel: `${cleanCode} · ${cleanName}`,
      details: `Programa ${cleanCode} criado.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${orgId}/programs/${id}`);
  }
  return { id };
}

export async function updateProgramInFirestore(
  orgId: string,
  programId: string,
  payload: Record<string, unknown>,
  existingPrograms: Program[],
  actor: UserAccount,
): Promise<void> {
  const cleanCode = String(payload.code || '').trim().toUpperCase();
  if (cleanCode && existingPrograms.some((p) => p.code.toUpperCase() === cleanCode && p.id !== programId)) {
    throw new Error(`Código duplicado (${cleanCode}).`);
  }
  try {
    await updateDoc(doc(db, `organizations/${orgId}/programs`, programId), {
      code: cleanCode,
      name: String(payload.name || '').trim(),
      description: String(payload.description || '').trim(),
      unitId: String(payload.unitId || ''),
      sponsor: String(payload.sponsor || '').trim(),
      managerName: String(payload.managerName || '').trim(),
      startDate: String(payload.startDate || ''),
      expectedEndDate: String(payload.expectedEndDate || ''),
      status: String(payload.status || 'Em andamento'),
      approvedBudget: Number(payload.approvedBudget ?? 0),
      currency: String(payload.currency || 'BRL'),
      updatedAt: serverTimestamp(),
    });
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'PROGRAM_UPDATED',
      entityType: 'Program',
      entityId: programId,
      entityLabel: `${cleanCode} · ${String(payload.name || '')}`,
      details: 'Programa atualizado.',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/programs/${programId}`);
  }
}

export async function deleteProgramInFirestore(
  orgId: string,
  program: Program,
  projects: Project[],
  actor: UserAccount,
): Promise<void> {
  try {
    for (const p of projects.filter((pr) => pr.programId === program.id)) {
      await updateDoc(doc(db, `organizations/${orgId}/projects`, p.id), {
        programId: null,
        updatedAt: serverTimestamp(),
      });
    }
    await deleteDoc(doc(db, `organizations/${orgId}/programs`, program.id));
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'PROGRAM_DELETED',
      entityType: 'Program',
      entityId: program.id,
      entityLabel: `${program.code} · ${program.name}`,
      details: 'Programa removido; projetos vinculados preservados como independentes.',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `organizations/${orgId}/programs/${program.id}`);
  }
}

export async function createProjectInFirestore(
  orgId: string,
  payload: Record<string, unknown>,
  activeProjects: Project[],
  actor: UserAccount,
): Promise<{ id: string }> {
  const cleanCode = String(payload.code || '').trim().toUpperCase();
  const cleanName = String(payload.name || '').trim();
  if (!cleanCode || !cleanName || !payload.unitId) {
    throw new Error('Código, nome e unidade do projeto são obrigatórios.');
  }
  if (activeProjects.some((p) => p.code.toUpperCase() === cleanCode)) {
    throw new Error(`Já existe um projeto ativo com o código "${cleanCode}".`);
  }

  const id = makeId('prj');
  const budget = Number(payload.approvedBudget ?? 0);
  const currency = String(payload.currency || 'BRL');

  try {
    await setDoc(doc(db, `organizations/${orgId}/projects`, id), {
      id,
      organizationId: orgId,
      code: cleanCode,
      name: cleanName,
      unitId: String(payload.unitId),
      programId: payload.programId ? String(payload.programId) : null,
      description: String(payload.description || '').trim(),
      managerId: payload.managerId ? String(payload.managerId) : null,
      managerName: String(payload.managerName || '').trim(),
      sponsor: String(payload.sponsor || '').trim(),
      startDate: String(payload.startDate || ''),
      expectedEndDate: String(payload.expectedEndDate || ''),
      baselineStartDate: payload.baselineStartDate ? String(payload.baselineStartDate) : '',
      baselineEndDate: payload.baselineEndDate ? String(payload.baselineEndDate) : '',
      approvedBudget: budget,
      currency,
      priority: String(payload.priority || 'Média'),
      status: String(payload.status || 'Não iniciado'),
      physicalProgress: Number(payload.physicalProgress ?? 0),
      financialProgress: Number(payload.financialProgress ?? 0),
      archived: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const fin = calculateFinancialMetrics({
      budget,
      ytdBooked: 0,
      committed: 0,
      remainingToCommit: budget,
      manualRemainingOverride: false,
    });
    await setDoc(doc(db, `organizations/${orgId}/financials`, id), {
      id: `fin-${id}`,
      organizationId: orgId,
      projectId: id,
      currency,
      budget: fin.budget,
      ytdBooked: fin.ytdBooked,
      committed: fin.committed,
      remainingToCommit: fin.remainingToCommit,
      manualRemainingOverride: false,
      forecast: fin.forecast,
      expectedDeviation: fin.expectedDeviation,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });

    const fhId = makeId('fh');
    await setDoc(doc(db, `organizations/${orgId}/financialHistory`, fhId), {
      id: fhId,
      organizationId: orgId,
      projectId: id,
      currency,
      budget: fin.budget,
      ytdBooked: fin.ytdBooked,
      committed: fin.committed,
      remainingToCommit: fin.remainingToCommit,
      forecast: fin.forecast,
      expectedDeviation: fin.expectedDeviation,
      source: 'Inicial',
      changedByName: actor.name,
      note: 'Linha de base inicial automática',
      createdAt: serverTimestamp(),
    });

    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'PROJECT_CREATED',
      entityType: 'Project',
      entityId: id,
      entityLabel: `${cleanCode} · ${cleanName}`,
      details: `Projeto ${cleanCode} cadastrado.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${orgId}/projects/${id}`);
  }
  return { id };
}

export async function updateProjectInFirestore(
  orgId: string,
  projectId: string,
  payload: Record<string, unknown>,
  activeProjects: Project[],
  actor: UserAccount,
): Promise<void> {
  const isAdmin = actor.role === 'ADMINISTRATIVO';
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };

  if (isAdmin) {
    if (payload.code !== undefined) {
      const cleanCode = String(payload.code).trim().toUpperCase();
      if (activeProjects.some((p) => p.code.toUpperCase() === cleanCode && p.id !== projectId)) {
        throw new Error(`Já existe outro projeto ativo com o código "${cleanCode}".`);
      }
      patch.code = cleanCode;
    }
    if (payload.name !== undefined) patch.name = String(payload.name).trim();
    if (payload.unitId !== undefined) patch.unitId = String(payload.unitId);
    if (payload.programId !== undefined) patch.programId = payload.programId ? String(payload.programId) : null;
    if (payload.managerId !== undefined) patch.managerId = payload.managerId ? String(payload.managerId) : null;
    if (payload.managerName !== undefined) patch.managerName = String(payload.managerName).trim();
    if (payload.sponsor !== undefined) patch.sponsor = String(payload.sponsor).trim();
    if (payload.startDate !== undefined) patch.startDate = String(payload.startDate);
    if (payload.baselineStartDate !== undefined) patch.baselineStartDate = String(payload.baselineStartDate);
    if (payload.baselineEndDate !== undefined) patch.baselineEndDate = String(payload.baselineEndDate);
    if (payload.approvedBudget !== undefined) patch.approvedBudget = Number(payload.approvedBudget);
    if (payload.currency !== undefined) patch.currency = String(payload.currency);
    if (payload.archived !== undefined) patch.archived = Boolean(payload.archived);
  }

  if (payload.description !== undefined) patch.description = String(payload.description).trim();
  if (payload.expectedEndDate !== undefined) patch.expectedEndDate = String(payload.expectedEndDate);
  if (payload.priority !== undefined) patch.priority = String(payload.priority);
  if (payload.status !== undefined) patch.status = String(payload.status);
  if (payload.physicalProgress !== undefined) patch.physicalProgress = Number(payload.physicalProgress);
  if (payload.financialProgress !== undefined) patch.financialProgress = Number(payload.financialProgress);

  try {
    await updateDoc(doc(db, `organizations/${orgId}/projects`, projectId), patch);
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'PROJECT_UPDATED',
      entityType: 'Project',
      entityId: projectId,
      entityLabel: String(payload.code || payload.name || projectId),
      details: 'Dados do projeto atualizados.',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/projects/${projectId}`);
  }
}

export async function softDeleteProjectInFirestore(
  orgId: string,
  project: Project,
  actor: UserAccount,
): Promise<void> {
  const deletedAt = new Date().toISOString();
  try {
    await updateDoc(doc(db, `organizations/${orgId}/projects`, project.id), {
      deletedAt,
      deletedById: actor.id,
      deletedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'PROJECT_MOVED_TO_TRASH',
      entityType: 'Project',
      entityId: project.id,
      entityLabel: `${project.code} · ${project.name}`,
      details: `Projeto ${project.code} enviado para a Lixeira (exclusão lógica preservando históricos).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/projects/${project.id}`);
  }
}

export async function getTrashedProjectDetailsFromFirestore(
  orgId: string,
  projectId: string,
  units: Unit[],
  programs: Program[],
): Promise<TrashedProjectDetails> {
  const projSnap = await getDoc(doc(db, `organizations/${orgId}/projects`, projectId));
  if (!projSnap.exists()) throw new Error('Projeto não encontrado na Lixeira.');
  const p = projSnap.data();
  const unit = units.find((u) => u.id === String(p.unitId));
  const program = p.programId ? programs.find((pr) => pr.id === String(p.programId)) : undefined;

  const project: TrashedProjectDetails['project'] = {
    id: projSnap.id,
    organizationId: orgId,
    code: String(p.code || ''),
    name: String(p.name || ''),
    unitId: String(p.unitId || ''),
    programId: p.programId ? String(p.programId) : null,
    description: String(p.description || ''),
    managerId: p.managerId ? String(p.managerId) : null,
    managerName: String(p.managerName || ''),
    sponsor: String(p.sponsor || ''),
    startDate: String(p.startDate || ''),
    expectedEndDate: String(p.expectedEndDate || ''),
    baselineStartDate: p.baselineStartDate ? String(p.baselineStartDate) : '',
    baselineEndDate: p.baselineEndDate ? String(p.baselineEndDate) : '',
    approvedBudget: Number(p.approvedBudget ?? 0),
    currency: String(p.currency || 'BRL'),
    priority: String(p.priority || 'Média') as Project['priority'],
    status: String(p.status || 'Não iniciado') as Project['status'],
    physicalProgress: Number(p.physicalProgress ?? 0),
    financialProgress: Number(p.financialProgress ?? 0),
    archived: Boolean(p.archived),
    deletedAt: p.deletedAt ? String(p.deletedAt) : null,
    deletedById: p.deletedById ? String(p.deletedById) : null,
    deletedByName: p.deletedByName ? String(p.deletedByName) : null,
    updatedAt: toIsoString(p.updatedAt),
    createdAt: toIsoString(p.createdAt),
    unitCode: unit?.code,
    unitName: unit?.name,
    programCode: program?.code ?? null,
    programName: program?.name ?? null,
  };

  async function queryByProj(sub: string) {
    const snap = await getDocs(
      query(collection(db, `organizations/${orgId}/${sub}`), where('projectId', '==', projectId), limit(200)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>);
  }

  const [del, rsk, upd, cp, act, dec, fh, finSnap] = await Promise.all([
    queryByProj('deliverables'),
    queryByProj('risks'),
    queryByProj('weeklyUpdates'),
    queryByProj('criticalPoints'),
    queryByProj('actions'),
    queryByProj('decisions'),
    queryByProj('financialHistory'),
    getDoc(doc(db, `organizations/${orgId}/financials`, projectId)),
  ]);

  const financial: ProjectFinancial | null = finSnap.exists()
    ? (() => {
        const budget = Number(finSnap.data().budget ?? 0);
        const forecast = Number(finSnap.data().forecast ?? 0);
        return {
          id: finSnap.id,
          organizationId: orgId,
          projectId,
          currency: String(finSnap.data().currency || project.currency),
          budget,
          ytdBooked: Number(finSnap.data().ytdBooked ?? 0),
          committed: Number(finSnap.data().committed ?? 0),
          remainingToCommit: Number(finSnap.data().remainingToCommit ?? 0),
          manualRemainingOverride: Boolean(finSnap.data().manualRemainingOverride),
          forecast,
          expectedDeviation: calculateExpectedDeviation(budget, forecast),
          updatedByName: String(finSnap.data().updatedByName || ''),
          updatedAt: toIsoString(finSnap.data().updatedAt),
        };
      })()
    : null;

  const total = del.length + rsk.length + upd.length + cp.length + act.length + dec.length + fh.length + (financial ? 1 : 0);

  return {
    project,
    financial,
    financialHistory: fh as unknown as FinancialHistoryEntry[],
    deliverables: del as unknown as ProjectDeliverable[],
    risks: rsk as unknown as ProjectRisk[],
    weeklyUpdates: upd as unknown as WeeklyUpdate[],
    criticalPoints: cp as unknown as CriticalPoint[],
    actions: act as unknown as ActionPlan[],
    decisions: dec as unknown as BoardDecision[],
    relatedCounts: {
      deliverables: del.length,
      risks: rsk.length,
      weeklyUpdates: upd.length,
      criticalPoints: cp.length,
      actions: act.length,
      actionReprogrammings: 0,
      decisions: dec.length,
      financialRecords: financial ? 1 : 0,
      financialHistory: fh.length,
      total,
    },
  };
}

export async function restoreTrashedProjectInFirestore(
  orgId: string,
  project: Project,
  newCode: string | undefined,
  activeProjects: Project[],
  actor: UserAccount,
): Promise<void> {
  const targetCode = (newCode ? newCode.trim() : project.code).toUpperCase();
  if (activeProjects.some((p) => p.code.toUpperCase() === targetCode && p.id !== project.id)) {
    const err = new Error(
      `Já existe um projeto ativo com o código "${targetCode}". Informe um novo código para restaurar sem duplicidade.`,
    ) as Error & { code?: string };
    err.code = 'DUPLICATE_PROJECT_CODE';
    throw err;
  }

  try {
    await updateDoc(doc(db, `organizations/${orgId}/projects`, project.id), {
      code: targetCode,
      deletedAt: null,
      deletedById: null,
      deletedByName: null,
      updatedAt: serverTimestamp(),
    });
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'PROJECT_RESTORED',
      entityType: 'Project',
      entityId: project.id,
      entityLabel: `${targetCode} · ${project.name}`,
      details: `Projeto ${targetCode} restaurado da Lixeira mantendo todo o histórico e registros vinculados.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/projects/${project.id}`);
  }
}

export async function permanentDeleteTrashedProjectInFirestore(
  orgId: string,
  project: Project,
  confirmCode: string,
  actor: UserAccount,
): Promise<void> {
  if (confirmCode.trim().toUpperCase() !== project.code.toUpperCase()) {
    throw new Error(`Confirmação inválida. Digite exatamente "${project.code}" para excluir definitivamente.`);
  }
  const subcollections = [
    'deliverables',
    'risks',
    'weeklyUpdates',
    'criticalPoints',
    'actions',
    'decisions',
    'financialHistory',
  ];
  try {
    for (const sub of subcollections) {
      const snap = await getDocs(
        query(collection(db, `organizations/${orgId}/${sub}`), where('projectId', '==', project.id), limit(250)),
      );
      for (const d of snap.docs) {
        await deleteDoc(d.ref);
      }
    }
    const finRef = doc(db, `organizations/${orgId}/financials`, project.id);
    const finSnap = await getDoc(finRef);
    if (finSnap.exists()) await deleteDoc(finRef);

    await deleteDoc(doc(db, `organizations/${orgId}/projects`, project.id));

    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'PROJECT_PERMANENTLY_DELETED',
      entityType: 'Project',
      entityId: project.id,
      entityLabel: `${project.code} · ${project.name}`,
      details: `Exclusão definitiva irreversível executada da Lixeira pelo administrador ${actor.name}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `organizations/${orgId}/projects/${project.id}`);
  }
}

export async function createDeliverableInFirestore(
  orgId: string,
  projectId: string,
  payload: { title: string; dueDate?: string; status?: string; ownerName?: string },
): Promise<void> {
  const id = makeId('del');
  try {
    await setDoc(doc(db, `organizations/${orgId}/deliverables`, id), {
      id,
      organizationId: orgId,
      projectId,
      title: payload.title.trim(),
      dueDate: payload.dueDate || '',
      status: payload.status || 'Em andamento',
      ownerName: payload.ownerName || '',
      completionPct: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${orgId}/deliverables/${id}`);
  }
}

export async function updateDeliverableInFirestore(
  orgId: string,
  deliverableId: string,
  payload: { status: string; completionPct: number },
): Promise<void> {
  try {
    await updateDoc(doc(db, `organizations/${orgId}/deliverables`, deliverableId), {
      status: payload.status,
      completionPct: payload.completionPct,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/deliverables/${deliverableId}`);
  }
}

export async function createRiskInFirestore(
  orgId: string,
  projectId: string,
  payload: { title: string; mitigationPlan?: string; probability?: string; impact?: string },
): Promise<void> {
  const id = makeId('rsk');
  try {
    await setDoc(doc(db, `organizations/${orgId}/risks`, id), {
      id,
      organizationId: orgId,
      projectId,
      title: payload.title.trim(),
      category: 'Execução',
      probability: payload.probability || 'Média',
      impact: payload.impact || 'Alto',
      mitigationPlan: (payload.mitigationPlan || '').trim(),
      ownerName: '',
      status: 'Ativo',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${orgId}/risks/${id}`);
  }
}

export async function submitWeeklyUpdateInFirestore(
  orgId: string,
  payload: Record<string, unknown>,
  snapshot: PortfolioSnapshot,
  actor: UserAccount,
): Promise<{ syncedCounts: { actions: number; criticalPoints: number; decisions: number } }> {
  const projectId = String(payload.projectId || '');
  const project = snapshot.projects.find((p) => p.id === projectId);
  if (!project) throw new Error('Projeto não encontrado ou está na Lixeira.');

  const updateId = makeId('upd');
  const referencePeriod = String(payload.referencePeriod || snapshot.organization.currentPeriod);
  const referenceDate = String(payload.referenceDate || new Date().toISOString().slice(0, 10));
  const status = String(payload.status || project.status);
  const physicalProgress = Number(payload.physicalProgress ?? project.physicalProgress);
  const financialProgress = Number(payload.financialProgress ?? project.financialProgress);

  const syncedCounts = { actions: 0, criticalPoints: 0, decisions: 0 };

  try {
    await setDoc(doc(db, `organizations/${orgId}/weeklyUpdates`, updateId), {
      id: updateId,
      organizationId: orgId,
      projectId,
      referencePeriod,
      referenceDate,
      status,
      physicalProgress,
      financialProgress,
      activitiesDone: String(payload.activitiesDone || '').trim(),
      nextActivities: String(payload.nextActivities || '').trim(),
      relevantFacts: String(payload.relevantFacts || '').trim(),
      difficulties: String(payload.difficulties || '').trim(),
      criticalPointsSummary: String(payload.criticalPointsSummary || '').trim(),
      risksSummary: String(payload.risksSummary || '').trim(),
      neededActions: String(payload.neededActions || '').trim(),
      decisionNeeds: String(payload.decisionNeeds || '').trim(),
      updatedById: actor.id,
      updatedByName: actor.name,
      pmoComment: '',
      correctionRequested: false,
      correctionNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, `organizations/${orgId}/projects`, projectId), {
      status,
      physicalProgress,
      financialProgress,
      updatedAt: serverTimestamp(),
    });

    // Sincronização automática: Ações necessárias -> Plano de Ação
    const actionItems = parseWeeklyGovernanceItems(String(payload.neededActions || ''));
    let nextActNum = snapshot.actions.length + 1;
    const actionDueDate = String(payload.actionDueDate || addDaysIso(referenceDate, 7));
    const actionResp = String(payload.actionResponsibleName || project.managerName || actor.name);

    for (const desc of actionItems) {
      const dup = snapshot.actions.some(
        (a) => a.projectId === projectId && a.description.toLowerCase() === desc.toLowerCase(),
      );
      if (dup) continue;
      const actId = makeId('act');
      const code = `ACT-${String(nextActNum).padStart(3, '0')}`;
      nextActNum += 1;
      await setDoc(doc(db, `organizations/${orgId}/actions`, actId), {
        id: actId,
        organizationId: orgId,
        code,
        description: desc,
        projectId,
        unitId: project.unitId,
        responsibleId: project.managerId || actor.id,
        responsibleName: actionResp,
        priority: status === 'Crítico' || status === 'Atrasado' ? 'Alta' : 'Média',
        openDate: referenceDate,
        dueDate: actionDueDate,
        status: 'Não iniciada',
        completionPct: 0,
        comments: `Gerada automaticamente via Reporte Semanal (${referencePeriod}).`,
        evidence: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      syncedCounts.actions += 1;
    }

    // Sincronização automática: Pontos Críticos
    const cpItems = parseWeeklyGovernanceItems(String(payload.criticalPointsSummary || ''));
    for (const desc of cpItems) {
      const dup = snapshot.criticalPoints.some(
        (c) => c.projectId === projectId && c.description.toLowerCase() === desc.toLowerCase(),
      );
      if (dup) continue;
      const cpId = makeId('cp');
      await setDoc(doc(db, `organizations/${orgId}/criticalPoints`, cpId), {
        id: cpId,
        organizationId: orgId,
        projectId,
        unitId: project.unitId,
        category: String(payload.criticalPointCategory || 'Execução'),
        description: desc,
        impact: String(payload.difficulties || '').trim(),
        responsibleName: project.managerName || actor.name,
        identifiedDate: referenceDate,
        resolutionDeadline: String(payload.criticalPointDeadline || addDaysIso(referenceDate, 7)),
        containmentAction: String(payload.neededActions || '').trim(),
        status: 'Aberto',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      syncedCounts.criticalPoints += 1;
    }

    // Sincronização automática: Decisões da Diretoria
    const decItems = parseWeeklyGovernanceItems(String(payload.decisionNeeds || ''));
    for (const desc of decItems) {
      const dup = snapshot.decisions.some(
        (d) => d.projectId === projectId && d.description.toLowerCase() === desc.toLowerCase(),
      );
      if (dup) continue;
      const decId = makeId('dec');
      await setDoc(doc(db, `organizations/${orgId}/decisions`, decId), {
        id: decId,
        organizationId: orgId,
        projectId,
        description: desc,
        justification: `Solicitação originada no Reporte Semanal (${referencePeriod}).`,
        nonDecisionImpact: String(payload.criticalPointsSummary || payload.risksSummary || '').trim(),
        requesterName: actor.name,
        requestDate: referenceDate,
        deliberationDeadline: String(payload.decisionDeadline || addDaysIso(referenceDate, 5)),
        deciderName: 'Diretoria Executiva',
        decisionTaken: '',
        decisionDate: '',
        status: 'Pendente',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      syncedCounts.decisions += 1;
    }

    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'WEEKLY_REPORT_SUBMITTED',
      entityType: 'WeeklyUpdate',
      entityId: updateId,
      entityLabel: `${project.code} · ${referencePeriod}`,
      details: `Reporte semanal registrado (${status}, ${physicalProgress}% físico). Sincronizado: ${syncedCounts.actions} ações, ${syncedCounts.criticalPoints} pontos críticos, ${syncedCounts.decisions} decisões.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `organizations/${orgId}/weeklyUpdates/${updateId}`);
  }

  return { syncedCounts };
}

export async function reviewWeeklyUpdatePmoInFirestore(
  orgId: string,
  updateId: string,
  payload: { pmoComment: string; correctionRequested: boolean; correctionNote: string },
): Promise<void> {
  try {
    await updateDoc(doc(db, `organizations/${orgId}/weeklyUpdates`, updateId), {
      pmoComment: payload.pmoComment.trim(),
      correctionRequested: Boolean(payload.correctionRequested),
      correctionNote: payload.correctionNote.trim(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/weeklyUpdates/${updateId}`);
  }
}

export async function saveExecutiveSummaryInFirestore(
  orgId: string,
  payload: {
    referencePeriod: string;
    mainEvents: string;
    keyAdvances: string;
    deviations: string;
    criticalProjectsNote: string;
    managementPriorities: string;
    boardInterventions: string;
  },
  actor: UserAccount,
): Promise<void> {
  const periodKey = payload.referencePeriod.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const ref = doc(db, `organizations/${orgId}/executiveSummaries`, periodKey);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        mainEvents: payload.mainEvents.trim(),
        keyAdvances: payload.keyAdvances.trim(),
        deviations: payload.deviations.trim(),
        criticalProjectsNote: payload.criticalProjectsNote.trim(),
        managementPriorities: payload.managementPriorities.trim(),
        boardInterventions: payload.boardInterventions.trim(),
        updatedByName: actor.name,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: periodKey,
        organizationId: orgId,
        referencePeriod: payload.referencePeriod.trim(),
        mainEvents: payload.mainEvents.trim(),
        keyAdvances: payload.keyAdvances.trim(),
        deviations: payload.deviations.trim(),
        criticalProjectsNote: payload.criticalProjectsNote.trim(),
        managementPriorities: payload.managementPriorities.trim(),
        boardInterventions: payload.boardInterventions.trim(),
        updatedByName: actor.name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `organizations/${orgId}/executiveSummaries/${periodKey}`);
  }
}

export async function createActionInFirestore(
  orgId: string,
  payload: Record<string, unknown>,
  snapshot: PortfolioSnapshot,
  actor: UserAccount,
): Promise<void> {
  const project = snapshot.projects.find((p) => p.id === String(payload.projectId));
  if (!project) throw new Error('Projeto não encontrado.');
  const id = makeId('act');
  const code = String(payload.code || '').trim().toUpperCase() || `ACT-${String(snapshot.actions.length + 1).padStart(3, '0')}`;
  try {
    await setDoc(doc(db, `organizations/${orgId}/actions`, id), {
      id,
      organizationId: orgId,
      code,
      description: String(payload.description || '').trim(),
      projectId: project.id,
      unitId: project.unitId,
      responsibleId: actor.id,
      responsibleName: String(payload.responsibleName || actor.name).trim(),
      priority: String(payload.priority || 'Média'),
      openDate: String(payload.openDate || new Date().toISOString().slice(0, 10)),
      dueDate: String(payload.dueDate || ''),
      status: String(payload.status || 'Não iniciada'),
      completionPct: Number(payload.completionPct ?? 0),
      comments: String(payload.comments || '').trim(),
      evidence: String(payload.evidence || '').trim(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'ACTION_CREATED',
      entityType: 'ActionPlan',
      entityId: id,
      entityLabel: code,
      details: `Ação ${code} criada.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${orgId}/actions/${id}`);
  }
}

export async function updateActionInFirestore(
  orgId: string,
  action: ActionPlan,
  payload: Record<string, unknown>,
  actor: UserAccount,
): Promise<void> {
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (payload.code !== undefined) patch.code = String(payload.code).trim().toUpperCase();
  if (payload.description !== undefined) patch.description = String(payload.description).trim();
  if (payload.responsibleName !== undefined) patch.responsibleName = String(payload.responsibleName).trim();
  if (payload.priority !== undefined) patch.priority = String(payload.priority);
  if (payload.openDate !== undefined) patch.openDate = String(payload.openDate);
  if (payload.dueDate !== undefined) patch.dueDate = String(payload.dueDate);
  if (payload.status !== undefined) patch.status = String(payload.status);
  if (payload.completionPct !== undefined) patch.completionPct = Number(payload.completionPct);
  if (payload.comments !== undefined) patch.comments = String(payload.comments).trim();
  if (payload.evidence !== undefined) patch.evidence = String(payload.evidence).trim();

  try {
    if (payload.dueDate && String(payload.dueDate) !== action.dueDate && action.dueDate) {
      const repId = makeId('rep');
      await setDoc(doc(db, `organizations/${orgId}/actionReprogrammings`, repId), {
        id: repId,
        organizationId: orgId,
        actionId: action.id,
        previousDueDate: action.dueDate,
        newDueDate: String(payload.dueDate),
        justification: String(payload.reprogrammingJustification || 'Reprogramação de prazo'),
        changedByName: actor.name,
        createdAt: serverTimestamp(),
      });
    }
    await updateDoc(doc(db, `organizations/${orgId}/actions`, action.id), patch);
    await recordAuditEntry(orgId, {
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      actionType: 'ACTION_UPDATED',
      entityType: 'ActionPlan',
      entityId: action.id,
      entityLabel: action.code,
      details: `Ação ${action.code} atualizada.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/actions/${action.id}`);
  }
}

export async function deleteActionInFirestore(orgId: string, actionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, `organizations/${orgId}/actions`, actionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `organizations/${orgId}/actions/${actionId}`);
  }
}

export async function createCriticalPointInFirestore(
  orgId: string,
  payload: Record<string, unknown>,
  snapshot: PortfolioSnapshot,
  actor: UserAccount,
): Promise<void> {
  const project = snapshot.projects.find((p) => p.id === String(payload.projectId));
  if (!project) throw new Error('Projeto não encontrado.');
  const id = makeId('cp');
  try {
    await setDoc(doc(db, `organizations/${orgId}/criticalPoints`, id), {
      id,
      organizationId: orgId,
      projectId: project.id,
      unitId: project.unitId,
      category: String(payload.category || 'Outros'),
      description: String(payload.description || '').trim(),
      impact: String(payload.impact || '').trim(),
      responsibleName: String(payload.responsibleName || actor.name).trim(),
      identifiedDate: String(payload.identifiedDate || new Date().toISOString().slice(0, 10)),
      resolutionDeadline: String(payload.resolutionDeadline || ''),
      containmentAction: String(payload.containmentAction || '').trim(),
      status: String(payload.status || 'Aberto'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${orgId}/criticalPoints/${id}`);
  }
}

export async function updateCriticalPointInFirestore(
  orgId: string,
  cpId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    await updateDoc(doc(db, `organizations/${orgId}/criticalPoints`, cpId), {
      category: String(payload.category || 'Outros'),
      description: String(payload.description || '').trim(),
      impact: String(payload.impact || '').trim(),
      responsibleName: String(payload.responsibleName || '').trim(),
      identifiedDate: String(payload.identifiedDate || ''),
      resolutionDeadline: String(payload.resolutionDeadline || ''),
      containmentAction: String(payload.containmentAction || '').trim(),
      status: String(payload.status || 'Aberto'),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/criticalPoints/${cpId}`);
  }
}

export async function deleteCriticalPointInFirestore(orgId: string, cpId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, `organizations/${orgId}/criticalPoints`, cpId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `organizations/${orgId}/criticalPoints/${cpId}`);
  }
}

export async function createDecisionInFirestore(
  orgId: string,
  payload: Record<string, unknown>,
  actor: UserAccount,
): Promise<void> {
  const id = makeId('dec');
  try {
    await setDoc(doc(db, `organizations/${orgId}/decisions`, id), {
      id,
      organizationId: orgId,
      projectId: String(payload.projectId),
      description: String(payload.description || '').trim(),
      justification: String(payload.justification || '').trim(),
      nonDecisionImpact: String(payload.nonDecisionImpact || '').trim(),
      requesterName: String(payload.requesterName || actor.name).trim(),
      requestDate: new Date().toISOString().slice(0, 10),
      deliberationDeadline: String(payload.deliberationDeadline || ''),
      deciderName: String(payload.deciderName || 'Diretoria Executiva').trim(),
      decisionTaken: String(payload.decisionTaken || '').trim(),
      decisionDate: String(payload.decisionDate || ''),
      status: String(payload.status || 'Pendente'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${orgId}/decisions/${id}`);
  }
}

export async function updateDecisionInFirestore(
  orgId: string,
  decisionId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (payload.description !== undefined) patch.description = String(payload.description).trim();
  if (payload.justification !== undefined) patch.justification = String(payload.justification).trim();
  if (payload.nonDecisionImpact !== undefined) patch.nonDecisionImpact = String(payload.nonDecisionImpact).trim();
  if (payload.requesterName !== undefined) patch.requesterName = String(payload.requesterName).trim();
  if (payload.deliberationDeadline !== undefined) patch.deliberationDeadline = String(payload.deliberationDeadline);
  if (payload.deciderName !== undefined) patch.deciderName = String(payload.deciderName).trim();
  if (payload.decisionTaken !== undefined) patch.decisionTaken = String(payload.decisionTaken).trim();
  if (payload.decisionDate !== undefined) patch.decisionDate = String(payload.decisionDate);
  if (payload.status !== undefined) {
    patch.status = String(payload.status);
    if ((payload.status === 'Aprovada' || payload.status === 'Rejeitada' || payload.status === 'Concluída') && !payload.decisionDate) {
      patch.decisionDate = new Date().toISOString().slice(0, 10);
    }
  }
  try {
    await updateDoc(doc(db, `organizations/${orgId}/decisions`, decisionId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/decisions/${decisionId}`);
  }
}

export async function saveFinancialInFirestore(
  orgId: string,
  projectId: string,
  payload: {
    currency: string;
    budget: number;
    ytdBooked: number;
    committed: number;
    remainingToCommit?: number;
    manualRemainingOverride: boolean;
    note?: string;
    source?: FinancialHistoryEntry['source'];
  },
  actor: UserAccount,
): Promise<void> {
  const calc = calculateFinancialMetrics(payload);
  try {
    await setDoc(doc(db, `organizations/${orgId}/financials`, projectId), {
      id: `fin-${projectId}`,
      organizationId: orgId,
      projectId,
      currency: payload.currency,
      budget: calc.budget,
      ytdBooked: calc.ytdBooked,
      committed: calc.committed,
      remainingToCommit: calc.remainingToCommit,
      manualRemainingOverride: payload.manualRemainingOverride,
      forecast: calc.forecast,
      expectedDeviation: calc.expectedDeviation,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });

    const fhId = makeId('fh');
    await setDoc(doc(db, `organizations/${orgId}/financialHistory`, fhId), {
      id: fhId,
      organizationId: orgId,
      projectId,
      currency: payload.currency,
      budget: calc.budget,
      ytdBooked: calc.ytdBooked,
      committed: calc.committed,
      remainingToCommit: calc.remainingToCommit,
      forecast: calc.forecast,
      expectedDeviation: calc.expectedDeviation,
      source: payload.source || 'Manual',
      changedByName: actor.name,
      note: (payload.note || 'Atualização financeira').slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `organizations/${orgId}/financials/${projectId}`);
  }
}

export async function importFinancialRowsInFirestore(
  orgId: string,
  rows: Array<{
    projectCode: string;
    currency?: string;
    budget: number;
    ytdBooked: number;
    committed: number;
    remainingToCommit?: number;
  }>,
  snapshot: PortfolioSnapshot,
  actor: UserAccount,
): Promise<{ updatedCount: number; errors: string[] }> {
  let updatedCount = 0;
  const errors: string[] = [];
  for (const row of rows) {
    const code = String(row.projectCode || '').trim().toUpperCase();
    const project = snapshot.projects.find((p) => p.code.toUpperCase() === code);
    if (!project) {
      errors.push(`Projeto ${code} não encontrado.`);
      continue;
    }
    await saveFinancialInFirestore(
      orgId,
      project.id,
      {
        currency: (row.currency || project.currency || snapshot.organization.baseCurrency).toUpperCase(),
        budget: Number(row.budget ?? 0),
        ytdBooked: Number(row.ytdBooked ?? 0),
        committed: Number(row.committed ?? 0),
        remainingToCommit: row.remainingToCommit,
        manualRemainingOverride: row.remainingToCommit !== undefined && Number.isFinite(row.remainingToCommit),
        source: 'Importação Excel',
        note: 'Importação de planilha financeira',
      },
      actor,
    );
    updatedCount += 1;
  }
  return { updatedCount, errors };
}

export async function saveExchangeRateInFirestore(
  orgId: string,
  currency: string,
  rateToBase: number,
  actor: UserAccount,
): Promise<void> {
  const cleanCurr = currency.trim().toUpperCase();
  if (!Number.isFinite(rateToBase) || rateToBase <= 0) {
    throw new Error('Informe uma taxa de câmbio positiva.');
  }
  try {
    await setDoc(doc(db, `organizations/${orgId}/exchangeRates`, cleanCurr), {
      id: `rate-${cleanCurr.toLowerCase()}`,
      organizationId: orgId,
      currency: cleanCurr,
      rateToBase,
      updatedBy: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `organizations/${orgId}/exchangeRates/${cleanCurr}`);
  }
}

export async function archiveReportInFirestore(
  org: Organization,
  artifact: GeneratedReportArtifact,
  actor: UserAccount,
): Promise<void> {
  const id = makeId('rep');
  try {
    await setDoc(doc(db, `organizations/${org.id}/generatedReports`, id), {
      id,
      organizationId: org.id,
      documentCode: artifact.documentCode,
      reportType: artifact.reportType,
      reportTitle: artifact.reportTitle,
      referencePeriod: artifact.referencePeriod,
      unitId: artifact.unitId,
      unitLabel: artifact.unitLabel,
      clientCompanyName: org.clientCompanyName || org.name,
      clientLogoDataUrl: (org.clientLogoDataUrl || '').slice(0, 65536),
      managingCompanyName: org.managingCompanyName || '',
      managingLogoDataUrl: (org.managingLogoDataUrl || '').slice(0, 65536),
      payloadJson: artifact.payloadJson.slice(0, 240000),
      generatedById: actor.id,
      generatedByName: actor.name,
      generatedAt: artifact.generatedAt,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${org.id}/generatedReports/${id}`);
  }
}

/* ============================================================================
 * GOVERNANÇA MULTI-CAMADA: APROVAÇÕES, NOTIFICAÇÕES E CONSOLE DA PLATAFORMA
 * ==========================================================================*/
export function subscribeOrgAccessRequests(
  orgId: string,
  onData: (rows: AccessRequest[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(collection(db, 'accessRequests'), where('organizationId', '==', orgId), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => mapAccessRequestRow(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(rows);
    },
    (err) => {
      if (onError) onError(err);
      else console.error('[ActivePMO AccessRequests Subscription Error]', err);
    },
  );
}

export function subscribeOrgNotifications(
  orgId: string,
  role: UserRole,
  uid: string,
  onData: (rows: OrgNotification[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q =
    role === 'ADMINISTRATIVO'
      ? query(collection(db, `organizations/${orgId}/notifications`), limit(80))
      : query(
          collection(db, `organizations/${orgId}/notifications`),
          where('targetUid', '==', uid),
          limit(60),
        );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => {
          const n = d.data();
          return {
            id: d.id,
            organizationId: orgId,
            targetUid: n.targetUid ? String(n.targetUid) : null,
            targetRole: n.targetRole ? (String(n.targetRole) as UserRole) : null,
            type: String(n.type || ''),
            title: String(n.title || ''),
            message: String(n.message || ''),
            relatedId: n.relatedId ? String(n.relatedId) : undefined,
            actorName: n.actorName ? String(n.actorName) : undefined,
            read: Boolean(n.read),
            readAt: n.readAt ? String(n.readAt) : null,
            createdAt: toIsoString(n.createdAt, new Date().toISOString()),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(rows);
    },
    (err) => {
      if (onError) onError(err);
      else console.error('[ActivePMO OrgNotifications Subscription Error]', err);
    },
  );
}

export function subscribePlatformLiveUpdates(
  onUpdate: (payload: {
    orgRequests?: OrgApprovalRequest[];
    accessRequests?: AccessRequest[];
    notifications?: PlatformNotification[];
  }) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const unsubOrgReqs = onSnapshot(
    query(collection(db, 'orgRequests'), limit(200)),
    (snap) => {
      const orgRequests = snap.docs
        .map((d) => mapOrgRequestRow(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onUpdate({ orgRequests });
    },
    (err) => {
      if (onError) onError(err);
    },
  );

  const unsubAccReqs = onSnapshot(
    query(collection(db, 'accessRequests'), limit(250)),
    (snap) => {
      const accessRequests = snap.docs
        .map((d) => mapAccessRequestRow(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onUpdate({ accessRequests });
    },
    (err) => {
      if (onError) onError(err);
    },
  );

  const unsubNotifs = onSnapshot(
    query(collection(db, 'platformNotifications'), limit(150)),
    (snap) => {
      const notifications: PlatformNotification[] = snap.docs
        .map((d) => {
          const n = d.data();
          return {
            id: d.id,
            type: String(n.type || ''),
            title: String(n.title || ''),
            message: String(n.message || ''),
            organizationId: n.organizationId ? String(n.organizationId) : undefined,
            orgName: n.orgName ? String(n.orgName) : undefined,
            relatedId: n.relatedId ? String(n.relatedId) : undefined,
            actorName: n.actorName ? String(n.actorName) : undefined,
            read: Boolean(n.read),
            readAt: n.readAt ? String(n.readAt) : null,
            readByUid: n.readByUid ? String(n.readByUid) : null,
            createdAt: toIsoString(n.createdAt, new Date().toISOString()),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onUpdate({ notifications });
    },
    (err) => {
      if (onError) onError(err);
    },
  );

  return () => {
    unsubOrgReqs();
    unsubAccReqs();
    unsubNotifs();
  };
}

export async function reviewAccessRequestInFirestore(params: {
  request: AccessRequest;
  decision: 'APPROVED' | 'REJECTED';
  assignedRole?: UserRole;
  canExport?: boolean;
  unitIds?: string[];
  projectIds?: string[];
  justification?: string;
  actor: { uid: string; name: string; role: string };
}): Promise<void> {
  const { request: req, decision, actor } = params;
  const nowIso = new Date().toISOString();

  if (req.requesterUid === actor.uid) {
    throw new Error('Autoaprovação não é permitida. Outro administrador deve analisar esta solicitação.');
  }
  if (req.status !== 'PENDING') {
    throw new Error('Esta solicitação já foi processada anteriormente.');
  }
  if (decision === 'APPROVED' && !params.assignedRole) {
    throw new Error('Selecione explicitamente o perfil do usuário (ADMINISTRATIVO, USUÁRIO ou VISUALIZADOR) antes de aprovar.');
  }
  if (decision === 'REJECTED' && !(params.justification || '').trim()) {
    throw new Error('Informe uma justificativa para rejeitar a solicitação.');
  }

  try {
    await updateDoc(doc(db, 'accessRequests', req.id), {
      status: decision,
      assignedRole: decision === 'APPROVED' ? params.assignedRole : null,
      canExport: decision === 'APPROVED' ? params.canExport !== false : true,
      unitIds: decision === 'APPROVED' ? params.unitIds ?? [] : [],
      projectIds: decision === 'APPROVED' ? params.projectIds ?? [] : [],
      reviewedByUid: actor.uid,
      reviewedByName: actor.name.slice(0, 140),
      reviewedAt: nowIso,
      decisionJustification: (params.justification || '').trim().slice(0, 2000) || null,
      updatedAt: serverTimestamp(),
    });

    if (decision === 'APPROVED' && params.assignedRole) {
      const assignedRole = params.assignedRole;
      const canExport = params.canExport !== false;
      const unitIds = params.unitIds ?? [];
      const projectIds = params.projectIds ?? [];

      await setDoc(doc(db, `organizations/${req.organizationId}/members`, req.requesterUid), {
        id: req.requesterUid,
        organizationId: req.organizationId,
        uid: req.requesterUid,
        name: req.requesterName.slice(0, 140),
        email: req.requesterEmail.slice(0, 160),
        role: assignedRole,
        active: true,
        status: 'ACTIVE',
        canExport,
        unitIds,
        projectIds,
        lastAccess: null,
        approvedByUid: actor.uid,
        approvedByName: actor.name.slice(0, 140),
        approvedAt: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, `organizations/${req.organizationId}/directory`, req.requesterUid), {
        id: req.requesterUid,
        organizationId: req.organizationId,
        uid: req.requesterUid,
        name: req.requesterName.slice(0, 140),
        role: assignedRole,
        active: true,
        status: 'ACTIVE',
        unitIds,
        projectIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, `userMemberships/${req.requesterUid}/orgs`, req.organizationId), {
        organizationId: req.organizationId,
        orgCode: req.orgCode.slice(0, 32),
        orgName: req.orgName.slice(0, 160),
        env: req.env,
        role: assignedRole,
        active: true,
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const notifId = makeId('nf');
    await setDoc(doc(db, `organizations/${req.organizationId}/notifications`, notifId), {
      id: notifId,
      organizationId: req.organizationId,
      targetUid: req.requesterUid,
      targetRole: decision === 'APPROVED' ? params.assignedRole : null,
      type: decision === 'APPROVED' ? 'ACCESS_REQUEST_APPROVED' : 'ACCESS_REQUEST_REJECTED',
      title: (decision === 'APPROVED'
        ? `Acesso aprovado em ${req.orgName}`
        : `Solicitação de acesso recusada (${req.orgName})`).slice(0, 200),
      message: (decision === 'APPROVED'
        ? `Sua solicitação foi aprovada por ${actor.name} com perfil ${params.assignedRole}.`
        : `Sua solicitação não foi aprovada por ${actor.name}.${params.justification ? ` Motivo: ${params.justification}` : ''}`).slice(0, 2000),
      relatedId: req.id,
      actorName: actor.name.slice(0, 140),
      read: false,
      readAt: null,
      createdAt: serverTimestamp(),
    });

    await recordAuditEntry(req.organizationId, {
      userId: actor.uid,
      userName: actor.name,
      userRole: actor.role,
      actionType: decision === 'APPROVED' ? 'ACCESS_REQUEST_APPROVED' : 'ACCESS_REQUEST_REJECTED',
      entityType: 'AccessRequest',
      entityId: req.id,
      entityLabel: `${req.requesterName} (${req.requesterEmail})`,
      previousValue: 'PENDING',
      newValue: decision === 'APPROVED' ? `APPROVED (${params.assignedRole})` : 'REJECTED',
      details: `Solicitação de ${req.requesterEmail} ${decision === 'APPROVED' ? `aprovada como ${params.assignedRole}` : 'rejeitada'}${params.justification ? `. Justificativa: ${params.justification}` : '.'}`,
    });

    const pAudId = makeId('paud');
    await setDoc(doc(db, 'platformAuditLogs', pAudId), {
      id: pAudId,
      actorUid: actor.uid,
      actorName: actor.name.slice(0, 140),
      actorRole: actor.role.slice(0, 64),
      organizationId: req.organizationId,
      orgName: req.orgName.slice(0, 160),
      actionType: decision === 'APPROVED' ? 'ACCESS_REQUEST_APPROVED' : 'ACCESS_REQUEST_REJECTED',
      entityType: 'AccessRequest',
      entityId: req.id,
      entityLabel: `${req.requesterEmail} → ${req.orgCode}`.slice(0, 240),
      justification: (params.justification || '').trim().slice(0, 2000),
      details: `Solicitação de acesso analisada por ${actor.name}: ${decision}.`.slice(0, 2000),
      createdAt: serverTimestamp(),
    });

    // Marca notificações de criação desta solicitação como lidas (best-effort)
    try {
      const relatedOrgNotifs = await getDocs(
        query(
          collection(db, `organizations/${req.organizationId}/notifications`),
          where('relatedId', '==', req.id),
          limit(10),
        ),
      );
      for (const nDoc of relatedOrgNotifs.docs) {
        const nd = nDoc.data();
        if (nd.type === 'ACCESS_REQUEST_CREATED' && !nd.read) {
          await updateDoc(nDoc.ref, { read: true, readAt: nowIso });
        }
      }
      if (actor.role === 'PLATFORM_ADMIN') {
        const relatedPlatNotifs = await getDocs(
          query(collection(db, 'platformNotifications'), where('relatedId', '==', req.id), limit(10)),
        );
        for (const pnDoc of relatedPlatNotifs.docs) {
          const pnd = pnDoc.data();
          if (!pnd.read) {
            await updateDoc(pnDoc.ref, { read: true, readAt: nowIso, readByUid: actor.uid });
          }
        }
      }
    } catch {
      // non-fatal
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `accessRequests/${req.id}`);
  }
}

export async function markOrgNotificationReadInFirestore(
  orgId: string,
  notifId: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, `organizations/${orgId}/notifications`, notifId), {
      read: true,
      readAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}/notifications/${notifId}`);
  }
}

export async function markPlatformNotificationReadInFirestore(
  notifId: string,
  uid: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'platformNotifications', notifId), {
      read: true,
      readAt: new Date().toISOString(),
      readByUid: uid,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `platformNotifications/${notifId}`);
  }
}

export async function loadPlatformConsoleSnapshot(): Promise<PlatformConsoleSnapshot> {
  const [orgSnap, orgReqSnap, accReqSnap, settingsSnap, notifSnap, audSnap] = await Promise.all([
    getDocs(query(collection(db, 'organizations'), limit(200))),
    getDocs(query(collection(db, 'orgRequests'), limit(200))),
    getDocs(query(collection(db, 'accessRequests'), limit(250))),
    getDoc(doc(db, 'platformSettings', 'global')),
    getDocs(query(collection(db, 'platformNotifications'), limit(150))),
    getDocs(query(collection(db, 'platformAuditLogs'), limit(250))),
  ]);

  const organizations = orgSnap.docs
    .map((d) => mapOrganization(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const orgRequests = orgReqSnap.docs
    .map((d) => mapOrgRequestRow(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const accessRequests = accReqSnap.docs
    .map((d) => mapAccessRequestRow(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const settings: PlatformSettings = settingsSnap.exists()
    ? {
        id: settingsSnap.id,
        defaultTimezone: String(settingsSnap.data().defaultTimezone || DEFAULT_TIMEZONE),
        allowPublicOrgRegistration: settingsSnap.data().allowPublicOrgRegistration !== false,
        allowPublicAccessRequests: settingsSnap.data().allowPublicAccessRequests !== false,
        platformName: String(settingsSnap.data().platformName || 'ActivePMO'),
        supportEmail: String(settingsSnap.data().supportEmail || ''),
        updatedByUid: settingsSnap.data().updatedByUid ? String(settingsSnap.data().updatedByUid) : undefined,
        updatedByName: settingsSnap.data().updatedByName ? String(settingsSnap.data().updatedByName) : undefined,
        updatedAt: toIsoString(settingsSnap.data().updatedAt, new Date().toISOString()),
      }
    : {
        id: 'global',
        defaultTimezone: DEFAULT_TIMEZONE,
        allowPublicOrgRegistration: true,
        allowPublicAccessRequests: true,
        platformName: 'ActivePMO',
        supportEmail: '',
        updatedAt: new Date().toISOString(),
      };

  const notifications: PlatformNotification[] = notifSnap.docs
    .map((d) => {
      const n = d.data();
      return {
        id: d.id,
        type: String(n.type || ''),
        title: String(n.title || ''),
        message: String(n.message || ''),
        organizationId: n.organizationId ? String(n.organizationId) : undefined,
        orgName: n.orgName ? String(n.orgName) : undefined,
        relatedId: n.relatedId ? String(n.relatedId) : undefined,
        actorName: n.actorName ? String(n.actorName) : undefined,
        read: Boolean(n.read),
        readAt: n.readAt ? String(n.readAt) : null,
        readByUid: n.readByUid ? String(n.readByUid) : null,
        createdAt: toIsoString(n.createdAt, new Date().toISOString()),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const auditLogs: PlatformAuditLog[] = audSnap.docs
    .map((d) => {
      const a = d.data();
      return {
        id: d.id,
        actorUid: String(a.actorUid || ''),
        actorName: String(a.actorName || ''),
        actorRole: String(a.actorRole || ''),
        organizationId: a.organizationId ? String(a.organizationId) : undefined,
        orgName: a.orgName ? String(a.orgName) : undefined,
        actionType: String(a.actionType || ''),
        entityType: String(a.entityType || ''),
        entityId: String(a.entityId || ''),
        entityLabel: String(a.entityLabel || ''),
        details: String(a.details || ''),
        previousValue: a.previousValue ? String(a.previousValue) : undefined,
        newValue: a.newValue ? String(a.newValue) : undefined,
        justification: a.justification ? String(a.justification) : undefined,
        createdAt: toIsoString(a.createdAt, new Date().toISOString()),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const membersByOrg: Record<string, UserAccount[]> = {};
  await Promise.all(
    organizations.map(async (org) => {
      void ensureOrgDirectoryEntryForOrg(org, undefined, true);
      try {
        const mSnap = await getDocs(query(collection(db, `organizations/${org.id}/members`), limit(150)));
        membersByOrg[org.id] = mSnap.docs.map((m) => mapMember(m.id, m.data() as Record<string, unknown>));
      } catch {
        membersByOrg[org.id] = [];
      }
    }),
  );

  return {
    organizations,
    orgRequests,
    accessRequests,
    settings,
    notifications,
    auditLogs,
    membersByOrg,
  };
}

export async function approvePendingOrgAndDesignateFirstUserInFirestore(params: {
  orgRequest: OrgApprovalRequest;
  designatedRole: UserRole;
  justification?: string;
  actor: { uid: string; name: string };
}): Promise<void> {
  const { orgRequest: req, designatedRole, actor } = params;
  const nowIso = new Date().toISOString();
  const orgId = req.organizationId;

  try {
    await updateDoc(doc(db, 'organizations', orgId), {
      status: 'ACTIVE',
      approvedByUid: actor.uid,
      approvedByName: actor.name,
      approvedAt: nowIso,
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'orgDirectory', orgCodeDirKey(req.env, req.orgCode)), {
      status: 'ACTIVE',
      statusReason: '',
    });

    const cleanTaxDigits = normalizeTaxIdDigits(req.taxId || '');
    if (cleanTaxDigits.length >= 4) {
      try {
        await updateDoc(doc(db, 'taxIdDirectory', taxIdDirKey(req.env, req.taxId || '')), {
          status: 'ACTIVE',
        });
      } catch {
        // ignore if taxIdDirectory doc doesn't exist
      }
    }

    await updateDoc(doc(db, 'orgRequests', req.id), {
      status: 'APPROVED',
      designatedAdminUid: req.requesterUid,
      designatedAdminRole: designatedRole,
      reviewedByUid: actor.uid,
      reviewedByName: actor.name,
      reviewedAt: nowIso,
      decisionJustification: (params.justification || '').trim() || null,
      updatedAt: serverTimestamp(),
    });

    // Atualiza eventual accessRequest vinculado (NEW_ORG_FIRST_ACCESS)
    const linkedReqs = await getDocs(
      query(collection(db, 'accessRequests'), where('organizationId', '==', orgId), limit(50)),
    );
    for (const d of linkedReqs.docs) {
      const data = d.data();
      if (data.requesterUid === req.requesterUid && data.status === 'PENDING') {
        await updateDoc(d.ref, {
          status: 'APPROVED',
          assignedRole: designatedRole,
          canExport: true,
          unitIds: [],
          projectIds: [],
          reviewedByUid: actor.uid,
          reviewedByName: actor.name,
          reviewedAt: nowIso,
          decisionJustification: (params.justification || '').trim() || null,
          updatedAt: serverTimestamp(),
        });
      }
    }

    // Cria vínculo de membro somente após aprovação explícita
    await setDoc(doc(db, `organizations/${orgId}/members`, req.requesterUid), {
      id: req.requesterUid,
      organizationId: orgId,
      uid: req.requesterUid,
      name: req.requesterName,
      email: req.requesterEmail,
      role: designatedRole,
      active: true,
      status: 'ACTIVE',
      canExport: true,
      unitIds: [],
      projectIds: [],
      lastAccess: null,
      approvedByUid: actor.uid,
      approvedByName: actor.name,
      approvedAt: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, `organizations/${orgId}/directory`, req.requesterUid), {
      id: req.requesterUid,
      organizationId: orgId,
      uid: req.requesterUid,
      name: req.requesterName,
      role: designatedRole,
      active: true,
      status: 'ACTIVE',
      unitIds: [],
      projectIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, `userMemberships/${req.requesterUid}/orgs`, orgId), {
      organizationId: orgId,
      orgCode: req.orgCode,
      orgName: req.orgName,
      env: req.env,
      role: designatedRole,
      active: true,
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const defaultRates: Record<string, number> = { BRL: 1, USD: 5.7, EUR: 6.1, GBP: 7.2 };
    for (const curr of CURRENCIES) {
      await setDoc(doc(db, `organizations/${orgId}/exchangeRates`, curr), {
        id: `rate-${curr.toLowerCase()}`,
        organizationId: orgId,
        currency: curr,
        rateToBase: curr === req.baseCurrency ? 1 : defaultRates[curr] ?? 1,
        updatedBy: curr === req.baseCurrency ? 'Moeda Base' : 'Aprovação Plataforma',
        updatedAt: serverTimestamp(),
      });
    }

    const notifId = makeId('nf');
    await setDoc(doc(db, `organizations/${orgId}/notifications`, notifId), {
      id: notifId,
      organizationId: orgId,
      targetUid: req.requesterUid,
      targetRole: designatedRole,
      type: 'ORG_APPROVED',
      title: `Organização ${req.orgName} aprovada`,
      message: `A organização ${req.orgName} foi ativada na plataforma. Seu perfil inicial designado é ${designatedRole}.`,
      relatedId: req.id,
      actorName: actor.name,
      read: false,
      readAt: null,
      createdAt: serverTimestamp(),
    });

    const pAudId = makeId('paud');
    await setDoc(doc(db, 'platformAuditLogs', pAudId), {
      id: pAudId,
      actorUid: actor.uid,
      actorName: actor.name,
      actorRole: 'PLATFORM_ADMIN',
      organizationId: orgId,
      orgName: req.orgName,
      actionType: 'ORG_APPROVED',
      entityType: 'Organization',
      entityId: orgId,
      entityLabel: `${req.orgCode} · ${req.orgName}`,
      previousValue: 'PENDING',
      newValue: `ACTIVE (${req.requesterEmail} -> ${designatedRole})`,
      justification: (params.justification || '').trim(),
      details: `Organização ${req.orgName} aprovada com usuário inicial ${req.requesterEmail} designado como ${designatedRole}.`,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `organizations/${orgId}`);
  }
}

export async function rejectPendingOrgInFirestore(params: {
  orgRequest: OrgApprovalRequest;
  justification: string;
  actor: { uid: string; name: string };
}): Promise<void> {
  const { orgRequest: req, justification, actor } = params;
  const nowIso = new Date().toISOString();
  const reason = justification.trim() || 'Solicitação recusada pela administração da plataforma.';

  try {
    await updateDoc(doc(db, 'organizations', req.organizationId), {
      status: 'REJECTED',
      rejectedAt: nowIso,
      rejectionReason: reason,
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'orgDirectory', orgCodeDirKey(req.env, req.orgCode)), {
      status: 'REJECTED',
      statusReason: reason,
    });

    const cleanTaxDigits = normalizeTaxIdDigits(req.taxId || '');
    if (cleanTaxDigits.length >= 4) {
      try {
        await updateDoc(doc(db, 'taxIdDirectory', taxIdDirKey(req.env, req.taxId || '')), {
          status: 'REJECTED',
        });
      } catch {
        // ignore
      }
    }

    await updateDoc(doc(db, 'orgRequests', req.id), {
      status: 'REJECTED',
      reviewedByUid: actor.uid,
      reviewedByName: actor.name,
      reviewedAt: nowIso,
      decisionJustification: reason,
      updatedAt: serverTimestamp(),
    });

    const linkedReqs = await getDocs(
      query(collection(db, 'accessRequests'), where('organizationId', '==', req.organizationId), limit(50)),
    );
    for (const d of linkedReqs.docs) {
      if (d.data().status === 'PENDING') {
        await updateDoc(d.ref, {
          status: 'REJECTED',
          reviewedByUid: actor.uid,
          reviewedByName: actor.name,
          reviewedAt: nowIso,
          decisionJustification: reason,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const pAudId = makeId('paud');
    await setDoc(doc(db, 'platformAuditLogs', pAudId), {
      id: pAudId,
      actorUid: actor.uid,
      actorName: actor.name,
      actorRole: 'PLATFORM_ADMIN',
      organizationId: req.organizationId,
      orgName: req.orgName,
      actionType: 'ORG_REJECTED',
      entityType: 'Organization',
      entityId: req.organizationId,
      entityLabel: `${req.orgCode} · ${req.orgName}`,
      previousValue: 'PENDING',
      newValue: 'REJECTED',
      justification: reason,
      details: `Solicitação da organização ${req.orgName} rejeitada. Motivo: ${reason}`,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orgRequests/${req.id}`);
  }
}

export async function setOrganizationStatusInFirestore(params: {
  org: Organization;
  nextStatus: 'ACTIVE' | 'SUSPENDED';
  reason?: string;
  actor: { uid: string; name: string };
}): Promise<void> {
  const { org, nextStatus, reason, actor } = params;
  const nowIso = new Date().toISOString();
  const env: AppEnvironment = org.env === 'TEST' ? 'TEST' : 'OFFICIAL';

  try {
    await updateDoc(doc(db, 'organizations', org.id), {
      status: nextStatus,
      suspendedAt: nextStatus === 'SUSPENDED' ? nowIso : null,
      suspendedByUid: nextStatus === 'SUSPENDED' ? actor.uid : null,
      suspensionReason: nextStatus === 'SUSPENDED' ? (reason || 'Organização suspensa pela plataforma.').trim() : null,
      updatedAt: serverTimestamp(),
    });

    try {
      await updateDoc(doc(db, 'orgDirectory', orgCodeDirKey(env, org.code)), {
        status: nextStatus,
        statusReason: nextStatus === 'SUSPENDED' ? (reason || 'Organização suspensa pela plataforma.').trim() : '',
      });
    } catch {
      // ignore if sandbox org has no directory entry
    }

    if (org.taxId && normalizeTaxIdDigits(org.taxId).length >= 4) {
      try {
        await updateDoc(doc(db, 'taxIdDirectory', taxIdDirKey(env, org.taxId)), {
          status: nextStatus,
        });
      } catch {
        // ignore
      }
    }

    const pAudId = makeId('paud');
    await setDoc(doc(db, 'platformAuditLogs', pAudId), {
      id: pAudId,
      actorUid: actor.uid,
      actorName: actor.name,
      actorRole: 'PLATFORM_ADMIN',
      organizationId: org.id,
      orgName: org.name,
      actionType: nextStatus === 'SUSPENDED' ? 'ORG_SUSPENDED' : 'ORG_REACTIVATED',
      entityType: 'Organization',
      entityId: org.id,
      entityLabel: `${org.code} · ${org.name}`,
      previousValue: org.status || 'ACTIVE',
      newValue: nextStatus,
      justification: (reason || '').trim(),
      details: `Status da organização ${org.name} alterado para ${nextStatus}.${reason ? ` Motivo: ${reason}` : ''}`,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${org.id}`);
  }
}

export async function updatePlatformSettingsInFirestore(
  settings: Omit<PlatformSettings, 'id' | 'updatedAt'>,
  actor: { uid: string; name: string },
): Promise<void> {
  try {
    await setDoc(doc(db, 'platformSettings', 'global'), {
      id: 'global',
      defaultTimezone: settings.defaultTimezone || DEFAULT_TIMEZONE,
      allowPublicOrgRegistration: settings.allowPublicOrgRegistration,
      allowPublicAccessRequests: settings.allowPublicAccessRequests,
      platformName: (settings.platformName || 'ActivePMO').trim(),
      supportEmail: (settings.supportEmail || '').trim(),
      updatedByUid: actor.uid,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });

    const pAudId = makeId('paud');
    await setDoc(doc(db, 'platformAuditLogs', pAudId), {
      id: pAudId,
      actorUid: actor.uid,
      actorName: actor.name,
      actorRole: 'PLATFORM_ADMIN',
      actionType: 'PLATFORM_SETTINGS_UPDATED',
      entityType: 'PlatformSettings',
      entityId: 'global',
      entityLabel: 'Configurações Globais da Plataforma',
      details: `Parâmetros globais atualizados (fuso=${settings.defaultTimezone}, novoOrg=${settings.allowPublicOrgRegistration}, solAcesso=${settings.allowPublicAccessRequests}).`,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'platformSettings/global');
  }
}

export { formatReadableFirebaseError };
