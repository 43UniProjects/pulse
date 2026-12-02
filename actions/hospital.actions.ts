'use server';

import { z } from 'zod';
import mongoose from 'mongoose';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { connectToDatabase } from '@/lib/db/connect';
import { Hospital } from '@/lib/models/hospital.model';
import { Donor } from '@/lib/models/donor.model';
import { User } from '@/lib/models/user.model';
import { auth } from '@/lib/auth/config';
import { validateRoleAccess } from '@/lib/auth/guard';
import { verifyProfileLocationCapture } from '@/lib/location/profile-location';
import { hospitalSchema } from '@/lib/validators/hospital.schema';

const donorVerificationStatusSchema = z.boolean();

export type HospitalActionState = {
  success?: boolean;
  error?: string;
  fieldErrors?: Record<string, string[]>;
};

export async function updateHospitalProfile(
  prevState: HospitalActionState,
  formData: FormData,
): Promise<HospitalActionState> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user || !mongoose.Types.ObjectId.isValid(session.user.id)) {
    return {
      success: false,
      error: 'You must be logged in as a hospital to update this profile.',
    };
  }

  const rawData = {
    name: formData.get('name'),
    facilityType: formData.get('facilityType'),
    website: formData.get('website'),
    hotline: formData.get('hotline'),
    address: formData.get('address'),
    city: formData.get('city'),
    latitude: formData.get('latitude'),
    longitude: formData.get('longitude'),
    coordinatorName: formData.get('coordinatorName'),
    coordinatorDesignation: formData.get('coordinatorDesignation'),
    coordinatorContactNumber: formData.get('coordinatorContactNumber'),
    coordinatorEmail: formData.get('coordinatorEmail'),
  };

  const validatedData = hospitalSchema.safeParse(rawData);

  if (!validatedData.success) {
    const fieldErrors: Record<string, string[]> = {};
    validatedData.error.issues.forEach((issue) => {
      const field = String(issue.path[0]);
      if (!fieldErrors[field]) fieldErrors[field] = [];
      fieldErrors[field].push(issue.message);
    });

    return {
      success: false,
      error: 'Please check the highlighted fields and try again.',
      fieldErrors,
    };
  }

  try {
    await connectToDatabase();

    const dbUser = await User.findById(session.user.id)
      .select('isActive role')
      .lean();
    if (!dbUser || dbUser.role !== 'hospital') {
      return {
        success: false,
        error: 'You must be logged in as a hospital to update this profile.',
      };
    }
    if (dbUser.isActive === false) {
      return {
        success: false,
        error: 'Your account has been suspended. Please contact support.',
      };
    }

    const locationCaptured = formData.get('locationCaptured') === 'true';
    const existingHospital = await Hospital.findById(session.user.id)
      .select('lastLocationUpdatedAt')
      .lean();

    const locationCheck = await verifyProfileLocationCapture({
      userId: session.user.id,
      locationCaptured,
      existingLastLocationUpdatedAt: existingHospital?.lastLocationUpdatedAt,
    });

    if (!locationCheck.allowed) {
      return {
        success: false,
        error: locationCheck.error,
        fieldErrors: locationCheck.fieldErrors,
      };
    }

    const data = validatedData.data;
    const lockedEmail = session.user.email;

    await Hospital.findByIdAndUpdate(
      session.user.id,
      {
        name: data.name,
        facilityType: data.facilityType,
        website: data.website || '',
        hotline: data.hotline,
        email: lockedEmail,
        address: data.address,
        city: data.city,
        location: {
          type: 'Point',
          coordinates: [data.longitude, data.latitude],
        },
        lastLocationUpdatedAt: locationCheck.nextLocationUpdatedAt,
        coordinator: {
          name: data.coordinatorName,
          designation: data.coordinatorDesignation,
          contactNumber: data.coordinatorContactNumber,
          email: data.coordinatorEmail,
        },
      },
      {
        upsert: true,
        returnDocument: 'after',
        setDefaultsOnInsert: true,
      },
    );

    await User.findByIdAndUpdate(session.user.id, {
      name: data.name,
      profileCompleted: true,
    });

    revalidatePath('/hospital', 'layout');
    revalidatePath('/hospital/profile');
    revalidatePath('/hospital/dashboard');
    revalidatePath('/hospital/donors');
    revalidatePath('/hospital/post-request');
    revalidatePath('/hospital/tracking');

    return {
      success: true,
    };
  } catch (error: unknown) {
    console.error('[Action: updateHospitalProfile]', error);
    return {
      success: false,
      error: 'An unexpected error occurred while updating the profile.',
    };
  }
}

export async function toggleDonorVerification(
  donorId: string,
  newStatus: boolean,
) {
  const session = await validateRoleAccess('hospital');

  if (!mongoose.Types.ObjectId.isValid(donorId)) {
    return { success: false, error: 'Invalid donor identifier.' };
  }

  const parsedStatus = donorVerificationStatusSchema.safeParse(newStatus);
  if (!parsedStatus.success) {
    return { success: false, error: 'Invalid donor verification status.' };
  }

  try {
    await connectToDatabase();

    const hospital = await Hospital.findById(session.user.id)
      .select('verificationStatus')
      .lean();
    if (!hospital || hospital.verificationStatus !== 'verified') {
      return {
        success: false,
        error:
          'Your facility account is pending verification by an administrator. You cannot modify donor eligibility until approved.',
      };
    }

    const updatedDonor = await Donor.findByIdAndUpdate(
      donorId,
      { isEligible: parsedStatus.data },
      { returnDocument: 'after' },
    );

    if (!updatedDonor) {
      return { success: false, error: 'Donor record not found.' };
    }

    revalidatePath('/hospital/donors');
    revalidatePath('/donor/dashboard');
    revalidatePath('/donor/profile');
    revalidatePath('/donor/requests');
    return { success: true };
  } catch (error: unknown) {
    console.error('[Action: toggleDonorVerification]', error);
    return {
      success: false,
      error: 'Failed to update donor verification status.',
    };
  }
}
