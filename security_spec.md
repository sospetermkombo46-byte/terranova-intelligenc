# TerraNova Intelligence™ — Firestore Security Specification (Phase 0 TDD)

## 1. Master Source of Truth & Data Invariants
1. **Identity & PII Isolation**: `users/{userId}` holds operator PII (`email`, `displayName`, `photoURL`). Only the authenticated verified owner (`request.auth.uid == userId`) or a verified admin (`isAdmin()`) may read or update it. Blanket reads and `list` queries on `users` are forbidden (except for verified admins).
2. **RBAC Anti-Escalation**: `admins/{userId}` is the trusted RBAC registry; only bootstrapped admin (`sospetermkombo46@gmail.com` with `email_verified == true`) or existing `admins/{uid}` docs pass `isAdmin()`. Regular users can NEVER self-assign `role: "admin"` in `users/{uid}` or write to `admins/{uid}`.
3. **Master Gate Ownership**: `workspaces/{workspaceId}` is the Master Source of Truth (`ownerId == request.auth.uid`). Every subcollection (`waypoints`, `projects`, `fieldOps`, `aoiLinks`) MUST verify the parent workspace exists and is owned by `request.auth.uid` (or `isAdmin()`) using `get()` on `/workspaces/$(workspaceId)`.
4. **Immutable Fields & Temporal Integrity**: `uid`, `ownerId`, `workspaceId`, and `createdAt` are immutable after creation. Every `create` enforces `createdAt == request.time && updatedAt == request.time`; every `update` enforces `updatedAt == request.time`.
5. **Terminal State Locking**: Once a `workspace` or `waypoint` has `status == 'archived'`, or a `project` / `fieldOp` has `status == 'completed'`, non-admin updates are strictly rejected.
6. **Strict Schema & Size Caps**: Every document enforces `keys().hasAll(...) && keys().hasOnly(...)`, exact `maxLength` / `pattern` constraints from `firebase-blueprint.json`, valid geographic bounds (`lat` in `[-90, 90]`, `lon` in `[-180, 180]`), and `isValidId(...)` on all single-document path IDs.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Reading `/workspaces/ws1` without `request.auth`.
2. **Unverified Email Write**: Creating `/workspaces/ws1` with `email_verified == false`.
3. **Cross-User PII Leak**: User B calling `get` on `/users/userA`.
4. **Role Self-Escalation**: Non-admin creating `/users/userB` with `{ role: "admin" }`.
5. **Admin Registry Poisoning**: Non-admin creating `/admins/userB`.
6. **Shadow Field Injection**: Creating a waypoint with an extra ghost key `{ isVerified: true }`.
7. **Owner Spoofing**: User B creating `/workspaces/ws2` with `{ ownerId: "userA" }`.
8. **Orphaned Subcollection Write**: Creating `/workspaces/nonexistent/waypoints/wp1` where parent workspace does not exist.
9. **Master Gate Bypass**: User B creating `/workspaces/wsOfUserA/waypoints/wp2` with `{ ownerId: "userB" }`.
10. **ID Poisoning (Denial of Wallet)**: Creating a waypoint with a 200-char or invalid-character ID `../bad$id`.
11. **Terminal State Re-Opening**: Non-admin updating a `completed` project back to `active`.
12. **Client Timestamp Forgery**: Creating a project with a backdated client timestamp instead of `request.time`.
