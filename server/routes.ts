import crypto from 'node:crypto';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import {
  CRITICAL_CATEGORIES,
  calculateFinancialMetrics,
  resolveEffectiveActionStatus,
  type AppEnvironment,
  type PortfolioSnapshot,
  type UserRole,
} from '../src/types/ppm.ts';
import {
  createSessionToken,
  generateId,
  getDb,
  hashPassword,
  recordAudit,
  verifyPassword,
  verifySessionToken,
} from './db.ts';
import { syncOrgExchangeRates } from './fxService.ts';
import { validateAndSanitizeLogoDataUrl } from './logoUtils.ts';
import { ensureTestEnvironmentSeeded } from './seedTest.ts';

interface AuthContext {
  userId: string;
  organizationId: string;
  env: AppEnvironment;
  name: string;
  email: string;
  role: UserRole;
  canExport: boolean;
  unitIds: string[];
  projectIds: string[];
}

interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

const COOKIE_NAME = 'activepmo_session';
const LEGACY_COOKIE_NAME = 'stratappm_session';

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      result[key] = val;
    }
  }
  return result;
}

function getEnvFromRequest(req: Request): AppEnvironment {
  const raw =
    (req.headers['x-app-env'] as string | undefined) ||
    (req.query.env as string | undefined) ||
    'TEST';
  return raw === 'OFFICIAL' ? 'OFFICIAL' : 'TEST';
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 1000 * 60 * 60 * 24 * 7,
    path: '/',
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
  res.clearCookie(LEGACY_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[COOKIE_NAME] || cookies[LEGACY_COOKIE_NAME] || null;
}

function verifyCsrf(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (hasBearer) {
    next();
    return;
  }
  const xrw = req.headers['x-requested-with'];
  if (xrw === 'XMLHttpRequest') {
    next();
    return;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }
  res.status(403).json({ message: 'Requisição bloqueada pela verificação de segurança (CSRF).' });
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractToken(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ message: 'Sessão não autenticada ou expirada.' });
    return;
  }

  const db = getDb(payload.env);
  if (payload.env === 'TEST') ensureTestEnvironmentSeeded(db);

  const row = db
    .prepare(
      'SELECT id, organizationId, name, email, role, active, canExport, unitIdsJson, projectIdsJson FROM users WHERE id = ? AND organizationId = ?',
    )
    .get(payload.uid, payload.orgId) as
    | {
        id: string;
        organizationId: string;
        name: string;
        email: string;
        role: UserRole;
        active: number;
        canExport: number;
        unitIdsJson: string;
        projectIdsJson: string;
      }
    | undefined;

  if (!row || row.active !== 1) {
    clearSessionCookie(res);
    res.status(401).json({ message: 'Usuário inativo ou não encontrado.' });
    return;
  }

  req.auth = {
    userId: row.id,
    organizationId: row.organizationId,
    env: payload.env,
    name: row.name,
    email: row.email,
    role: row.role,
    canExport: row.canExport === 1,
    unitIds: safeJsonArray(row.unitIdsJson),
    projectIds: safeJsonArray(row.projectIdsJson),
  };
  next();
}

function safeJsonArray(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function canAccessProject(auth: AuthContext, project: { id: string; unitId: string; managerId: string | null }): boolean {
  if (auth.role === 'ADMINISTRATIVO') return true;
  if (auth.role === 'VISUALIZADOR') {
    if (auth.unitIds.length === 0 && auth.projectIds.length === 0) return true;
    return auth.unitIds.includes(project.unitId) || auth.projectIds.includes(project.id);
  }
  // USUÁRIO
  if (project.managerId === auth.userId) return true;
  if (auth.projectIds.includes(project.id)) return true;
  if (auth.unitIds.includes(project.unitId)) return true;
  return false;
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'ADMINISTRATIVO') {
    res.status(403).json({ message: 'Acesso restrito ao perfil ADMINISTRATIVO.' });
    return;
  }
  next();
}

function requireEditor(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role === 'VISUALIZADOR') {
    res.status(403).json({ message: 'Perfil VISUALIZADOR possui acesso somente leitura.' });
    return;
  }
  next();
}

function mapUserRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    organizationId: String(row.organizationId),
    name: String(row.name),
    email: String(row.email),
    role: String(row.role) as UserRole,
    active: Number(row.active) === 1,
    canExport: Number(row.canExport) === 1,
    unitIds: safeJsonArray(String(row.unitIdsJson ?? '[]')),
    projectIds: safeJsonArray(String(row.projectIdsJson ?? '[]')),
    lastAccess: row.lastAccess ? String(row.lastAccess) : null,
    createdAt: String(row.createdAt),
  };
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
    '-',
    '—',
    '.',
    'n/a',
    'na',
    'none',
    'none.',
    'nothing',
    'no',
    'no.',
    'nenhum',
    'nenhum.',
    'nenhuma',
    'nenhuma.',
    'nada',
    'nada.',
    'sem',
    'sem pendencias',
    'sem pendências',
    'sem pendencias.',
    'sem pendências.',
    'sem desvios',
    'sem desvios.',
    'sem acoes',
    'sem ações',
    'nenhum ponto critico',
    'nenhum ponto crítico',
    'nenhum ponto critico aberto',
    'nenhum ponto crítico aberto',
    'nenhum ponto critico aberto.',
    'nenhum ponto crítico aberto.',
    'nenhuma decisao pendente',
    'nenhuma decisão pendente',
    'nenhuma decisao pendente.',
    'nenhuma decisão pendente.',
    'encerrados',
    'encerrados.',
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
        /^(nenhum|nenhuma|sem\s+(ponto|aç|ac|decis|pend)|no\s+(pending|critical|action)|none\b)/i.test(normalized)
      ) {
        return false;
      }
      return true;
    });
}

