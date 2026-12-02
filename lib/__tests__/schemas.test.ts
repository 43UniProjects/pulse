import { describe, expect, it } from 'vitest';
import { registerSchema } from '@/app/(auth)/_validators/auth.schema';
import { contactSchema } from '@/app/contact/schema';

describe('auth and contact Zod schemas', () => {
  it('allows donor and hospital registration while rejecting admin and guest roles', () => {
    const basePayload = {
      username: 'kamal99',
      email: 'kamal@example.lk',
      password: 'Password@123',
      confirmPassword: 'Password@123',
    };

    expect(
      registerSchema.safeParse({ ...basePayload, role: 'donor' }).success,
    ).toBe(true);
    expect(
      registerSchema.safeParse({ ...basePayload, role: 'hospital' }).success,
    ).toBe(true);
    expect(
      registerSchema.safeParse({ ...basePayload, role: 'admin' }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...basePayload, role: 'guest' }).success,
    ).toBe(false);
  });

  it('validates contactSchema department enum values strictly', () => {
    const baseTicket = {
      senderRole: 'guest',
      name: 'Nimal Silva',
      email: 'nimal@example.lk',
      subject: 'Account verification support',
      message: 'Please assist with verifying my facility documentation.',
    };

    expect(
      contactSchema.safeParse({ ...baseTicket, department: 'support' }).success,
    ).toBe(true);
    expect(
      contactSchema.safeParse({ ...baseTicket, department: 'technical' })
        .success,
    ).toBe(true);
    expect(
      contactSchema.safeParse({ ...baseTicket, department: 'billing' }).success,
    ).toBe(true);
    expect(
      contactSchema.safeParse({ ...baseTicket, department: 'invalid' }).success,
    ).toBe(false);
    expect(
      contactSchema.safeParse({ ...baseTicket, department: '' }).success,
    ).toBe(false);
  });
});
