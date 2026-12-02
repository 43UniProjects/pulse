export const ACCOUNT_TYPE = ['donor', 'hospital'] as const;

export type AccountType = (typeof ACCOUNT_TYPE)[number];
