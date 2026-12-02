import { Metadata } from 'next';
import { Suspense } from 'react';
import GenericFallback from '@/components/fallback';
import { validateRoleAccess } from '@/lib/auth/guard';
import { connectToDatabase } from '@/lib/db/connect';
import { Admin } from '@/lib/models/admin.model';
import { AdminEntity } from '@/types/admin.type';
import AdminProfileClient from '@/app/(users)/admin/profile/admin-profile-client';

export const metadata: Metadata = {
  title: 'Admin Profile',
  description: 'Manage your administrative account details.',
};

async function AdminProfileContent() {
  const session = await validateRoleAccess('admin');
  await connectToDatabase();

  const adminDoc = await Admin.findByIdAndUpdate(
    session.user.id,
    {
      $setOnInsert: {
        _id: session.user.id,
        fullName: session.user.name || 'System Administrator',
        email: session.user.email,
        phone: '',
        role: 'superadmin',
        status: 'active',
        department: 'Operations',
        lastLoginAt: session.session?.createdAt
          ? new Date(session.session.createdAt)
          : new Date(),
        actionsLogged: 0,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean();

  if (!adminDoc) {
    throw new Error('Unable to load administrator profile.');
  }

  const serializedAdmin = {
    ...adminDoc,
    _id: adminDoc._id.toString(),
    lastLoginAt: adminDoc.lastLoginAt ? new Date(adminDoc.lastLoginAt) : null,
    createdAt: adminDoc.createdAt ? new Date(adminDoc.createdAt) : undefined,
    updatedAt: adminDoc.updatedAt ? new Date(adminDoc.updatedAt) : undefined,
  } as unknown as AdminEntity;

  return (
    <div className="max-w-5xl mx-auto w-full space-y-6">
      <AdminProfileClient initialData={serializedAdmin} />
    </div>
  );
}

export default function AdminProfilePage() {
  return (
    <Suspense fallback={<GenericFallback />}>
      <AdminProfileContent />
    </Suspense>
  );
}
