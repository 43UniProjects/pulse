import { Suspense } from 'react';
import Header from '@/components/header/main';
import DashboardSidebar from '@/components/users/dashboard-sidebar';
import VerificationToast from '@/components/auth/verification-toast';
import { validateRoleAccess } from '@/lib/auth/guard';

const HOSPITAL_LINKS = [
  { name: 'Dashboard', href: '/hospital/dashboard' },
  { name: 'Post Request', href: '/hospital/post-request' },
  {
    name: 'Live Tracking',
    href: '/hospital/tracking',
    matchPath: '/hospital/tracking',
  },
  { name: 'Registered Donors', href: '/hospital/donors' },
  { name: 'Profile', href: '/hospital/profile' },
];

async function HospitalLayoutContent({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await validateRoleAccess('hospital', { allowInactive: true });

  return (
    <div className="min-h-screen flex flex-col bg-background font-sans">
      <Suspense fallback={null}>
        <VerificationToast />
      </Suspense>
      <Header session={session} />
      <div className="flex-1 flex flex-col md:flex-row w-full">
        <DashboardSidebar
          roleLabel="Clinical Facility"
          userName={session.user.name || 'Clinical Facility'}
          isDeactivated={!session.user.profileCompleted}
          links={HOSPITAL_LINKS}
        />
        <main className="flex-1 bg-background px-4 pb-4 md:p-8 lg:px-12 w-full">
          {children}
        </main>
      </div>
    </div>
  );
}

export default function HospitalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background">
          <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        </div>
      }
    >
      <HospitalLayoutContent>{children}</HospitalLayoutContent>
    </Suspense>
  );
}
