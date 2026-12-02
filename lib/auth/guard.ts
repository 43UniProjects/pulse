import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import mongoose from 'mongoose';
import { auth } from '@/lib/auth/config';
import { connectToDatabase } from '@/lib/db/connect';
import { User } from '@/lib/models/user.model';

export async function validateRoleAccess(
  requiredRole: 'donor' | 'hospital' | 'admin',
  options?: { allowInactive?: boolean },
) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  // 1. If not authenticated at all -> redirect to login with query param to trigger "Please login first" toast
  if (!session?.user || !mongoose.Types.ObjectId.isValid(session.user.id)) {
    redirect('/login?error=unauthenticated');
  }

  // 2. Always sync live role, suspension, and onboarding status from MongoDB (fail closed)
  await connectToDatabase();
  const dbUser = await User.findById(session.user.id)
    .select('isActive role profileCompleted name')
    .lean();

  if (!dbUser) {
    redirect('/login?error=unauthenticated');
  }

  if (dbUser.role !== requiredRole) {
    redirect('/unauthorized');
  }

  if (dbUser.isActive === false) {
    redirect('/unauthorized?reason=suspended');
  }

  const hasCompletedProfile = Boolean(
    dbUser.profileCompleted ?? dbUser.isActive,
  );

  if (
    (dbUser.role === 'donor' || dbUser.role === 'hospital') &&
    !options?.allowInactive &&
    !hasCompletedProfile
  ) {
    redirect(`/${dbUser.role}/profile?setup=true`);
  }

  return {
    ...session,
    user: {
      ...session.user,
      role: dbUser.role,
      isActive: true,
      profileCompleted: hasCompletedProfile,
      name: dbUser.name || session.user.name,
    },
  };
}
