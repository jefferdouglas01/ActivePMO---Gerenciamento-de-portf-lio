export type AppEnvironment = 'TEST' | 'OFFICIAL';

export type UserRole = 'ADMINISTRATIVO' | 'USUÁRIO' | 'VISUALIZADOR';

export type OrganizationStatus = 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED';

export type MemberStatus = 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED';

export type ApprovalRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export type UnitStatus = 'Ativa' | 'Inativa';

export type ProjectStatus =
  | 'Não iniciado'
  | 'No prazo'
  | 'Atenção'
  | 'Crítico'
  | 'Atrasado'
  | 'Concluído'
  | 'Suspenso';

export type ProjectPriority = 'Baixa' | 'Média' | 'Alta' | 'Crítica';

export type ProgramStatus =
  | 'Planejado'
  | 'Em andamento'
  | 'Atenção'
  | 'Crítico'
  | 'Concluído'
  | 'Suspenso';

export type CriticalPointCategory =
  | 'Prazo'
  | 'Custo'
  | 'Contratação'
  | 'Engenharia'
  | 'Suprimentos'
  | 'Execução'
  | 'HSE'
  | 'Operação'
  | 'Outros';

export type CriticalPointStatus = 'Aberto' | 'Em mitigação' | 'Escalado' | 'Resolvido';

export type ActionStatus =
  | 'Não iniciada'
  | 'Em andamento'
  | 'Vencida'
  | 'Concluída'
  | 'Cancelada';

export type DecisionStatus =
  | 'Pendente'
  | 'Aprovada'
  | 'Rejeitada'
  | 'Em andamento'
  | 'Concluída';

export const ORGANIZATION_TIMEZONES = [
  'America/Sao_Paulo',
  'America/Manaus',
  'America/Fortaleza',
  'America/Belem',
  'America/Cuiaba',
  'America/Rio_Branco',
  'America/New_York',
  'Europe/Lisbon',
  'Europe/London',
  'UTC',
] as const;

