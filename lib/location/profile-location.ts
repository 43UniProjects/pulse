import { User } from '@/lib/models/user.model';

/**
 * Ensures inactive users or profiles without recorded GPS timestamps
 * have completed live location capture before saving profile updates.
 */
export async function verifyProfileLocationCapture({
  userId,
  locationCaptured,
  existingLastLocationUpdatedAt,
}: {
  userId: string;
  locationCaptured: boolean;
  existingLastLocationUpdatedAt?: Date | null;
}): Promise<{
  allowed: boolean;
  error?: string;
  fieldErrors?: Record<string, string[]>;
  nextLocationUpdatedAt?: Date;
}> {
  const dbUser = await User.findById(userId)
    .select('isActive profileCompleted')
    .lean();

  if (dbUser?.isActive === false) {
    return {
      allowed: false,
      error: 'Your account has been suspended and cannot be updated.',
    };
  }

  if (locationCaptured) {
    return {
      allowed: true,
      nextLocationUpdatedAt: new Date(),
    };
  }

  const hasCompletedProfile = Boolean(
    dbUser?.profileCompleted ?? dbUser?.isActive,
  );
  const isAlreadyCompletedWithLocation =
    hasCompletedProfile && Boolean(existingLastLocationUpdatedAt);

  if (isAlreadyCompletedWithLocation && existingLastLocationUpdatedAt) {
    return {
      allowed: true,
      nextLocationUpdatedAt: existingLastLocationUpdatedAt,
    };
  }

  return {
    allowed: false,
    error:
      'Please click "Update Live Location" to capture your GPS coordinates before saving.',
    fieldErrors: {
      location: [
        'Please click "Update Live Location" and allow GPS access before saving.',
      ],
    },
  };
}