export function createApiRouter(): Router {
  const router = express.Router();
  router.use(verifyCsrf);

  // Healthcheck público para diagnóstico de conexão e banco SQLite
  router.get('/health', (req: Request, res: Response) => {
    const env = getEnvFromRequest(req);
    try {
      const db = getDb(env);
      const row = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      if (!row || row.ok !== 1) {
        res.status(503).json({
          ok: false,
          service: 'activepmo-api',
          database: 'unavailable',
          env,
          message: 'Banco de dados SQLite não respondeu corretamente.',
        });
        return;
      }
      res.json({
        ok: true,
        service: 'activepmo-api',
        database: 'connected',
        env,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[ActivePMO Healthcheck Error]', err);
      res.status(503).json({
        ok: false,
        service: 'activepmo-api',
        database: 'error',
        env,
        message: err instanceof Error ? err.message : 'Falha ao conectar ao banco de dados.',
      });
    }
  });

  // Ambiente info / status inicial (sem vazar dados privados)
  router.get('/env-status', (req: Request, res: Response) => {
    const env = getEnvFromRequest(req);
    const db = getDb(env);
    if (env === 'TEST') {
      ensureTestEnvironmentSeeded(db);
    }
    const orgCountRow = db.prepare('SELECT COUNT(*) as total FROM organizations').get() as { total: number };
    const demoOrgs =
      env === 'TEST'
        ? (db.prepare('SELECT id, code, name FROM organizations ORDER BY createdAt ASC').all() as Array<{
            id: string;
            code: string;
            name: string;
          }>)
        : [];
    res.json({
      env,
      hasOrganizations: orgCountRow.total > 0,
      demoOrgs,
    });
  });

  // Sessão atual
  router.get('/auth/session', (req: Request, res: Response) => {
    const token = extractToken(req);
    const payload = verifySessionToken(token);
    if (!payload) {
      res.json({ authenticated: false, user: null, organization: null, env: getEnvFromRequest(req) });
      return;
    }
    const db = getDb(payload.env);
    if (payload.env === 'TEST') ensureTestEnvironmentSeeded(db);

    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ? AND organizationId = ? AND active = 1')
      .get(payload.uid, payload.orgId) as Record<string, unknown> | undefined;
    const orgRow = db
      .prepare('SELECT * FROM organizations WHERE id = ?')
      .get(payload.orgId) as Record<string, unknown> | undefined;

    if (!userRow || !orgRow) {
      clearSessionCookie(res);
      res.json({ authenticated: false, user: null, organization: null, env: payload.env });
      return;
    }

    res.json({
      authenticated: true,
      env: payload.env,
      user: mapUserRow(userRow),
      organization: {
        ...orgRow,
        onboardingCompleted: Number(orgRow.onboardingCompleted) === 1,
      },
    });
  });

  // Cadastro de nova organização + primeiro ADMINISTRATIVO (TEST ou OFFICIAL)
  router.post('/auth/register-org', (req: Request, res: Response) => {
    const env = getEnvFromRequest(req);
    const db = getDb(env);
    if (env === 'TEST') ensureTestEnvironmentSeeded(db);

    const { orgCode, orgName, taxId, segment, baseCurrency, adminName, adminEmail, password } = req.body ?? {};
    const cleanOrgCode = String(orgCode ?? '').trim().toUpperCase();
    const cleanOrgName = String(orgName ?? '').trim();
    const cleanAdminName = String(adminName ?? '').trim();
    const cleanEmail = String(adminEmail ?? '').trim().toLowerCase();
    const rawPassword = String(password ?? '');

    if (!cleanOrgCode || !cleanOrgName || !cleanAdminName || !cleanEmail || rawPassword.length < 6) {
      res.status(400).json({
        message: 'Preencha código da empresa, nome da empresa, nome do administrador, e-mail e senha (mínimo 6 caracteres).',
      });
      return;
    }

    const existingOrg = db.prepare('SELECT id FROM organizations WHERE UPPER(code) = ?').get(cleanOrgCode);
    if (existingOrg) {
      res.status(409).json({
        code: 'DUPLICATE_ORG_CODE',
        message: 'Já existe uma organização com este código neste ambiente.',
      });
      return;
    }

    const now = new Date();
    const isoNow = now.toISOString();
    const orgId = generateId('org');
    const userId = generateId('usr');
    const period = `${now.getFullYear()}-W${String(Math.min(52, Math.max(1, Math.ceil((now.getTime() - new Date(now.getFullYear(), 0, 1).getTime()) / (7 * 86400000))))).padStart(2, '0')}`;
    const currency = String(baseCurrency || 'BRL').toUpperCase();

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO organizations (id, code, name, taxId, segment, baseCurrency, currentPeriod, onboardingCompleted, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(orgId, cleanOrgCode, cleanOrgName, String(taxId ?? '').trim(), String(segment ?? '').trim(), currency, period, isoNow);

      db.prepare(`
        INSERT INTO exchange_rates (id, organizationId, currency, rateToBase, updatedAt, updatedBy)
        VALUES (?, ?, ?, 1, ?, ?)
      `).run(generateId('rate'), orgId, currency, isoNow, cleanAdminName);

      db.prepare(`
        INSERT INTO users (id, organizationId, name, email, passwordHash, role, active, canExport, unitIdsJson, projectIdsJson, lastAccess, createdAt)
        VALUES (?, ?, ?, ?, ?, 'ADMINISTRATIVO', 1, 1, '[]', '[]', ?, ?)
      `).run(userId, orgId, cleanAdminName, cleanEmail, hashPassword(rawPassword), isoNow, isoNow);

      recordAudit(db, {
        organizationId: orgId,
        userId,
        userName: cleanAdminName,
        userRole: 'ADMINISTRATIVO',
        actionType: 'ORG_CREATED',
        entityType: 'Organization',
        entityId: orgId,
        entityLabel: cleanOrgName,
        details: `Organização ${cleanOrgName} (${cleanOrgCode}) criada no ambiente ${env}.`,
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Register org error:', err);
      res.status(500).json({ message: 'Erro ao criar organização.' });
      return;
    }

    const token = createSessionToken({ uid: userId, orgId, env });
    setSessionCookie(res, token);

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    const orgRow = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId) as Record<string, unknown>;

    res.status(201).json({
      token,
      env,
      user: mapUserRow(userRow),
      organization: { ...orgRow, onboardingCompleted: Number(orgRow.onboardingCompleted) === 1 },
    });
  });

  // Login padrão (e-mail + senha + código opcional da organização)
  router.post('/auth/login', (req: Request, res: Response) => {
    const env = getEnvFromRequest(req);
    const db = getDb(env);
    if (env === 'TEST') ensureTestEnvironmentSeeded(db);

    const { email, password, orgCode } = req.body ?? {};
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const rawPassword = String(password ?? '');
    const cleanOrgCode = String(orgCode ?? '').trim().toUpperCase();

    if (!cleanEmail || !rawPassword) {
      res.status(400).json({ message: 'Informe e-mail e senha.' });
      return;
    }

    let userRows: Array<Record<string, unknown>>;
    if (cleanOrgCode) {
      userRows = db
        .prepare(
          `SELECT u.* FROM users u
           JOIN organizations o ON o.id = u.organizationId
           WHERE LOWER(u.email) = ? AND UPPER(o.code) = ?`,
        )
        .all(cleanEmail, cleanOrgCode) as Array<Record<string, unknown>>;
    } else {
      userRows = db
        .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
        .all(cleanEmail) as Array<Record<string, unknown>>;
    }

    if (userRows.length > 1 && !cleanOrgCode) {
      res.status(400).json({
        message: 'Este e-mail existe em mais de uma empresa. Informe também o código da empresa.',
      });
      return;
    }

    const userRow = userRows[0];
    if (!userRow || !verifyPassword(rawPassword, String(userRow.passwordHash))) {
      res.status(401).json({ message: 'Credenciais inválidas.' });
      return;
    }

    if (Number(userRow.active) !== 1) {
      res.status(403).json({ message: 'Usuário inativo. Contate o administrador da sua organização.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const orgId = String(userRow.organizationId);
    const userId = String(userRow.id);

    db.prepare('UPDATE users SET lastAccess = ? WHERE id = ?').run(nowIso, userId);
    recordAudit(db, {
      organizationId: orgId,
      userId,
      userName: String(userRow.name),
      userRole: String(userRow.role),
      actionType: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: userId,
      entityLabel: String(userRow.email),
      details: `Acesso realizado no ambiente ${env}.`,
    });

    const orgRow = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId) as Record<string, unknown>;
    const token = createSessionToken({ uid: userId, orgId, env });
    setSessionCookie(res, token);

    const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    res.json({
      token,
      env,
      user: mapUserRow(updatedUser),
      organization: { ...orgRow, onboardingCompleted: Number(orgRow.onboardingCompleted) === 1 },
    });
  });

  // Acesso Sandbox exclusivo para ambiente TEST (bloqueado em OFFICIAL)
  router.post('/auth/demo-login', (req: Request, res: Response) => {
    const env = getEnvFromRequest(req);
    if (env !== 'TEST') {
      res.status(403).json({ message: 'Acesso demonstrativo disponível exclusivamente no ambiente TEST.' });
      return;
    }
    const db = getDb('TEST');
    ensureTestEnvironmentSeeded(db);

    const role = String(req.body?.role ?? 'ADMINISTRATIVO') as UserRole;
    const userRow = db
      .prepare('SELECT * FROM users WHERE organizationId = ? AND role = ? AND active = 1 LIMIT 1')
      .get('org-demo-test', role) as Record<string, unknown> | undefined;

    if (!userRow) {
      res.status(404).json({ message: 'Perfil demonstrativo não encontrado no ambiente TEST.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const userId = String(userRow.id);
    const orgId = String(userRow.organizationId);

    db.prepare('UPDATE users SET lastAccess = ? WHERE id = ?').run(nowIso, userId);
    recordAudit(db, {
      organizationId: orgId,
      userId,
      userName: String(userRow.name),
      userRole: String(userRow.role),
      actionType: 'SANDBOX_LOGIN',
      entityType: 'User',
      entityId: userId,
      entityLabel: String(userRow.email),
      details: `Sessão Sandbox iniciada com perfil ${role}.`,
    });

    const orgRow = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId) as Record<string, unknown>;
    const token = createSessionToken({ uid: userId, orgId, env: 'TEST' });
    setSessionCookie(res, token);

    const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    res.json({
      token,
      env: 'TEST',
      user: mapUserRow(updatedUser),
      organization: { ...orgRow, onboardingCompleted: Number(orgRow.onboardingCompleted) === 1 },
    });
  });

  router.post('/auth/logout', (req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // Solicitação e conclusão de recuperação de senha
  router.post('/auth/request-password-reset', (req: Request, res: Response) => {
    const env = getEnvFromRequest(req);
    const db = getDb(env);
    if (env === 'TEST') ensureTestEnvironmentSeeded(db);

    const cleanEmail = String(req.body?.email ?? '').trim().toLowerCase();
    const cleanOrgCode = String(req.body?.orgCode ?? '').trim().toUpperCase();
    if (!cleanEmail) {
      res.status(400).json({ message: 'Informe o e-mail para recuperação.' });
      return;
    }

    const userRow = cleanOrgCode
      ? (db
          .prepare(
            `SELECT u.* FROM users u JOIN organizations o ON o.id = u.organizationId
             WHERE LOWER(u.email) = ? AND UPPER(o.code) = ? LIMIT 1`,
          )
          .get(cleanEmail, cleanOrgCode) as Record<string, unknown> | undefined)
      : (db.prepare('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1').get(cleanEmail) as
          | Record<string, unknown>
          | undefined);

    if (!userRow) {
      // Resposta neutra para evitar enumeração, exceto orientação geral
      res.json({
        message: 'Se o e-mail estiver cadastrado, um código de redefinição foi gerado. Solicite ao Administrador caso não tenha acesso.',
      });
      return;
    }

    const rawCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const tokenHash = crypto.createHash('sha256').update(rawCode).digest('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 1000 * 60 * 30).toISOString();

    db.prepare(`
      INSERT INTO password_resets (id, organizationId, userId, tokenHash, expiresAt, createdAt)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(generateId('rst'), String(userRow.organizationId), String(userRow.id), tokenHash, expiresAt, now.toISOString());

    recordAudit(db, {
      organizationId: String(userRow.organizationId),
      userId: String(userRow.id),
      userName: String(userRow.name),
      userRole: String(userRow.role),
      actionType: 'PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: String(userRow.id),
      entityLabel: cleanEmail,
      details: 'Solicitação de redefinição de senha registrada.',
    });

    // No ambiente TEST exibimos o código para validação de fluxo; em OFFICIAL o administrador pode emitir/validar
    res.json({
      message:
        env === 'TEST'
          ? `Código de redefinição (Sandbox TEST): ${rawCode}`
          : 'Solicitação registrada. Utilize o código emitido pelo Administrador da sua organização.',
      sandboxResetCode: env === 'TEST' ? rawCode : undefined,
    });
  });

  router.post('/auth/reset-password', (req: Request, res: Response) => {
    const env = getEnvFromRequest(req);
    const db = getDb(env);
    const cleanEmail = String(req.body?.email ?? '').trim().toLowerCase();
    const code = String(req.body?.code ?? '').trim().toUpperCase();
    const newPassword = String(req.body?.newPassword ?? '');

    if (!cleanEmail || !code || newPassword.length < 6) {
      res.status(400).json({ message: 'Informe e-mail, código de verificação e nova senha (mínimo 6 caracteres).' });
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(code).digest('hex');
    const resetRow = db
      .prepare(
        `SELECT r.*, u.organizationId, u.name, u.role
         FROM password_resets r
         JOIN users u ON u.id = r.userId
         WHERE LOWER(u.email) = ? AND r.tokenHash = ? AND r.usedAt IS NULL
         ORDER BY r.createdAt DESC LIMIT 1`,
      )
      .get(cleanEmail, tokenHash) as Record<string, unknown> | undefined;

    if (!resetRow || new Date(String(resetRow.expiresAt)).getTime() < Date.now()) {
      res.status(400).json({ message: 'Código inválido ou expirado.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(hashPassword(newPassword), String(resetRow.userId));
    db.prepare('UPDATE password_resets SET usedAt = ? WHERE id = ?').run(nowIso, String(resetRow.id));

    recordAudit(db, {
      organizationId: String(resetRow.organizationId),
      userId: String(resetRow.userId),
      userName: String(resetRow.name),
      userRole: String(resetRow.role),
      actionType: 'PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: String(resetRow.userId),
      entityLabel: cleanEmail,
      details: 'Senha redefinida com sucesso.',
    });

    res.json({ message: 'Senha atualizada com sucesso. Você já pode acessar com a nova senha.' });
  });

  // Rotas autenticadas daqui em diante
  router.use(requireAuth);

  // Snapshot completo do portfólio isolado por organizationId + RBAC
  router.get('/portfolio', async (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const orgId = auth.organizationId;

    const orgRow = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId) as Record<string, unknown>;
    try {
      await syncOrgExchangeRates(db, orgId, String(orgRow.baseCurrency));
    } catch (err) {
      console.warn('Auto FX sync skipped:', err);
    }

    const allUnits = db
      .prepare('SELECT * FROM units WHERE organizationId = ? ORDER BY name ASC')
      .all(orgId) as Array<Record<string, unknown>>;
    const allUsers = (
      db.prepare('SELECT * FROM users WHERE organizationId = ? ORDER BY name ASC').all(orgId) as Array<
        Record<string, unknown>
      >
    ).map(mapUserRow);
    const exchangeRates = db
      .prepare('SELECT * FROM exchange_rates WHERE organizationId = ? ORDER BY currency ASC')
      .all(orgId) as Array<Record<string, unknown>>;
    const allPrograms = db
      .prepare('SELECT * FROM programs WHERE organizationId = ? ORDER BY name ASC')
      .all(orgId) as Array<Record<string, unknown>>;
    const allProjects = db
      .prepare('SELECT * FROM projects WHERE organizationId = ? AND deletedAt IS NULL ORDER BY code ASC')
      .all(orgId) as Array<Record<string, unknown>>;

    const trashedProjects =
      auth.role === 'ADMINISTRATIVO'
        ? (
            db
              .prepare('SELECT * FROM projects WHERE organizationId = ? AND deletedAt IS NOT NULL ORDER BY deletedAt DESC')
              .all(orgId) as Array<Record<string, unknown>>
          ).map((p) => ({
            ...p,
            archived: Number(p.archived) === 1,
          }))
        : [];

    const visibleProjects = allProjects
      .filter((p) =>
        canAccessProject(auth, {
          id: String(p.id),
          unitId: String(p.unitId),
          managerId: p.managerId ? String(p.managerId) : null,
        }),
      )
      .map((p) => ({
        ...p,
        archived: Number(p.archived) === 1,
      }));

    const visibleProjectIds = new Set(visibleProjects.map((p) => String((p as Record<string, unknown>).id)));

    const filterByProject = <T extends Record<string, unknown>>(rows: T[]): T[] =>
      rows.filter((r) => visibleProjectIds.has(String(r.projectId)));

    const deliverables = filterByProject(
      db.prepare('SELECT * FROM project_deliverables WHERE organizationId = ? ORDER BY dueDate ASC').all(orgId) as Array<
        Record<string, unknown>
      >,
    );
    const risks = filterByProject(
      db.prepare('SELECT * FROM project_risks WHERE organizationId = ? ORDER BY createdAt DESC').all(orgId) as Array<
        Record<string, unknown>
      >,
    );
    const weeklyUpdates = filterByProject(
      db.prepare('SELECT * FROM weekly_updates WHERE organizationId = ? ORDER BY createdAt DESC').all(orgId) as Array<
        Record<string, unknown>
      >,
    ).map((u) => ({
      ...u,
      correctionRequested: Number(u.correctionRequested) === 1,
    }));

    const executiveSummaries = db
      .prepare('SELECT * FROM executive_summaries WHERE organizationId = ? ORDER BY updatedAt DESC')
      .all(orgId) as Array<Record<string, unknown>>;

    const criticalPoints = filterByProject(
      db.prepare('SELECT * FROM critical_points WHERE organizationId = ? ORDER BY updatedAt DESC').all(orgId) as Array<
        Record<string, unknown>
      >,
    );

    const todayIso = new Date().toISOString().slice(0, 10);
    const actions = filterByProject(
      db.prepare('SELECT * FROM action_plans WHERE organizationId = ? ORDER BY dueDate ASC').all(orgId) as Array<
        Record<string, unknown>
      >,
    ).map((a) => ({
      ...a,
      status: resolveEffectiveActionStatus(
        { dueDate: String(a.dueDate), status: String(a.status) as PortfolioSnapshot['actions'][number]['status'] },
        todayIso,
      ),
    }));

    const actionIds = new Set(actions.map((a) => String((a as Record<string, unknown>).id)));
    const actionReprogrammings = (
      db
        .prepare('SELECT * FROM action_reprogrammings WHERE organizationId = ? ORDER BY createdAt DESC')
        .all(orgId) as Array<Record<string, unknown>>
    ).filter((r) => actionIds.has(String(r.actionId)));

    const decisions = filterByProject(
      db.prepare('SELECT * FROM board_decisions WHERE organizationId = ? ORDER BY requestDate DESC').all(orgId) as Array<
        Record<string, unknown>
      >,
    );

    const financials = filterByProject(
      db.prepare('SELECT * FROM project_financials WHERE organizationId = ?').all(orgId) as Array<
        Record<string, unknown>
      >,
    ).map((f) => ({
      ...f,
      manualRemainingOverride: Number(f.manualRemainingOverride) === 1,
    }));

    const financialHistory = filterByProject(
      db.prepare('SELECT * FROM financial_history WHERE organizationId = ? ORDER BY createdAt DESC LIMIT 200').all(orgId) as Array<
        Record<string, unknown>
      >,
    );

    const auditLogs =
      auth.role === 'ADMINISTRATIVO'
        ? (db
            .prepare('SELECT * FROM audit_logs WHERE organizationId = ? ORDER BY createdAt DESC LIMIT 300')
            .all(orgId) as Array<Record<string, unknown>>)
        : (
            db
              .prepare('SELECT * FROM audit_logs WHERE organizationId = ? ORDER BY createdAt DESC LIMIT 300')
              .all(orgId) as Array<Record<string, unknown>>
          ).filter((l) => visibleProjectIds.has(String(l.entityId)) || l.userId === auth.userId);

    const rawGeneratedReports = db
      .prepare('SELECT * FROM generated_reports WHERE organizationId = ? ORDER BY generatedAt DESC LIMIT 100')
      .all(orgId) as Array<Record<string, unknown>>;

    const generatedReports =
      auth.role === 'ADMINISTRATIVO'
        ? rawGeneratedReports
        : rawGeneratedReports.filter((r) => {
            const rUnit = String(r.unitId || 'ALL');
            return r.generatedById === auth.userId || rUnit === 'ALL' || auth.unitIds.includes(rUnit);
          });

    const snapshot = {
      organization: {
        ...orgRow,
        onboardingCompleted: Number(orgRow.onboardingCompleted) === 1,
      },
      units: allUnits,
      users: auth.role === 'ADMINISTRATIVO' ? allUsers : allUsers.filter((u) => u.active),
      exchangeRates,
      programs: allPrograms,
      projects: visibleProjects,
      trashedProjects,
      deliverables,
      risks,
      weeklyUpdates,
      executiveSummaries,
      criticalPoints,
      actions,
      actionReprogrammings,
      decisions,
      financials,
      financialHistory,
      auditLogs,
      generatedReports,
    };

    res.json(snapshot);
  });

  // Organização (Dados da empresa & Assistente inicial)
  router.patch('/organization', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const { name, taxId, segment, baseCurrency, currentPeriod, onboardingCompleted } = req.body ?? {};

    const current = db.prepare('SELECT * FROM organizations WHERE id = ?').get(auth.organizationId) as Record<
      string,
      unknown
    >;

    const nextName = String(name ?? current.name).trim();
    const nextTaxId = String(taxId ?? current.taxId).trim();
    const nextSegment = String(segment ?? current.segment).trim();
    const nextCurrency = String(baseCurrency ?? current.baseCurrency).trim().toUpperCase();
    const nextPeriod = String(currentPeriod ?? current.currentPeriod).trim();
    const nextOnboarding =
      onboardingCompleted !== undefined ? (onboardingCompleted ? 1 : 0) : Number(current.onboardingCompleted);

    if (!nextName || !nextPeriod) {
      res.status(400).json({ message: 'Nome da empresa e período de referência são obrigatórios.' });
      return;
    }

    db.prepare(`
      UPDATE organizations
      SET name = ?, taxId = ?, segment = ?, baseCurrency = ?, currentPeriod = ?, onboardingCompleted = ?
      WHERE id = ?
    `).run(nextName, nextTaxId, nextSegment, nextCurrency, nextPeriod, nextOnboarding, auth.organizationId);

    // Garante taxa 1 para a moeda base
    db.prepare(`
      INSERT INTO exchange_rates (id, organizationId, currency, rateToBase, updatedAt, updatedBy)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(organizationId, currency) DO UPDATE SET rateToBase = 1, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy
    `).run(generateId('rate'), auth.organizationId, nextCurrency, new Date().toISOString(), auth.name);

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'ORG_UPDATED',
      entityType: 'Organization',
      entityId: auth.organizationId,
      entityLabel: nextName,
      details: 'Dados organizacionais atualizados.',
    });

    const updated = db.prepare('SELECT * FROM organizations WHERE id = ?').get(auth.organizationId) as Record<
      string,
      unknown
    >;
    res.json({ ...updated, onboardingCompleted: Number(updated.onboardingCompleted) === 1 });
  });

  // Identidade Visual (Logomarca do Cliente e da Empresa Gerenciadora — independentes)
  router.put('/organization/visual-identity', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const target = String(req.body?.target ?? '').trim();
    if (target !== 'client' && target !== 'managing') {
      res.status(400).json({ message: 'Alvo de identidade visual inválido (use client ou managing).' });
      return;
    }

    const current = db.prepare('SELECT * FROM organizations WHERE id = ?').get(auth.organizationId) as Record<
      string,
      unknown
    >;

    const companyName = String(req.body?.companyName ?? '').trim().slice(0, 160);
    const hasLogoField = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'logoDataUrl');
    const nowIso = new Date().toISOString();

    let nextLogoUrl =
      target === 'client' ? String(current.clientLogoDataUrl ?? '') : String(current.managingLogoDataUrl ?? '');
    let nextLogoUpdatedAt =
      target === 'client'
        ? (current.clientLogoUpdatedAt ? String(current.clientLogoUpdatedAt) : null)
        : (current.managingLogoUpdatedAt ? String(current.managingLogoUpdatedAt) : null);

    if (hasLogoField) {
      const check = validateAndSanitizeLogoDataUrl(req.body?.logoDataUrl);
      if (!check.ok) {
        res.status(400).json({ message: check.message });
        return;
      }
      nextLogoUrl = check.dataUrl;
      nextLogoUpdatedAt = check.dataUrl ? nowIso : null;
    }

    if (target === 'client') {
      db.prepare(`
        UPDATE organizations
        SET clientCompanyName = ?, clientLogoDataUrl = ?, clientLogoUpdatedAt = ?
        WHERE id = ?
      `).run(companyName, nextLogoUrl, nextLogoUpdatedAt, auth.organizationId);
    } else {
      db.prepare(`
        UPDATE organizations
        SET managingCompanyName = ?, managingLogoDataUrl = ?, managingLogoUpdatedAt = ?
        WHERE id = ?
      `).run(companyName, nextLogoUrl, nextLogoUpdatedAt, auth.organizationId);
    }

    const labelPt = target === 'client' ? 'Logomarca do Cliente' : 'Logomarca da Empresa Gerenciadora';
    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'VISUAL_IDENTITY_UPDATED',
      entityType: 'Organization',
      entityId: auth.organizationId,
      entityLabel: labelPt,
      details: `${labelPt} atualizada (${companyName || 'Sem nome empresarial'} · ${nextLogoUrl ? 'Logo configurada' : 'Sem imagem'}).`,
    });

    const updated = db.prepare('SELECT * FROM organizations WHERE id = ?').get(auth.organizationId) as Record<
      string,
      unknown
    >;
    res.json({ ...updated, onboardingCompleted: Number(updated.onboardingCompleted) === 1 });
  });

  // Histórico de Relatórios Gerados (preserva identidade visual da data de geração)
  router.post('/reports/history', (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    if (!auth.canExport && auth.role !== 'ADMINISTRATIVO') {
      res.status(403).json({ message: 'Permissão de exportação não habilitada para este usuário.' });
      return;
    }

    const db = getDb(auth.env);
    const orgRow = db.prepare('SELECT * FROM organizations WHERE id = ?').get(auth.organizationId) as Record<
      string,
      unknown
    >;

    const documentCode = String(req.body?.documentCode ?? '').trim().slice(0, 64);
    const reportType = String(req.body?.reportType ?? 'weekly-consolidated').trim().slice(0, 64);
    const reportTitle = String(req.body?.reportTitle ?? '').trim().slice(0, 180);
    const referencePeriod = String(req.body?.referencePeriod ?? orgRow.currentPeriod ?? '').trim().slice(0, 32);
    const unitId = String(req.body?.unitId ?? 'ALL').trim().slice(0, 80);
    const unitLabel = String(req.body?.unitLabel ?? 'ALL').trim().slice(0, 160);
    const payloadJson = typeof req.body?.payloadJson === 'string' ? req.body.payloadJson : '{}';
    const generatedAt = String(req.body?.generatedAt ?? new Date().toISOString());

    if (!documentCode || !reportTitle) {
      res.status(400).json({ message: 'Código e título do documento são obrigatórios.' });
      return;
    }
    if (payloadJson.length > 2_000_000) {
      res.status(400).json({ message: 'Snapshot do relatório excede o tamanho máximo permitido.' });
      return;
    }

    const id = generateId('rep');
    const clientCompanyName = String(orgRow.clientCompanyName || orgRow.name || '').trim();
    const clientLogoDataUrl = String(orgRow.clientLogoDataUrl || '');
    const managingCompanyName = String(orgRow.managingCompanyName || '').trim();
    const managingLogoDataUrl = String(orgRow.managingLogoDataUrl || '');

    db.prepare(`
      INSERT INTO generated_reports (
        id, organizationId, documentCode, reportType, reportTitle,
        referencePeriod, unitId, unitLabel,
        clientCompanyName, clientLogoDataUrl, managingCompanyName, managingLogoDataUrl,
        payloadJson, generatedById, generatedByName, generatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      auth.organizationId,
      documentCode,
      reportType,
      reportTitle,
      referencePeriod,
      unitId,
      unitLabel,
      clientCompanyName,
      clientLogoDataUrl,
      managingCompanyName,
      managingLogoDataUrl,
      payloadJson,
      auth.userId,
      auth.name,
      generatedAt,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'REPORT_EXPORTED',
      entityType: 'GeneratedReport',
      entityId: id,
      entityLabel: `${documentCode} · ${reportTitle}`,
      details: `Relatório PDF gerado (${reportType} · Período ${referencePeriod} · Unidade ${unitLabel}).`,
    });

    res.status(201).json(db.prepare('SELECT * FROM generated_reports WHERE id = ?').get(id));
  });

  // Câmbio
  router.put('/exchange-rates', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const currency = String(req.body?.currency ?? '').trim().toUpperCase();
    const rateToBase = Number(req.body?.rateToBase);
    if (!currency || !Number.isFinite(rateToBase) || rateToBase <= 0) {
      res.status(400).json({ message: 'Moeda e taxa positiva são obrigatórias.' });
      return;
    }
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO exchange_rates (id, organizationId, currency, rateToBase, updatedAt, updatedBy)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(organizationId, currency) DO UPDATE SET rateToBase = excluded.rateToBase, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy
    `).run(generateId('rate'), auth.organizationId, currency, rateToBase, nowIso, auth.name);

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'EXCHANGE_RATE_UPDATED',
      entityType: 'ExchangeRate',
      entityId: currency,
      entityLabel: currency,
      details: `Taxa de câmbio para ${currency} atualizada para ${rateToBase}.`,
      newValue: String(rateToBase),
    });

    res.json({ ok: true });
  });

  router.post('/exchange-rates/sync', async (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const orgRow = db.prepare('SELECT baseCurrency FROM organizations WHERE id = ?').get(auth.organizationId) as {
      baseCurrency: string;
    };
    const result = await syncOrgExchangeRates(db, auth.organizationId, String(orgRow.baseCurrency || 'BRL'), {
      force: true,
      auditUser: {
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
      },
    });
    const exchangeRates = db
      .prepare('SELECT * FROM exchange_rates WHERE organizationId = ? ORDER BY currency ASC')
      .all(auth.organizationId);
    res.json({ ok: true, ...result, exchangeRates });
  });

  // Unidades (CRUD com proteção contra DUPLICATE_UNIT_CODE e registros vinculados)
  router.post('/units', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const code = String(req.body?.code ?? '').trim().toUpperCase();
    const name = String(req.body?.name ?? '').trim();
    const description = String(req.body?.description ?? '').trim();
    const responsibleName = String(req.body?.responsibleName ?? '').trim();
    const status = req.body?.status === 'Inativa' ? 'Inativa' : 'Ativa';

    if (!code || !name) {
      res.status(400).json({ message: 'Código único e nome da unidade são obrigatórios.' });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM units WHERE organizationId = ? AND UPPER(code) = ?')
      .get(auth.organizationId, code);
    if (dup) {
      res.status(409).json({
        code: 'DUPLICATE_UNIT_CODE',
        message: `Já existe uma unidade cadastrada com o código "${code}". Utilize um código único.`,
      });
      return;
    }

    const id = generateId('unit');
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO units (id, organizationId, code, name, description, responsibleName, status, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, auth.organizationId, code, name, description, responsibleName, status, createdAt);

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'UNIT_CREATED',
      entityType: 'Unit',
      entityId: id,
      entityLabel: `${code} - ${name}`,
      details: 'Unidade organizacional cadastrada.',
    });

    const created = db.prepare('SELECT * FROM units WHERE id = ?').get(id);
    res.status(201).json(created);
  });

  router.patch('/units/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const unitId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM units WHERE id = ? AND organizationId = ?')
      .get(unitId, auth.organizationId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ message: 'Unidade não encontrada.' });
      return;
    }

    const code = String(req.body?.code ?? existing.code).trim().toUpperCase();
    const name = String(req.body?.name ?? existing.name).trim();
    const description = String(req.body?.description ?? existing.description).trim();
    const responsibleName = String(req.body?.responsibleName ?? existing.responsibleName).trim();
    const status = req.body?.status === 'Inativa' ? 'Inativa' : 'Ativa';

    if (!code || !name) {
      res.status(400).json({ message: 'Código único e nome da unidade são obrigatórios.' });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM units WHERE organizationId = ? AND UPPER(code) = ? AND id != ?')
      .get(auth.organizationId, code, unitId);
    if (dup) {
      res.status(409).json({
        code: 'DUPLICATE_UNIT_CODE',
        message: `Já existe outra unidade com o código "${code}".`,
      });
      return;
    }

    db.prepare(`
      UPDATE units SET code = ?, name = ?, description = ?, responsibleName = ?, status = ?
      WHERE id = ? AND organizationId = ?
    `).run(code, name, description, responsibleName, status, unitId, auth.organizationId);

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: status !== existing.status ? 'UNIT_STATUS_CHANGED' : 'UNIT_UPDATED',
      entityType: 'Unit',
      entityId: unitId,
      entityLabel: `${code} - ${name}`,
      details: `Unidade atualizada (${status}).`,
      previousValue: String(existing.status),
      newValue: status,
    });

    res.json(db.prepare('SELECT * FROM units WHERE id = ?').get(unitId));
  });

  router.delete('/units/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const unitId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM units WHERE id = ? AND organizationId = ?')
      .get(unitId, auth.organizationId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ message: 'Unidade não encontrada.' });
      return;
    }

    const projCount = db
      .prepare('SELECT COUNT(*) as c FROM projects WHERE organizationId = ? AND unitId = ?')
      .get(auth.organizationId, unitId) as { c: number };
    const progCount = db
      .prepare('SELECT COUNT(*) as c FROM programs WHERE organizationId = ? AND unitId = ?')
      .get(auth.organizationId, unitId) as { c: number };
    const users = db
      .prepare('SELECT id, unitIdsJson FROM users WHERE organizationId = ?')
      .all(auth.organizationId) as Array<{ id: string; unitIdsJson: string }>;
    const linkedUsers = users.filter((u) => safeJsonArray(u.unitIdsJson).includes(unitId));

    if (projCount.c > 0 || progCount.c > 0 || linkedUsers.length > 0) {
      res.status(409).json({
        message: 'Não é permitido excluir uma unidade com projetos, programas ou usuários vinculados. Utilize a opção Inativar para preservar o histórico.',
      });
      return;
    }

    db.prepare('DELETE FROM units WHERE id = ? AND organizationId = ?').run(unitId, auth.organizationId);
    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'UNIT_DELETED',
      entityType: 'Unit',
      entityId: unitId,
      entityLabel: `${existing.code} - ${existing.name}`,
      details: 'Unidade sem vínculos excluída.',
    });
    res.json({ ok: true });
  });

  // Usuários & Permissões
  router.post('/users', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const name = String(req.body?.name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const role = (['ADMINISTRATIVO', 'USUÁRIO', 'VISUALIZADOR'].includes(req.body?.role)
      ? req.body.role
      : 'USUÁRIO') as UserRole;
    const canExport = req.body?.canExport !== false;
    const unitIds = Array.isArray(req.body?.unitIds) ? req.body.unitIds.map(String) : [];
    const projectIds = Array.isArray(req.body?.projectIds) ? req.body.projectIds.map(String) : [];

    if (!name || !email || password.length < 6) {
      res.status(400).json({ message: 'Nome, e-mail e senha (mínimo 6 caracteres) são obrigatórios.' });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM users WHERE organizationId = ? AND LOWER(email) = ?')
      .get(auth.organizationId, email);
    if (dup) {
      res.status(409).json({ message: 'Já existe um usuário com este e-mail nesta organização.' });
      return;
    }

    const id = generateId('usr');
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, organizationId, name, email, passwordHash, role, active, canExport, unitIdsJson, projectIdsJson, lastAccess, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL, ?)
    `).run(
      id,
      auth.organizationId,
      name,
      email,
      hashPassword(password),
      role,
      canExport ? 1 : 0,
      JSON.stringify(unitIds),
      JSON.stringify(projectIds),
      nowIso,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'USER_CREATED',
      entityType: 'User',
      entityId: id,
      entityLabel: `${name} (${email})`,
      details: `Usuário cadastrado com perfil ${role}.`,
      newValue: JSON.stringify({ role, canExport, unitIds, projectIds }),
    });

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json(mapUserRow(created));
  });

  router.patch('/users/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const targetId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM users WHERE id = ? AND organizationId = ?')
      .get(targetId, auth.organizationId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ message: 'Usuário não encontrado.' });
      return;
    }

    const name = String(req.body?.name ?? existing.name).trim();
    const role = (['ADMINISTRATIVO', 'USUÁRIO', 'VISUALIZADOR'].includes(req.body?.role)
      ? req.body.role
      : existing.role) as UserRole;
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : Number(existing.active) === 1;
    const canExport =
      req.body?.canExport !== undefined ? Boolean(req.body.canExport) : Number(existing.canExport) === 1;
    const unitIds = Array.isArray(req.body?.unitIds)
      ? req.body.unitIds.map(String)
      : safeJsonArray(String(existing.unitIdsJson));
    const projectIds = Array.isArray(req.body?.projectIds)
      ? req.body.projectIds.map(String)
      : safeJsonArray(String(existing.projectIdsJson));

    // Impedir remoção do último admin ativo
    if (String(existing.role) === 'ADMINISTRATIVO' && (role !== 'ADMINISTRATIVO' || !active)) {
      const adminCount = db
        .prepare(
          "SELECT COUNT(*) as c FROM users WHERE organizationId = ? AND role = 'ADMINISTRATIVO' AND active = 1 AND id != ?",
        )
        .get(auth.organizationId, targetId) as { c: number };
      if (adminCount.c === 0) {
        res.status(409).json({ message: 'A organização deve manter pelo menos um administrador ativo.' });
        return;
      }
    }

    db.prepare(`
      UPDATE users SET name = ?, role = ?, active = ?, canExport = ?, unitIdsJson = ?, projectIdsJson = ?
      WHERE id = ? AND organizationId = ?
    `).run(
      name,
      role,
      active ? 1 : 0,
      canExport ? 1 : 0,
      JSON.stringify(unitIds),
      JSON.stringify(projectIds),
      targetId,
      auth.organizationId,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'PERMISSION_CHANGED',
      entityType: 'User',
      entityId: targetId,
      entityLabel: `${name} (${existing.email})`,
      details: 'Permissões, situação ou vínculos de acesso atualizados.',
      previousValue: JSON.stringify({
        role: existing.role,
        active: Number(existing.active) === 1,
        canExport: Number(existing.canExport) === 1,
        unitIds: safeJsonArray(String(existing.unitIdsJson)),
        projectIds: safeJsonArray(String(existing.projectIdsJson)),
      }),
      newValue: JSON.stringify({ role, active, canExport, unitIds, projectIds }),
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as Record<string, unknown>;
    res.json(mapUserRow(updated));
  });

  router.post('/users/:id/reset-password', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const targetId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM users WHERE id = ? AND organizationId = ?')
      .get(targetId, auth.organizationId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ message: 'Usuário não encontrado.' });
      return;
    }

    const newPassword = String(req.body?.newPassword ?? '');
    if (newPassword && newPassword.length >= 6) {
      db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(hashPassword(newPassword), targetId);
      recordAudit(db, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
        actionType: 'ADMIN_PASSWORD_RESET',
        entityType: 'User',
        entityId: targetId,
        entityLabel: String(existing.email),
        details: 'Senha redefinida pelo Administrador.',
      });
      res.json({ message: 'Nova senha definida para o usuário.' });
      return;
    }

    const rawCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const tokenHash = crypto.createHash('sha256').update(rawCode).digest('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 1000 * 60 * 60).toISOString();
    db.prepare(`
      INSERT INTO password_resets (id, organizationId, userId, tokenHash, expiresAt, createdAt)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(generateId('rst'), auth.organizationId, targetId, tokenHash, expiresAt, now.toISOString());

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'PASSWORD_RESET_TOKEN_ISSUED',
      entityType: 'User',
      entityId: targetId,
      entityLabel: String(existing.email),
      details: 'Código de redefinição de senha emitido pelo Administrador.',
    });

    res.json({ resetCode: rawCode, message: `Código de uso único gerado (válido por 1 hora): ${rawCode}` });
  });

  // Programas
  router.post('/programs', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const code = String(req.body?.code ?? '').trim().toUpperCase();
    const name = String(req.body?.name ?? '').trim();
    const description = String(req.body?.description ?? '').trim();
    const unitId = String(req.body?.unitId ?? '').trim();
    const sponsor = String(req.body?.sponsor ?? '').trim();
    const managerName = String(req.body?.managerName ?? '').trim();
    const startDate = String(req.body?.startDate ?? '').trim();
    const expectedEndDate = String(req.body?.expectedEndDate ?? '').trim();
    const status = String(req.body?.status ?? 'Em andamento').trim();
    const approvedBudget = Number(req.body?.approvedBudget) || 0;
    const currency = String(req.body?.currency ?? 'BRL').trim().toUpperCase();

    if (!code || !name || !unitId) {
      res.status(400).json({ message: 'Código único, nome do programa e unidade responsável são obrigatórios.' });
      return;
    }

    const unit = db
      .prepare('SELECT id, status FROM units WHERE id = ? AND organizationId = ?')
      .get(unitId, auth.organizationId) as { id: string; status: string } | undefined;
    if (!unit || unit.status !== 'Ativa') {
      res.status(400).json({ message: 'O programa deve ser vinculado a uma unidade ativa da organização.' });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM programs WHERE organizationId = ? AND UPPER(code) = ?')
      .get(auth.organizationId, code);
    if (dup) {
      res.status(409).json({
        code: 'DUPLICATE_PROGRAM_CODE',
        message: `Já existe um programa com o código "${code}".`,
      });
      return;
    }

    const id = generateId('prg');
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO programs (
        id, organizationId, code, name, description, unitId, sponsor, managerName,
        startDate, expectedEndDate, status, approvedBudget, currency, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      auth.organizationId,
      code,
      name,
      description,
      unitId,
      sponsor,
      managerName,
      startDate,
      expectedEndDate,
      status,
      approvedBudget,
      currency,
      createdAt,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'PROGRAM_CREATED',
      entityType: 'Program',
      entityId: id,
      entityLabel: `${code} - ${name}`,
      details: 'Programa cadastrado.',
    });

    res.status(201).json(db.prepare('SELECT * FROM programs WHERE id = ?').get(id));
  });

  router.patch('/programs/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM programs WHERE id = ? AND organizationId = ?')
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ message: 'Programa não encontrado.' });
      return;
    }

    const code = String(req.body?.code ?? existing.code).trim().toUpperCase();
    const name = String(req.body?.name ?? existing.name).trim();
    const unitId = String(req.body?.unitId ?? existing.unitId).trim();
    const dup = db
      .prepare('SELECT id FROM programs WHERE organizationId = ? AND UPPER(code) = ? AND id != ?')
      .get(auth.organizationId, code, id);
    if (dup) {
      res.status(409).json({ code: 'DUPLICATE_PROGRAM_CODE', message: `Já existe programa com o código "${code}".` });
      return;
    }

    db.prepare(`
      UPDATE programs
      SET code = ?, name = ?, description = ?, unitId = ?, sponsor = ?, managerName = ?,
          startDate = ?, expectedEndDate = ?, status = ?, approvedBudget = ?, currency = ?
      WHERE id = ? AND organizationId = ?
    `).run(
      code,
      name,
      String(req.body?.description ?? existing.description),
      unitId,
      String(req.body?.sponsor ?? existing.sponsor),
      String(req.body?.managerName ?? existing.managerName),
      String(req.body?.startDate ?? existing.startDate),
      String(req.body?.expectedEndDate ?? existing.expectedEndDate),
      String(req.body?.status ?? existing.status),
      Number(req.body?.approvedBudget ?? existing.approvedBudget) || 0,
      String(req.body?.currency ?? existing.currency).toUpperCase(),
      id,
      auth.organizationId,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'PROGRAM_UPDATED',
      entityType: 'Program',
      entityId: id,
      entityLabel: `${code} - ${name}`,
      details: 'Dados do programa atualizados.',
    });

    res.json(db.prepare('SELECT * FROM programs WHERE id = ?').get(id));
  });

  router.delete('/programs/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM programs WHERE id = ? AND organizationId = ?')
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ message: 'Programa não encontrado.' });
      return;
    }

    db.prepare('UPDATE projects SET programId = NULL WHERE programId = ? AND organizationId = ?').run(
      id,
      auth.organizationId,
    );
    db.prepare('DELETE FROM programs WHERE id = ? AND organizationId = ?').run(id, auth.organizationId);

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'PROGRAM_DELETED',
      entityType: 'Program',
      entityId: id,
      entityLabel: `${existing.code} - ${existing.name}`,
      details: 'Programa removido (projetos associados mantidos como independentes).',
    });

    res.json({ ok: true });
  });

  // Projetos
  router.post('/projects', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const code = String(req.body?.code ?? '').trim().toUpperCase();
    const name = String(req.body?.name ?? '').trim();
    const unitId = String(req.body?.unitId ?? '').trim();
    const programId = req.body?.programId ? String(req.body.programId).trim() : null;
    const description = String(req.body?.description ?? '').trim();
    const managerId = req.body?.managerId ? String(req.body.managerId).trim() : null;
    const managerName = String(req.body?.managerName ?? '').trim();
    const sponsor = String(req.body?.sponsor ?? '').trim();
    const startDate = String(req.body?.startDate ?? '').trim();
    const expectedEndDate = String(req.body?.expectedEndDate ?? '').trim();
    const approvedBudget = Number(req.body?.approvedBudget) || 0;
    const currency = String(req.body?.currency ?? 'BRL').trim().toUpperCase();
    const priority = String(req.body?.priority ?? 'Média').trim();
    const status = String(req.body?.status ?? 'Não iniciado').trim();
    const physicalProgress = Math.min(100, Math.max(0, Number(req.body?.physicalProgress) || 0));
    const financialProgress = Math.min(100, Math.max(0, Number(req.body?.financialProgress) || 0));

    if (!code || !name || !unitId) {
      res.status(400).json({ message: 'Código único, nome do projeto e unidade são obrigatórios.' });
      return;
    }

    const unit = db
      .prepare('SELECT id, status FROM units WHERE id = ? AND organizationId = ?')
      .get(unitId, auth.organizationId) as { id: string; status: string } | undefined;
    if (!unit || unit.status !== 'Ativa') {
      res.status(400).json({ message: 'Projetos devem estar obrigatoriamente associados a uma unidade ativa.' });
      return;
    }

    if (programId) {
      const prog = db
        .prepare('SELECT id FROM programs WHERE id = ? AND organizationId = ?')
        .get(programId, auth.organizationId);
      if (!prog) {
        res.status(400).json({ message: 'Programa informado não pertence à organização.' });
        return;
      }
    }

    const dup = db
      .prepare('SELECT id FROM projects WHERE organizationId = ? AND UPPER(code) = ? AND deletedAt IS NULL')
      .get(auth.organizationId, code);
    if (dup) {
      res.status(409).json({
        code: 'DUPLICATE_PROJECT_CODE',
        message: `Já existe um projeto cadastrado com o código "${code}".`,
      });
      return;
    }

    const id = generateId('prj');
    const nowIso = new Date().toISOString();
    const fin = calculateFinancialMetrics({
      budget: approvedBudget,
      ytdBooked: 0,
      committed: 0,
      manualRemainingOverride: false,
    });

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO projects (
          id, organizationId, code, name, unitId, programId, description,
          managerId, managerName, sponsor, startDate, expectedEndDate,
          approvedBudget, currency, priority, status, physicalProgress, financialProgress,
          archived, updatedAt, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        id,
        auth.organizationId,
        code,
        name,
        unitId,
        programId,
        description,
        managerId,
        managerName,
        sponsor,
        startDate,
        expectedEndDate,
        approvedBudget,
        currency,
        priority,
        status,
        physicalProgress,
        financialProgress,
        nowIso,
        nowIso,
      );

      db.prepare(`
        INSERT INTO project_financials (
          id, organizationId, projectId, currency, budget, ytdBooked, committed,
          remainingToCommit, manualRemainingOverride, forecast, expectedDeviation, updatedByName, updatedAt
        ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, 0, ?, ?, ?, ?)
      `).run(
        generateId('fin'),
        auth.organizationId,
        id,
        currency,
        fin.budget,
        fin.remainingToCommit,
        fin.forecast,
        fin.expectedDeviation,
        auth.name,
        nowIso,
      );

      db.prepare(`
        INSERT INTO financial_history (
          id, organizationId, projectId, currency, budget, ytdBooked, committed,
          remainingToCommit, forecast, expectedDeviation, source, changedByName, note, createdAt
        ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 'Inicial', ?, 'Orçamento inicial aprovado', ?)
      `).run(
        generateId('fh'),
        auth.organizationId,
        id,
        currency,
        fin.budget,
        fin.remainingToCommit,
        fin.forecast,
        fin.expectedDeviation,
        auth.name,
        nowIso,
      );

      recordAudit(db, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
        actionType: 'PROJECT_CREATED',
        entityType: 'Project',
        entityId: id,
        entityLabel: `${code} - ${name}`,
        details: 'Projeto cadastrado no portfólio.',
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Create project error:', err);
      res.status(500).json({ message: 'Erro ao cadastrar projeto.' });
      return;
    }

    const created = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ ...created, archived: Number(created.archived) === 1 });
  });

  router.patch('/projects/:id', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ message: 'Projeto não encontrado ou encontra-se na Lixeira.' });
      return;
    }

    if (
      !canAccessProject(auth, {
        id: String(existing.id),
        unitId: String(existing.unitId),
        managerId: existing.managerId ? String(existing.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Sem autorização para alterar este projeto.' });
      return;
    }

    const isAdmin = auth.role === 'ADMINISTRATIVO';
    const code = isAdmin ? String(req.body?.code ?? existing.code).trim().toUpperCase() : String(existing.code);
    const unitId = isAdmin ? String(req.body?.unitId ?? existing.unitId).trim() : String(existing.unitId);

    if (isAdmin && code !== existing.code) {
      const dup = db
        .prepare('SELECT id FROM projects WHERE organizationId = ? AND UPPER(code) = ? AND deletedAt IS NULL AND id != ?')
        .get(auth.organizationId, code, id);
      if (dup) {
        res.status(409).json({ code: 'DUPLICATE_PROJECT_CODE', message: `Já existe projeto com o código "${code}".` });
        return;
      }
    }

    if (isAdmin && unitId !== existing.unitId) {
      const unit = db
        .prepare('SELECT id, status FROM units WHERE id = ? AND organizationId = ?')
        .get(unitId, auth.organizationId) as { id: string; status: string } | undefined;
      if (!unit || unit.status !== 'Ativa') {
        res.status(400).json({ message: 'O projeto deve estar vinculado a uma unidade ativa.' });
        return;
      }
    }

    const nextStatus = String(req.body?.status ?? existing.status);
    const nextArchived = isAdmin && req.body?.archived !== undefined ? (req.body.archived ? 1 : 0) : Number(existing.archived);
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE projects
      SET code = ?, name = ?, unitId = ?, programId = ?, description = ?,
          managerId = ?, managerName = ?, sponsor = ?, startDate = ?, expectedEndDate = ?,
          approvedBudget = ?, currency = ?, priority = ?, status = ?,
          physicalProgress = ?, financialProgress = ?, archived = ?, updatedAt = ?
      WHERE id = ? AND organizationId = ?
    `).run(
      code,
      String(req.body?.name ?? existing.name).trim(),
      unitId,
      req.body?.programId !== undefined
        ? req.body.programId
          ? String(req.body.programId)
          : null
        : existing.programId
          ? String(existing.programId)
          : null,
      String(req.body?.description ?? existing.description),
      req.body?.managerId !== undefined
        ? req.body.managerId
          ? String(req.body.managerId)
          : null
        : existing.managerId
          ? String(existing.managerId)
          : null,
      String(req.body?.managerName ?? existing.managerName),
      String(req.body?.sponsor ?? existing.sponsor),
      String(req.body?.startDate ?? existing.startDate),
      String(req.body?.expectedEndDate ?? existing.expectedEndDate),
      isAdmin ? Number(req.body?.approvedBudget ?? existing.approvedBudget) || 0 : Number(existing.approvedBudget),
      isAdmin ? String(req.body?.currency ?? existing.currency).toUpperCase() : String(existing.currency),
      String(req.body?.priority ?? existing.priority),
      nextStatus,
      Math.min(100, Math.max(0, Number(req.body?.physicalProgress ?? existing.physicalProgress) || 0)),
      Math.min(100, Math.max(0, Number(req.body?.financialProgress ?? existing.financialProgress) || 0)),
      nextArchived,
      nowIso,
      id,
      auth.organizationId,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: nextStatus !== existing.status ? 'PROJECT_STATUS_CHANGED' : 'PROJECT_UPDATED',
      entityType: 'Project',
      entityId: id,
      entityLabel: `${code} - ${String(req.body?.name ?? existing.name)}`,
      details: `Projeto atualizado (${nextStatus}).`,
      previousValue: String(existing.status),
      newValue: nextStatus,
    });

    const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ ...updated, archived: Number(updated.archived) === 1 });
  });

  // Exclusão lógica (envia o projeto para a Lixeira preservando todos os dados e histórico)
  router.delete('/projects/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ message: 'Projeto não encontrado ou já enviado para a Lixeira.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE projects
      SET deletedAt = ?, deletedById = ?, deletedByName = ?, updatedAt = ?
      WHERE id = ? AND organizationId = ? AND deletedAt IS NULL
    `).run(nowIso, auth.userId, auth.name, nowIso, id, auth.organizationId);

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'PROJECT_SOFT_DELETED',
      entityType: 'Project',
      entityId: id,
      entityLabel: `${existing.code} - ${existing.name}`,
      details: `Projeto enviado para a Lixeira por ${auth.name} (exclusão lógica; dados, histórico, ações, decisões e financeiro preservados).`,
      previousValue: 'Ativo',
      newValue: 'Lixeira',
    });
    res.json({ ok: true, trashed: true, deletedAt: nowIso });
  });

  // Lixeira de Projetos (somente ADMINISTRATIVO, isolado por organizationId)
  router.get('/trash/projects', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const rows = (
      db
        .prepare('SELECT * FROM projects WHERE organizationId = ? AND deletedAt IS NOT NULL ORDER BY deletedAt DESC')
        .all(auth.organizationId) as Array<Record<string, unknown>>
    ).map((p) => ({
      ...p,
      archived: Number(p.archived) === 1,
    }));
    res.json(rows);
  });

  router.get('/trash/projects/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const project = db
      .prepare('SELECT * FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NOT NULL')
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (!project) {
      res.status(404).json({ message: 'Projeto não encontrado na Lixeira.' });
      return;
    }

    const unit = db
      .prepare('SELECT code, name FROM units WHERE id = ? AND organizationId = ?')
      .get(String(project.unitId), auth.organizationId) as { code: string; name: string } | undefined;
    const program = project.programId
      ? (db
          .prepare('SELECT code, name FROM programs WHERE id = ? AND organizationId = ?')
          .get(String(project.programId), auth.organizationId) as { code: string; name: string } | undefined)
      : undefined;

    const finRow = db
      .prepare('SELECT * FROM project_financials WHERE organizationId = ? AND projectId = ?')
      .get(auth.organizationId, id) as Record<string, unknown> | undefined;
    const financial = finRow
      ? { ...finRow, manualRemainingOverride: Number(finRow.manualRemainingOverride) === 1 }
      : null;

    const financialHistory = db
      .prepare('SELECT * FROM financial_history WHERE organizationId = ? AND projectId = ? ORDER BY createdAt DESC')
      .all(auth.organizationId, id) as Array<Record<string, unknown>>;
    const deliverables = db
      .prepare('SELECT * FROM project_deliverables WHERE organizationId = ? AND projectId = ? ORDER BY dueDate ASC')
      .all(auth.organizationId, id) as Array<Record<string, unknown>>;
    const risks = db
      .prepare('SELECT * FROM project_risks WHERE organizationId = ? AND projectId = ? ORDER BY createdAt DESC')
      .all(auth.organizationId, id) as Array<Record<string, unknown>>;
    const weeklyUpdates = (
      db
        .prepare('SELECT * FROM weekly_updates WHERE organizationId = ? AND projectId = ? ORDER BY createdAt DESC')
        .all(auth.organizationId, id) as Array<Record<string, unknown>>
    ).map((u) => ({ ...u, correctionRequested: Number(u.correctionRequested) === 1 }));
    const criticalPoints = db
      .prepare('SELECT * FROM critical_points WHERE organizationId = ? AND projectId = ? ORDER BY updatedAt DESC')
      .all(auth.organizationId, id) as Array<Record<string, unknown>>;
    const todayIso = new Date().toISOString().slice(0, 10);
    const actions = (
      db
        .prepare('SELECT * FROM action_plans WHERE organizationId = ? AND projectId = ? ORDER BY dueDate ASC')
        .all(auth.organizationId, id) as Array<Record<string, unknown>>
    ).map((a) => ({
      ...a,
      status: resolveEffectiveActionStatus(
        { dueDate: String(a.dueDate), status: String(a.status) as PortfolioSnapshot['actions'][number]['status'] },
        todayIso,
      ),
    }));
    const actionIds = actions.map((a) => String((a as Record<string, unknown>).id));
    const reprogCount =
      actionIds.length > 0
        ? (
            db
              .prepare(
                `SELECT COUNT(*) as c FROM action_reprogrammings WHERE organizationId = ? AND actionId IN (${actionIds.map(() => '?').join(',')})`,
              )
              .get(auth.organizationId, ...actionIds) as { c: number }
          ).c
        : 0;
    const decisions = db
      .prepare('SELECT * FROM board_decisions WHERE organizationId = ? AND projectId = ? ORDER BY requestDate DESC')
      .all(auth.organizationId, id) as Array<Record<string, unknown>>;

    const relatedCounts = {
      deliverables: deliverables.length,
      risks: risks.length,
      weeklyUpdates: weeklyUpdates.length,
      criticalPoints: criticalPoints.length,
      actions: actions.length,
      actionReprogrammings: reprogCount,
      decisions: decisions.length,
      financialRecords: financial ? 1 : 0,
      financialHistory: financialHistory.length,
      total:
        deliverables.length +
        risks.length +
        weeklyUpdates.length +
        criticalPoints.length +
        actions.length +
        reprogCount +
        decisions.length +
        (financial ? 1 : 0) +
        financialHistory.length,
    };

    res.json({
      project: {
        ...project,
        archived: Number(project.archived) === 1,
        unitCode: unit?.code,
        unitName: unit?.name,
        programCode: program?.code ?? null,
        programName: program?.name ?? null,
      },
      financial,
      financialHistory,
      deliverables,
      risks,
      weeklyUpdates,
      criticalPoints,
      actions,
      decisions,
      relatedCounts,
    });
  });

  router.post('/trash/projects/:id/restore', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NOT NULL')
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ message: 'Projeto não encontrado na Lixeira.' });
      return;
    }

    const requestedCode =
      req.body?.newCode !== undefined && String(req.body.newCode).trim() !== ''
        ? String(req.body.newCode).trim().toUpperCase()
        : String(existing.code).trim().toUpperCase();

    if (!requestedCode) {
      res.status(400).json({ message: 'Código do projeto inválido para restauração.' });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM projects WHERE organizationId = ? AND UPPER(code) = ? AND deletedAt IS NULL AND id != ?')
      .get(auth.organizationId, requestedCode, id);
    if (dup) {
      res.status(409).json({
        code: 'DUPLICATE_PROJECT_CODE',
        message: `Não é possível restaurar: já existe um projeto ativo com o código "${requestedCode}". Informe outro código único para restaurar.`,
      });
      return;
    }

    const unit = db
      .prepare('SELECT id, status FROM units WHERE id = ? AND organizationId = ?')
      .get(String(existing.unitId), auth.organizationId) as { id: string; status: string } | undefined;
    if (!unit) {
      res.status(409).json({
        message: 'A unidade originalmente vinculada a este projeto não foi encontrada na organização.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    db.exec('BEGIN');
    try {
      db.prepare(`
        UPDATE projects
        SET code = ?, deletedAt = NULL, deletedById = NULL, deletedByName = NULL, updatedAt = ?
        WHERE id = ? AND organizationId = ? AND deletedAt IS NOT NULL
      `).run(requestedCode, nowIso, id, auth.organizationId);

      recordAudit(db, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
        actionType: 'PROJECT_RESTORED',
        entityType: 'Project',
        entityId: id,
        entityLabel: `${requestedCode} - ${existing.name}`,
        details:
          requestedCode !== String(existing.code)
            ? `Projeto restaurado da Lixeira por ${auth.name} com novo código ${requestedCode} (código anterior ${existing.code}), mantendo histórico, ações, decisões e financeiro.`
            : `Projeto restaurado da Lixeira para o portfólio ativo por ${auth.name}, mantendo histórico, ações, decisões e financeiro.`,
        previousValue: `Lixeira (${existing.code})`,
        newValue: `Ativo (${requestedCode})`,
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Restore project error:', err);
      res.status(500).json({ message: 'Erro ao restaurar projeto.' });
      return;
    }

    const restored = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ ...restored, archived: Number(restored.archived) === 1 });
  });

  router.delete('/trash/projects/:id/permanent', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NOT NULL')
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ message: 'Projeto não encontrado na Lixeira. Somente projetos na Lixeira podem ser excluídos definitivamente.' });
      return;
    }

    const confirmCode = String(req.body?.confirmCode ?? '').trim().toUpperCase();
    const expectedCode = String(existing.code).trim().toUpperCase();
    if (!confirmCode || confirmCode !== expectedCode) {
      res.status(400).json({
        message: `Confirmação inválida. Digite exatamente o código "${expectedCode}" para confirmar a exclusão definitiva irreversível.`,
      });
      return;
    }

    const counts = {
      deliverables: (
        db.prepare('SELECT COUNT(*) as c FROM project_deliverables WHERE organizationId = ? AND projectId = ?').get(auth.organizationId, id) as { c: number }
      ).c,
      risks: (
        db.prepare('SELECT COUNT(*) as c FROM project_risks WHERE organizationId = ? AND projectId = ?').get(auth.organizationId, id) as { c: number }
      ).c,
      weeklyUpdates: (
        db.prepare('SELECT COUNT(*) as c FROM weekly_updates WHERE organizationId = ? AND projectId = ?').get(auth.organizationId, id) as { c: number }
      ).c,
      criticalPoints: (
        db.prepare('SELECT COUNT(*) as c FROM critical_points WHERE organizationId = ? AND projectId = ?').get(auth.organizationId, id) as { c: number }
      ).c,
      actions: (
        db.prepare('SELECT COUNT(*) as c FROM action_plans WHERE organizationId = ? AND projectId = ?').get(auth.organizationId, id) as { c: number }
      ).c,
      decisions: (
        db.prepare('SELECT COUNT(*) as c FROM board_decisions WHERE organizationId = ? AND projectId = ?').get(auth.organizationId, id) as { c: number }
      ).c,
      financialRecords: (
        db.prepare('SELECT COUNT(*) as c FROM project_financials WHERE organizationId = ? AND projectId = ?').get(auth.organizationId, id) as { c: number }
      ).c,
      financialHistory: (
        db.prepare('SELECT COUNT(*) as c FROM financial_history WHERE organizationId = ? AND projectId = ?').get(auth.organizationId, id) as { c: number }
      ).c,
    };

    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NOT NULL').run(
        id,
        auth.organizationId,
      );

      recordAudit(db, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
        actionType: 'PROJECT_PERMANENTLY_DELETED',
        entityType: 'Project',
        entityId: id,
        entityLabel: `${existing.code} - ${existing.name}`,
        details: `Exclusão definitiva irreversível executada por ${auth.name}. Registros vinculados removidos: ${counts.weeklyUpdates} reporte(s), ${counts.actions} ação(ões), ${counts.criticalPoints} ponto(s) crítico(s), ${counts.decisions} decisão(ões), ${counts.deliverables} entrega(s), ${counts.risks} risco(s), ${counts.financialHistory} histórico(s) financeiro(s).`,
        previousValue: `Lixeira (${existing.code})`,
        newValue: 'Excluído definitivamente',
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Permanent delete project error:', err);
      res.status(500).json({ message: 'Erro ao excluir projeto definitivamente.' });
      return;
    }

    res.json({ ok: true, deletedCounts: counts });
  });

  // Entregas do Projeto
  router.post('/projects/:projectId/deliverables', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const projectId = String(req.params.projectId);
    const project = db
      .prepare('SELECT id, unitId, managerId, code, name FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(projectId, auth.organizationId) as
      | { id: string; unitId: string; managerId: string | null; code: string; name: string }
      | undefined;

    if (!project || !canAccessProject(auth, project)) {
      res.status(403).json({ message: 'Projeto não encontrado ou sem autorização.' });
      return;
    }

    const title = String(req.body?.title ?? '').trim();
    if (!title) {
      res.status(400).json({ message: 'Título da entrega é obrigatório.' });
      return;
    }

    const id = generateId('del');
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO project_deliverables (id, organizationId, projectId, title, dueDate, status, ownerName, completionPct, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      auth.organizationId,
      projectId,
      title,
      String(req.body?.dueDate ?? ''),
      String(req.body?.status ?? 'Pendente'),
      String(req.body?.ownerName ?? auth.name),
      Math.min(100, Math.max(0, Number(req.body?.completionPct) || 0)),
      nowIso,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'DELIVERABLE_CREATED',
      entityType: 'Project',
      entityId: projectId,
      entityLabel: `${project.code} - ${title}`,
      details: 'Entrega principal adicionada ao projeto.',
    });

    res.status(201).json(db.prepare('SELECT * FROM project_deliverables WHERE id = ?').get(id));
  });

  router.patch('/deliverables/:id', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const row = db
      .prepare(
        `SELECT d.*, p.unitId, p.managerId FROM project_deliverables d
         JOIN projects p ON p.id = d.projectId
         WHERE d.id = ? AND d.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (
      !row ||
      !canAccessProject(auth, {
        id: String(row.projectId),
        unitId: String(row.unitId),
        managerId: row.managerId ? String(row.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Entrega não encontrada ou sem autorização.' });
      return;
    }

    db.prepare(`
      UPDATE project_deliverables SET title = ?, dueDate = ?, status = ?, ownerName = ?, completionPct = ?
      WHERE id = ? AND organizationId = ?
    `).run(
      String(req.body?.title ?? row.title).trim(),
      String(req.body?.dueDate ?? row.dueDate),
      String(req.body?.status ?? row.status),
      String(req.body?.ownerName ?? row.ownerName),
      Math.min(100, Math.max(0, Number(req.body?.completionPct ?? row.completionPct) || 0)),
      id,
      auth.organizationId,
    );

    res.json(db.prepare('SELECT * FROM project_deliverables WHERE id = ?').get(id));
  });

  router.delete('/deliverables/:id', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const row = db
      .prepare(
        `SELECT d.*, p.unitId, p.managerId FROM project_deliverables d
         JOIN projects p ON p.id = d.projectId
         WHERE d.id = ? AND d.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;
    if (
      !row ||
      !canAccessProject(auth, {
        id: String(row.projectId),
        unitId: String(row.unitId),
        managerId: row.managerId ? String(row.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Sem autorização.' });
      return;
    }
    db.prepare('DELETE FROM project_deliverables WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Riscos do Projeto
  router.post('/projects/:projectId/risks', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const projectId = String(req.params.projectId);
    const project = db
      .prepare('SELECT id, unitId, managerId, code FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(projectId, auth.organizationId) as
      | { id: string; unitId: string; managerId: string | null; code: string }
      | undefined;

    if (!project || !canAccessProject(auth, project)) {
      res.status(403).json({ message: 'Sem autorização.' });
      return;
    }

    const title = String(req.body?.title ?? '').trim();
    if (!title) {
      res.status(400).json({ message: 'Descrição do risco é obrigatória.' });
      return;
    }

    const id = generateId('rsk');
    db.prepare(`
      INSERT INTO project_risks (id, organizationId, projectId, title, category, probability, impact, mitigationPlan, ownerName, status, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      auth.organizationId,
      projectId,
      title,
      String(req.body?.category ?? 'Execução'),
      String(req.body?.probability ?? 'Média'),
      String(req.body?.impact ?? 'Médio'),
      String(req.body?.mitigationPlan ?? ''),
      String(req.body?.ownerName ?? auth.name),
      String(req.body?.status ?? 'Ativo'),
      new Date().toISOString(),
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'RISK_CREATED',
      entityType: 'Project',
      entityId: projectId,
      entityLabel: `${project.code} - ${title}`,
      details: 'Risco identificado e registrado no projeto.',
    });

    res.status(201).json(db.prepare('SELECT * FROM project_risks WHERE id = ?').get(id));
  });

  router.patch('/risks/:id', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const row = db
      .prepare(
        `SELECT r.*, p.unitId, p.managerId FROM project_risks r
         JOIN projects p ON p.id = r.projectId
         WHERE r.id = ? AND r.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (
      !row ||
      !canAccessProject(auth, {
        id: String(row.projectId),
        unitId: String(row.unitId),
        managerId: row.managerId ? String(row.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Sem autorização.' });
      return;
    }

    db.prepare(`
      UPDATE project_risks SET title = ?, category = ?, probability = ?, impact = ?, mitigationPlan = ?, ownerName = ?, status = ?
      WHERE id = ? AND organizationId = ?
    `).run(
      String(req.body?.title ?? row.title).trim(),
      String(req.body?.category ?? row.category),
      String(req.body?.probability ?? row.probability),
      String(req.body?.impact ?? row.impact),
      String(req.body?.mitigationPlan ?? row.mitigationPlan),
      String(req.body?.ownerName ?? row.ownerName),
      String(req.body?.status ?? row.status),
      id,
      auth.organizationId,
    );

    res.json(db.prepare('SELECT * FROM project_risks WHERE id = ?').get(id));
  });

  router.delete('/risks/:id', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const row = db
      .prepare(
        `SELECT r.*, p.unitId, p.managerId FROM project_risks r
         JOIN projects p ON p.id = r.projectId
         WHERE r.id = ? AND r.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;
    if (
      !row ||
      !canAccessProject(auth, {
        id: String(row.projectId),
        unitId: String(row.unitId),
        managerId: row.managerId ? String(row.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Sem autorização.' });
      return;
    }
    db.prepare('DELETE FROM project_risks WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Atualização Semanal (Imutável — nunca sobrescreve histórico anterior)
  router.post('/weekly-updates', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const projectId = String(req.body?.projectId ?? '').trim();
    const project = db
      .prepare('SELECT * FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(projectId, auth.organizationId) as Record<string, unknown> | undefined;

    if (
      !project ||
      !canAccessProject(auth, {
        id: String(project.id),
        unitId: String(project.unitId),
        managerId: project.managerId ? String(project.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Projeto não encontrado ou sem autorização.' });
      return;
    }

    const referencePeriod = String(req.body?.referencePeriod ?? '').trim();
    const referenceDate = String(req.body?.referenceDate ?? new Date().toISOString().slice(0, 10)).trim();
    const status = String(req.body?.status ?? project.status).trim();
    const physicalProgress = Math.min(100, Math.max(0, Number(req.body?.physicalProgress ?? project.physicalProgress) || 0));
    const financialProgress = Math.min(100, Math.max(0, Number(req.body?.financialProgress ?? project.financialProgress) || 0));

    if (!referencePeriod) {
      res.status(400).json({ message: 'Período de referência é obrigatório.' });
      return;
    }

    const id = generateId('upd');
    const nowIso = new Date().toISOString();
    const rawCriticalPoints = String(req.body?.criticalPointsSummary ?? '');
    const rawNeededActions = String(req.body?.neededActions ?? '');
    const rawDecisionNeeds = String(req.body?.decisionNeeds ?? '');

    const actionDueDateInput = String(req.body?.actionDueDate ?? '').trim();
    const defaultActionDueDate = /^\d{4}-\d{2}-\d{2}$/.test(actionDueDateInput)
      ? actionDueDateInput
      : addDaysIso(referenceDate, 14);
    const actionRespInput = String(req.body?.actionResponsibleName ?? '').trim();
    const defaultActionResponsible = actionRespInput || String(project.managerName || auth.name);

    const cpCatInput = String(req.body?.criticalPointCategory ?? 'Outros').trim();
    const validCriticalCategory = (CRITICAL_CATEGORIES as readonly string[]).includes(cpCatInput)
      ? cpCatInput
      : 'Outros';
    const cpDeadlineInput = String(req.body?.criticalPointDeadline ?? '').trim();
    const defaultCpDeadline = /^\d{4}-\d{2}-\d{2}$/.test(cpDeadlineInput)
      ? cpDeadlineInput
      : addDaysIso(referenceDate, 7);

    const decDeadlineInput = String(req.body?.decisionDeadline ?? '').trim();
    const defaultDecDeadline = /^\d{4}-\d{2}-\d{2}$/.test(decDeadlineInput)
      ? decDeadlineInput
      : addDaysIso(referenceDate, 7);

    const parsedActions = parseWeeklyGovernanceItems(rawNeededActions);
    const parsedCriticalPoints = parseWeeklyGovernanceItems(rawCriticalPoints);
    const parsedDecisions = parseWeeklyGovernanceItems(rawDecisionNeeds);
    const syncedCounts = { actions: 0, criticalPoints: 0, decisions: 0 };

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO weekly_updates (
          id, organizationId, projectId, referencePeriod, referenceDate, status,
          physicalProgress, financialProgress, activitiesDone, nextActivities,
          relevantFacts, difficulties, criticalPointsSummary, risksSummary,
          neededActions, decisionNeeds, updatedById, updatedByName,
          pmoComment, correctionRequested, correctionNote, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, '', ?)
      `).run(
        id,
        auth.organizationId,
        projectId,
        referencePeriod,
        referenceDate,
        status,
        physicalProgress,
        financialProgress,
        String(req.body?.activitiesDone ?? ''),
        String(req.body?.nextActivities ?? ''),
        String(req.body?.relevantFacts ?? ''),
        String(req.body?.difficulties ?? ''),
        rawCriticalPoints,
        String(req.body?.risksSummary ?? ''),
        rawNeededActions,
        rawDecisionNeeds,
        auth.userId,
        auth.name,
        nowIso,
      );

      db.prepare(`
        UPDATE projects SET status = ?, physicalProgress = ?, financialProgress = ?, updatedAt = ?
        WHERE id = ? AND organizationId = ?
      `).run(status, physicalProgress, financialProgress, nowIso, projectId, auth.organizationId);

      // Armazena automaticamente as ações reportadas no módulo Plano de Ação
      if (parsedActions.length > 0) {
        const countRow = db
          .prepare('SELECT COUNT(*) as c FROM action_plans WHERE organizationId = ?')
          .get(auth.organizationId) as { c: number };
        let seq = countRow.c + 1;

        for (const actionDesc of parsedActions) {
          const existingOpen = db
            .prepare(
              `SELECT id FROM action_plans
               WHERE organizationId = ? AND projectId = ? AND LOWER(TRIM(description)) = LOWER(TRIM(?))
                 AND status NOT IN ('Concluída', 'Cancelada')`,
            )
            .get(auth.organizationId, projectId, actionDesc);
          if (existingOpen) continue;

          while (
            db
              .prepare('SELECT id FROM action_plans WHERE organizationId = ? AND code = ?')
              .get(auth.organizationId, `ACT-${String(seq).padStart(3, '0')}`)
          ) {
            seq++;
          }
          const actCode = `ACT-${String(seq).padStart(3, '0')}`;
          const actId = generateId('act');
          seq++;

          db.prepare(`
            INSERT INTO action_plans (
              id, organizationId, code, description, projectId, unitId, responsibleId, responsibleName,
              priority, openDate, dueDate, status, completionPct, comments, evidence, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Não iniciada', 0, ?, '', ?, ?)
          `).run(
            actId,
            auth.organizationId,
            actCode,
            actionDesc,
            projectId,
            String(project.unitId),
            project.managerId ? String(project.managerId) : auth.userId,
            defaultActionResponsible,
            String(project.priority || 'Média'),
            referenceDate,
            defaultActionDueDate,
            `Originada do Reporte Semanal (${referencePeriod}) — ${auth.name}`,
            nowIso,
            nowIso,
          );

          recordAudit(db, {
            organizationId: auth.organizationId,
            userId: auth.userId,
            userName: auth.name,
            userRole: auth.role,
            actionType: 'ACTION_CREATED',
            entityType: 'ActionPlan',
            entityId: actId,
            entityLabel: `${actCode} (${project.code})`,
            details: `Ação gerada automaticamente via Reporte Semanal (${referencePeriod}): ${actionDesc}`,
          });
          syncedCounts.actions++;
        }
      }

      // Armazena automaticamente os pontos críticos reportados no módulo Pontos Críticos
      for (const cpDesc of parsedCriticalPoints) {
        const existingOpenCp = db
          .prepare(
            `SELECT id FROM critical_points
             WHERE organizationId = ? AND projectId = ? AND LOWER(TRIM(description)) = LOWER(TRIM(?))
               AND status != 'Resolvido'`,
          )
          .get(auth.organizationId, projectId, cpDesc);
        if (existingOpenCp) continue;

        const cpId = generateId('cp');
        db.prepare(`
          INSERT INTO critical_points (
            id, organizationId, projectId, unitId, category, description, impact,
            responsibleName, identifiedDate, resolutionDeadline, containmentAction, status, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'Aberto', ?, ?)
        `).run(
          cpId,
          auth.organizationId,
          projectId,
          String(project.unitId),
          validCriticalCategory,
          cpDesc,
          `Reportado no Reporte Semanal (${referencePeriod})`,
          String(project.managerName || auth.name),
          referenceDate,
          defaultCpDeadline,
          nowIso,
          nowIso,
        );

        recordAudit(db, {
          organizationId: auth.organizationId,
          userId: auth.userId,
          userName: auth.name,
          userRole: auth.role,
          actionType: 'CRITICAL_POINT_CREATED',
          entityType: 'CriticalPoint',
          entityId: cpId,
          entityLabel: `${project.code} - ${validCriticalCategory}`,
          details: `Ponto crítico gerado automaticamente via Reporte Semanal (${referencePeriod}): ${cpDesc}`,
        });
        syncedCounts.criticalPoints++;
      }

      // Armazena automaticamente as decisões reportadas no módulo Decisões da Diretoria
      for (const decDesc of parsedDecisions) {
        const existingPendingDec = db
          .prepare(
            `SELECT id FROM board_decisions
             WHERE organizationId = ? AND projectId = ? AND LOWER(TRIM(description)) = LOWER(TRIM(?))
               AND status IN ('Pendente', 'Em andamento')`,
          )
          .get(auth.organizationId, projectId, decDesc);
        if (existingPendingDec) continue;

        const decId = generateId('dec');
        db.prepare(`
          INSERT INTO board_decisions (
            id, organizationId, projectId, description, justification, nonDecisionImpact,
            requesterName, requestDate, deliberationDeadline, deciderName, decisionTaken,
            decisionDate, status, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Diretoria Executiva', '', '', 'Pendente', ?, ?)
        `).run(
          decId,
          auth.organizationId,
          projectId,
          decDesc,
          `Solicitada via Reporte Semanal (${referencePeriod})`,
          `Impacto sinalizado no acompanhamento semanal de ${project.code}`,
          auth.name,
          referenceDate,
          defaultDecDeadline,
          nowIso,
          nowIso,
        );

        recordAudit(db, {
          organizationId: auth.organizationId,
          userId: auth.userId,
          userName: auth.name,
          userRole: auth.role,
          actionType: 'DECISION_REQUESTED',
          entityType: 'BoardDecision',
          entityId: decId,
          entityLabel: `${project.code} - Decisão`,
          details: `Decisão solicitada automaticamente via Reporte Semanal (${referencePeriod}): ${decDesc}`,
        });
        syncedCounts.decisions++;
      }

      recordAudit(db, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
        actionType: 'WEEKLY_UPDATE_SUBMITTED',
        entityType: 'Project',
        entityId: projectId,
        entityLabel: `${project.code} - ${project.name}`,
        details: `Reporte semanal registrado para ${referencePeriod} (${status}, ${physicalProgress}% físico). Sincronizados: ${syncedCounts.actions} ação(ões), ${syncedCounts.criticalPoints} ponto(s) crítico(s), ${syncedCounts.decisions} decisão(ões).`,
        previousValue: `${project.status} (${project.physicalProgress}%)`,
        newValue: `${status} (${physicalProgress}%)`,
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Weekly update error:', err);
      res.status(500).json({ message: 'Erro ao salvar atualização semanal.' });
      return;
    }

    const created = db.prepare('SELECT * FROM weekly_updates WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({
      ...created,
      correctionRequested: Number(created.correctionRequested) === 1,
      syncedCounts,
    });
  });

  // Comentário / Solicitação de correção do PMO na atualização semanal
  router.patch('/weekly-updates/:id/pmo', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare(
        `SELECT w.* FROM weekly_updates w
         JOIN projects p ON p.id = w.projectId
         WHERE w.id = ? AND w.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ message: 'Atualização semanal não encontrada.' });
      return;
    }

    const pmoComment = String(req.body?.pmoComment ?? existing.pmoComment);
    const correctionRequested = Boolean(req.body?.correctionRequested);
    const correctionNote = String(req.body?.correctionNote ?? existing.correctionNote);

    db.prepare(`
      UPDATE weekly_updates SET pmoComment = ?, correctionRequested = ?, correctionNote = ?
      WHERE id = ? AND organizationId = ?
    `).run(pmoComment, correctionRequested ? 1 : 0, correctionNote, id, auth.organizationId);

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: correctionRequested ? 'PMO_CORRECTION_REQUESTED' : 'PMO_COMMENT_ADDED',
      entityType: 'Project',
      entityId: String(existing.projectId),
      entityLabel: `Reporte ${existing.referencePeriod}`,
      details: correctionRequested ? `PMO solicitou correção: ${correctionNote}` : `Comentário do PMO: ${pmoComment}`,
    });

    const updated = db.prepare('SELECT * FROM weekly_updates WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ ...updated, correctionRequested: Number(updated.correctionRequested) === 1 });
  });

  // Resumo Executivo do PMO
  router.put('/executive-summaries', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const referencePeriod = String(req.body?.referencePeriod ?? '').trim();
    if (!referencePeriod) {
      res.status(400).json({ message: 'Período de referência é obrigatório.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO executive_summaries (
        id, organizationId, referencePeriod, mainEvents, keyAdvances, deviations,
        criticalProjectsNote, managementPriorities, boardInterventions, updatedByName, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(organizationId, referencePeriod) DO UPDATE SET
        mainEvents = excluded.mainEvents,
        keyAdvances = excluded.keyAdvances,
        deviations = excluded.deviations,
        criticalProjectsNote = excluded.criticalProjectsNote,
        managementPriorities = excluded.managementPriorities,
        boardInterventions = excluded.boardInterventions,
        updatedByName = excluded.updatedByName,
        updatedAt = excluded.updatedAt
    `).run(
      generateId('exec'),
      auth.organizationId,
      referencePeriod,
      String(req.body?.mainEvents ?? ''),
      String(req.body?.keyAdvances ?? ''),
      String(req.body?.deviations ?? ''),
      String(req.body?.criticalProjectsNote ?? ''),
      String(req.body?.managementPriorities ?? ''),
      String(req.body?.boardInterventions ?? ''),
      auth.name,
      nowIso,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'EXECUTIVE_SUMMARY_UPDATED',
      entityType: 'ExecutiveSummary',
      entityId: referencePeriod,
      entityLabel: `Resumo Executivo ${referencePeriod}`,
      details: 'Resumo executivo do PMO atualizado.',
    });

    res.json(
      db
        .prepare('SELECT * FROM executive_summaries WHERE organizationId = ? AND referencePeriod = ?')
        .get(auth.organizationId, referencePeriod),
    );
  });

  // Pontos Críticos
  router.post('/critical-points', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const projectId = String(req.body?.projectId ?? '').trim();
    const project = db
      .prepare('SELECT id, unitId, managerId, code FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(projectId, auth.organizationId) as
      | { id: string; unitId: string; managerId: string | null; code: string }
      | undefined;

    if (!project || !canAccessProject(auth, project)) {
      res.status(403).json({ message: 'Projeto não encontrado ou sem autorização.' });
      return;
    }

    const description = String(req.body?.description ?? '').trim();
    const category = String(req.body?.category ?? 'Outros').trim();
    if (!description) {
      res.status(400).json({ message: 'Descrição do ponto crítico é obrigatória.' });
      return;
    }

    const id = generateId('cp');
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO critical_points (
        id, organizationId, projectId, unitId, category, description, impact,
        responsibleName, identifiedDate, resolutionDeadline, containmentAction, status, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      auth.organizationId,
      projectId,
      project.unitId,
      category,
      description,
      String(req.body?.impact ?? ''),
      String(req.body?.responsibleName ?? auth.name),
      String(req.body?.identifiedDate ?? nowIso.slice(0, 10)),
      String(req.body?.resolutionDeadline ?? ''),
      String(req.body?.containmentAction ?? ''),
      String(req.body?.status ?? 'Aberto'),
      nowIso,
      nowIso,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'CRITICAL_POINT_CREATED',
      entityType: 'CriticalPoint',
      entityId: id,
      entityLabel: `${project.code} - ${category}`,
      details: description,
    });

    res.status(201).json(db.prepare('SELECT * FROM critical_points WHERE id = ?').get(id));
  });

  router.patch('/critical-points/:id', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare(
        `SELECT c.*, p.managerId FROM critical_points c
         JOIN projects p ON p.id = c.projectId
         WHERE c.id = ? AND c.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (
      !existing ||
      !canAccessProject(auth, {
        id: String(existing.projectId),
        unitId: String(existing.unitId),
        managerId: existing.managerId ? String(existing.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Ponto crítico não encontrado ou sem autorização.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const nextStatus = String(req.body?.status ?? existing.status);
    db.prepare(`
      UPDATE critical_points
      SET category = ?, description = ?, impact = ?, responsibleName = ?,
          identifiedDate = ?, resolutionDeadline = ?, containmentAction = ?, status = ?, updatedAt = ?
      WHERE id = ? AND organizationId = ?
    `).run(
      String(req.body?.category ?? existing.category),
      String(req.body?.description ?? existing.description).trim(),
      String(req.body?.impact ?? existing.impact),
      String(req.body?.responsibleName ?? existing.responsibleName),
      String(req.body?.identifiedDate ?? existing.identifiedDate),
      String(req.body?.resolutionDeadline ?? existing.resolutionDeadline),
      String(req.body?.containmentAction ?? existing.containmentAction),
      nextStatus,
      nowIso,
      id,
      auth.organizationId,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'CRITICAL_POINT_UPDATED',
      entityType: 'CriticalPoint',
      entityId: id,
      entityLabel: String(req.body?.category ?? existing.category),
      details: `Ponto crítico atualizado (${nextStatus}).`,
      previousValue: String(existing.status),
      newValue: nextStatus,
    });

    res.json(db.prepare('SELECT * FROM critical_points WHERE id = ?').get(id));
  });

  router.delete('/critical-points/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare(
        `SELECT c.id FROM critical_points c
         JOIN projects p ON p.id = c.projectId
         WHERE c.id = ? AND c.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId);
    if (!existing) {
      res.status(404).json({ message: 'Ponto crítico não encontrado em projeto ativo.' });
      return;
    }
    db.prepare('DELETE FROM critical_points WHERE id = ? AND organizationId = ?').run(id, auth.organizationId);
    res.json({ ok: true });
  });

  // Plano de Ação (inclui reprogramação de prazo com justificativa)
  router.post('/actions', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const projectId = String(req.body?.projectId ?? '').trim();
    const project = db
      .prepare('SELECT id, unitId, managerId, code FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(projectId, auth.organizationId) as
      | { id: string; unitId: string; managerId: string | null; code: string }
      | undefined;

    if (!project || !canAccessProject(auth, project)) {
      res.status(403).json({ message: 'Projeto não encontrado ou sem autorização.' });
      return;
    }

    const description = String(req.body?.description ?? '').trim();
    const dueDate = String(req.body?.dueDate ?? '').trim();
    if (!description || !dueDate) {
      res.status(400).json({ message: 'Descrição e prazo da ação são obrigatórios.' });
      return;
    }

    let code = String(req.body?.code ?? '').trim().toUpperCase();
    if (!code) {
      const countRow = db
        .prepare('SELECT COUNT(*) as c FROM action_plans WHERE organizationId = ?')
        .get(auth.organizationId) as { c: number };
      let seq = countRow.c + 1;
      while (
        db
          .prepare('SELECT id FROM action_plans WHERE organizationId = ? AND code = ?')
          .get(auth.organizationId, `ACT-${String(seq).padStart(3, '0')}`)
      ) {
        seq++;
      }
      code = `ACT-${String(seq).padStart(3, '0')}`;
    } else {
      const dup = db
        .prepare('SELECT id FROM action_plans WHERE organizationId = ? AND UPPER(code) = ?')
        .get(auth.organizationId, code);
      if (dup) {
        res.status(409).json({ message: `Já existe ação com o código "${code}".` });
        return;
      }
    }

    const id = generateId('act');
    const nowIso = new Date().toISOString();
    const status = String(req.body?.status ?? 'Não iniciada');

    db.prepare(`
      INSERT INTO action_plans (
        id, organizationId, code, description, projectId, unitId, responsibleId, responsibleName,
        priority, openDate, dueDate, status, completionPct, comments, evidence, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      auth.organizationId,
      code,
      description,
      projectId,
      project.unitId,
      req.body?.responsibleId ? String(req.body.responsibleId) : null,
      String(req.body?.responsibleName ?? auth.name),
      String(req.body?.priority ?? 'Média'),
      String(req.body?.openDate ?? nowIso.slice(0, 10)),
      dueDate,
      status,
      Math.min(100, Math.max(0, Number(req.body?.completionPct) || 0)),
      String(req.body?.comments ?? ''),
      String(req.body?.evidence ?? ''),
      nowIso,
      nowIso,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'ACTION_CREATED',
      entityType: 'ActionPlan',
      entityId: id,
      entityLabel: `${code} (${project.code})`,
      details: description,
    });

    const created = db.prepare('SELECT * FROM action_plans WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({
      ...created,
      status: resolveEffectiveActionStatus({
        dueDate: String(created.dueDate),
        status: String(created.status) as PortfolioSnapshot['actions'][number]['status'],
      }),
    });
  });

  router.patch('/actions/:id', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare(
        `SELECT a.*, p.managerId FROM action_plans a
         JOIN projects p ON p.id = a.projectId
         WHERE a.id = ? AND a.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (
      !existing ||
      !canAccessProject(auth, {
        id: String(existing.projectId),
        unitId: String(existing.unitId),
        managerId: existing.managerId ? String(existing.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Ação não encontrada ou sem autorização.' });
      return;
    }

    const nextDueDate = String(req.body?.dueDate ?? existing.dueDate).trim();
    const justification = String(req.body?.reprogrammingJustification ?? '').trim();
    if (nextDueDate !== existing.dueDate && !justification) {
      res.status(400).json({ message: 'Para reprogramar o prazo da ação, informe a justificativa.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const nextStatus = String(req.body?.status ?? existing.status);
    const nextPct =
      nextStatus === 'Concluída'
        ? 100
        : Math.min(100, Math.max(0, Number(req.body?.completionPct ?? existing.completionPct) || 0));

    db.exec('BEGIN');
    try {
      if (nextDueDate !== existing.dueDate) {
        db.prepare(`
          INSERT INTO action_reprogrammings (id, organizationId, actionId, previousDueDate, newDueDate, justification, changedByName, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(generateId('rep'), auth.organizationId, id, String(existing.dueDate), nextDueDate, justification, auth.name, nowIso);
      }

      db.prepare(`
        UPDATE action_plans
        SET description = ?, responsibleName = ?, priority = ?, dueDate = ?,
            status = ?, completionPct = ?, comments = ?, evidence = ?, updatedAt = ?
        WHERE id = ? AND organizationId = ?
      `).run(
        String(req.body?.description ?? existing.description).trim(),
        String(req.body?.responsibleName ?? existing.responsibleName),
        String(req.body?.priority ?? existing.priority),
        nextDueDate,
        nextStatus,
        nextPct,
        String(req.body?.comments ?? existing.comments),
        String(req.body?.evidence ?? existing.evidence),
        nowIso,
        id,
        auth.organizationId,
      );

      recordAudit(db, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
        actionType:
          nextDueDate !== existing.dueDate
            ? 'ACTION_REPROGRAMMED'
            : nextStatus === 'Concluída'
              ? 'ACTION_COMPLETED'
              : 'ACTION_UPDATED',
        entityType: 'ActionPlan',
        entityId: id,
        entityLabel: String(existing.code),
        details:
          nextDueDate !== existing.dueDate
            ? `Prazo reprogramado de ${existing.dueDate} para ${nextDueDate}. Justificativa: ${justification}`
            : `Ação atualizada (${nextStatus}, ${nextPct}%).`,
        previousValue: `${existing.status} / ${existing.dueDate}`,
        newValue: `${nextStatus} / ${nextDueDate}`,
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Update action error:', err);
      res.status(500).json({ message: 'Erro ao atualizar ação.' });
      return;
    }

    const updated = db.prepare('SELECT * FROM action_plans WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({
      ...updated,
      status: resolveEffectiveActionStatus({
        dueDate: String(updated.dueDate),
        status: String(updated.status) as PortfolioSnapshot['actions'][number]['status'],
      }),
    });
  });

  router.delete('/actions/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare(
        `SELECT a.id FROM action_plans a
         JOIN projects p ON p.id = a.projectId
         WHERE a.id = ? AND a.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId);
    if (!existing) {
      res.status(404).json({ message: 'Ação não encontrada em projeto ativo.' });
      return;
    }
    db.prepare('DELETE FROM action_plans WHERE id = ? AND organizationId = ?').run(id, auth.organizationId);
    res.json({ ok: true });
  });

  // Decisões da Diretoria
  router.post('/decisions', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const projectId = String(req.body?.projectId ?? '').trim();
    const project = db
      .prepare('SELECT id, unitId, managerId, code FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(projectId, auth.organizationId) as
      | { id: string; unitId: string; managerId: string | null; code: string }
      | undefined;

    if (!project || !canAccessProject(auth, project)) {
      res.status(403).json({ message: 'Projeto não encontrado ou sem autorização.' });
      return;
    }

    const description = String(req.body?.description ?? '').trim();
    if (!description) {
      res.status(400).json({ message: 'Descrição da decisão necessária é obrigatória.' });
      return;
    }

    const id = generateId('dec');
    const nowIso = new Date().toISOString();
    const isAdmin = auth.role === 'ADMINISTRATIVO';
    const status = isAdmin ? String(req.body?.status ?? 'Pendente') : 'Pendente';

    db.prepare(`
      INSERT INTO board_decisions (
        id, organizationId, projectId, description, justification, nonDecisionImpact,
        requesterName, requestDate, deliberationDeadline, deciderName, decisionTaken,
        decisionDate, status, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      auth.organizationId,
      projectId,
      description,
      String(req.body?.justification ?? ''),
      String(req.body?.nonDecisionImpact ?? ''),
      String(req.body?.requesterName ?? '').trim() || auth.name,
      String(req.body?.requestDate ?? nowIso.slice(0, 10)),
      String(req.body?.deliberationDeadline ?? ''),
      String(req.body?.deciderName ?? 'Diretoria Executiva'),
      isAdmin ? String(req.body?.decisionTaken ?? '') : '',
      isAdmin ? String(req.body?.decisionDate ?? '') : '',
      status,
      nowIso,
      nowIso,
    );

    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'DECISION_REQUESTED',
      entityType: 'BoardDecision',
      entityId: id,
      entityLabel: `${project.code} - Decisão`,
      details: description,
    });

    res.status(201).json(db.prepare('SELECT * FROM board_decisions WHERE id = ?').get(id));
  });

  router.patch('/decisions/:id', requireEditor, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const id = String(req.params.id);
    const existing = db
      .prepare(
        `SELECT d.*, p.unitId, p.managerId FROM board_decisions d
         JOIN projects p ON p.id = d.projectId
         WHERE d.id = ? AND d.organizationId = ? AND p.deletedAt IS NULL`,
      )
      .get(id, auth.organizationId) as Record<string, unknown> | undefined;

    if (
      !existing ||
      !canAccessProject(auth, {
        id: String(existing.projectId),
        unitId: String(existing.unitId),
        managerId: existing.managerId ? String(existing.managerId) : null,
      })
    ) {
      res.status(403).json({ message: 'Decisão não encontrada ou sem autorização.' });
      return;
    }

    const isAdmin = auth.role === 'ADMINISTRATIVO';
    if (!isAdmin && req.body?.status && req.body.status !== existing.status) {
      res.status(403).json({ message: 'Somente o perfil ADMINISTRATIVO pode deliberar ou alterar o status da decisão.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const nextStatus = isAdmin ? String(req.body?.status ?? existing.status) : String(existing.status);
    const nextDecisionTaken = isAdmin ? String(req.body?.decisionTaken ?? existing.decisionTaken) : String(existing.decisionTaken);
    const nextDecisionDate = isAdmin
      ? String(
          req.body?.decisionDate ||
            (['Aprovada', 'Rejeitada', 'Concluída'].includes(nextStatus) && !existing.decisionDate
              ? nowIso.slice(0, 10)
              : existing.decisionDate),
        )
      : String(existing.decisionDate);

    const nextRequesterName =
      req.body?.requesterName !== undefined
        ? String(req.body.requesterName).trim() || String(existing.requesterName || auth.name)
        : String(existing.requesterName || auth.name);

    db.prepare(`
      UPDATE board_decisions
      SET description = ?, justification = ?, nonDecisionImpact = ?, requesterName = ?, deliberationDeadline = ?,
          deciderName = ?, decisionTaken = ?, decisionDate = ?, status = ?, updatedAt = ?
      WHERE id = ? AND organizationId = ?
    `).run(
      String(req.body?.description ?? existing.description).trim(),
      String(req.body?.justification ?? existing.justification),
      String(req.body?.nonDecisionImpact ?? existing.nonDecisionImpact),
      nextRequesterName,
      String(req.body?.deliberationDeadline ?? existing.deliberationDeadline),
      isAdmin ? String(req.body?.deciderName ?? existing.deciderName) : String(existing.deciderName),
      nextDecisionTaken,
      nextDecisionDate,
      nextStatus,
      nowIso,
      id,
      auth.organizationId,
    );

    const requesterChanged = nextRequesterName !== String(existing.requesterName ?? '');
    recordAudit(db, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'DECISION_UPDATED',
      entityType: 'BoardDecision',
      entityId: id,
      entityLabel: String(req.body?.description ?? existing.description).slice(0, 60),
      details: requesterChanged
        ? `Decisão atualizada (${nextStatus}). Solicitante alterado de "${existing.requesterName}" para "${nextRequesterName}".`
        : `Decisão atualizada (${nextStatus}).`,
      previousValue: String(existing.status),
      newValue: nextStatus,
    });

    res.json(db.prepare('SELECT * FROM board_decisions WHERE id = ?').get(id));
  });

  // Financeiro (Fórmulas obrigatórias no servidor + histórico)
  router.put('/financials/:projectId', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const projectId = String(req.params.projectId);
    const project = db
      .prepare('SELECT * FROM projects WHERE id = ? AND organizationId = ? AND deletedAt IS NULL')
      .get(projectId, auth.organizationId) as Record<string, unknown> | undefined;

    if (!project) {
      res.status(404).json({ message: 'Projeto não encontrado.' });
      return;
    }

    const currency = String(req.body?.currency ?? project.currency).trim().toUpperCase();
    const manualRemainingOverride = Boolean(req.body?.manualRemainingOverride);
    const calc = calculateFinancialMetrics({
      budget: Number(req.body?.budget) || 0,
      ytdBooked: Number(req.body?.ytdBooked) || 0,
      committed: Number(req.body?.committed) || 0,
      remainingToCommit: Number(req.body?.remainingToCommit) || 0,
      manualRemainingOverride,
    });
    const note = String(req.body?.note ?? 'Atualização financeira manual').trim();
    const nowIso = new Date().toISOString();

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO project_financials (
          id, organizationId, projectId, currency, budget, ytdBooked, committed,
          remainingToCommit, manualRemainingOverride, forecast, expectedDeviation, updatedByName, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(organizationId, projectId) DO UPDATE SET
          currency = excluded.currency,
          budget = excluded.budget,
          ytdBooked = excluded.ytdBooked,
          committed = excluded.committed,
          remainingToCommit = excluded.remainingToCommit,
          manualRemainingOverride = excluded.manualRemainingOverride,
          forecast = excluded.forecast,
          expectedDeviation = excluded.expectedDeviation,
          updatedByName = excluded.updatedByName,
          updatedAt = excluded.updatedAt
      `).run(
        generateId('fin'),
        auth.organizationId,
        projectId,
        currency,
        calc.budget,
        calc.ytdBooked,
        calc.committed,
        calc.remainingToCommit,
        manualRemainingOverride ? 1 : 0,
        calc.forecast,
        calc.expectedDeviation,
        auth.name,
        nowIso,
      );

      db.prepare(`
        INSERT INTO financial_history (
          id, organizationId, projectId, currency, budget, ytdBooked, committed,
          remainingToCommit, forecast, expectedDeviation, source, changedByName, note, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Manual', ?, ?, ?)
      `).run(
        generateId('fh'),
        auth.organizationId,
        projectId,
        currency,
        calc.budget,
        calc.ytdBooked,
        calc.committed,
        calc.remainingToCommit,
        calc.forecast,
        calc.expectedDeviation,
        auth.name,
        note,
        nowIso,
      );

      const finPct = calc.budget > 0 ? Math.min(100, Math.round((calc.ytdBooked / calc.budget) * 100)) : 0;
      db.prepare('UPDATE projects SET approvedBudget = ?, currency = ?, financialProgress = ?, updatedAt = ? WHERE id = ?')
        .run(calc.budget, currency, finPct, nowIso, projectId);

      recordAudit(db, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
        actionType: 'FINANCIAL_UPDATED',
        entityType: 'ProjectFinancial',
        entityId: projectId,
        entityLabel: `${project.code} - ${project.name}`,
        details: `Financeiro atualizado (${currency}): Budget=${calc.budget}, YTD=${calc.ytdBooked}, Committed=${calc.committed}, Forecast=${calc.forecast}, Desvio=${calc.expectedDeviation}.`,
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Update financial error:', err);
      res.status(500).json({ message: 'Erro ao atualizar dados financeiros.' });
      return;
    }

    const updated = db
      .prepare('SELECT * FROM project_financials WHERE organizationId = ? AND projectId = ?')
      .get(auth.organizationId, projectId) as Record<string, unknown>;
    res.json({ ...updated, manualRemainingOverride: Number(updated.manualRemainingOverride) === 1 });
  });

  router.post('/financials/import', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) {
      res.status(400).json({ message: 'Nenhuma linha válida enviada para importação.' });
      return;
    }

    const nowIso = new Date().toISOString();
    let updatedCount = 0;
    const errors: string[] = [];

    db.exec('BEGIN');
    try {
      for (const rawRow of rows) {
        const projectCode = String(rawRow?.projectCode ?? '').trim().toUpperCase();
        if (!projectCode) continue;
        const project = db
          .prepare('SELECT * FROM projects WHERE organizationId = ? AND UPPER(code) = ? AND deletedAt IS NULL')
          .get(auth.organizationId, projectCode) as Record<string, unknown> | undefined;

        if (!project) {
          errors.push(`Projeto ativo "${projectCode}" não encontrado nesta organização.`);
          continue;
        }

        const currency = String(rawRow?.currency ?? project.currency).trim().toUpperCase();
        const manualRemainingOverride =
          rawRow?.remainingToCommit !== undefined &&
          rawRow?.remainingToCommit !== null &&
          rawRow?.remainingToCommit !== '';

        const calc = calculateFinancialMetrics({
          budget: Number(rawRow?.budget) || 0,
          ytdBooked: Number(rawRow?.ytdBooked) || 0,
          committed: Number(rawRow?.committed) || 0,
          remainingToCommit: manualRemainingOverride ? Number(rawRow?.remainingToCommit) || 0 : undefined,
          manualRemainingOverride,
        });

        db.prepare(`
          INSERT INTO project_financials (
            id, organizationId, projectId, currency, budget, ytdBooked, committed,
            remainingToCommit, manualRemainingOverride, forecast, expectedDeviation, updatedByName, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(organizationId, projectId) DO UPDATE SET
            currency = excluded.currency,
            budget = excluded.budget,
            ytdBooked = excluded.ytdBooked,
            committed = excluded.committed,
            remainingToCommit = excluded.remainingToCommit,
            manualRemainingOverride = excluded.manualRemainingOverride,
            forecast = excluded.forecast,
            expectedDeviation = excluded.expectedDeviation,
            updatedByName = excluded.updatedByName,
            updatedAt = excluded.updatedAt
        `).run(
          generateId('fin'),
          auth.organizationId,
          String(project.id),
          currency,
          calc.budget,
          calc.ytdBooked,
          calc.committed,
          calc.remainingToCommit,
          manualRemainingOverride ? 1 : 0,
          calc.forecast,
          calc.expectedDeviation,
          auth.name,
          nowIso,
        );

        db.prepare(`
          INSERT INTO financial_history (
            id, organizationId, projectId, currency, budget, ytdBooked, committed,
            remainingToCommit, forecast, expectedDeviation, source, changedByName, note, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Importação Excel', ?, 'Atualização em lote via planilha', ?)
        `).run(
          generateId('fh'),
          auth.organizationId,
          String(project.id),
          currency,
          calc.budget,
          calc.ytdBooked,
          calc.committed,
          calc.remainingToCommit,
          calc.forecast,
          calc.expectedDeviation,
          auth.name,
          nowIso,
        );

        const finPct = calc.budget > 0 ? Math.min(100, Math.round((calc.ytdBooked / calc.budget) * 100)) : 0;
        db.prepare('UPDATE projects SET approvedBudget = ?, currency = ?, financialProgress = ?, updatedAt = ? WHERE id = ?')
          .run(calc.budget, currency, finPct, nowIso, String(project.id));

        updatedCount++;
      }

      recordAudit(db, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        userName: auth.name,
        userRole: auth.role,
        actionType: 'FINANCIAL_EXCEL_IMPORT',
        entityType: 'ProjectFinancial',
        entityId: auth.organizationId,
        entityLabel: 'Importação Excel',
        details: `${updatedCount} projeto(s) atualizados via importação Excel.${errors.length ? ` Avisos: ${errors.join('; ')}` : ''}`,
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Excel import error:', err);
      res.status(500).json({ message: 'Erro ao importar dados financeiros.' });
      return;
    }

    res.json({ updatedCount, errors });
  });

  // Backup completo da organização
  router.get('/admin/backup', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const auth = req.auth!;
    const db = getDb(auth.env);
    const orgId = auth.organizationId;

    const backup = {
      exportedAt: new Date().toISOString(),
      environment: auth.env,
      organizationId: orgId,
      organization: db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId),
      units: db.prepare('SELECT * FROM units WHERE organizationId = ?').all(orgId),
      exchangeRates: db.prepare('SELECT * FROM exchange_rates WHERE organizationId = ?').all(orgId),
      programs: db.prepare('SELECT * FROM programs WHERE organizationId = ?').all(orgId),
      projects: db.prepare('SELECT * FROM projects WHERE organizationId = ?').all(orgId),
      deliverables: db.prepare('SELECT * FROM project_deliverables WHERE organizationId = ?').all(orgId),
      risks: db.prepare('SELECT * FROM project_risks WHERE organizationId = ?').all(orgId),
      weeklyUpdates: db.prepare('SELECT * FROM weekly_updates WHERE organizationId = ?').all(orgId),
      executiveSummaries: db.prepare('SELECT * FROM executive_summaries WHERE organizationId = ?').all(orgId),
      criticalPoints: db.prepare('SELECT * FROM critical_points WHERE organizationId = ?').all(orgId),
      actions: db.prepare('SELECT * FROM action_plans WHERE organizationId = ?').all(orgId),
      decisions: db.prepare('SELECT * FROM board_decisions WHERE organizationId = ?').all(orgId),
      financials: db.prepare('SELECT * FROM project_financials WHERE organizationId = ?').all(orgId),
      generatedReports: db.prepare('SELECT * FROM generated_reports WHERE organizationId = ?').all(orgId),
    };

    recordAudit(db, {
      organizationId: orgId,
      userId: auth.userId,
      userName: auth.name,
      userRole: auth.role,
      actionType: 'BACKUP_EXPORTED',
      entityType: 'Organization',
      entityId: orgId,
      entityLabel: 'Backup Corporativo',
      details: `Backup JSON exportado no ambiente ${auth.env}.`,
    });

    res.json(backup);
  });

  return router;
}
