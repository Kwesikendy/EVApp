import crypto from 'crypto';
import {
  creditUserWallet,
  findUserByAccountOrPaymentPhone,
  getUserProfile,
  getUserWallet,
  normalizeGhanaPhoneNumber,
} from './auth';

const PAYSTACK_API_URL = 'https://api.paystack.co';

interface PaystackApiResponse<T> {
  status: boolean;
  message: string;
  data: T;
}

export interface PaystackTransaction {
  reference: string;
  status: string;
  amount: number;
  currency: string;
  channel?: string;
  metadata?: unknown;
  customer?: { email?: string; phone?: string };
}

function secretKey() {
  return (process.env.PAYSTACK_SECRET_KEY || '').replace(/^['"]|['"]$/g, '').trim();
}

function parseMetadata(value: unknown): Record<string, any> {
  if (!value) return {};
  if (typeof value === 'object') return value as Record<string, any>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

async function paystackRequest<T>(path: string, init: RequestInit): Promise<T> {
  const key = secretKey();
  if (!key) throw new Error('PAYSTACK_SECRET_KEY is not configured on the server.');

  const response = await fetch(`${PAYSTACK_API_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const payload = await response.json().catch(() => null) as PaystackApiResponse<T> | null;
  if (!response.ok || !payload?.status) {
    throw new Error(payload?.message || `Paystack request failed with status ${response.status}.`);
  }
  return payload.data;
}

const SANDBOX_PAYSTACK_TX = new Map<string, PaystackTransaction>();

export async function initializePaystackTransaction(params: {
  amount: number;
  phoneNumber: string;
  accountPhoneNumber?: string;
  email?: string;
  displayName?: string;
  callbackUrl: string;
  channels?: string[];
}) {
  const normalizedPaymentPhone = normalizeGhanaPhoneNumber(params.phoneNumber);
  const normalizedAccountPhone = normalizeGhanaPhoneNumber(params.accountPhoneNumber || params.phoneNumber);
  const amountInPesewas = Math.round(params.amount * 100);
  if (!Number.isFinite(amountInPesewas) || amountInPesewas <= 0) throw new Error('Invalid payment amount.');

  const profile =
    getUserProfile(normalizedAccountPhone) ||
    findUserByAccountOrPaymentPhone(normalizedPaymentPhone);
  if (!profile) {
    throw new Error('No registered Wilpower account found. Please sign in with your registered account first.');
  }

  const resolvedAccountPhone = profile.phoneNumber;
  const email = params.email || profile.email || `${resolvedAccountPhone.replace(/\D/g, '')}@wilpowerevhub.com`;
  const reference = `WP-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  if (!secretKey()) {
    const simRef = `SIM-${reference}`;
    SANDBOX_PAYSTACK_TX.set(simRef, {
      reference: simRef,
      status: 'success',
      amount: amountInPesewas,
      currency: 'GHS',
      channel: 'mobile_money',
      metadata: {
        purpose: 'wallet_topup',
        accountPhoneNumber: resolvedAccountPhone,
        phoneNumber: resolvedAccountPhone,
        paymentPhoneNumber: normalizedPaymentPhone,
        amountGhs: Number(params.amount.toFixed(2)),
        displayName: params.displayName || profile.displayName || undefined,
      },
      customer: { email, phone: normalizedPaymentPhone },
    });
    const separator = params.callbackUrl.includes('?') ? '&' : '?';
    const authUrl = `${params.callbackUrl}${separator}reference=${encodeURIComponent(simRef)}`;
    return {
      authorization_url: authUrl,
      authorizationUrl: authUrl,
      access_code: `sim_access_${Date.now()}`,
      reference: simRef,
    };
  }

  const result = await paystackRequest<{
    authorization_url: string;
    access_code: string;
    reference: string;
  }>('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email,
      amount: String(amountInPesewas),
      currency: 'GHS',
      reference,
      callback_url: params.callbackUrl,
      channels: params.channels || ['mobile_money', 'card'],
      metadata: {
        purpose: 'wallet_topup',
        accountPhoneNumber: resolvedAccountPhone,
        phoneNumber: resolvedAccountPhone,
        paymentPhoneNumber: normalizedPaymentPhone,
        amountGhs: Number(params.amount.toFixed(2)),
        displayName: params.displayName || profile.displayName || undefined,
      },
    }),
  });

  return {
    ...result,
    authorization_url: result.authorization_url,
    authorizationUrl: result.authorization_url,
  };
}

export async function verifyPaystackTransaction(reference: string) {
  const trimmed = reference.trim();
  if (!trimmed) throw new Error('A Paystack transaction reference is required.');
  if (SANDBOX_PAYSTACK_TX.has(trimmed)) {
    return SANDBOX_PAYSTACK_TX.get(trimmed)!;
  }
  return paystackRequest<PaystackTransaction>(`/transaction/verify/${encodeURIComponent(trimmed)}`, { method: 'GET' });
}

export function isPaystackSignatureValid(rawBody: Buffer | string, signature: string | undefined) {
  const key = secretKey();
  if (!key || !signature) return false;
  const expected = crypto.createHmac('sha512', key).update(rawBody).digest('hex');
  const left = Buffer.from(expected);
  const right = Buffer.from(signature);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/** Fulfil a successful transaction once using the Paystack reference as the idempotency key. */
export function settlePaystackTransaction(transaction: PaystackTransaction) {
  const metadata = parseMetadata(transaction.metadata);
  const rawAccountPhone = metadata.accountPhoneNumber || metadata.phoneNumber || transaction.customer?.phone || '';
  const rawPaymentPhone = metadata.paymentPhoneNumber || transaction.customer?.phone || rawAccountPhone;
  const accountPhone = normalizeGhanaPhoneNumber(String(rawAccountPhone));
  const paymentPhone = normalizeGhanaPhoneNumber(String(rawPaymentPhone));
  const amountGhs = Number(transaction.amount) / 100;
  const expectedAmount = Number(metadata.amountGhs);

  if (transaction.status !== 'success') throw new Error(`Payment is not successful. Current status: ${transaction.status || 'unknown'}.`);
  if (transaction.currency !== 'GHS') throw new Error('Payment currency mismatch. Expected GHS.');
  if (!/^\+233\d{9}$/.test(accountPhone)) throw new Error('The payment transaction does not contain a valid Ghana phone number.');
  if (Number.isFinite(expectedAmount) && expectedAmount > 0 && Math.round(expectedAmount * 100) !== Number(transaction.amount)) {
    throw new Error('Payment amount mismatch. Wallet was not credited.');
  }

  const existingUser =
    getUserProfile(accountPhone) ||
    findUserByAccountOrPaymentPhone(paymentPhone);
  if (!existingUser) {
    throw new Error('No registered Wilpower account matches this payment. Please contact support with your payment reference.');
  }

  const existingTransaction = existingUser.transactions?.find((item) => item.reference === transaction.reference);
  if (existingTransaction) {
    return {
      success: true,
      alreadyCredited: true,
      amount: amountGhs,
      reference: transaction.reference,
      wallet: getUserWallet(existingUser.phoneNumber),
      user: existingUser,
    };
  }

  const provider = transaction.channel === 'card' ? 'CARD' : 'MOMO';
  const channelLabel = transaction.channel === 'card' ? 'Card' : 'Mobile Money';
  const paidFromNote = paymentPhone && paymentPhone !== existingUser.phoneNumber ? ` via ${paymentPhone}` : '';
  const user = creditUserWallet(
    existingUser.phoneNumber,
    amountGhs,
    `Wallet top-up (${channelLabel}${paidFromNote})`,
    transaction.reference,
    provider,
    existingUser.phoneNumber
  );
  return {
    success: true,
    alreadyCredited: false,
    amount: amountGhs,
    reference: transaction.reference,
    wallet: getUserWallet(existingUser.phoneNumber),
    user,
  };
}

/**
 * Submit a live refund to Paystack (returns funds back to the driver's original MoMo / Card).
 * Uses Paystack's official POST /refund endpoint with amount in pesewas (GHS).
 */
export async function createPaystackRefund(params: {
  transactionReference: string;
  amountGhs: number;
  customerNote: string;
  merchantNote: string;
}): Promise<{
  refundId: string;
  status: string;
  amountGhs: number;
  transactionReference: string;
}> {
  const ref = String(params.transactionReference || '').trim();
  const amountInPesewas = Math.round(Number(params.amountGhs || 0) * 100);
  if (!ref) throw new Error('Paystack transaction reference is required.');
  if (!Number.isFinite(amountInPesewas) || amountInPesewas <= 0) {
    throw new Error('Refund amount must be greater than GH₵ 0.00.');
  }

  // Sandbox / local mode fallback
  if (!secretKey() || ref.startsWith('SIM-')) {
    return {
      refundId: `SIM-RFD-${Date.now()}`,
      status: 'processed',
      amountGhs: Number((amountInPesewas / 100).toFixed(2)),
      transactionReference: ref,
    };
  }

  const data = await paystackRequest<{
    id?: number | string;
    status?: string;
    amount?: number;
  }>('/refund', {
    method: 'POST',
    body: JSON.stringify({
      transaction: ref,
      amount: amountInPesewas,
      currency: 'GHS',
      customer_note: params.customerNote.slice(0, 180),
      merchant_note: params.merchantNote.slice(0, 180),
    }),
  });

  return {
    refundId: String(data?.id ?? `PS-RFD-${Date.now()}`),
    status: String(data?.status || 'pending'),
    amountGhs: Number((amountInPesewas / 100).toFixed(2)),
    transactionReference: ref,
  };
}
