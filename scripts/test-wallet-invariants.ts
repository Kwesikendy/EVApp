import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  creditUserWallet,
  debitUserWalletForPaystackRefund,
  getUserProfile,
  getUserWallet,
  holdUserEscrow,
  issueWalletRefundToUser,
  sanitizeUserWallet,
  settleAndReleaseEscrow,
  verifyOtp,
  type UserProfile,
} from '../server/auth';
import { buildChargingRevenueDashboard } from '../server/chargingLedger';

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

  // 12. Admin Wallet Refund credits balance, records ADMIN_REFUND (not TOPUP), and is idempotent by reference
  const balBeforeRefund = getUserWallet(testPhone).availableBalance;
  issueWalletRefundToUser(testPhone, 10, 'Charger outage mid-session', 'RFD-TEST-001', 'Wilpower Station 1');
  issueWalletRefundToUser(testPhone, 10, 'Charger outage mid-session', 'RFD-TEST-001', 'Wilpower Station 1');
  const afterRefund = getUserProfile(testPhone)!;
  assert.equal(
    afterRefund.walletBalance,
    Number((balBeforeRefund + 10).toFixed(2)),
    'Admin wallet refund must credit exactly once (idempotent by reference)'
  );
  assert.equal(
    afterRefund.transactions.filter((t) => t.reference === 'RFD-TEST-001' && t.type === 'ADMIN_REFUND').length,
    1,
    'Admin wallet refund must be tagged ADMIN_REFUND, not TOPUP'
  );

  // 13. Paystack Reversal deducts from available wallet & refuses to over-debit spent funds
  let overDebitFailed = false;
  try {
    debitUserWalletForPaystackRefund(testPhone, afterRefund.walletBalance + 50, 'Over-refund attempt', 'RFD-PS-OVER');
  } catch {
    overDebitFailed = true;
  }
  assert.equal(overDebitFailed, true, 'Paystack reversal must refuse to deduct more than available wallet balance');

  const balBeforePs = getUserWallet(testPhone).availableBalance;
  debitUserWalletForPaystackRefund(testPhone, 5, 'Customer requested MoMo refund', 'RFD-PS-001');
  debitUserWalletForPaystackRefund(testPhone, 5, 'Customer requested MoMo refund', 'RFD-PS-001');
  const afterPs = getUserProfile(testPhone)!;
  assert.equal(
    afterPs.walletBalance,
    Number((balBeforePs - 5).toFixed(2)),
    'Paystack reversal must deduct exactly once (idempotent by reference)'
  );

  // 14. Revenue & Wallet Reconciliation accounts for Paystack deposits, Wallet Refunds, Spent, and Paystack Reversals with GH₵ 0.00 diff!
  const cleanUser: UserProfile = {
    id: 'usr-reconcile-test',
    phoneNumber: '+233240009999',
    displayName: 'Reconcile Driver',
    email: 'reconcile@wilpowerevhub.com',
    walletBalance: 43,
    heldEscrow: 0,
    registeredVehicles: [],
    transactions: [
      {
        id: 't1',
        timestamp: new Date().toISOString(),
        amount: 50,
        type: 'TOPUP',
        status: 'SUCCESS',
        provider: 'MOMO',
        reference: 'WP-PS-TEST-50',
        description: 'Wallet top-up (Mobile Money)',
      },
      {
        id: 't2',
        timestamp: new Date().toISOString(),
        amount: 12,
        type: 'CHARGE_SETTLEMENT',
        status: 'SUCCESS',
        provider: 'MOMO',
        reference: 'STMT-TEST-12',
        description: 'Wilpower Station 1 (2.40 kWh)',
      },
      {
        id: 't3',
        timestamp: new Date().toISOString(),
        amount: 10,
        type: 'ADMIN_REFUND',
        status: 'SUCCESS',
        provider: 'MOMO',
        reference: 'RFD-WLT-10',
        description: 'Refund: Charger outage mid-session',
      },
      {
        id: 't4',
        timestamp: new Date().toISOString(),
        amount: 5,
        type: 'PAYSTACK_REFUND',
        status: 'SUCCESS',
        provider: 'MOMO',
        reference: 'RFD-PS-5',
        description: 'Refunded to MoMo / Card: Customer request',
      },
    ],
    defaultPaymentMethod: 'MTN_MOMO',
    targetChargeLimit: 85,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const dash = buildChargingRevenueDashboard([cleanUser], [], 'all', [], [
    {
      id: 'rfd-test-1',
      timestamp: new Date().toISOString(),
      refundType: 'WALLET_REFUND',
      driverPhone: cleanUser.phoneNumber,
      driverName: cleanUser.displayName,
      amountGhs: 10,
      reason: 'Charger outage mid-session',
    },
  ]);
  const holder = dash.walletHolders.find((h) => h.driverPhone === cleanUser.phoneNumber);
  assert.ok(holder, 'Driver must appear in Left in Wallets audit');
  assert.equal(holder.paystackDepositsGhs, 50, 'Paystack deposit must be GH₵ 50');
  assert.equal(holder.walletRefundsGhs, 10, 'Wallet refund must be broken out clearly');
  assert.equal(holder.paystackReversalsGhs, 5, 'Paystack reversal must be broken out clearly');
  assert.equal(Math.abs(holder.diffGhs) < 0.01, true, `Wallet balance must reconcile to GH₵ 0.00 diff (got ${holder.diffGhs})`);
  assert.equal(dash.reconciliation.adminWalletRefundsGhs, 10, 'Reconciliation must report admin wallet refunds');
  assert.equal(dash.reconciliation.paystackReversalsGhs, 5, 'Reconciliation must report Paystack reversals');
  assert.equal(dash.reconciliation.totalPaystackDepositsGhs, 50, 'Reconciliation must separate real Paystack deposits');

  // 15. Mid-session top-up seamlessly expands active escrow hold (+GH₵ 100 initial + GH₵ 100 mid-session = GH₵ 200) and settles GH₵ 145 leaving +GH₵ 55!
  const startAvail = getUserWallet(testPhone).availableBalance;
  const h1 = holdUserEscrow(testPhone, startAvail, 'Wilpower Station 1 (Pay-as-you-go)');
  assert.equal(h1.success, true);
  assert.equal(h1.availableBalance, 0);
  assert.equal(h1.heldEscrow, startAvail);
  // Driver tops up GH₵ 100 while session is still charging (before initial hold runs out)
  creditUserWallet(testPhone, 100, 'Mid-session Paystack top-up', 'WP-MID-100-B', 'MOMO', testPhone);
  const h2 = holdUserEscrow(testPhone, 100, 'Wilpower Station 1 (Mid-session top-up)');
  assert.equal(h2.success, true);
  assert.equal(h2.availableBalance, 0);
  const combinedHold = Number((startAvail + 100).toFixed(2));
  assert.equal(h2.heldEscrow, combinedHold, 'Total held escrow must expand seamlessly by +GH₵ 100');
  // Session continues past initial hold (spends startAvail + GH₵ 45) and settles against full combined hold
  const spentTotal = Number((startAvail + 45).toFixed(2));
  const settleMid = settleAndReleaseEscrow(testPhone, spentTotal, combinedHold, {
    sessionId: 'ses-mid-topup-test',
    kwhDelivered: Number((spentTotal / 5).toFixed(2)),
    stationName: 'Wilpower Station 1',
  });
  assert.equal(settleMid.success, true);
  assert.equal(settleMid.heldEscrow, 0, 'All held escrow must release on settlement');
  assert.equal(settleMid.availableBalance, 55, 'Unused GH₵ 55 from combined hold must return cleanly');

  console.log('ALL 15 PREPAID WALLET, ADMIN REFUND, MID-SESSION TOP-UP & RECONCILIATION INVARIANT TESTS PASSED!');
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
