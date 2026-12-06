import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppEnvironment } from '../src/types/ppm.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const dbInstances: Partial<Record<AppEnvironment, DatabaseSync>> = {};

function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      taxId TEXT NOT NULL DEFAULT '',
      segment TEXT NOT NULL DEFAULT '',
      baseCurrency TEXT NOT NULL DEFAULT 'BRL',
      currentPeriod TEXT NOT NULL,
      onboardingCompleted INTEGER NOT NULL DEFAULT 0,
      clientCompanyName TEXT NOT NULL DEFAULT '',
      clientLogoDataUrl TEXT NOT NULL DEFAULT '',
      clientLogoUpdatedAt TEXT,
      managingCompanyName TEXT NOT NULL DEFAULT '',
      managingLogoDataUrl TEXT NOT NULL DEFAULT '',
      managingLogoUpdatedAt TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS units (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      responsibleName TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Ativa',
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      UNIQUE(organizationId, code)
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      passwordHash TEXT NOT NULL,
      role TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      canExport INTEGER NOT NULL DEFAULT 1,
      unitIdsJson TEXT NOT NULL DEFAULT '[]',
      projectIdsJson TEXT NOT NULL DEFAULT '[]',
      lastAccess TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      UNIQUE(organizationId, email)
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      userId TEXT NOT NULL,
      tokenHash TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      usedAt TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exchange_rates (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      currency TEXT NOT NULL,
      rateToBase REAL NOT NULL,
      updatedAt TEXT NOT NULL,
      updatedBy TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      UNIQUE(organizationId, currency)
    );

    CREATE TABLE IF NOT EXISTS programs (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      unitId TEXT NOT NULL,
      sponsor TEXT NOT NULL DEFAULT '',
      managerName TEXT NOT NULL DEFAULT '',
      startDate TEXT NOT NULL DEFAULT '',
      expectedEndDate TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Em andamento',
      approvedBudget REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'BRL',
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (unitId) REFERENCES units(id),
      UNIQUE(organizationId, code)
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      unitId TEXT NOT NULL,
      programId TEXT,
      description TEXT NOT NULL DEFAULT '',
      managerId TEXT,
      managerName TEXT NOT NULL DEFAULT '',
      sponsor TEXT NOT NULL DEFAULT '',
      startDate TEXT NOT NULL DEFAULT '',
      expectedEndDate TEXT NOT NULL DEFAULT '',
      approvedBudget REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'BRL',
      priority TEXT NOT NULL DEFAULT 'Média',
      status TEXT NOT NULL DEFAULT 'Não iniciado',
      physicalProgress REAL NOT NULL DEFAULT 0,
      financialProgress REAL NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      deletedAt TEXT,
      deletedById TEXT,
      deletedByName TEXT,
      updatedAt TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (unitId) REFERENCES units(id),
      FOREIGN KEY (programId) REFERENCES programs(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS project_deliverables (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      projectId TEXT NOT NULL,
      title TEXT NOT NULL,
      dueDate TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pendente',
      ownerName TEXT NOT NULL DEFAULT '',
      completionPct REAL NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_risks (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      projectId TEXT NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Execução',
      probability TEXT NOT NULL DEFAULT 'Média',
      impact TEXT NOT NULL DEFAULT 'Médio',
      mitigationPlan TEXT NOT NULL DEFAULT '',
      ownerName TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Ativo',
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS weekly_updates (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      projectId TEXT NOT NULL,
      referencePeriod TEXT NOT NULL,
      referenceDate TEXT NOT NULL,
      status TEXT NOT NULL,
      physicalProgress REAL NOT NULL DEFAULT 0,
      financialProgress REAL NOT NULL DEFAULT 0,
      activitiesDone TEXT NOT NULL DEFAULT '',
      nextActivities TEXT NOT NULL DEFAULT '',
      relevantFacts TEXT NOT NULL DEFAULT '',
      difficulties TEXT NOT NULL DEFAULT '',
      criticalPointsSummary TEXT NOT NULL DEFAULT '',
      risksSummary TEXT NOT NULL DEFAULT '',
      neededActions TEXT NOT NULL DEFAULT '',
      decisionNeeds TEXT NOT NULL DEFAULT '',
      updatedById TEXT NOT NULL,
      updatedByName TEXT NOT NULL,
      pmoComment TEXT NOT NULL DEFAULT '',
      correctionRequested INTEGER NOT NULL DEFAULT 0,
      correctionNote TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS executive_summaries (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      referencePeriod TEXT NOT NULL,
      mainEvents TEXT NOT NULL DEFAULT '',
      keyAdvances TEXT NOT NULL DEFAULT '',
      deviations TEXT NOT NULL DEFAULT '',
      criticalProjectsNote TEXT NOT NULL DEFAULT '',
      managementPriorities TEXT NOT NULL DEFAULT '',
      boardInterventions TEXT NOT NULL DEFAULT '',
      updatedByName TEXT NOT NULL DEFAULT '',
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      UNIQUE(organizationId, referencePeriod)
    );

    CREATE TABLE IF NOT EXISTS critical_points (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      projectId TEXT NOT NULL,
      unitId TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      impact TEXT NOT NULL DEFAULT '',
      responsibleName TEXT NOT NULL DEFAULT '',
      identifiedDate TEXT NOT NULL,
      resolutionDeadline TEXT NOT NULL DEFAULT '',
      containmentAction TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Aberto',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS action_plans (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      code TEXT NOT NULL,
      description TEXT NOT NULL,
      projectId TEXT NOT NULL,
      unitId TEXT NOT NULL,
      responsibleId TEXT,
      responsibleName TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'Média',
      openDate TEXT NOT NULL,
      dueDate TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Não iniciada',
      completionPct REAL NOT NULL DEFAULT 0,
      comments TEXT NOT NULL DEFAULT '',
      evidence TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE,
      UNIQUE(organizationId, code)
    );

    CREATE TABLE IF NOT EXISTS action_reprogrammings (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      actionId TEXT NOT NULL,
      previousDueDate TEXT NOT NULL,
      newDueDate TEXT NOT NULL,
      justification TEXT NOT NULL,
      changedByName TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (actionId) REFERENCES action_plans(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS board_decisions (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      projectId TEXT NOT NULL,
      description TEXT NOT NULL,
      justification TEXT NOT NULL DEFAULT '',
      nonDecisionImpact TEXT NOT NULL DEFAULT '',
      requesterName TEXT NOT NULL DEFAULT '',
      requestDate TEXT NOT NULL,
      deliberationDeadline TEXT NOT NULL DEFAULT '',
      deciderName TEXT NOT NULL DEFAULT '',
      decisionTaken TEXT NOT NULL DEFAULT '',
      decisionDate TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pendente',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_financials (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      projectId TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'BRL',
      budget REAL NOT NULL DEFAULT 0,
      ytdBooked REAL NOT NULL DEFAULT 0,
      committed REAL NOT NULL DEFAULT 0,
      remainingToCommit REAL NOT NULL DEFAULT 0,
      manualRemainingOverride INTEGER NOT NULL DEFAULT 0,
      forecast REAL NOT NULL DEFAULT 0,
      expectedDeviation REAL NOT NULL DEFAULT 0,
      updatedByName TEXT NOT NULL DEFAULT '',
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE,
      UNIQUE(organizationId, projectId)
    );

    CREATE TABLE IF NOT EXISTS financial_history (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      projectId TEXT NOT NULL,
      currency TEXT NOT NULL,
      budget REAL NOT NULL,
      ytdBooked REAL NOT NULL,
      committed REAL NOT NULL,
      remainingToCommit REAL NOT NULL,
      forecast REAL NOT NULL,
      expectedDeviation REAL NOT NULL,
      source TEXT NOT NULL,
      changedByName TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (projectId) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      userId TEXT NOT NULL,
      userName TEXT NOT NULL,
      userRole TEXT NOT NULL,
      actionType TEXT NOT NULL,
      entityType TEXT NOT NULL,
      entityId TEXT NOT NULL,
      entityLabel TEXT NOT NULL,
      details TEXT NOT NULL,
      previousValue TEXT NOT NULL DEFAULT '',
      newValue TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS generated_reports (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      documentCode TEXT NOT NULL,
      reportType TEXT NOT NULL,
      reportTitle TEXT NOT NULL,
      referencePeriod TEXT NOT NULL,
      unitId TEXT NOT NULL DEFAULT 'ALL',
      unitLabel TEXT NOT NULL DEFAULT 'ALL',
      clientCompanyName TEXT NOT NULL DEFAULT '',
      clientLogoDataUrl TEXT NOT NULL DEFAULT '',
      managingCompanyName TEXT NOT NULL DEFAULT '',
      managingLogoDataUrl TEXT NOT NULL DEFAULT '',
      payloadJson TEXT NOT NULL,
      generatedById TEXT NOT NULL,
      generatedByName TEXT NOT NULL,
      generatedAt TEXT NOT NULL,
      FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_units_org ON units(organizationId);
    CREATE INDEX IF NOT EXISTS idx_users_org ON users(organizationId);
    CREATE INDEX IF NOT EXISTS idx_programs_org ON programs(organizationId);
    CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(organizationId);
    CREATE INDEX IF NOT EXISTS idx_updates_org_proj ON weekly_updates(organizationId, projectId);
    CREATE INDEX IF NOT EXISTS idx_critical_org ON critical_points(organizationId);
    CREATE INDEX IF NOT EXISTS idx_actions_org ON action_plans(organizationId);
    CREATE INDEX IF NOT EXISTS idx_decisions_org ON board_decisions(organizationId);
    CREATE INDEX IF NOT EXISTS idx_financials_org ON project_financials(organizationId);
    CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_logs(organizationId);
    CREATE INDEX IF NOT EXISTS idx_generated_reports_org ON generated_reports(organizationId, generatedAt DESC);
  `);

  migrateOrganizationsVisualIdentity(db);
  migrateProjectsSoftDelete(db);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_projects_deleted ON projects(organizationId, deletedAt);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_active_code
      ON projects(organizationId, UPPER(code))
      WHERE deletedAt IS NULL;
  `);
}

function migrateOrganizationsVisualIdentity(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(organizations)').all() as Array<{ name: string }>;
  const existing = new Set(columns.map((c) => c.name));
  const additions: Array<[string, string]> = [
    ['clientCompanyName', "TEXT NOT NULL DEFAULT ''"],
    ['clientLogoDataUrl', "TEXT NOT NULL DEFAULT ''"],
    ['clientLogoUpdatedAt', 'TEXT'],
    ['managingCompanyName', "TEXT NOT NULL DEFAULT ''"],
    ['managingLogoDataUrl', "TEXT NOT NULL DEFAULT ''"],
    ['managingLogoUpdatedAt', 'TEXT'],
  ];
  for (const [col, def] of additions) {
    if (!existing.has(col)) {
      db.exec(`ALTER TABLE organizations ADD COLUMN ${col} ${def};`);
    }
  }
}

function migrateProjectsSoftDelete(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
  const hasDeletedAt = columns.some((c) => c.name === 'deletedAt');
  const indexes = db.prepare('PRAGMA index_list(projects)').all() as Array<{
    name: string;
    unique: number;
    origin: string;
  }>;
  const hasLegacyUniqueAutoindex = indexes.some(
    (idx) => idx.origin === 'u' && idx.name.startsWith('sqlite_autoindex_projects'),
  );

  if (hasDeletedAt && !hasLegacyUniqueAutoindex) {
    return;
  }

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN;');
  try {
    db.exec(`
      CREATE TABLE projects_migrated (
        id TEXT PRIMARY KEY,
        organizationId TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        unitId TEXT NOT NULL,
        programId TEXT,
        description TEXT NOT NULL DEFAULT '',
        managerId TEXT,
        managerName TEXT NOT NULL DEFAULT '',
        sponsor TEXT NOT NULL DEFAULT '',
        startDate TEXT NOT NULL DEFAULT '',
        expectedEndDate TEXT NOT NULL DEFAULT '',
        approvedBudget REAL NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'BRL',
        priority TEXT NOT NULL DEFAULT 'Média',
        status TEXT NOT NULL DEFAULT 'Não iniciado',
        physicalProgress REAL NOT NULL DEFAULT 0,
        financialProgress REAL NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        deletedAt TEXT,
        deletedById TEXT,
        deletedByName TEXT,
        updatedAt TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        FOREIGN KEY (organizationId) REFERENCES organizations(id) ON DELETE CASCADE,
        FOREIGN KEY (unitId) REFERENCES units(id),
        FOREIGN KEY (programId) REFERENCES programs(id) ON DELETE SET NULL
      );

      INSERT INTO projects_migrated (
        id, organizationId, code, name, unitId, programId, description,
        managerId, managerName, sponsor, startDate, expectedEndDate,
        approvedBudget, currency, priority, status, physicalProgress, financialProgress,
        archived, deletedAt, deletedById, deletedByName, updatedAt, createdAt
      )
      SELECT
        id, organizationId, code, name, unitId, programId, description,
        managerId, managerName, sponsor, startDate, expectedEndDate,
        approvedBudget, currency, priority, status, physicalProgress, financialProgress,
        archived, NULL, NULL, NULL, updatedAt, createdAt
      FROM projects;

      DROP TABLE projects;
      ALTER TABLE projects_migrated RENAME TO projects;
      CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(organizationId);
    `);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export function getDb(env: AppEnvironment): DatabaseSync {
  const safeEnv: AppEnvironment = env === 'OFFICIAL' ? 'OFFICIAL' : 'TEST';
  if (!dbInstances[safeEnv]) {
    const fileName = safeEnv === 'OFFICIAL' ? 'ppm-official.sqlite' : 'ppm-test.sqlite';
    const dbPath = path.join(DATA_DIR, fileName);
    const db = new DatabaseSync(dbPath);
    initSchema(db);
    dbInstances[safeEnv] = db;
  }
  return dbInstances[safeEnv]!;
}

export function generateId(prefix = 'id'): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export interface SessionPayload {
  uid: string;
  orgId: string;
  env: AppEnvironment;
  exp: number;
}

export function createSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.uid || !parsed.orgId || (parsed.env !== 'TEST' && parsed.env !== 'OFFICIAL')) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function recordAudit(
  db: DatabaseSync,
  entry: {
    organizationId: string;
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
): void {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (
      id, organizationId, userId, userName, userRole,
      actionType, entityType, entityId, entityLabel,
      details, previousValue, newValue, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    generateId('aud'),
    entry.organizationId,
    entry.userId,
    entry.userName,
    entry.userRole,
    entry.actionType,
    entry.entityType,
    entry.entityId,
    entry.entityLabel,
    entry.details,
    entry.previousValue ?? '',
    entry.newValue ?? '',
    new Date().toISOString(),
  );
}
