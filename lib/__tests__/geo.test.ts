import { describe, expect, it, vi } from 'vitest';
import {
  calculateDistanceKm,
  locationCoordSchema,
  shouldSyncLocation,
} from '@/lib/geo';

describe('geospatial utilities', () => {
  it('computes Haversine distance in kilometers accurately for [lng, lat] tuples', () => {
    const colombo: [number, number] = [79.8612, 6.9271];
    const kandy: [number, number] = [80.6337, 7.2906];

    expect(calculateDistanceKm(colombo, colombo)).toBe(0);

    const colomboToKandyKm = calculateDistanceKm(colombo, kandy);
    expect(colomboToKandyKm).toBeGreaterThan(90);
    expect(colomboToKandyKm).toBeLessThan(100);
  });

  it('validates coordinate boundaries with locationCoordSchema', () => {
    expect(
      locationCoordSchema.safeParse({ longitude: 79.8612, latitude: 6.9271 })
        .success,
    ).toBe(true);

    expect(
      locationCoordSchema.safeParse({ longitude: -180, latitude: -90 }).success,
    ).toBe(true);

    expect(
      locationCoordSchema.safeParse({ longitude: 181, latitude: 6.9271 })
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

      // Missing previous sync state -> sync immediately
      expect(shouldSyncLocation(origin, null, null)).toBe(true);

      // ~50m move, 5 mins ago -> skip sync
      const nearbyCoords = { longitude: 79.8615, latitude: 6.9274 };
      const fiveMinsAgo = new Date(now.getTime() - 5 * 60 * 1000);
      expect(shouldSyncLocation(nearbyCoords, origin, fiveMinsAgo)).toBe(false);

      // > 200m move, 1 min ago -> sync immediately
      const farCoords = { longitude: 79.865, latitude: 6.9271 }; // ~420m east
      const oneMinAgo = new Date(now.getTime() - 60 * 1000);
      expect(shouldSyncLocation(farCoords, origin, oneMinAgo)).toBe(true);

      // No move, >= 15 mins elapsed -> sync
      const fifteenMinsAgo = new Date(now.getTime() - 15 * 60 * 1000);
      expect(shouldSyncLocation(origin, origin, fifteenMinsAgo)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
