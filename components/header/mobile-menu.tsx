'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Menu } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { NAV_LINKS } from '@/types/common.type';

export default function MobileMenu() {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label="Toggle navigation menu"
        className="p-2 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors focus:outline-none focus:ring-2 focus:ring-ring"
      >
        <Menu className="w-6 h-6" />
      </SheetTrigger>

      <SheetContent
        side="right"
        className="w-75 sm:w-100 p-0 border-l border-border flex flex-col"
      >
        <SheetHeader className="p-6 border-b border-border/50 text-left bg-secondary/20">
          <SheetTitle className="font-bold tracking-tight text-2xl text-foreground flex items-center">
            Pulse
          </SheetTitle>
        </SheetHeader>

        <nav className="flex flex-col p-4 flex-1 overflow-y-auto">
          <ul className="flex flex-col gap-2">
            {NAV_LINKS.map(({ label, href }) => (
              <li key={href}>
                <Link
                  href={href}
                  onClick={() => setOpen(false)}
                  className="block px-4 py-3 rounded-lg text-lg font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-all active:scale-[0.98]"
                >
                  {label}
                </Link>
              </li>
            ))}

            <li>
              <Link
                href="/register"
                onClick={() => setOpen(false)}
                className="flex items-center justify-center gap-2 px-4 py-3 mt-4 rounded-lg text-lg font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition-all"
              >
                Register
              </Link>
            </li>
          </ul>
        </nav>
      </SheetContent>
    </Sheet>
  );
}
