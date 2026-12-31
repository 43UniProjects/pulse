'use client';

import { useEffect, useRef } from 'react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { toast } from 'sonner';

export default function VerificationToast() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const setupToastShown = useRef(false);

  useEffect(() => {
    if (searchParams.get('setup') === 'true' && !setupToastShown.current) {
      setupToastShown.current = true;
      toast.info(
        'Please fill in your details and save them to complete your profile.',
        {
          id: 'profile-activation-toast',
          duration: 6000,
        },
      );

      // Clean up the setup query parameter without re-rendering or refreshing
      const params = new URLSearchParams(searchParams.toString());
      params.delete('setup');
      const newQuery = params.toString() ? `?${params.toString()}` : '';
      router.replace(`${pathname}${newQuery}`, { scroll: false });
    }
  }, [searchParams, pathname, router]);

  return null;
}
