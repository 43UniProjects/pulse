'use server';

import { z } from 'zod';
import mongoose from 'mongoose';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { connectToDatabase } from '@/lib/db/connect';
import { Admin } from '@/lib/models/admin.model';
import { Hospital } from '@/lib/models/hospital.model';
import { User } from '@/lib/models/user.model';
import { auth } from '@/lib/auth/config';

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

  if (!session?.user || session.user.role !== 'admin') {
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
      .select('isActive')
      .lean();
    if (dbUser?.isActive === false) {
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
        phone: validatedData.data.phone || undefined,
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

  if (!session?.user || session.user.role !== 'admin') {
    return { success: false, error: 'Unauthorized' };
  }

  if (!mongoose.Types.ObjectId.isValid(hospitalId)) {
    return { success: false, error: 'Invalid hospital identifier.' };
  }

  try {
    await connectToDatabase();

    const currentAdmin = await User.findById(session.user.id)
      .select('isActive')
      .lean();
    if (currentAdmin?.isActive === false) {
      return { success: false, error: 'Account suspended.' };
    }

    const newStatus =
      action === 'approve'
        ? 'verified'
        : action === 'reject'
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

    await Admin.findByIdAndUpdate(session.user.id, {
      $inc: { actionsLogged: 1 },
    });

    revalidatePath('/admin/verify-hospitals');
    revalidatePath('/admin/dashboard');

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

  if (!session?.user || session.user.role !== 'admin') {
    return { success: false, error: 'Unauthorized' };
  }

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return { success: false, error: 'Invalid user identifier.' };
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
      .select('isActive')
      .lean();
    if (currentAdmin?.isActive === false) {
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

    await Admin.findByIdAndUpdate(session.user.id, {
      $inc: { actionsLogged: 1 },
    });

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
