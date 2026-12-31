import { describe, expect, it, vi } from 'vitest';
import {
  calculateDistanceKm,
  calculateHaversineDistance,
  locationCoordSchema,
  shouldSyncLocation,
} from '@/lib/geo';

describe('geospatial utilities', () => {
  it('computes Haversine distances accurately in meters and kilometers', () => {
    const colomboTuple: [number, number] = [79.8612, 6.9271];
    const kandyTuple: [number, number] = [80.6337, 7.2906];

    expect(calculateDistanceKm(colomboTuple, colomboTuple)).toBe(0);

    const colomboToKandyKm = calculateDistanceKm(colomboTuple, kandyTuple);
    expect(colomboToKandyKm).toBeGreaterThan(90);
    expect(colomboToKandyKm).toBeLessThan(100);

    const meters = calculateHaversineDistance(
      { longitude: colomboTuple[0], latitude: colomboTuple[1] },
      { longitude: kandyTuple[0], latitude: kandyTuple[1] },
    );
    expect(meters).toBeGreaterThan(90_000);
    expect(meters).toBeLessThan(100_000);
    expect(
      calculateHaversineDistance(
        { longitude: colomboTuple[0], latitude: colomboTuple[1] },
        { longitude: colomboTuple[0], latitude: colomboTuple[1] },
      ),
    ).toBe(0);
  });

  it('enforces latitude [-90, 90] and longitude [-180, 180] bounds', () => {
    expect(
      locationCoordSchema.safeParse({ longitude: 79.8612, latitude: 6.9271 })
        .success,
    ).toBe(true);
    expect(
      locationCoordSchema.safeParse({ longitude: -180, latitude: -90 }).success,
    ).toBe(true);
    expect(
      locationCoordSchema.safeParse({ longitude: 180, latitude: 90 }).success,
    ).toBe(true);

    expect(
      locationCoordSchema.safeParse({ longitude: -181, latitude: 6.9271 })
        .success,
    ).toBe(false);
    expect(
      locationCoordSchema.safeParse({ longitude: 181, latitude: 6.9271 })
        .success,
    ).toBe(false);
    expect(
      locationCoordSchema.safeParse({ longitude: 79.8612, latitude: -91 })
        .success,
    ).toBe(false);
    expect(
      locationCoordSchema.safeParse({ longitude: 79.8612, latitude: 91 })
        .success,
    ).toBe(false);
  });

  it('evaluates 200m displacement and 15-minute cooldown in shouldSyncLocation', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(now);

    try {
      const origin = { longitude: 79.8612, latitude: 6.9271 };

      // Null previous sync state -> always sync
      expect(shouldSyncLocation(origin, null, null)).toBe(true);
      expect(shouldSyncLocation(origin, origin, null)).toBe(true);
      expect(shouldSyncLocation(origin, null, now)).toBe(true);

      // < 200m move and < 15 minutes ago -> skip sync
      const nearbyCoords = { longitude: 79.8615, latitude: 6.9274 };
      const fiveMinsAgo = new Date(now.getTime() - 5 * 60 * 1000);
      expect(shouldSyncLocation(nearbyCoords, origin, fiveMinsAgo)).toBe(false);

      // >= 200m move -> sync immediately regardless of elapsed time
      const farCoords = { longitude: 79.865, latitude: 6.9271 };
      const oneMinAgo = new Date(now.getTime() - 60 * 1000);
      expect(shouldSyncLocation(farCoords, origin, oneMinAgo)).toBe(true);

      // No movement, >= 15 minutes elapsed -> sync
      const fifteenMinsAgo = new Date(now.getTime() - 15 * 60 * 1000);
      expect(shouldSyncLocation(origin, origin, fifteenMinsAgo)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
