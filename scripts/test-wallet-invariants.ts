import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  creditUserWallet,
  getUserProfile,
  getUserWallet,
  holdUserEscrow,
  sanitizeUserWallet,
  settleAndReleaseEscrow,
  verifyOtp,
  type UserProfile,
} from '../server/auth';

const USERS_FILE = path.join(process.cwd(), 'data', 'users.json');
const originalDiskSnapshot = fs.existsSync(USERS_FILE) ? fs.readFileSync(USERS_FILE, 'utf-8') : null;

async function runTests() {
try {
  const testPhone = '+233550000100';
  const testPaymentPhone = '+233249998811';

  // Register test account offline using reviewer OTP so payments have a real registered account
  const regRes = verifyOtp(
    testPhone,
    '246810',
    {
      displayName: 'Kwame Mensah',
      paymentPhoneNumber: testPaymentPhone,
    },
    'signup'
  );
  assert.equal(regRes.success, true);
  assert.equal(regRes.user?.paymentPhoneNumber, testPaymentPhone);

  // 1. Fresh user starts at GH₵ 0.00
  const initial = getUserWallet(testPhone);
  assert.equal(initial.availableBalance, 0, 'New user must start at 0');

  // 2. Credit GH₵ 1.00 using a DIFFERENT payment phone number while tied to accountPhone -> must credit testPhone, never spawn ghost
  creditUserWallet('+233550001122', 1.0, 'Wallet top-up', 'PAY-REF-TEST-1', 'MOMO', testPhone);
  creditUserWallet('+233550001122', 1.0, 'Wallet top-up duplicate', 'PAY-REF-TEST-1', 'MOMO', testPhone);
  assert.equal(getUserWallet(testPhone).availableBalance, 1.0, 'Duplicate top-up reference must not double-credit');
  assert.equal(getUserProfile('+233550001122'), undefined, 'Paying with a different MoMo number must NEVER create a ghost account');

  // 2b. Crediting an unregistered phone with no accountPhone must throw and NEVER spawn a ghost account
  assert.throws(
    () => creditUserWallet('+233209990000', 50, 'Unknown top-up', 'PAY-GHOST-1', 'MOMO'),
    /No registered Wilpower account/,
    'Unregistered payment phone must be rejected instead of creating a ghost account'
  );
  assert.equal(getUserProfile('+233209990000'), undefined, 'Ghost profile must not exist after rejected credit');

  // 3. Settling WITHOUT an active escrow hold must fail and NOT touch balance
  const bogusSettle = settleAndReleaseEscrow(testPhone, 156.27, 25, {
    sessionId: 'ses-unheld-1',
    kwhDelivered: 31.25,
  });
  assert.equal(bogusSettle.success, false, 'Settlement without heldEscrow must be rejected');
  assert.equal(getUserWallet(testPhone).availableBalance, 1.0, 'Unheld settlement must not alter balance');

  // 4. Empty phone or unknown phone settlement must NEVER touch another user's wallet
  const emptySettle = settleAndReleaseEscrow('', 66.48, 25, { sessionId: 'ses-empty-1', kwhDelivered: 13.3 });
  assert.equal(emptySettle.success, false);
  const ghostSettle = settleAndReleaseEscrow('+233240000001', 66.48, 25, { sessionId: 'ses-ghost-1', kwhDelivered: 13.3 });
  assert.equal(ghostSettle.success, false);
  assert.equal(getUserWallet(testPhone).availableBalance, 1.0, 'Other accounts must never be touched by unknown phone');

  // 5. Hold GH₵ 25.00 with only GH₵ 1.00 available must fail cleanly
  const failedHold = holdUserEscrow(testPhone, 25, 'Greenwood Station 1');
  assert.equal(failedHold.success, false);
  assert.equal(getUserWallet(testPhone).availableBalance, 1.0);
  assert.equal(getUserWallet(testPhone).heldBalance, 0);

  // 6. Top up GH₵ 29.00 -> GH₵ 30.00, place GH₵ 25.00 hold -> available 5.00, held 25.00
  creditUserWallet(testPhone, 29.0, 'Paystack top-up', 'PAY-REF-TEST-2', 'MOMO');
  const okHold = holdUserEscrow(testPhone, 25, 'Greenwood Station 1');
  assert.equal(okHold.success, true);
  assert.equal(okHold.availableBalance, 5.0);
  assert.equal(okHold.heldEscrow, 25.0);

  // 7. Legitimate settlement of GH₵ 10.00 -> refund GH₵ 15.00 -> available 20.00, held 0.00
  const okSettle = settleAndReleaseEscrow(testPhone, 10.0, 25, { sessionId: 'ses-real-1', kwhDelivered: 2.0 });
  assert.equal(okSettle.success, true);
  assert.equal(okSettle.availableBalance, 20.0);
  assert.equal(okSettle.heldEscrow, 0);

  // 8. Duplicate settlement of same sessionId must NOT alter balance
  const dupSettle = settleAndReleaseEscrow(testPhone, 10.0, 25, { sessionId: 'ses-real-1', kwhDelivered: 2.0 });
  assert.equal(dupSettle.availableBalance, 20.0);

  // 9. Extreme overage settlement (GH₵ 999.00 cost on GH₵ 20.00 hold) must NEVER go below GH₵ 0.00
  const holdAll = holdUserEscrow(testPhone, 20, 'Greenwood Station 1');
  assert.equal(holdAll.success, true);
  assert.equal(holdAll.availableBalance, 0);
  const overSettle = settleAndReleaseEscrow(testPhone, 999.0, 20, { sessionId: 'ses-over-1', kwhDelivered: 199.8 });
  assert.equal(overSettle.success, true);
  assert.equal(overSettle.availableBalance, 0, 'Prepaid wallet must NEVER go negative');
  assert.equal(overSettle.heldEscrow, 0);

  // 10. Legacy corrupted negative user with orphaned settlements auto-repairs to true positive balance
  const corrupted: UserProfile = {
    id: 'usr-corrupt',
    phoneNumber: '+233595749197',
    displayName: 'Test Driver',
    walletBalance: -160.33,
    heldEscrow: 0,
    defaultPaymentMethod: 'MTN_MOMO',
    registeredVehicles: [],
    transactions: [
      {
        id: 'settle-1',
        timestamp: new Date().toISOString(),
        amount: 66.48,
        type: 'CHARGE_SETTLEMENT',
        status: 'SUCCESS',
        provider: 'MOMO',
        reference: 'STMT-1',
        description: 'Orphaned settlement',
      },
      {
        id: 'rel-1',
        timestamp: new Date().toISOString(),
        amount: 25,
        type: 'PREAUTH_RELEASE',
        status: 'RELEASED',
        provider: 'MOMO',
        reference: 'REL-1',
        description: 'Orphaned release',
      },
      {
        id: 'tx-1',
        timestamp: new Date().toISOString(),
        amount: 1.0,
        type: 'TOPUP',
        status: 'SUCCESS',
        provider: 'MOMO',
        reference: 'CHG-1',
        description: 'Paystack top-up',
      },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const repaired = sanitizeUserWallet(corrupted);
  assert.equal(repaired, true);
  assert.equal(corrupted.walletBalance, 1.0);
  assert.equal(corrupted.transactions?.length, 1);

  console.log('ALL 11 PREPAID WALLET & NO-GHOST-ACCOUNT INVARIANT TESTS PASSED!');
} finally {
  // Restore clean disk snapshot
  if (originalDiskSnapshot !== null) {
    fs.writeFileSync(USERS_FILE, originalDiskSnapshot, 'utf-8');
  }
}
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
