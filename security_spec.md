# ActivePMO Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Tenant Isolation**: Every domain entity (`units`, `programs`, `projects`, `deliverables`, `risks`, `weeklyUpdates`, `criticalPoints`, `actions`, `decisions`, `financials`, `auditLogs`, `generatedReports`) is nested under `/organizations/{orgId}/...` and gated by active membership verification in `/organizations/{orgId}/members/{request.auth.uid}`.
2. **Verified Identity**: Standard read/write operations on tenant resources require `request.auth != null && request.auth.token.email_verified == true`.
3. **RBAC Role Integrity**:
   - Users cannot self-assign `role: 'ADMINISTRATIVO'` on existing organizations or escalate their own role in `/organizations/{orgId}/members/{uid}`.
   - Only `ADMINISTRATIVO` can create/delete units, programs, projects, members, financials, or permanently delete a project from Trash (`deletedAt != null`).
   - `VISUALIZADOR` has read-only access, is blocked from mutating any domain document, and cannot read `/organizations/{orgId}/auditLogs`.
   - `USUÁRIO` cannot delete projects, access Trash restore/permanent delete, or modify financials.
4. **Two-Tier Administration & Approval Flow**:
   - New `OFFICIAL` organizations start with `status: 'PENDING'` and cannot self-assign active memberships. Only verified Platform Admins (`/admins/{uid}` or bootstrap email) can activate organizations and designate initial Org Admins.
   - `accessRequests` and `orgRequests` cannot be self-approved; Platform Admins (or Org Admins for their own tenant's `accessRequests`) assign explicit roles.
   - Suspended members or suspended organizations (`status == 'SUSPENDED'`) fail `isOrgMember(orgId)` immediately.
5. **Immutable Audit & History**: `auditLogs` (`userId == request.auth.uid`), `platformAuditLogs`, `financialHistory`, and `generatedReports` cannot be updated once created.
6. **PII Isolation**: Member email addresses live strictly in `/organizations/{orgId}/members/{memberUid}` (readable only by the owner UID, `ADMINISTRATIVO`, or Platform Admin). Non-PII selection lists live in `/organizations/{orgId}/directory/{memberUid}`.
7. **Temporal Integrity**: `createdAt` and `updatedAt` timestamps must match `request.time` via `serverTimestamp()`.

## 2. The "Dirty Dozen" Attack Payloads (Must Return `PERMISSION_DENIED`)
1. **Unauthenticated Organization Read**: `GET /organizations/org-1` with `auth == null`.
2. **Unverified Email Mutation**: `POST /organizations/org-1/units/u1` with `auth.token.email_verified == false`.
3. **Cross-Tenant Read**: User of `org-A` attempts `GET /organizations/org-B/projects/p1`.
4. **Self-Privilege Escalation**: `USUÁRIO` attempts `PATCH /organizations/org-1/members/{uid}` changing `role` to `'ADMINISTRATIVO'`.
5. **Viewer Write Attempt**: `VISUALIZADOR` attempts `POST /organizations/org-1/actions/a1`.
6. **PII Scraping**: `USUÁRIO` attempts `LIST /organizations/org-1/members` to read other users' emails.
7. **Shadow Ghost Field Injection**: Admin sends `{ ...validProject, isSuperVerified: true }` on `create` or `update`.
8. **ID Poisoning**: Creating `/organizations/org-1/projects/invalid id with spaces and 200 chars...`.
9. **Spoofed Audit User**: Creating `/organizations/org-1/auditLogs/a1` with `userId: 'other-uid'`.
10. **Client Timestamp Forgery**: Creating a unit with `createdAt: '2020-01-01T00:00:00Z'` instead of `request.time`.
11. **Direct Physical Project Delete Without Soft-Delete**: Admin calls `DELETE /organizations/org-1/projects/p1` when `deletedAt == null`.
12. **User Soft-Delete Attempt**: `USUÁRIO` attempts `PATCH /organizations/org-1/projects/p1` setting `deletedAt`.
13. **Viewer Audit Log Read**: `VISUALIZADOR` attempts `LIST /organizations/org-1/auditLogs`.
14. **Self-Approved Pending Org Membership**: Org requester attempts `POST /organizations/org-1/members/{uid}` on a `PENDING` `OFFICIAL` organization.
