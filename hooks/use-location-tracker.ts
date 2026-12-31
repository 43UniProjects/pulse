'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { syncDonorLocation } from '@/actions/location.actions';
import { shouldSyncLocation } from '@/lib/geo';
import {
  GeolocationPermissionState,
  ILocationCoordinates,
} from '@/types/location.type';

export interface UseLocationTrackerOptions {
  /**
   * Whether dynamic background live location sync is active.
   * Controlled by donor's liveLocationSync toggle preference.
   */
  liveLocationSync?: boolean;
}

const RETRY_BACKOFF_MS = 60 * 1000; // 60 seconds backoff on failed sync

export function useLocationTracker({
  liveLocationSync = false,
}: UseLocationTrackerOptions = {}) {
  const [permissionStatus, setPermissionStatus] =
    useState<GeolocationPermissionState>('prompt');

  // Mutable refs to track coordinates, sync timestamps, and backoff without triggering rerenders
  const lastSyncedCoordsRef = useRef<ILocationCoordinates | null>(null);
  const lastSyncedTimeRef = useRef<Date | null>(null);
  const isSyncingRef = useRef<boolean>(false);
  const lastFailedSyncTimeRef = useRef<number | null>(null);

  // Safely check and subscribe to browser geolocation permissions
  useEffect(() => {
    if (typeof window === 'undefined' || !('navigator' in window)) return;

    let permissionObj: PermissionStatus | null = null;

    const checkPermission = async () => {
      try {
        if (
          'permissions' in navigator &&
          typeof navigator.permissions.query === 'function'
        ) {
          const status = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          });
          permissionObj = status;
          setPermissionStatus(status.state as GeolocationPermissionState);

          status.onchange = () => {
            setPermissionStatus(status.state as GeolocationPermissionState);
          };
        }
      } catch {
        setPermissionStatus('prompt');
      }
    };

    checkPermission();

    return () => {
      if (permissionObj) {
        permissionObj.onchange = null;
      }
    };
  }, []);

  // Single-shot GPS position request (for explicit user gesture)
  const requestLocation =
    useCallback(async (): Promise<ILocationCoordinates | null> => {
      if (
        typeof window === 'undefined' ||
        !('geolocation' in navigator) ||
        isSyncingRef.current
      ) {
        return null;
      }

      return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          async (position) => {
            const newCoords: ILocationCoordinates = {
              longitude: position.coords.longitude,
              latitude: position.coords.latitude,
            };

            if (!isSyncingRef.current) {
              try {
                isSyncingRef.current = true;
                const res = await syncDonorLocation(newCoords);
                if (res.success) {
                  lastSyncedCoordsRef.current = newCoords;
                  lastSyncedTimeRef.current = new Date();
                  lastFailedSyncTimeRef.current = null;
                } else {
                  lastFailedSyncTimeRef.current = Date.now();
                }
              } catch (err: unknown) {
                lastFailedSyncTimeRef.current = Date.now();
                console.error('[LocationTracker] Initial sync failed:', err);
              } finally {
                isSyncingRef.current = false;
              }
            }

            resolve(newCoords);
          },
          () => {
            resolve(null);
          },
          {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 300000,
          },
        );
      });
    }, []);

  // Background Watcher: continuous watching with battery-saving throttling & backoff
  useEffect(() => {
    if (
      !liveLocationSync ||
      typeof window === 'undefined' ||
      !('geolocation' in navigator)
    ) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      async (position) => {
        const newCoords: ILocationCoordinates = {
          longitude: position.coords.longitude,
          latitude: position.coords.latitude,
        };

        // Check 200m or 15-minute battery-saving threshold
        const shouldSync = shouldSyncLocation(
          newCoords,
          lastSyncedCoordsRef.current,
          lastSyncedTimeRef.current,
          200,
          15 * 60 * 1000,
        );

        // Check 60s backoff cooldown to avoid infinite retry loops on failure
        const isBackingOff =
          lastFailedSyncTimeRef.current !== null &&
          Date.now() - lastFailedSyncTimeRef.current < RETRY_BACKOFF_MS;

        if (shouldSync && !isSyncingRef.current && !isBackingOff) {
          try {
            isSyncingRef.current = true;
            const res = await syncDonorLocation(newCoords);
            if (res.success) {
              lastSyncedCoordsRef.current = newCoords;
              lastSyncedTimeRef.current = new Date();
              lastFailedSyncTimeRef.current = null;
            } else {
              lastFailedSyncTimeRef.current = Date.now();
            }
          } catch (syncErr: unknown) {
            lastFailedSyncTimeRef.current = Date.now();
            console.error('[LocationTracker] Throttled sync failed:', syncErr);
          } finally {
            isSyncingRef.current = false;
          }
        }
      },
      () => {},
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 300000,
      },
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [liveLocationSync]);

  return {
    permissionStatus,
    requestLocation,
  };
}
