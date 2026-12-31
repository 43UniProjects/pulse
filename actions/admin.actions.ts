'use server';

import { z } from 'zod';
import mongoose from 'mongoose';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { connectToDatabase } from '@/lib/db/connect';
import { Admin } from '@/lib/models/admin.model';
import { Donor } from '@/lib/models/donor.model';
import { Hospital } from '@/lib/models/hospital.model';
import { User } from '@/lib/models/user.model';
import { auth } from '@/lib/auth/config';

const hospitalVerificationActionSchema = z.enum([
  'approve',
  'reject',
  'pending',
]);

async function incrementAdminActionsLogged(
  adminId: string,
  email: string,
  name?: string | null,
) {
  await Admin.findByIdAndUpdate(
    adminId,
    {
      $inc: { actionsLogged: 1 },
      $setOnInsert: {
        fullName: name?.trim() || 'Administrator',
        email,
        role: 'moderator',
        status: 'active',
        department: 'Operations',
      },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
}

// Zod Schema based on AdminEntity Form requirements
const adminSchema = z.object({
  fullName: z.string().trim().min(2, 'Name must be at least 2 characters'),
  phone: z.string().trim().optional().or(z.literal('')),
  department: z.string().trim().min(2, 'Department is required'),
});

export type AdminActionState = {
  success?: boolean;
  error?: string;
  fieldErrors?: Record<string, string[]>;
};

export async function updateAdminProfile(
  prevState: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user || !mongoose.Types.ObjectId.isValid(session.user.id)) {
    return {
      success: false,
      error:
        'You must be logged in as an administrator to update this profile.',
    };
  }

  const rawData = {
    fullName: formData.get('fullName'),
    phone: formData.get('phone'),
    department: formData.get('department'),
  };

  const validatedData = adminSchema.safeParse(rawData);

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
    if (!dbUser || dbUser.role !== 'admin') {
      return {
        success: false,
        error:
          'You must be logged in as an administrator to update this profile.',
      };
    }
    if (dbUser.isActive === false) {
      return {
        success: false,
        error: 'Your administrator account has been suspended.',
      };
    }

    // Strict lock: enforce authenticated account email
    const lockedEmail = session.user.email;

    await Admin.findByIdAndUpdate(
      session.user.id,
      {
        fullName: validatedData.data.fullName,
        email: lockedEmail,
        phone: validatedData.data.phone ?? '',
        department: validatedData.data.department,
        $inc: { actionsLogged: 1 },
      },
      {
        upsert: true,
        returnDocument: 'after',
        setDefaultsOnInsert: true,
      },
    );

    await User.findByIdAndUpdate(session.user.id, {
      name: validatedData.data.fullName,
      profileCompleted: true,
    });

    revalidatePath('/admin', 'layout');
    revalidatePath('/admin/profile');
    revalidatePath('/admin/dashboard');

    return {
      success: true,
    };
  } catch (error: unknown) {
    console.error('[Action: updateAdminProfile]', error);
    return {
      success: false,
      error: 'An unexpected error occurred while updating the profile.',
    };
  }
}

export async function verifyHospitalAction(
  hospitalId: string,
  action: 'approve' | 'reject' | 'pending',
) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user || !mongoose.Types.ObjectId.isValid(session.user.id)) {
    return { success: false, error: 'Unauthorized' };
  }

  if (!mongoose.Types.ObjectId.isValid(hospitalId)) {
    return { success: false, error: 'Invalid hospital identifier.' };
  }

  const parsedAction = hospitalVerificationActionSchema.safeParse(action);
  if (!parsedAction.success) {
    return { success: false, error: 'Invalid verification action.' };
  }

  try {
    await connectToDatabase();

    const currentAdmin = await User.findById(session.user.id)
      .select('isActive role')
      .lean();
    if (!currentAdmin || currentAdmin.role !== 'admin') {
      return { success: false, error: 'Unauthorized' };
    }
    if (currentAdmin.isActive === false) {
      return { success: false, error: 'Account suspended.' };
    }

    const newStatus =
      parsedAction.data === 'approve'
        ? 'verified'
        : parsedAction.data === 'reject'
          ? 'rejected'
          : 'pending';

    const updatedHospital = await Hospital.findByIdAndUpdate(
      hospitalId,
      {
        verificationStatus: newStatus,
        verifiedAt: newStatus === 'verified' ? new Date() : null,
        verifiedBy: newStatus === 'verified' ? session.user.id : null,
      },
      { returnDocument: 'after' },
    );

    if (!updatedHospital) {
      return { success: false, error: 'Hospital record not found.' };
    }

    await incrementAdminActionsLogged(
      session.user.id,
      session.user.email,
      session.user.name,
    );

    revalidatePath('/admin/verify-hospitals');
    revalidatePath('/admin/dashboard');
    revalidatePath('/hospital', 'layout');
    revalidatePath('/hospital/dashboard');
    revalidatePath('/hospital/post-request');
    revalidatePath('/hospital/donors');
    revalidatePath('/hospital/tracking');
    revalidatePath('/hospital/profile');

    return { success: true };
  } catch (error: unknown) {
    console.error('[Action: verifyHospitalAction]', error);
    return {
      success: false,
      error: 'Failed to update hospital verification status.',
    };
  }
}

export async function toggleUserStatusAction(
  userId: string,
  isActive: boolean,
) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user || !mongoose.Types.ObjectId.isValid(session.user.id)) {
    return { success: false, error: 'Unauthorized' };
  }

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return { success: false, error: 'Invalid user identifier.' };
  }

  if (typeof isActive !== 'boolean') {
    return { success: false, error: 'Invalid account status value.' };
  }

  if (userId === session.user.id) {
    return {
      success: false,
      error: 'You cannot change your own account status.',
    };
  }

  try {
    await connectToDatabase();

    const currentAdmin = await User.findById(session.user.id)
      .select('isActive role')
      .lean();
    if (!currentAdmin || currentAdmin.role !== 'admin') {
      return { success: false, error: 'Unauthorized' };
    }
    if (currentAdmin.isActive === false) {
      return { success: false, error: 'Account suspended.' };
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { isActive },
      { returnDocument: 'after' },
    );

    if (!updatedUser) {
      return { success: false, error: 'User account not found.' };
    }

    if (updatedUser.role === 'admin') {
      await Admin.findByIdAndUpdate(userId, {
        status: isActive ? 'active' : 'suspended',
      });
    }

    if (!isActive) {
      const db = mongoose.connection.db;
      if (db) {
        await db.collection('sessions').deleteMany({
          userId: {
            $in: [new mongoose.Types.ObjectId(userId), userId],
          },
        });
      }

      if (updatedUser.role === 'donor') {
        await Donor.findByIdAndUpdate(userId, {
          $set: { isAvailable: false },
        });
      }
    }

    await incrementAdminActionsLogged(
      session.user.id,
      session.user.email,
      session.user.name,
    );

    revalidatePath('/admin/manage-users');
    revalidatePath('/admin/dashboard');

    return { success: true };
  } catch (error: unknown) {
    console.error('[Action: toggleUserStatusAction]', error);
    return {
      success: false,
      error: 'Failed to update user account status.',
    };
  }
}
