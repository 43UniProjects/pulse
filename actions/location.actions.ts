'use server';

import mongoose from 'mongoose';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth/config';
import { connectToDatabase } from '@/lib/db/connect';
import { Donor } from '@/lib/models/donor.model';
import { User } from '@/lib/models/user.model';
import { locationCoordSchema } from '@/lib/geo';
import {
  ILocationActionResponse,
  ILocationCoordinates,
} from '@/types/location.type';

/**
 * Server action to synchronize donor live coordinates.
 */
export async function syncDonorLocation(
  coords: ILocationCoordinates,
): Promise<ILocationActionResponse> {
  // 1. Validate coordinates boundaries
  const validated = locationCoordSchema.safeParse(coords);

  if (!validated.success) {
    return {
      success: false,
      error: validated.error.issues[0]?.message || 'Invalid coordinates',
    };
  }

  // 2. Verify authenticated donor session
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user || !mongoose.Types.ObjectId.isValid(session.user.id)) {
    return {
      success: false,
      error: 'Unauthorized: Donor access required',
    };
  }

  // 3. Verify active non-suspended profile and persist GeoJSON coordinates into MongoDB
  try {
    await connectToDatabase();

    const dbUser = await User.findById(session.user.id)
      .select('isActive role profileCompleted')
      .lean();

    if (!dbUser || dbUser.role !== 'donor') {
      return {
        success: false,
        error: 'Unauthorized: Donor access required',
      };
    }

    const hasCompletedProfile = Boolean(
      dbUser.profileCompleted ?? dbUser.isActive,
    );

    if (dbUser.isActive === false || !hasCompletedProfile) {
      return {
        success: false,
        error:
          dbUser.isActive === false
            ? 'Account suspended. Location sync is disabled.'
            : 'Please complete your donor profile before syncing live location.',
      };
    }

    const { longitude, latitude } = validated.data;

    await Donor.findByIdAndUpdate(session.user.id, {
      location: {
        type: 'Point',
        coordinates: [longitude, latitude],
      },
      lastLocationUpdatedAt: new Date(),
    });

    revalidatePath('/donor/dashboard');
    revalidatePath('/donor/requests');

    return {
      success: true,
      syncedAt: new Date().toISOString(),
    };
  } catch (error: unknown) {
    console.error('[Action: syncDonorLocation]', error);
    return {
      success: false,
      error: 'Failed to update location coordinates. Please try again.',
    };
  }
}
