import { describe, expect, it } from 'vitest';
import {
  BLOOD_COMPATIBILITY,
  COOLDOWN_DAYS,
  calculateClinicalEligibility,
  evaluateDonorDashboardEligibility,
  getCompatibleRequestBloodGroups,
  isDonorPastCooldown,
  mergeAndSortNearbyRequests,
} from '@/lib/matching/blood-compatibility';
import { BLOOD_GROUPS, type BloodGroup } from '@/types/common.type';

describe('blood compatibility and clinical eligibility', () => {
  it('supports inverse matching across all 8 blood groups', () => {
    for (const recipientGroup of BLOOD_GROUPS) {
      const compatibleDonors = BLOOD_COMPATIBILITY[recipientGroup];
      expect(compatibleDonors.length).toBeGreaterThan(0);

      for (const donorGroup of BLOOD_GROUPS) {
        const requestsForDonor = getCompatibleRequestBloodGroups(donorGroup);
        const canDonate = compatibleDonors.includes(donorGroup);
        expect(requestsForDonor.includes(recipientGroup)).toBe(canDonate);
      }
    }

    expect(getCompatibleRequestBloodGroups('O-')).toEqual([...BLOOD_GROUPS]);
    expect(getCompatibleRequestBloodGroups('AB+')).toEqual(['AB+']);
    expect(getCompatibleRequestBloodGroups('')).toEqual([]);
  });

  it('enforces the exact 120-day cooldown boundary (119 days vs 120 days)', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const msPerDay = 24 * 60 * 60 * 1000;

    const donated119DaysAgo = new Date(
      now.getTime() - (COOLDOWN_DAYS - 1) * msPerDay,
    );
    const donated120DaysAgo = new Date(
      now.getTime() - COOLDOWN_DAYS * msPerDay,
    );

    expect(isDonorPastCooldown(donated119DaysAgo, now)).toBe(false);
    expect(isDonorPastCooldown(donated120DaysAgo, now)).toBe(true);
    expect(isDonorPastCooldown(null, now)).toBe(true);

    expect(
      calculateClinicalEligibility(
        { isEligible: true, lastDonationDate: donated119DaysAgo },
        now,
      ),
    ).toBe(false);

    expect(
      calculateClinicalEligibility(
        { isEligible: true, lastDonationDate: donated120DaysAgo },
        now,
      ),
    ).toBe(true);

    expect(
      calculateClinicalEligibility(
        { isEligible: false, lastDonationDate: donated120DaysAgo },
        now,
      ),
    ).toBe(false);
  });

  it('evaluates donor dashboard eligibility across all states', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const msPerDay = 24 * 60 * 60 * 1000;

    expect(
      evaluateDonorDashboardEligibility(
        {
          bloodGroup: '',
          isEligible: true,
          isAvailable: true,
          lastDonationDate: null,
        },
        now,
      ),
    ).toEqual({
      eligible: false,
      reason: 'missing_blood_group',
      nextEligibleDate: null,
    });

    expect(
      evaluateDonorDashboardEligibility(
        {
          bloodGroup: 'O+',
          isEligible: false,
          isAvailable: true,
          lastDonationDate: null,
        },
        now,
      ),
    ).toEqual({
      eligible: false,
      reason: 'ineligible',
      nextEligibleDate: null,
    });

    const recentDonation = new Date(now.getTime() - 30 * msPerDay);
    const cooldownResult = evaluateDonorDashboardEligibility(
      {
        bloodGroup: 'O+',
        isEligible: true,
        isAvailable: true,
        lastDonationDate: recentDonation,
      },
      now,
    );
    expect(cooldownResult.eligible).toBe(false);
    expect(cooldownResult.reason).toBe('cooldown');
    expect(cooldownResult.nextEligibleDate?.getTime()).toBe(
      recentDonation.getTime() + COOLDOWN_DAYS * msPerDay,
    );

    expect(
      evaluateDonorDashboardEligibility(
        {
          bloodGroup: 'A+',
          isEligible: true,
          isAvailable: false,
          lastDonationDate: null,
        },
        now,
      ),
    ).toEqual({
      eligible: false,
      reason: 'unavailable',
      nextEligibleDate: null,
    });

    expect(
      evaluateDonorDashboardEligibility(
        {
          bloodGroup: 'A+' as BloodGroup,
          isEligible: true,
          isAvailable: true,
          lastDonationDate: new Date(now.getTime() - 120 * msPerDay),
        },
        now,
      ),
    ).toEqual({
      eligible: true,
      reason: 'eligible',
      nextEligibleDate: null,
    });
  });

  it('deduplicates and sorts nearby + notified requests nearest-first then newest-first', () => {
    const donorCoords: [number, number] = [79.8612, 6.9271]; // Colombo

    const reqFarOld = {
      _id: { toString: () => 'req-far-old' },
      location: { coordinates: [80.6337, 7.2906] }, // Kandy
      createdAt: '2026-05-01T10:00:00.000Z',
    };
    const reqNearOlder = {
      _id: { toString: () => 'req-near-older' },
      location: { coordinates: [79.865, 6.93] },
      createdAt: '2026-05-01T09:00:00.000Z',
    };
    const reqSameDistNewer = {
      _id: { toString: () => 'req-near-newer' },
      location: { coordinates: [79.865, 6.93] },
      createdAt: '2026-05-01T12:00:00.000Z',
    };

    const merged = mergeAndSortNearbyRequests(
      [reqFarOld, reqNearOlder],
      [reqNearOlder, reqSameDistNewer],
      donorCoords,
      10,
    );

    expect(merged.map((m) => m.req._id.toString())).toEqual([
      'req-near-newer',
      'req-near-older',
      'req-far-old',
    ]);
    expect(merged[0].distanceKm).toBeLessThan(merged[2].distanceKm);
  });
});
