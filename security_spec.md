# Security Specification — VermogenBeheer

## Data Invariants
1. All financial records reside strictly under `/users/{userId}/...` where `userId == request.auth.uid` and `request.auth.token.email_verified == true`.
2. Every document contains an immutable `ownerId` matching `request.auth.uid` and server-verified `createdAt` / `updatedAt` timestamps (`request.time`).
3. Relational integrity on creation:
   - `incomeSources` and `incomeEntries` must reference an existing `propertyId` under the same user.
   - `savingsReturns` must reference an existing `productId` under the same user.
   - `fuelLogs` must reference an existing `vehicleId` under the same user.
   - `expenseDefinitions` and `expenseEntries` with non-empty `propertyId` or `vehicleId` must reference existing parent documents under the same user.
4. No shadow fields or oversized payloads: every write checks `keys().hasAll(...)` and `keys().hasOnly(...)` on create, and `affectedKeys().hasOnly(...)` on update, plus strict `.size()` and numeric bounds on every field.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Cross-User Read**: User B attempts `get` or `list` on `/users/{userA}/properties`.
2. **Identity Spoofing on Create**: User A creates a property under `/users/{userA}/properties/prop1` with `ownerId: "userB"`.
3. **Shadow Field Injection**: User A creates a property with an extra `isAdmin: true` field.
4. **Update-Gap / Value Poisoning**: User A updates a property's `estimatedValue` to a string `"999999"` or negative number `-500`.
5. **Immutable Field Tampering**: User A attempts to change `ownerId` or `createdAt` during an `update`.
6. **Client Timestamp Spoofing**: User A submits a backdated `createdAt` or `updatedAt` timestamp not equal to `request.time`.
7. **Unverified Email Write**: Authenticated user with `email_verified == false` attempts to write a document.
8. **ID Poisoning**: User A attempts to create a document with a 200-character invalid ID containing spaces or `$`.
9. **Orphaned Income Source**: User A creates an `incomeSource` referencing a non-existent `propertyId: "ghost_prop"`.
10. **Orphaned Fuel Log**: User A creates a `fuelLog` referencing a non-existent `vehicleId: "ghost_car"`.
11. **Oversized String DoW**: User A sends a 10KB string in `notes` exceeding `maxLength: 300`.
12. **Invalid Enum Injection**: User A creates a `savingsProduct` with `productType: "crypto_scam"`.
