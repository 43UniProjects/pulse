import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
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
  if (!session?.user) {
    redirect('/login?error=unauthenticated');
  }

  // 2. If authenticated but role does not match -> redirect to unauthorized page
  if (session.user.role !== requiredRole) {
    redirect('/unauthorized');
  }

  // 3. Always sync live suspension and onboarding status from MongoDB for all roles
  await connectToDatabase();
  const dbUser = await User.findById(session.user.id)
    .select('isActive profileCompleted name')
    .lean();

  const isSuspended = dbUser?.isActive === false;
  const hasCompletedProfile = Boolean(
    dbUser?.profileCompleted ?? dbUser?.isActive,
  );

  if (isSuspended) {
    redirect('/unauthorized?reason=suspended');
  }

  if (
    (session.user.role === 'donor' || session.user.role === 'hospital') &&
    !options?.allowInactive &&
    !hasCompletedProfile
  ) {
    redirect(`/${session.user.role}/profile?setup=true`);
  }

  return {
    ...session,
    user: {
      ...session.user,
      isActive: !isSuspended,
      profileCompleted: hasCompletedProfile,
      name: dbUser?.name || session.user.name,
    },
  };
}
