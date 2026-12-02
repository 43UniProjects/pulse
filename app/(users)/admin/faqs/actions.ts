'use server';

import { z } from 'zod';
import mongoose from 'mongoose';
import { revalidatePath } from 'next/cache';
import { connectToDatabase } from '@/lib/db/connect';
import { validateRoleAccess } from '@/lib/auth/guard';
import { Faq } from '@/lib/models/faq.model';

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
  await validateRoleAccess('admin');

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
    revalidatePath('/admin/faqs');
    revalidatePath('/support');
    return { success: true, message: 'FAQ added successfully.' };
  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : 'Failed to add FAQ.';
    return { success: false, error: errorMessage };
  }
}

export async function updateFaq(
  prevState: FaqActionState | null,
  formData: FormData,
): Promise<FaqActionState> {
  await validateRoleAccess('admin');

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

    revalidatePath('/admin/faqs');
    revalidatePath('/support');
    return { success: true, message: 'FAQ updated successfully.' };
  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : 'Failed to update FAQ.';
    return { success: false, error: errorMessage };
  }
}

export async function deleteFaq(id: string): Promise<FaqActionState> {
  await validateRoleAccess('admin');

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

    revalidatePath('/admin/faqs');
    revalidatePath('/support');
    return { success: true, message: 'FAQ deleted successfully.' };
  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : 'Failed to delete FAQ.';
    return { success: false, error: errorMessage };
  }
}
