import { Metadata } from 'next';
import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import mongoose from 'mongoose';
import LoginForm from '@/app/(auth)/login/login-form';
import Footer from '@/components/footer';
import Header from '@/components/header/main';
import GenericFallback from '@/components/fallback';
import { auth } from '@/lib/auth/config';
import { connectToDatabase } from '@/lib/db/connect';
import { User } from '@/lib/models/user.model';

export const metadata: Metadata = {
  title: 'Login',
  description: 'Login to the Pulse Emergency Blood Network',
};

async function LoginContent() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (session?.user && mongoose.Types.ObjectId.isValid(session.user.id)) {
    await connectToDatabase();
    const dbUser = await User.findById(session.user.id)
      .select('isActive role profileCompleted')
      .lean();

    if (dbUser && dbUser.isActive !== false) {
      const role = dbUser.role || 'donor';
      const hasCompletedProfile = Boolean(
        dbUser.profileCompleted ?? dbUser.isActive,
      );

      if ((role === 'donor' || role === 'hospital') && !hasCompletedProfile) {
        redirect(`/${role}/profile?setup=true`);
      }

      redirect(`/${role}/dashboard`);
    }
  }

  return (
    <>
      <Header session={null} />
      <main className="flex-1 flex items-center justify-center p-6 py-12 relative w-full">
        {/* Telemetry grid background */}
        <div className="absolute inset-0 z-0 bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] bg-[size:3rem_3rem] [mask-image:radial-gradient(ellipse_60%_60%_at_50%_50%,#000_20%,transparent_100%)] opacity-20 pointer-events-none" />

        <div className="relative z-10 w-full flex justify-center">
          <LoginForm />
        </div>
      </main>
      <Footer />
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background">
          <GenericFallback />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