export interface Organization {
  id: string;
  code: string;
  name: string;
  taxId: string;
  segment: string;
  baseCurrency: string;
  currentPeriod: string;
  timezone?: string;
  status?: OrganizationStatus;
  env?: AppEnvironment;
  ownerUid?: string;
  requestedByUid?: string;
  requestedByName?: string;
  requestedByEmail?: string;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
  suspendedAt?: string | null;
  suspendedByUid?: string | null;
  suspensionReason?: string | null;
  onboardingCompleted: boolean;
  clientCompanyName?: string;
  clientLogoDataUrl?: string;
  clientLogoPath?: string;
  clientLogoUpdatedAt?: string | null;
  managingCompanyName?: string;
  managingLogoDataUrl?: string;
  managingLogoUpdatedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export type ReportTypeId =
  | 'weekly-consolidated'
  | 'portfolio-consolidated'
  | 'by-unit'
  | 'by-project'
  | 'financial-portfolio'
  | 'critical-points'
  | 'action-plan'
  | 'board-decisions';

export interface GeneratedReportRecord {
  id: string;
  organizationId: string;
  documentCode: string;
  reportType: ReportTypeId;
  reportTitle: string;
  referencePeriod: string;
  unitId: string;
  unitLabel: string;
  clientCompanyName: string;
  clientLogoDataUrl: string;
  managingCompanyName: string;
  managingLogoDataUrl: string;
  payloadJson: string;
  generatedById: string;
  generatedByName: string;
  generatedAt: string;
}

export interface Unit {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  description: string;
  responsibleName: string;
  status: UnitStatus;
  createdAt: string;
}

export interface UserAccount {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  status?: MemberStatus;
  canExport: boolean;
  unitIds: string[];
  projectIds: string[];
  lastAccess: string | null;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAt?: string | null;
  suspendedAt?: string | null;
  suspendedByUid?: string | null;
  suspensionReason?: string | null;
  createdAt: string;
}

export interface ExchangeRate {
  id: string;
  organizationId: string;
  currency: string;
  rateToBase: number;
  updatedAt: string;
  updatedBy: string;
}

export interface Program {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  description: string;
  unitId: string;
  sponsor: string;
  managerName: string;
  startDate: string;
  expectedEndDate: string;
  status: ProgramStatus;
  approvedBudget: number;
  currency: string;
  createdAt: string;
}

export interface Project {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  unitId: string;
  programId: string | null;
  description: string;
  managerId: string | null;
  managerName: string;
  sponsor: string;
  startDate: string;
  expectedEndDate: string;
  baselineStartDate?: string;
  baselineEndDate?: string;
  approvedBudget: number;
  currency: string;
  priority: ProjectPriority;
  status: ProjectStatus;
  physicalProgress: number;
  financialProgress: number;
  archived: boolean;
  deletedAt?: string | null;
  deletedById?: string | null;
  deletedByName?: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface ProjectDeliverable {
  id: string;
  organizationId: string;
  projectId: string;
  title: string;
  dueDate: string;
  status: 'Pendente' | 'Em andamento' | 'Concluída' | 'Atrasada';
  ownerName: string;
  completionPct: number;
  createdAt: string;
}

export interface ProjectRisk {
  id: string;
  organizationId: string;
  projectId: string;
  title: string;
  category: string;
  probability: 'Baixa' | 'Média' | 'Alta';
  impact: 'Baixo' | 'Médio' | 'Alto';
  mitigationPlan: string;
  ownerName: string;
  status: 'Monitorado' | 'Ativo' | 'Mitigado' | 'Materializado';
  createdAt: string;
}

export interface WeeklyUpdate {
  id: string;
  organizationId: string;
  projectId: string;
  referencePeriod: string;
  referenceDate: string;
  status: ProjectStatus;
  physicalProgress: number;
  financialProgress: number;
  activitiesDone: string;
  nextActivities: string;
  relevantFacts: string;
  difficulties: string;
  criticalPointsSummary: string;
  risksSummary: string;
  neededActions: string;
  decisionNeeds: string;
  updatedById: string;
  updatedByName: string;
  pmoComment: string;
  correctionRequested: boolean;
  correctionNote: string;
  createdAt: string;
}

export interface ExecutiveSummary {
  id: string;
  organizationId: string;
  referencePeriod: string;
  mainEvents: string;
  keyAdvances: string;
  deviations: string;
  criticalProjectsNote: string;
  managementPriorities: string;
  boardInterventions: string;
  updatedByName: string;
  updatedAt: string;
}

export interface CriticalPoint {
  id: string;
  organizationId: string;
  projectId: string;
  unitId: string;
  category: CriticalPointCategory;
  description: string;
  impact: string;
  responsibleName: string;
  identifiedDate: string;
  resolutionDeadline: string;
  containmentAction: string;
  status: CriticalPointStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ActionPlan {
  id: string;
  organizationId: string;
  code: string;
  description: string;
  projectId: string;
  unitId: string;
  responsibleId: string | null;
  responsibleName: string;
  priority: ProjectPriority;
  openDate: string;
  dueDate: string;
  status: ActionStatus;
  completionPct: number;
  comments: string;
  evidence: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActionReprogramming {
  id: string;
  organizationId: string;
  actionId: string;
  previousDueDate: string;
  newDueDate: string;
  justification: string;
  changedByName: string;
  createdAt: string;
}

export interface BoardDecision {
  id: string;
  organizationId: string;
  projectId: string;
  description: string;
  justification: string;
  nonDecisionImpact: string;
  requesterName: string;
  requestDate: string;
  deliberationDeadline: string;
  deciderName: string;
  decisionTaken: string;
  decisionDate: string;
  status: DecisionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFinancial {
  id: string;
  organizationId: string;
  projectId: string;
  currency: string;
  budget: number;
  ytdBooked: number;
  committed: number;
  remainingToCommit: number;
  manualRemainingOverride: boolean;
  forecast: number;
  expectedDeviation: number;
  updatedByName: string;
  updatedAt: string;
}

export interface FinancialHistoryEntry {
  id: string;
  organizationId: string;
  projectId: string;
  currency: string;
  budget: number;
  ytdBooked: number;
  committed: number;
  remainingToCommit: number;
  forecast: number;
  expectedDeviation: number;
  source: 'Manual' | 'Importação Excel' | 'Inicial';
  changedByName: string;
  note: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  organizationId: string;
  userId: string;
  userName: string;
  userRole: string;
  actionType: string;
  entityType: string;
  entityId: string;
  entityLabel: string;
  details: string;
  previousValue: string;
  newValue: string;
  createdAt: string;
}

export interface OrgApprovalRequest {
  id: string;
  organizationId: string;
  orgCode: string;
  orgName: string;
  taxId?: string;
  segment?: string;
  baseCurrency: string;
  timezone: string;
  env: AppEnvironment;
  requesterUid: string;
  requesterName: string;
  requesterEmail: string;
  authMethod?: string;
  status: ApprovalRequestStatus;
  designatedAdminUid?: string | null;
  designatedAdminRole?: UserRole | null;
  reviewedByUid?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  decisionJustification?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccessRequest {
  id: string;
  organizationId: string;
  orgCode: string;
  orgName: string;
  env: AppEnvironment;
  requestType: 'NEW_ORG_FIRST_ACCESS' | 'JOIN_EXISTING_ORG' | string;
  requesterUid: string;
  requesterName: string;
  requesterEmail: string;
  authMethod?: string;
  requesterNote?: string;
  status: ApprovalRequestStatus;
  assignedRole?: UserRole | null;
  canExport?: boolean;
  unitIds?: string[];
  projectIds?: string[];
  reviewedByUid?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  decisionJustification?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformSettings {
  id: string;
  defaultTimezone: string;
  allowPublicOrgRegistration: boolean;
  allowPublicAccessRequests: boolean;
  platformName?: string;
  supportEmail?: string;
  updatedByUid?: string;
  updatedByName?: string;
  updatedAt: string;
}

export interface PlatformNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  organizationId?: string;
  orgName?: string;
  relatedId?: string;
  actorName?: string;
  read: boolean;
  readAt?: string | null;
  readByUid?: string | null;
  createdAt: string;
}

export interface OrgNotification {
  id: string;
  organizationId: string;
  targetUid?: string | null;
  targetRole?: UserRole | null;
  type: string;
  title: string;
  message: string;
  relatedId?: string;
  actorName?: string;
  read: boolean;
  readAt?: string | null;
  createdAt: string;
}

export interface PlatformAuditLog {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  organizationId?: string;
  orgName?: string;
  actionType: string;
  entityType: string;
  entityId: string;
  entityLabel: string;
  details: string;
  previousValue?: string;
  newValue?: string;
  justification?: string;
  createdAt: string;
}

export interface PendingAccessResolution {
  status: 'PENDING' | 'REJECTED' | 'SUSPENDED' | 'NO_MEMBERSHIP';
  reason?: string;
  orgName?: string;
  orgCode?: string;
  orgStatus?: OrganizationStatus;
  memberStatus?: MemberStatus;
  orgRequests: OrgApprovalRequest[];
  accessRequests: AccessRequest[];
}

export interface PlatformConsoleSnapshot {
  organizations: Organization[];
  orgRequests: OrgApprovalRequest[];
  accessRequests: AccessRequest[];
  settings: PlatformSettings;
  notifications: PlatformNotification[];
  auditLogs: PlatformAuditLog[];
  membersByOrg: Record<string, UserAccount[]>;
}

export interface PortfolioSnapshot {
  organization: Organization;
  units: Unit[];
  users: UserAccount[];
  exchangeRates: ExchangeRate[];
  programs: Program[];
  projects: Project[];
  trashedProjects: Project[];
  deliverables: ProjectDeliverable[];
  risks: ProjectRisk[];
  weeklyUpdates: WeeklyUpdate[];
  executiveSummaries: ExecutiveSummary[];
  criticalPoints: CriticalPoint[];
  actions: ActionPlan[];
  actionReprogrammings: ActionReprogramming[];
  decisions: BoardDecision[];
  financials: ProjectFinancial[];
  financialHistory: FinancialHistoryEntry[];
  auditLogs: AuditLog[];
  generatedReports?: GeneratedReportRecord[];
  accessRequests?: AccessRequest[];
  notifications?: OrgNotification[];
}

export interface TrashedProjectDetails {
  project: Project & {
    unitCode?: string;
    unitName?: string;
    programCode?: string | null;
    programName?: string | null;
  };
  financial: ProjectFinancial | null;
  financialHistory: FinancialHistoryEntry[];
  deliverables: ProjectDeliverable[];
  risks: ProjectRisk[];
  weeklyUpdates: WeeklyUpdate[];
  criticalPoints: CriticalPoint[];
  actions: ActionPlan[];
  decisions: BoardDecision[];
  relatedCounts: {
    deliverables: number;
    risks: number;
    weeklyUpdates: number;
    criticalPoints: number;
    actions: number;
    actionReprogrammings: number;
    decisions: number;
    financialRecords: number;
    financialHistory: number;
    total: number;
  };
}

export interface DashboardFilters {
  referencePeriod: string;
  unitId: string; // 'ALL' or unit.id
  programId: string; // 'ALL' or program.id
  projectId: string; // 'ALL' or project.id
  responsible: string; // 'ALL' or managerName
  status: string; // 'ALL' or ProjectStatus
}

export const PROJECT_STATUSES: ProjectStatus[] = [
  'Não iniciado',
  'No prazo',
  'Atenção',
  'Crítico',
  'Atrasado',
  'Concluído',
  'Suspenso',
];

export const PROGRAM_STATUSES: ProgramStatus[] = [
  'Planejado',
  'Em andamento',
  'Atenção',
  'Crítico',
  'Concluído',
  'Suspenso',
];

export const CRITICAL_CATEGORIES: CriticalPointCategory[] = [
  'Prazo',
  'Custo',
  'Contratação',
  'Engenharia',
  'Suprimentos',
  'Execução',
  'HSE',
  'Operação',
  'Outros',
];

export const ACTION_STATUSES: ActionStatus[] = [
  'Não iniciada',
  'Em andamento',
  'Vencida',
  'Concluída',
  'Cancelada',
];

export const DECISION_STATUSES: DecisionStatus[] = [
  'Pendente',
  'Aprovada',
  'Rejeitada',
  'Em andamento',
  'Concluída',
];

export const CURRENCIES = ['BRL', 'USD', 'EUR', 'GBP'] as const;

export function calculateExpectedDeviation(budget: number, forecast: number): number {
  const safeBudget = Number.isFinite(budget) ? budget : 0;
  const safeForecast = Number.isFinite(forecast) ? forecast : 0;
  return safeBudget - safeForecast;
}

export function calculateFinancialMetrics(params: {
  budget: number;
  ytdBooked: number;
  committed: number;
  remainingToCommit?: number;
  manualRemainingOverride: boolean;
}) {
  const budget = Number.isFinite(params.budget) ? params.budget : 0;
  const ytdBooked = Number.isFinite(params.ytdBooked) ? params.ytdBooked : 0;
  const committed = Number.isFinite(params.committed) ? params.committed : 0;
  const remainingToCommit = params.manualRemainingOverride
    ? Number.isFinite(params.remainingToCommit)
      ? Number(params.remainingToCommit)
      : 0
    : Math.max(0, budget - committed);

  // Regra obrigatória: Forecast = Committed + Remaining to Commit (YTD nunca somado ao Committed)
  const forecast = committed + remainingToCommit;
  // Regra oficial: Desvio Esperado = Budget - Forecast (> 0 economia/positivo, < 0 estouro/negativo)
  const expectedDeviation = calculateExpectedDeviation(budget, forecast);

  return {
    budget,
    ytdBooked,
    committed,
    remainingToCommit,
    forecast,
    expectedDeviation,
  };
}

export function isActionOverdue(action: Pick<ActionPlan, 'dueDate' | 'status'>, todayIso?: string): boolean {
  if (action.status === 'Concluída' || action.status === 'Cancelada') return false;
  if (action.status === 'Vencida') return true;
  if (!action.dueDate) return false;
  const today = todayIso ?? new Date().toISOString().slice(0, 10);
  return action.dueDate < today;
}

export function resolveEffectiveActionStatus(action: Pick<ActionPlan, 'dueDate' | 'status'>, todayIso?: string): ActionStatus {
  if (action.status === 'Concluída' || action.status === 'Cancelada') return action.status;
  if (isActionOverdue(action, todayIso)) return 'Vencida';
  return action.status;
}
