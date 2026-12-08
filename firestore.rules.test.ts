/**
 * Payload-First Security Test Matrix for ActivePMO Firestore Rules
 * Validates expected ALLOW / PERMISSION_DENIED outcomes against the Eight Pillars.
 */

export interface SecurityTestCase {
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_SECURITY_TESTS: SecurityTestCase[] = [
  {
    name: '1. Unauthenticated Organization Read',
    operation: 'get',
    path: '/organizations/org-1',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Unverified Email Write',
    operation: 'create',
    path: '/organizations/org-1/units/u1',
    auth: { uid: 'user-admin', email: 'admin@org.com', email_verified: false },
    payload: { id: 'u1', organizationId: 'org-1', code: 'U1', name: 'Unit', status: 'Ativa' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Cross-Tenant Read',
    operation: 'get',
    path: '/organizations/org-b/projects/p1',
    auth: { uid: 'user-org-a', email: 'a@org.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Self Privilege Escalation on Member Doc',
    operation: 'update',
    path: '/organizations/org-1/members/user-regular',
    auth: { uid: 'user-regular', email: 'u@org.com', email_verified: true },
    payload: { role: 'ADMINISTRATIVO' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Viewer Write Blocked',
    operation: 'create',
    path: '/organizations/org-1/actions/act-1',
    auth: { uid: 'user-viewer', email: 'v@org.com', email_verified: true },
    payload: { id: 'act-1', organizationId: 'org-1', code: 'ACT-1', description: 'Test' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Non-Admin Member List PII Scraping',
    operation: 'list',
    path: '/organizations/org-1/members',
    auth: { uid: 'user-regular', email: 'u@org.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Shadow Ghost Field Injection',
    operation: 'create',
    path: '/organizations/org-1/units/u2',
    auth: { uid: 'user-admin', email: 'admin@org.com', email_verified: true },
    payload: { id: 'u2', organizationId: 'org-1', code: 'U2', name: 'Unit 2', status: 'Ativa', isVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Invalid Document ID Poisoning',
    operation: 'create',
    path: '/organizations/org-1/units/invalid unit id!',
    auth: { uid: 'user-admin', email: 'admin@org.com', email_verified: true },
    payload: { id: 'invalid unit id!', organizationId: 'org-1', code: 'U2', name: 'Unit 2', status: 'Ativa' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Spoofed Audit Log User ID',
    operation: 'create',
    path: '/organizations/org-1/auditLogs/aud-1',
    auth: { uid: 'user-regular', email: 'u@org.com', email_verified: true },
    payload: { id: 'aud-1', organizationId: 'org-1', userId: 'user-admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Client-Provided Timestamp Forgery',
    operation: 'create',
    path: '/organizations/org-1/units/u3',
    auth: { uid: 'user-admin', email: 'admin@org.com', email_verified: true },
    payload: { id: 'u3', organizationId: 'org-1', code: 'U3', name: 'Unit 3', status: 'Ativa', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Permanent Delete Blocked Without Soft Delete',
    operation: 'delete',
    path: '/organizations/org-1/projects/p-active',
    auth: { uid: 'user-admin', email: 'admin@org.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Regular User Soft-Delete Blocked',
    operation: 'update',
    path: '/organizations/org-1/projects/p-active',
    auth: { uid: 'user-regular', email: 'u@org.com', email_verified: true },
    payload: { deletedAt: '2026-12-06T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '13. Viewer Audit Log Read Blocked',
    operation: 'list',
    path: '/organizations/org-1/auditLogs',
    auth: { uid: 'user-viewer', email: 'v@org.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '14. Self-Approved Pending Org Membership Blocked',
    operation: 'create',
    path: '/organizations/org-official-1/members/requester-uid',
    auth: { uid: 'requester-uid', email: 'req@company.com', email_verified: true },
    payload: { id: 'requester-uid', organizationId: 'org-official-1', uid: 'requester-uid', role: 'ADMINISTRATIVO', active: true },
    expected: 'PERMISSION_DENIED',
  },
];
