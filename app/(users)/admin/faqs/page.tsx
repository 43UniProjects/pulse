import type { Metadata } from 'next';
import { Suspense } from 'react';
import { validateRoleAccess } from '@/lib/auth/guard';
import { connectToDatabase } from '@/lib/db/connect';
import { Faq } from '@/lib/models/faq.model';
import FaqClient from '@/app/(users)/admin/faqs/faq-client';
import GenericFallback from '@/components/fallback';

export const metadata: Metadata = {
  title: 'FAQ Management',
  description:
    'Manage frequently asked questions displayed on the support page.',
};

async function FaqList() {
  await validateRoleAccess('admin');
  await connectToDatabase();

  // Use .lean() to get plain JSON objects and sort by newest first
  const faqs = await Faq.find().sort({ createdAt: -1 }).lean();

  // Serialize the _id to string for the client component
  const serializedFaqs = faqs.map((faq) => ({
    _id: faq._id.toString(),
    question: faq.question,
    answer: faq.answer,
  }));

  return <FaqClient initialFaqs={serializedFaqs} />;
}

export default function AdminFaqsPage() {
  return (
    <div className="w-full">
      <div className="mb-6 glass rounded-xl border px-5 py-4 shadow-sm">
        <h1 className="font-display font-bold text-2xl text-foreground mb-1">
          FAQ Management
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage frequently asked questions displayed on the support page. Add,
          edit, or delete FAQs directly from this dashboard.
        </p>
      </div>

      <Suspense fallback={<GenericFallback />}>
        <FaqList />
      </Suspense>
    </div>
  );
}
