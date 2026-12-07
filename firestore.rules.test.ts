/**
 * Security Rule Verification Scenarios ("Dirty Dozen" Test Cases)
 * These test payloads document and verify that all 12 adversarial payloads
 * are rejected by firestore.rules.
 */
export const dirtyDozenSecurityCases = [
  {
    name: '1. Unauthenticated read/write',
    auth: null,
    path: '/users/u1/sales/s1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Unverified email write',
    auth: { uid: 'u1', token: { email_verified: false } },
    path: '/users/u1/sales/s1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Cross-tenant read/write',
    auth: { uid: 'u2', token: { email_verified: true } },
    path: '/users/u1/sales/s1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. OwnerId spoofing on create',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/sales/s1',
    payload: { ownerId: 'u2' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. OwnerId mutation on update',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/sales/s1',
    payload: { ownerId: 'u2' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Shadow field injection',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/sales/s1',
    payload: { ownerId: 'u1', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Timestamp forgery on create',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/sales/s1',
    payload: { ownerId: 'u1', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Immutable createdAt tampering on update',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/sales/s1',
    payload: { ownerId: 'u1', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Path ID poisoning',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/sales/bad$id!with*chars',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. String size exhaustion',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/expenses/e1',
    payload: { ownerId: 'u1', reason: 'x'.repeat(5000) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Invalid enum or negative amount',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/expenses/e1',
    payload: { ownerId: 'u1', entryType: 'hacked', amount: -500 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Unbounded array or element type poisoning',
    auth: { uid: 'u1', token: { email_verified: true } },
    path: '/users/u1/operators/op1',
    payload: { ownerId: 'u1', coaches: [12345] },
    expected: 'PERMISSION_DENIED',
  },
];
