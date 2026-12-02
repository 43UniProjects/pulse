import { createAuthClient } from 'better-auth/react';
import { inferAdditionalFields } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
  baseURL:
    typeof window !== 'undefined'
      ? window.location.origin
      : process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
  plugins: [
    inferAdditionalFields({
      user: {
        role: { type: 'string' },
        isActive: { type: 'boolean', input: false },
        profileCompleted: { type: 'boolean', input: false },
      },
    }),
  ],
});
