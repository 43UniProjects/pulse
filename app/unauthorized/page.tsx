'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShieldAlert, ArrowLeft, Home, LogIn } from 'lucide-react';
import Header from '@/components/header/main';
import Footer from '@/components/footer';
import GenericFallback from '@/components/fallback';
import { authClient } from '@/lib/auth/client';

function UnauthorizedContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isSuspended = searchParams.get('reason') === 'suspended';
  const [isSwitchingAccount, setIsSwitchingAccount] = useState(false);

  const handleSwitchAccount = async () => {
    if (isSwitchingAccount) return;
    setIsSwitchingAccount(true);
    try {
      await authClient.signOut();
    } catch (error) {
      console.error(
        '[Unauthorized] Failed to sign out before switching account:',
        error,
      );
    } finally {
      router.push('/login?logged_out=true');
      router.refresh();
    }
  };

  return (
    <div className="relative z-10 w-full max-w-md bg-card border border-border rounded-xl p-8 shadow-sm text-center">
      {/* Shield Alert Icon */}
      <div className="w-12 h-12 rounded-lg bg-destructive/10 border border-destructive/20 flex items-center justify-center text-destructive mx-auto mb-6">
        <ShieldAlert className="w-6 h-6" />
      </div>

      {/* Error Badge */}
      <div className="font-mono text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-2">
        {isSuspended ? 'Account Restricted' : 'Error 403'}
      </div>

      <h1 className="text-2xl font-semibold tracking-tight text-foreground mb-2">
        {isSuspended ? 'Account Suspended' : 'Access denied'}
      </h1>

      <p className="text-sm text-muted-foreground leading-relaxed mb-8">
        {isSuspended
          ? 'Your account has been suspended by an administrator and access to the platform is temporarily disabled. Please contact support if you believe this was done in error.'
          : 'You do not have the required permissions or role to view this page. If you believe this is an error, please log in with the correct account.'}
      </p>

      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
        <Link
          href="/"
          className="w-full sm:w-auto inline-flex items-center justify-center h-10 px-4 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors shadow-sm"
        >
          <Home className="w-4 h-4 mr-2" />
          Go to Home
        </Link>

        {isSuspended ? (
          <Link
            href="/contact"
            className="w-full sm:w-auto inline-flex items-center justify-center h-10 px-4 rounded-md bg-secondary border border-border text-foreground text-sm font-medium hover:bg-secondary/80 transition-colors"
          >
            Contact Support
          </Link>
        ) : (
          <button
            type="button"
            disabled={isSwitchingAccount}
            onClick={handleSwitchAccount}
            className="w-full sm:w-auto inline-flex items-center justify-center h-10 px-4 rounded-md bg-secondary border border-border text-foreground text-sm font-medium hover:bg-secondary/80 transition-colors disabled:opacity-50"
          >
            <LogIn className="w-4 h-4 mr-2" />
            {isSwitchingAccount ? 'Signing out...' : 'Switch Account'}
          </button>
        )}

        <button
          type="button"
          onClick={() => window.history.back()}
          className="w-full sm:w-auto inline-flex items-center justify-center h-10 px-4 rounded-md bg-background border border-border text-muted-foreground hover:text-foreground text-sm font-medium hover:bg-secondary/60 transition-colors"
        >
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back
        </button>
      </div>
    </div>
  );
}

export default function UnauthorizedPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background font-sans">
      <Header />
      <main className="flex-1 flex items-center justify-center p-6 relative overflow-hidden w-full">
        {/* Subtle background pattern matching not-found */}
        <div className="absolute inset-0 z-0 bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] bg-[size:3rem_3rem] [mask-image:radial-gradient(ellipse_60%_60%_at_50%_50%,#000_20%,transparent_100%)] opacity-20 pointer-events-none" />

        <Suspense fallback={<GenericFallback />}>
          <UnauthorizedContent />
        </Suspense>
      </main>
      <Footer />
    </div>
  );
}
