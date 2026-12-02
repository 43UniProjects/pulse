import { z } from 'zod';
import { CONTACT_DEPARTMENT } from '@/types/contact.type';

export const contactSchema = z.object({
  userId: z.string().optional(),
  senderRole: z.string().min(1, 'Role is required'),
  department: z.enum(CONTACT_DEPARTMENT, {
    error: 'Please select a department',
  }),
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  email: z.email('Invalid email address'),
  subject: z.string().trim().min(5, 'Subject must be at least 5 characters'),
  message: z.string().trim().min(10, 'Message must be at least 10 characters'),
});
