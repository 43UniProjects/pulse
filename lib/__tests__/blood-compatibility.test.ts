import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BLOOD_COMPATIBILITY,
  COOLDOWN_DAYS,
  COOLDOWN_MS,
  buildEligibleDonorNearSphereQuery,
  buildNearbyRequestsNearSphereQuery,
  calculateClinicalEligibility,
  ensureGeoIndexOnce,
  evaluateDonorDashboardEligibility,
  getCompatibleRequestBloodGroups,
  isDonorPastCooldown,
  mergeAndSortNearbyRequests,
  resetGeoIndexCacheForTests,
} from '@/lib/matching/blood-compatibility';
import { BLOOD_GROUPS, type BloodGroup } from '@/types/common.type';

describe('blood compatibility and clinical eligibility', () => {
  afterEach(() => {
    resetGeoIndexCacheForTests();
  });

  it('supports exact 8-way recipient compatibility and inverse donor lookups', () => {
    expect(BLOOD_COMPATIBILITY['O-']).toEqual(['O-']);
    expect(BLOOD_COMPATIBILITY['O+']).toEqual(['O+', 'O-']);
    expect(BLOOD_COMPATIBILITY['A-']).toEqual(['A-', 'O-']);
    expect(BLOOD_COMPATIBILITY['A+']).toEqual(['A+', 'A-', 'O+', 'O-']);
    expect(BLOOD_COMPATIBILITY['B-']).toEqual(['B-', 'O-']);
    expect(BLOOD_COMPATIBILITY['B+']).toEqual(['B+', 'B-', 'O+', 'O-']);
    expect(BLOOD_COMPATIBILITY['AB-']).toEqual(['AB-', 'A-', 'B-', 'O-']);
    expect(BLOOD_COMPATIBILITY['AB+']).toHaveLength(8);

    for (const recipientGroup of BLOOD_GROUPS) {
      const compatibleDonors = BLOOD_COMPATIBILITY[recipientGroup];
      for (const donorGroup of BLOOD_GROUPS) {
        const requestsForDonor = getCompatibleRequestBloodGroups(donorGroup);
        expect(requestsForDonor.includes(recipientGroup)).toBe(
          compatibleDonors.includes(donorGroup),
        );
      }
    }

    expect(getCompatibleRequestBloodGroups('O-')).toEqual([...BLOOD_GROUPS]);
    expect(getCompatibleRequestBloodGroups('AB+')).toEqual(['AB+']);
    expect(getCompatibleRequestBloodGroups('')).toEqual([]);
  });

  it('enforces the exact 120-day cooldown boundary and invalid dates', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const msPerDay = 24 * 60 * 60 * 1000;

    const donated119DaysAgo = new Date(
      now.getTime() - (COOLDOWN_DAYS - 1) * msPerDay,
    );
    const donated120DaysAgo = new Date(
      now.getTime() - COOLDOWN_DAYS * msPerDay,
    );
    const donated121DaysAgo = new Date(
      now.getTime() - (COOLDOWN_DAYS + 1) * msPerDay,
    );

    expect(isDonorPastCooldown(null, now)).toBe(true);
    expect(isDonorPastCooldown(undefined, now)).toBe(true);
    expect(isDonorPastCooldown(donated119DaysAgo, now)).toBe(false);
    expect(isDonorPastCooldown(donated120DaysAgo, now)).toBe(true);
    expect(isDonorPastCooldown(donated121DaysAgo, now)).toBe(true);
    expect(isDonorPastCooldown('not-a-date', now)).toBe(false);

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

  it('evaluates every branch of evaluateDonorDashboardEligibility', () => {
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
      recentDonation.getTime() + COOLDOWN_MS,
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
          lastDonationDate: new Date(now.getTime() - COOLDOWN_MS),
        },
        now,
      ),
    ).toEqual({
      eligible: true,
      reason: 'eligible',
      nextEligibleDate: null,
    });
  });

  it('builds $nearSphere queries with GeoJSON [lng, lat] coordinates and meter radii', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const hospitalCoords: [number, number] = [79.8612, 6.9271];

    const donorQuery = buildEligibleDonorNearSphereQuery({
      bloodGroup: 'A-',
      hospitalCoordinates: hospitalCoords,
      radiusKm: 15,
      now,
    });

    expect(donorQuery.bloodGroup).toEqual({ $in: ['A-', 'O-'] });
    expect(donorQuery.isAvailable).toBe(true);
    expect(donorQuery.isEligible).toBe(true);
    expect(donorQuery.$or).toEqual([
      { lastDonationDate: null },
      { lastDonationDate: { $lte: new Date(now.getTime() - COOLDOWN_MS) } },
    ]);
    expect(donorQuery.location).toEqual({
      $nearSphere: {
        $geometry: {
          type: 'Point',
          coordinates: hospitalCoords,
        },
        $maxDistance: 15000,
      },
    });

    const donorCoords: [number, number] = [80.6337, 7.2906];
    const requestsQuery = buildNearbyRequestsNearSphereQuery({
      donorBloodGroup: 'O-',
      donorCoordinates: donorCoords,
      radiusKm: 20,
    });

    expect(requestsQuery.status).toBe('pending');
    expect(requestsQuery.bloodGroup).toEqual({ $in: [...BLOOD_GROUPS] });
    expect(requestsQuery.location).toEqual({
      $nearSphere: {
        $geometry: {
          type: 'Point',
          coordinates: donorCoords,
        },
        $maxDistance: 20000,
      },
    });
  });

  it('deduplicates, sorts nearest-first with createdAt tie-breaker, and truncates to limit', () => {
    const donorCoords: [number, number] = [79.8612, 6.9271]; // Colombo

    const reqFar = {
      _id: { toString: () => 'req-far' },
      location: { coordinates: [80.6337, 7.2906] }, // Kandy (~95 km)
      createdAt: '2026-05-01T10:00:00.000Z',
    };
    const reqNearOlder = {
      _id: { toString: () => 'req-near-older' },
      location: { coordinates: [79.865, 6.93] },
      createdAt: '2026-05-01T09:00:00.000Z',
    };
    const reqNearNewer = {
      _id: { toString: () => 'req-near-newer' },
      location: { coordinates: [79.865, 6.93] },
      createdAt: '2026-05-01T12:00:00.000Z',
    };

    const merged = mergeAndSortNearbyRequests(
      [reqFar, reqNearOlder],
      [reqNearOlder, reqNearNewer],
      donorCoords,
      10,
    );

    expect(merged.map((m) => m.req._id.toString())).toEqual([
      'req-near-newer',
      'req-near-older',
      'req-far',
    ]);
    expect(merged[0].distanceKm).toBeLessThan(merged[2].distanceKm);

    const truncated = mergeAndSortNearbyRequests(
      [reqFar, reqNearOlder],
      [reqNearNewer],
      donorCoords,
      2,
    );
    expect(truncated.map((m) => m.req._id.toString())).toEqual([
      'req-near-newer',
      'req-near-older',
    ]);
  });

  it('caches resolved index creation and evicts rejected promises for retry', async () => {
    const createOk = vi.fn().mockResolvedValue(undefined);
    await ensureGeoIndexOnce('TestModel', createOk);
    await ensureGeoIndexOnce('TestModel', createOk);
    expect(createOk).toHaveBeenCalledTimes(1);

    const createFlaky = vi
      .fn()
      .mockRejectedValueOnce(new Error('Index failure'))
      .mockResolvedValueOnce(undefined);

    await expect(ensureGeoIndexOnce('FlakyModel', createFlaky)).rejects.toThrow(
      'Index failure',
    );
    await expect(
      ensureGeoIndexOnce('FlakyModel', createFlaky),
    ).resolves.toBeUndefined();
    expect(createFlaky).toHaveBeenCalledTimes(2);
  });
});
