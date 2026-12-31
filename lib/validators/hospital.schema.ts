import { z } from 'zod';
import { HOSPITAL_TYPE } from '@/types/hospital.type';

const httpUrlSchema = z
  .string()
  .trim()
  .url('Invalid website URL')
  .refine((val) => {
    try {
      const parsed = new URL(val);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Website URL must use http:// or https://');

export const hospitalSchema = z.object({
  name: z.string().trim().min(2, 'Facility name must be at least 2 characters'),
  facilityType: z.enum(HOSPITAL_TYPE as unknown as [string, ...string[]]),
  website: httpUrlSchema.optional().or(z.literal('')),
  hotline: z.string().trim().min(9, 'Hotline number is required'),
  address: z.string().trim().min(5, 'Full street address is required'),
  city: z.string().trim().min(2, 'City is required'),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  coordinatorName: z.string().trim().min(2, 'Coordinator name is required'),
  coordinatorDesignation: z
    .string()
    .trim()
    .min(2, 'Coordinator designation is required'),
  coordinatorContactNumber: z
    .string()
    .trim()
    .min(9, 'Coordinator contact is required'),
  coordinatorEmail: z
    .string()
    .trim()
    .email('Invalid coordinator email address'),
});
