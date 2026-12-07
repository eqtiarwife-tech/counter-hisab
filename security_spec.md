# Security Specification: Tuhin Enterprise Hisab Nikash

## 1. Data Invariants
1. Every document under `/users/{userId}/...` belongs strictly to `userId`, and `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. `ownerId` inside every document must equal `request.auth.uid` on create and remain immutable on update.
3. `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update.
4. All document IDs (`userId`, `settingId`, `operatorId`, `overrideId`, `businessDate`, `saleId`, `expenseId`) must satisfy `isValidId()` (`^[a-zA-Z0-9_-]+$`, max 128 chars).
5. All string fields enforce explicit `.size()` bounds matching `firebase-blueprint.json`.
6. Arrays (`places`, `coaches`) enforce bounded sizes (`<= 200` / `<= 300`) and element type checks.
7. Numeric fields (`tickets`, `totalTaka`, `cashReceived`, `due`, `commission`, `amount`, `openingCash`, `defaultCommission`, `rate`) enforce valid types and realistic range bounds.
8. Unknown/shadow fields are rejected via `keys().hasAll(...)` + `keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read/write**: Attempting to read or write `/users/u1/sales/s1` with `auth == null`.
2. **Unverified email write**: Authenticated user with `email_verified: false` attempting to create a sale.
3. **Cross-tenant read/write**: User `u2` attempting to list or write `/users/u1/sales/s1`.
4. **OwnerId spoofing on create**: User `u1` creating `/users/u1/sales/s1` with `ownerId: "u2"`.
5. **OwnerId mutation on update**: User `u1` updating `/users/u1/sales/s1` to change `ownerId` to `"u2"`.
6. **Shadow field injection**: User `u1` creating `/users/u1/sales/s1` with extra field `isAdmin: true`.
7. **Timestamp forgery**: User `u1` creating `/users/u1/sales/s1` with client-forged `createdAt` not equal to `request.time`.
8. **Immutable createdAt tampering**: User `u1` updating `/users/u1/sales/s1` to modify `createdAt`.
9. **Path ID poisoning**: User `u1` writing `/users/u1/sales/bad$id!with*chars` or a 200-char document ID.
10. **String size exhaustion**: User `u1` writing a 5000-char `reason` in `/users/u1/expenses/e1`.
11. **Invalid enum / negative amount**: User `u1` writing `entryType: "hacked"` or `amount: -500` in `/users/u1/expenses/e1`.
12. **Unbounded array / type poisoning**: User `u1` writing `coaches: [123]` or `places` exceeding 200 items in settings.
