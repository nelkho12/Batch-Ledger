# BatchLedger Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Owner-Only Workspace Isolation**: Every plant workspace lives at `/plants/{plantId}` where `plantId == request.auth.uid` and `request.auth.token.email_verified == true`. No cross-user admin bypasses, hardcoded admin emails, or cross-user member collections exist. Users can read and write strictly their own data (`ownerUid == request.auth.uid`). Legacy `/plants/main` read access is permitted solely if `resource.data.ownerUid == request.auth.uid` during one-time migration into `/plants/{uid}`.
2. **Strict Schema & No Shadow Fields**: Every document in `materials`, `lots`, `recipes`, `recipes/{id}/approvals`, `recipes/{id}/revisions`, `jobOrders`, `jobOrders/{id}/eventLogs`, `batches`, `movements`, `scales`, `calibrationLogs`, `workstationUsers`, and `auditTrail` must pass a dedicated `isValid*` helper enforcing exact required keys (`hasAll`), exact allowed keys (`hasOnly`), string length bounds (`.size()`), regex-validated IDs (`^[a-zA-Z0-9_\\-]+$`), and bounded arrays.
3. **Immutable Ledger, Subcollections & Terminal State Locks**:
   - `StockMovement`, `AuditTrailEntry`, `ScaleCalibrationRecord`, `ProductionEventLog`, `RecipeApprovalHistoryEntry`, and `RecipeRevisionSnapshot` records are append-only (`create` allowed solely by the verified owner; `update` and `delete` blocked).
   - `BatchRun` records in terminal states (`Released`, `Rejected`, `Cancelled`), `JobOrder` records in terminal states (`Completed`, `Cancelled`), and `Recipe` records in `Archived` status are locked against subsequent modifications.
4. **Credential Isolation & Query-Enforced List Rules**: All `allow list` rules explicitly evaluate `existing().ownerUid == request.auth.uid` so every query must scope by `ownerUid == request.auth.uid`, protecting `workstationUsers` (including `pinHash`) and all manufacturing records from cross-user scraping.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Write**: Create `/plants/uid-1/materials/mat-1` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: Create `/plants/uid-1` with `email_verified: false` -> `PERMISSION_DENIED`.
3. **Cross-User Plant Access**: Read or list `/plants/victim-uid/workstationUsers` when signed in as `attacker-uid` -> `PERMISSION_DENIED`.
4. **Ghost / Shadow Field Injection**: Create `/plants/uid-1/materials/mat-1` including undeclared `"isAdminOverride": true` -> `PERMISSION_DENIED` (`keys().hasOnly(...)`).
5. **Owner Spoofing**: Create `/plants/uid-1/materials/mat-1` with `"ownerUid": "victim-uid-999"` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Create `/plants/uid-1/materials/invalid$id..slash` or 200-char ID -> `PERMISSION_DENIED` (`isValidId()`).
7. **Client Timestamp Forgery**: Create `/plants/uid-1/materials/mat-1` with `"createdAt"` set to a backdated client timestamp instead of `request.time` -> `PERMISSION_DENIED`.
8. **Immutable `ownerUid` Mutation**: Update `/plants/uid-1/materials/mat-1` changing `ownerUid` -> `PERMISSION_DENIED`.
9. **Terminal State Bypass**: Update a `BatchRun` with existing `status == "Released"` to `"In Progress"` -> `PERMISSION_DENIED`.
10. **Ledger & Subcollection Tampering**: Update or delete an existing `StockMovement`, `AuditTrailEntry`, `ProductionEventLog`, or `RecipeApprovalHistoryEntry` -> `PERMISSION_DENIED`.
11. **String Size / DoW Exhaustion**: Create a `RawMaterial` with a 10,000-character `name` -> `PERMISSION_DENIED` (`.size() <= 160`).
12. **Unfiltered Blanket List Scraping**: Issue an unfiltered `list` on `/plants/uid-1/workstationUsers` without `where('ownerUid', '==', uid)` -> `PERMISSION_DENIED` (`existing().ownerUid == request.auth.uid`).
