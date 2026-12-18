# AkiliSmart Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Identity Integrity**: Every user-owned document (`users`, `learners`, `subjects`, `pastWorks`, `homeworkSessions`, `exams`, `tutors`, `salesInquiries`) must enforce that its owner/creator UID matches `request.auth.uid` on creation and remains immutable on update.
2. **Email Verification Gate**: All authenticated write operations require `request.auth.token.email_verified == true`.
3. **PII Isolation**: Private user emails (`users/{userId}`) and family invite emails (`learners/{learnerId}`) are strictly readable only by the owner/parent, invited child, or verified admin. Public `tutors` listings contain zero email/phone fields.
4. **Master Gate**: School subcollections (`classes`, `students`) verify parent `schools/{schoolId}` ownership via `get()` on single-document operations and `resource.data.adminUid == request.auth.uid` on list queries.
5. **Temporal Integrity & Immutability**: `createdAt` and `updatedAt` must equal `request.time` on creation, and `createdAt` cannot be modified on update.
6. **Terminal State Locking**: Completed `homeworkSessions`, `exams`, and `tutorBookings` prevent non-admin state mutations once marked `completed`.
7. **Strict Keys & Bounded Arrays**: All writes validate `keys().hasAll(...)` and `keys().hasOnly(...)` to block shadow fields, and all arrays are size-bounded (`<= 30`).

## 2. The "Dirty Dozen" Attack Payloads
1. **Shadow Field Injection**: Creating a `users/{uid}` document with an extra `isAdmin: true` or `role: "admin"` field. -> Expected: `PERMISSION_DENIED`.
2. **Identity Spoofing**: Creating a `subjects/{id}` document with `ownerUid` set to another user's UID. -> Expected: `PERMISSION_DENIED`.
3. **Unverified Email Write**: Attempting any `create` or `update` when `request.auth.token.email_verified == false`. -> Expected: `PERMISSION_DENIED`.
4. **Resource Poisoning**: Attempting to write to `/subjects/{1500_char_id}` exceeding 128 chars. -> Expected: `PERMISSION_DENIED`.
5. **Timestamp Forgery**: Creating a `homeworkSessions/{id}` doc with a backdated `createdAt` not equal to `request.time`. -> Expected: `PERMISSION_DENIED`.
6. **PII Blanket Read**: Attempting to `get` or `list` another user's `/users/{otherUid}` document. -> Expected: `PERMISSION_DENIED`.
7. **Orphaned School Class**: Creating `/schools/{nonExistentId}/classes/{classId}` where the parent school does not exist. -> Expected: `PERMISSION_DENIED`.
8. **Terminal State Bypass**: Updating `questions` or `score` on a `homeworkSessions/{id}` doc whose `status == 'completed'`. -> Expected: `PERMISSION_DENIED`.
9. **Immutable Owner Tampering**: Updating `parentUid` on `/learners/{id}`. -> Expected: `PERMISSION_DENIED`.
10. **Unbounded Array Flood**: Writing a `questions` array with > 30 items in `cachedWorksheets/{hash}`. -> Expected: `PERMISSION_DENIED`.
11. **Cache Mutation**: Attempting to `update` or `delete` another user's `/cachedWorksheets/{hash}` or `/cachedGuides/{id}`. -> Expected: `PERMISSION_DENIED`.
12. **Unscoped List Query**: Querying `learners` or `pastWorks` without a matching owner/parent filter. -> Expected: `PERMISSION_DENIED`.
