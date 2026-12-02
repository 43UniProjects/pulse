import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { mongodbAdapter } from '@better-auth/mongo-adapter';
import { nextCookies } from 'better-auth/next-js';
import mongoose from 'mongoose';
import { ACCOUNT_TYPE } from '@/app/(auth)/register/types';
import { connectToDatabase } from '@/lib/db/connect';
import { sendVerificationEmail } from '@/lib/mail';
import { Admin } from '@/lib/models/admin.model';
import { User } from '@/lib/models/user.model';

const configuredAuthUrl =
  process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;

if (
  process.env.NODE_ENV === 'production' &&
  process.env.NEXT_PHASE !== 'phase-production-build' &&
  !configuredAuthUrl
) {
  throw new Error(
    'BETTER_AUTH_URL or NEXT_PUBLIC_APP_URL must be configured in production.',
  );
}

const baseURL = configuredAuthUrl || 'http://localhost:3000';
const trustedOrigins = Array.from(
  new Set([
    new URL(baseURL).origin,
    ...(process.env.NODE_ENV !== 'production'
      ? ['http://localhost:3000', 'http://127.0.0.1:3000']
      : []),
  ]),
);

let client: unknown = {};
let db: unknown = {};

if (process.env.NEXT_PHASE !== 'phase-production-build') {
  await connectToDatabase();
  client = mongoose.connection.getClient();
  db = mongoose.connection.db;

  if (!db) {
    throw new Error('Database connection not established');
  }
}

export const auth = betterAuth({
  baseURL,
  trustedOrigins,
  disabledPaths: ['/update-user'],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  database: mongodbAdapter(db as any, {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    client: client as any,
    usePlural: true,
  }),

  plugins: [nextCookies()],
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: false,
    sendVerificationEmail: async ({ user, url }) => {
      const verificationUrl = new URL(url);
      verificationUrl.searchParams.set('callbackURL', '/login?verified=true');

      try {
        await sendVerificationEmail({
          to: user.email,
          name: user.name || 'there',
          url: verificationUrl.toString(),
        });
        console.log(`[Auth] Verification email sent to: ${user.email}`);
      } catch (error) {
        console.error('[Auth] Failed to send verification email:', error);
      }
    },
  },
  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: true,
        defaultValue: 'donor',
      },
      isActive: {
        type: 'boolean',
        required: true,
        defaultValue: true,
        input: false,
      },
      profileCompleted: {
        type: 'boolean',
        required: true,
        defaultValue: false,
        input: false,
      },
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const requestedRole = typeof user.role === 'string' ? user.role : '';
          if (!(ACCOUNT_TYPE as readonly string[]).includes(requestedRole)) {
            throw new APIError('BAD_REQUEST', {
              message:
                'Invalid account role. Public registration is restricted to donor and hospital accounts.',
            });
          }

          return {
            data: {
              ...user,
              role: requestedRole,
              isActive: true,
              profileCompleted: false,
            },
          };
        },
      },
      update: {
        before: async (user) => {
          if (
            'role' in user ||
            'isActive' in user ||
            'profileCompleted' in user
          ) {
            throw new APIError('FORBIDDEN', {
              message: 'Restricted account fields cannot be updated directly.',
            });
          }

          return { data: user };
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          if (
            !session?.userId ||
            !mongoose.Types.ObjectId.isValid(session.userId)
          ) {
            throw new APIError('FORBIDDEN', {
              message: 'Unable to verify account status.',
            });
          }

          await connectToDatabase();
          const dbUser = await User.findById(session.userId)
            .select('isActive')
            .lean();

          if (!dbUser || dbUser.isActive === false) {
            throw new APIError('FORBIDDEN', {
              message:
                'Your account has been suspended. Please contact support for assistance.',
            });
          }

          return { data: session };
        },
        after: async (session) => {
          if (
            !session?.userId ||
            !mongoose.Types.ObjectId.isValid(session.userId)
          ) {
            return;
          }

          try {
            await connectToDatabase();
            await Admin.updateOne(
              { _id: new mongoose.Types.ObjectId(session.userId) },
              { $set: { lastLoginAt: new Date() } },
            );
          } catch (error) {
            console.error('[Auth] Failed to update admin lastLoginAt:', error);
          }
        },
      },
    },
  },
});
