'use server';

import { z } from 'zod';
import mongoose from 'mongoose';
import { revalidatePath } from 'next/cache';
import { connectToDatabase } from '@/lib/db/connect';
import { validateRoleAccess } from '@/lib/auth/guard';
import { Admin } from '@/lib/models/admin.model';
import { Faq } from '@/lib/models/faq.model';

async function incrementAdminActionsLogged(
  adminId: string,
  email: string,
  name?: string | null,
) {
  await Admin.findByIdAndUpdate(
    adminId,
    {
      $inc: { actionsLogged: 1 },
      $setOnInsert: {
        fullName: name?.trim() || 'Administrator',
        email,
        role: 'moderator',
        status: 'active',
        department: 'Operations',
      },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
}

export type FaqActionState = {
  success?: boolean;
  message?: string;
  error?: string;
};

const faqContentSchema = z.object({
  question: z
    .string()
    .trim()
    .min(5, 'Question must be at least 5 characters.')
    .max(300, 'Question must be at most 300 characters.'),
  answer: z
    .string()
    .trim()
    .min(5, 'Answer must be at least 5 characters.')
    .max(2000, 'Answer must be at most 2000 characters.'),
});

const faqIdSchema = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid FAQ ID.');

export async function addFaq(
  prevState: FaqActionState | null,
  formData: FormData,
): Promise<FaqActionState> {
  const session = await validateRoleAccess('admin');

  const validated = faqContentSchema.safeParse({
    question: formData.get('question')?.toString() ?? '',
    answer: formData.get('answer')?.toString() ?? '',
  });

  if (!validated.success) {
    return {
      success: false,
      error: validated.error.issues[0]?.message || 'Invalid FAQ content.',
    };
  }

  try {
    await connectToDatabase();
    await Faq.create({
      question: validated.data.question,
      answer: validated.data.answer,
    });
    await incrementAdminActionsLogged(
      session.user.id,
      session.user.email,
      session.user.name,
    );
    revalidatePath('/admin/faqs');
    revalidatePath('/support');
    return { success: true, message: 'FAQ added successfully.' };
  } catch (error: unknown) {
    console.error('[Action: addFaq]', error);
    return { success: false, error: 'Failed to add FAQ. Please try again.' };
  }
}

export async function updateFaq(
  prevState: FaqActionState | null,
  formData: FormData,
): Promise<FaqActionState> {
  const session = await validateRoleAccess('admin');

  const idResult = faqIdSchema.safeParse(formData.get('id')?.toString() ?? '');
  if (!idResult.success) {
    return {
      success: false,
      error: idResult.error.issues[0]?.message || 'Invalid FAQ ID.',
    };
  }

  const contentResult = faqContentSchema.safeParse({
    question: formData.get('question')?.toString() ?? '',
    answer: formData.get('answer')?.toString() ?? '',
  });

  if (!contentResult.success) {
    return {
      success: false,
      error: contentResult.error.issues[0]?.message || 'Invalid FAQ content.',
    };
  }

  try {
    await connectToDatabase();
    const updated = await Faq.findByIdAndUpdate(
      idResult.data,
      {
        question: contentResult.data.question,
        answer: contentResult.data.answer,
      },
      { returnDocument: 'after' },
    );

    if (!updated) {
      return { success: false, error: 'FAQ not found.' };
    }

    await incrementAdminActionsLogged(
      session.user.id,
      session.user.email,
      session.user.name,
    );

    revalidatePath('/admin/faqs');
    revalidatePath('/support');
    return { success: true, message: 'FAQ updated successfully.' };
  } catch (error: unknown) {
    console.error('[Action: updateFaq]', error);
    return { success: false, error: 'Failed to update FAQ. Please try again.' };
  }
}

export async function deleteFaq(id: string): Promise<FaqActionState> {
  const session = await validateRoleAccess('admin');

  const idResult = faqIdSchema.safeParse(id);
  if (!idResult.success) {
    return {
      success: false,
      error: idResult.error.issues[0]?.message || 'Invalid FAQ ID.',
    };
  }

  try {
    await connectToDatabase();
    const deleted = await Faq.findByIdAndDelete(idResult.data);
    if (!deleted) {
      return { success: false, error: 'FAQ not found.' };
    }

    await incrementAdminActionsLogged(
      session.user.id,
      session.user.email,
      session.user.name,
    );

    revalidatePath('/admin/faqs');
    revalidatePath('/support');
    return { success: true, message: 'FAQ deleted successfully.' };
  } catch (error: unknown) {
    console.error('[Action: deleteFaq]', error);
    return { success: false, error: 'Failed to delete FAQ. Please try again.' };
  }
}
