import dotenv from 'dotenv';

dotenv.config();

const REQUIRED: string[] = [
  'PORT',
  'NODE_ENV',
  'MONGO_URI',
  'JWT_SECRET',
  'JWT_EXPIRES_IN',
  'BCRYPT_ROUNDS',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
];

const missing = REQUIRED.filter((key) => !process.env[key]);

if (missing.length > 0) {
  throw new Error(
    `Missing required environment variables: ${missing.join(', ')}\n` +
      `Copy .env.example to .env and fill in the values.`
  );
}

interface EnvConfig {
  port: number;
  nodeEnv: string;
  mongoUri: string;
  valkeyUrl?: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  bcryptRounds: number;
  allowedOrigins: string[];
  cloudinary: {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
    url?: string;
  };
  brevo: {
    smtpHost: string;
    smtpPort: number;
    smtpUser: string;
    smtpKey: string;
    senderEmail: string;
    senderName: string;
    apiKey: string;
    smsSender: string;
  };
  paystack: {
    publicKey: string;
    secretKey: string;
  };
  support: {
    localBankName: string;
    localAccountName: string;
    localAccountNumber: string;
    domBankName: string;
    domAccountName: string;
    domAccountNumber: string;
    domSwiftCode: string;
    btcAddress: string;
    ethAddress: string;
    usdtAddress: string;
  };
  frontendUrl: string;
}

const env: EnvConfig = {
  port: parseInt(process.env.PORT as string, 10) || 5000,
  nodeEnv: process.env.NODE_ENV as string,
  mongoUri: process.env.MONGO_URI as string,
  valkeyUrl: process.env.VALKEY_URL || process.env.REDIS_URL,
  jwtSecret: process.env.JWT_SECRET as string,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN as string,
  bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS as string, 10) || 12,
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME as string,
    apiKey: process.env.CLOUDINARY_API_KEY as string,
    apiSecret: process.env.CLOUDINARY_API_SECRET as string,
    url: process.env.CLOUDINARY_URL,
  },
  brevo: {
    smtpHost: process.env.BREVO_SMTP_HOST || 'smtp-relay.brevo.com',
    smtpPort: parseInt(process.env.BREVO_SMTP_PORT || '587', 10),
    smtpUser: process.env.BREVO_SMTP_USER || '',
    smtpKey: process.env.BREVO_SMTP_KEY || '',
    senderEmail: process.env.BREVO_SENDER_EMAIL || 'inkomastories@gmail.com',
    senderName: process.env.BREVO_SENDER_NAME || 'Inkoma Stories',
    apiKey: process.env.BREVO_API_KEY || '',
    smsSender: process.env.BREVO_SMS_SENDER || 'Inkoma',
  },
  paystack: {
    publicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
    secretKey: process.env.PAYSTACK_SECRET_KEY || '',
  },
  support: {
    localBankName: process.env.SUPPORT_LOCAL_BANK_NAME || '',
    localAccountName: process.env.SUPPORT_LOCAL_ACCOUNT_NAME || '',
    localAccountNumber: process.env.SUPPORT_LOCAL_ACCOUNT_NUMBER || '',
    domBankName: process.env.SUPPORT_DOM_BANK_NAME || '',
    domAccountName: process.env.SUPPORT_DOM_ACCOUNT_NAME || '',
    domAccountNumber: process.env.SUPPORT_DOM_ACCOUNT_NUMBER || '',
    domSwiftCode: process.env.SUPPORT_DOM_SWIFT || '',
    btcAddress: process.env.SUPPORT_BTC_ADDRESS || '',
    ethAddress: process.env.SUPPORT_ETH_ADDRESS || '',
    usdtAddress: process.env.SUPPORT_USDT_ADDRESS || '',
  },
  frontendUrl: process.env.FRONTEND_URL || 'https://inkoma.netlify.app',
};

export default env;
