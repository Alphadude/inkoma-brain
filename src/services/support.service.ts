import crypto from 'crypto';
import { Types } from 'mongoose';
import Donation, { IDonation } from '../models/donation.model';
import User from '../models/user.model';
import env from '../config/env';
import ApiError from '../utils/ApiError';
import { createNotification } from './notification.service';

/**
 * Returns platform verified accounts, crypto wallets, and patron tiers.
 */
export const getPlatformSupportInfo = async (): Promise<any> => {
  const { support, paystack } = env;

  const localAccount = support.localAccountNumber
    ? {
        bankName: support.localBankName,
        accountName: support.localAccountName,
        accountNumber: support.localAccountNumber,
        currency: 'NGN',
      }
    : null;

  const domiciliaryAccount = support.domAccountNumber
    ? {
        bankName: support.domBankName,
        accountName: support.domAccountName,
        accountNumber: support.domAccountNumber,
        currency: 'USD',
        swiftCode: support.domSwiftCode,
      }
    : null;

  const cryptoWallets: Record<string, any> = {};
  if (support.btcAddress) {
    cryptoWallets.bitcoin = {
      symbol: 'BTC',
      network: 'Bitcoin Mainnet',
      address: support.btcAddress,
    };
  }
  if (support.ethAddress) {
    cryptoWallets.ethereum = {
      symbol: 'ETH',
      network: 'Ethereum (ERC-20)',
      address: support.ethAddress,
    };
  }
  if (support.usdtAddress) {
    cryptoWallets.tether = {
      symbol: 'USDT',
      network: 'Tron (TRC-20)',
      address: support.usdtAddress,
    };
  }

  return {
    organization: 'Inkoma Oral Heritage Initiative & Preservation Foundation',
    mission: 'Preserving African folklore, mythology, and indigenous storytelling through interactive digital archives.',
    paystackConfigured: Boolean(paystack.secretKey),
    banking: {
      localAccount,
      domiciliaryAccount,
    },
    cryptoWallets,
    patronTiers: [
      {
        id: 'tier-elder-patron',
        name: 'Elder Patron',
        priceMonthly: 9.99,
        currency: 'USD',
        description: 'Supports digitization of 5 elder griot audio recordings every month.',
        perks: ['Griot badge on profile', 'Access to patron-only folklore annotations', 'Early chapter previews'],
      },
      {
        id: 'tier-scribe-guild',
        name: 'Scribe Guild',
        priceMonthly: 24.99,
        currency: 'USD',
        description: 'Funds interactive branching manuscript development across universities and schools.',
        perks: ['All Elder Patron perks', 'Quarterly hardcover anthology discount', 'Voting rights on curated traditions'],
      },
      {
        id: 'tier-lore-guardian',
        name: 'Lore Guardian',
        priceMonthly: 49.99,
        currency: 'USD',
        description: 'Directly sponsors field expeditions and digital preservation of endangered indigenous dialects.',
        perks: ['All Guild perks', 'Name etched into Foundation digital monument', 'Quarterly executive patron salon call'],
      },
    ],
  };
};

/**
 * Initializes a donation / support contribution.
 */
