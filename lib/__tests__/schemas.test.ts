import { describe, expect, it } from 'vitest';
import {
  loginSchema,
  passwordSchema,
  registerSchema,
  usernameSchema,
} from '@/app/(auth)/_validators/auth.schema';
import { contactSchema } from '@/app/contact/schema';
import { hospitalSchema } from '@/lib/validators/hospital.schema';

describe('auth and contact Zod schemas', () => {
  it('validates usernameSchema and passwordSchema rules strictly', () => {
    expect(usernameSchema.safeParse('kamal99').success).toBe(true);
    expect(usernameSchema.safeParse('ab').success).toBe(false);
    expect(usernameSchema.safeParse('9kamal').success).toBe(false);

    expect(passwordSchema.safeParse('Valid@123').success).toBe(true);
    expect(passwordSchema.safeParse('Short@1').success).toBe(false); // < 8 chars
    expect(passwordSchema.safeParse('noupper@123').success).toBe(false);
    expect(passwordSchema.safeParse('NOLOWER@123').success).toBe(false);
    expect(passwordSchema.safeParse('NoNumber@abc').success).toBe(false);
    expect(passwordSchema.safeParse('NoSpecial123').success).toBe(false);
  });

  it('allows donor/hospital registration while rejecting admin, guest, and password mismatch', () => {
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
    expect(
      registerSchema.safeParse({
        ...basePayload,
        role: 'donor',
        confirmPassword: 'Different@123',
      }).success,
    ).toBe(false);
  });

  it('validates loginSchema email and password format', () => {
    expect(
      loginSchema.safeParse({
        email: 'donor@example.lk',
        password: 'Password@123',
      }).success,
    ).toBe(true);

    expect(
      loginSchema.safeParse({
        email: 'not-an-email',
        password: 'Password@123',
      }).success,
    ).toBe(false);
  });

  it('validates contactSchema department, subject, and message constraints', () => {
    const baseTicket = {
      senderRole: 'guest',
      name: 'Nimal Silva',
      email: 'nimal@example.lk',
      department: 'support',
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
      contactSchema.safeParse({ ...baseTicket, subject: 'Hey' }).success,
    ).toBe(false);
    expect(
      contactSchema.safeParse({ ...baseTicket, message: 'Too short' }).success,
    ).toBe(false);

    // Enforce upper length bounds
    expect(
      contactSchema.safeParse({ ...baseTicket, name: 'A'.repeat(101) }).success,
    ).toBe(false);
    expect(
      contactSchema.safeParse({
        ...baseTicket,
        email: `${'a'.repeat(245)}@example.lk`,
      }).success,
    ).toBe(false);
    expect(
      contactSchema.safeParse({ ...baseTicket, subject: 'S'.repeat(201) })
        .success,
    ).toBe(false);
    expect(
      contactSchema.safeParse({ ...baseTicket, message: 'M'.repeat(3001) })
        .success,
    ).toBe(false);
  });

  it('validates hospitalSchema website protocol strictly (allows http/https/empty, rejects javascript:)', () => {
    const baseHospital = {
      name: 'National Hospital Colombo',
      facilityType: 'government_hospital',
      website: 'https://nhsl.health.gov.lk',
      hotline: '+94112691111',
      address: 'Regent Street, Colombo 08',
      city: 'Colombo',
      latitude: 6.9187,
      longitude: 79.8689,
      coordinatorName: 'Dr. Priyantha Silva',
      coordinatorDesignation: 'Chief Medical Officer',
      coordinatorContactNumber: '+94771234567',
      coordinatorEmail: 'coordinator@nhsl.health.gov.lk',
    };

    expect(hospitalSchema.safeParse(baseHospital).success).toBe(true);
    expect(
      hospitalSchema.safeParse({ ...baseHospital, website: '' }).success,
    ).toBe(true);
    expect(
      hospitalSchema.safeParse({
        ...baseHospital,
        website: 'http://hospital.example.lk',
      }).success,
    ).toBe(true);
    expect(
      hospitalSchema.safeParse({
        ...baseHospital,
        website: 'javascript:alert(1)',
      }).success,
    ).toBe(false);
    expect(
      hospitalSchema.safeParse({
        ...baseHospital,
        website: 'data:text/html,<script>alert(1)</script>',
      }).success,
    ).toBe(false);
  });
});