export const initializeDonation = async (
  userId: string | undefined,
  input: {
    amount: number;
    email: string;
    name?: string;
    currency?: string;
    targetType?: 'platform' | 'author';
    authorId?: string;
    paymentMethod?: 'paystack' | 'bank_transfer' | 'crypto';
  }
): Promise<{
  reference: string;
  authorizationUrl: string;
  amount: number;
  currency: string;
}> => {
  if (!input.amount || input.amount <= 0) {
    throw new ApiError(400, 'Donation amount must be greater than zero');
  }
  if (!input.email || !input.email.includes('@')) {
    throw new ApiError(400, 'Valid email address is required');
  }

  const reference = `INK-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const currency = input.currency?.toUpperCase() || 'NGN';
  const targetType = input.targetType || 'platform';
  const paymentMethod = input.paymentMethod || 'paystack';

  let donorName = input.name || 'Anonymous Patron';
  if (userId) {
    const user = await User.findById(userId);
    if (user) {
      donorName = user.penName || user.name;
    }
  }

  await Donation.create({
    donor: userId ? new Types.ObjectId(userId) : undefined,
    donorName,
    donorEmail: input.email.toLowerCase(),
    amount: input.amount,
    currency,
    paymentMethod,
    reference,
    status: 'pending',
    targetType,
    author: input.authorId ? new Types.ObjectId(input.authorId) : undefined,
  });

  const paystackSecretKey = env.paystack.secretKey;
  if (paymentMethod === 'paystack' && !paystackSecretKey && env.nodeEnv === 'production') {
    throw new ApiError(503, 'Paystack gateway is not configured in this environment');
  }

  let authorizationUrl = `${env.frontendUrl}/support?status=success&reference=${reference}`;

  if (paymentMethod === 'paystack' && paystackSecretKey) {
    try {
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${paystackSecretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: input.email.toLowerCase(),
          amount: Math.round(input.amount * 100), // Paystack expects amount in minor currency units
          currency,
          reference,
          callback_url: `${env.frontendUrl}/support?reference=${encodeURIComponent(reference)}`,
          metadata: {
            targetType,
            authorId: input.authorId || null,
            donorName,
          },
        }),
      });

      const data: any = await response.json();
      if (!response.ok || !data?.status || !data?.data?.authorization_url) {
        throw new ApiError(502, data?.message || 'Unable to initialize Paystack transaction');
      }
      authorizationUrl = data.data.authorization_url;
    } catch (err: any) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(502, `Payment gateway initialization error: ${err.message}`);
    }
  }

  return {
    reference,
    authorizationUrl,
    amount: input.amount,
    currency,
  };
};

/**
 * Marks a donation as verified/successful idempotently and dispatches tip notifications.
 */
const markDonationSuccess = async (donation: IDonation): Promise<any> => {
  if (donation.status === 'success') {
    return {
      reference: donation.reference,
      status: donation.status,
      amount: donation.amount,
      currency: donation.currency,
      donorName: donation.donorName,
      message: 'Donation has already been verified.',
    };
  }

  donation.status = 'success';
  await donation.save();

  // If this was an author tip / support, notify author
  if (donation.targetType === 'author' && donation.author) {
    await createNotification({
      recipient: donation.author,
      actor: donation.donor,
      actorName: donation.donorName,
      type: 'tip',
      title: 'Received Cowrie Tip!',
      message: `${donation.donorName} sent you a support tip of ${donation.currency} ${donation.amount.toLocaleString()}!`,
      link: '/profile/me',
      metadata: { donationId: donation._id, amount: donation.amount, currency: donation.currency },
    });
  }

  return {
    reference: donation.reference,
    status: donation.status,
    amount: donation.amount,
    currency: donation.currency,
    donorName: donation.donorName,
    message: 'Donation verified successfully. Thank you for preserving oral lore!',
  };
};

/**
 * Verifies a donation / support payment.
 */
export const verifyDonation = async (reference: string): Promise<any> => {
  const donation = await Donation.findOne({ reference });
  if (!donation) {
    throw new ApiError(404, 'Donation reference not found');
  }

  // Idempotent: already verified
  if (donation.status === 'success') {
    return markDonationSuccess(donation);
  }

  // Bank transfer and crypto donations require manual administrator verification
  if (donation.paymentMethod !== 'paystack') {
    throw new ApiError(
      400,
      'Manual bank transfer and crypto donations require administrator verification.'
    );
  }

  const paystackSecretKey = env.paystack.secretKey;
  if (donation.paymentMethod === 'paystack' && !paystackSecretKey && env.nodeEnv === 'production') {
    throw new ApiError(503, 'Paystack gateway secret is not configured in production');
  }

  // Verify against Paystack gateway if secret key is present
  if (paystackSecretKey) {
    try {
      const response = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: {
            Authorization: `Bearer ${paystackSecretKey}`,
          },
        }
      );
      const data: any = await response.json();
      if (!data?.status || data.data?.status !== 'success') {
        throw new ApiError(400, 'Payment could not be verified by payment gateway');
      }

      const expectedMinorAmount = Math.round(donation.amount * 100);
      const paidAmount = Number(data.data?.amount || 0);
      const paidCurrency = String(data.data?.currency || '').toUpperCase();

      if (paidAmount < expectedMinorAmount || (paidCurrency && paidCurrency !== donation.currency)) {
        throw new ApiError(400, 'Verified payment amount or currency does not match donation record');
      }
    } catch (err: any) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(502, `Payment gateway communication error: ${err.message}`);
    }
  }

  return markDonationSuccess(donation);
};

/**
 * Manually confirms or rejects a bank_transfer/crypto (or pending) donation (Admin only).
 * Shares idempotent markDonationSuccess handling with Paystack verification & webhooks.
 */
export const adminVerifyDonation = async (
  donationId: string,
  adminUserId: string,
  status: 'success' | 'failed' = 'success',
  note?: string
): Promise<any> => {
  if (!Types.ObjectId.isValid(donationId)) {
    throw new ApiError(400, 'Invalid donation ID');
  }

  const donation = await Donation.findById(donationId);
  if (!donation) {
    throw new ApiError(404, 'Donation not found');
  }

  if (status === 'failed') {
    if (donation.status === 'success') {
      throw new ApiError(400, 'Already verified donations cannot be marked as failed');
    }
    donation.status = 'failed';
    donation.metadata = {
      ...(donation.metadata || {}),
      verifiedBy: adminUserId,
      verifiedAt: new Date().toISOString(),
      ...(note ? { adminNote: note } : {}),
    };
    await donation.save();
    return {
      id: donation._id.toString(),
      reference: donation.reference,
      status: donation.status,
      amount: donation.amount,
      currency: donation.currency,
      donorName: donation.donorName,
      message: 'Donation marked as failed.',
    };
  }

  donation.metadata = {
    ...(donation.metadata || {}),
    verifiedBy: adminUserId,
    verifiedAt: new Date().toISOString(),
    ...(note ? { adminNote: note } : {}),
  };

  const result = await markDonationSuccess(donation);
  return {
    id: donation._id.toString(),
    ...result,
  };
};

/**
 * Processes Paystack webhook events (`charge.success`) with HMAC SHA-512 verification.
 */
export const handlePaystackWebhook = async (
  rawBody: Buffer | string,
  signature: string | undefined,
  eventPayload: any
): Promise<{ received: boolean }> => {
  const secretKey = env.paystack.secretKey;
  if (!secretKey) {
    throw new ApiError(503, 'Paystack webhook secret is not configured');
  }
  if (!signature) {
    throw new ApiError(401, 'Missing Paystack signature header');
  }

  const expectedHash = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');
  if (expectedHash.length !== signature.length || !crypto.timingSafeEqual(Buffer.from(expectedHash), Buffer.from(signature))) {
    throw new ApiError(401, 'Invalid Paystack webhook signature');
  }

  if (eventPayload?.event === 'charge.success' && eventPayload?.data?.reference) {
    const donation = await Donation.findOne({ reference: eventPayload.data.reference });
    if (donation && donation.status !== 'success') {
      const expectedMinorAmount = Math.round(donation.amount * 100);
      const paidAmount = Number(eventPayload.data.amount || 0);
      const paidCurrency = String(eventPayload.data.currency || '').toUpperCase();
      if (paidAmount >= expectedMinorAmount && (!paidCurrency || paidCurrency === donation.currency)) {
        await markDonationSuccess(donation);
      }
    }
  }

  return { received: true };
};

/**
 * Returns past donations for authenticated user.
 */
export const getUserDonations = async (userId: string): Promise<any[]> => {
  const donations = await Donation.find({ donor: userId })
    .sort({ createdAt: -1 })
    .lean();

  return donations.map((d) => ({
    id: d._id.toString(),
    reference: d.reference,
    amount: d.amount,
    currency: d.currency,
    status: d.status,
    targetType: d.targetType,
    paymentMethod: d.paymentMethod,
    createdAt: d.createdAt,
  }));
};
