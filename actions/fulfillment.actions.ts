'use server';

import crypto from 'node:crypto';
import { z } from 'zod';
import mongoose from 'mongoose';
import { revalidatePath } from 'next/cache';
import { connectToDatabase } from '@/lib/db/connect';
import { validateRoleAccess } from '@/lib/auth/guard';
import { DonationRequest } from '@/lib/models/donation-request.model';
import { Donation } from '@/lib/models/donation.model';
import { Donor } from '@/lib/models/donor.model';
import { Hospital } from '@/lib/models/hospital.model';
import { sendDonationThankYouEmail } from '@/lib/mail';
import { SCREENING_STATUS } from '@/types/donation.type';
import {
  BLOOD_COMPATIBILITY,
  isDonorPastCooldown,
} from '@/lib/matching/blood-compatibility';
import { type BloodGroup } from '@/types/common.type';

const MAX_DONATION_ID_ATTEMPTS = 5;

export interface ActionResponse<T = unknown> {
  success: boolean;
  error?: string;
  data?: T;
}

export interface BloodIntakePayload {
  units?: number;
  batchNumber: string;
  screeningResults: {
    hiv: (typeof SCREENING_STATUS)[number];
    hepatitisB: (typeof SCREENING_STATUS)[number];
    hepatitisC: (typeof SCREENING_STATUS)[number];
    syphilis: (typeof SCREENING_STATUS)[number];
    hemoglobinLevel: string;
  };
  clinicalNotes?: string;
}

export interface CompleteBloodDonationResult {
  quarantined: boolean;
  message: string;
}

const bloodIntakeSchema = z.object({
  units: z.coerce.number().min(1).default(1),
  batchNumber: z
    .string()
    .trim()
    .min(3, 'Blood bag batch/barcode identifier is required (min 3 chars)'),
  screeningResults: z.object({
    hiv: z.enum(SCREENING_STATUS),
    hepatitisB: z.enum(SCREENING_STATUS),
    hepatitisC: z.enum(SCREENING_STATUS),
    syphilis: z.enum(SCREENING_STATUS),
    hemoglobinLevel: z
      .string()
      .trim()
      .min(1, 'Hemoglobin reading is required (e.g., 13.5 g/dL)'),
  }),
  clinicalNotes: z.string().trim().optional(),
});

function generateDonationCode(): string {
  return `DON-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function isDonationIdDuplicateError(error: unknown): boolean {
  if (!isDuplicateKeyError(error)) {
    return false;
  }
  const keyPattern = (error as { keyPattern?: Record<string, unknown> })
    .keyPattern;
  if (keyPattern && 'donationId' in keyPattern) {
    return true;
  }
  return (
    error instanceof Error && error.message.toLowerCase().includes('donationid')
  );
}

/**
 * Atomically accepts an emergency blood request for an active donor.
 * Guards capacity with an atomic `$inc` on `committedUnits` and enforces one open
 * commitment at a time without mutating `Donor.isAvailable`.
 */
export async function acceptDonationRequest(
  requestId: string,
): Promise<ActionResponse<{ donationId: string }>> {
  const session = await validateRoleAccess('donor');

  try {
    await connectToDatabase();

    const query = mongoose.Types.ObjectId.isValid(requestId)
      ? {
          $or: [{ _id: new mongoose.Types.ObjectId(requestId) }, { requestId }],
        }
      : { requestId };

    const request = await DonationRequest.findOne(query).lean();
    if (!request) {
      return { success: false, error: 'Emergency blood request not found.' };
    }

    if (request.status === 'completed' || request.status === 'declined') {
      return {
        success: false,
        error: `This request is no longer active (status: ${request.status}).`,
      };
    }

    // 1. Check if the donor already has ANY open accepted emergency commitment
    const activeCommitment = await Donation.findOne({
      donorId: session.user.id,
      status: 'accepted',
    })
      .select('requestId')
      .lean();

    if (activeCommitment) {
      const sameRequest =
        activeCommitment.requestId?.toString() === request._id.toString();
      return {
        success: false,
        error: sameRequest
          ? 'You have already accepted and committed to this request.'
          : 'You already have an active accepted donation commitment. Please complete it before accepting another request.',
      };
    }

    // 2. Check if the donor already completed or had a quarantined donation for this request
    const existingForRequest = await Donation.findOne({
      requestId: request._id,
      donorId: session.user.id,
      status: { $in: ['accepted', 'completed', 'quarantined'] },
    }).lean();

    if (existingForRequest) {
      return {
        success: false,
        error: 'You have already responded to and fulfilled this request.',
      };
    }

    // 3. Verify Donor Clinical Eligibility, Medical Cooldown, and Blood Compatibility
    const donor = await Donor.findById(session.user.id).lean();
    if (!donor) {
      return { success: false, error: 'Donor profile record not found.' };
    }

    if (!donor.isEligible) {
      return {
        success: false,
        error:
          'Your clinical donor eligibility is currently unverified. You cannot accept donation requests at this time.',
      };
    }

    if (!isDonorPastCooldown(donor.lastDonationDate)) {
      return {
        success: false,
        error:
          'You are currently in the mandatory 120-day recovery period following your last donation.',
      };
    }

    const requestedBloodGroup = request.bloodGroup as BloodGroup;
    const compatibleDonorGroups =
      BLOOD_COMPATIBILITY[requestedBloodGroup] || [];
    if (
      !donor.bloodGroup ||
      !compatibleDonorGroups.includes(donor.bloodGroup as BloodGroup)
    ) {
      return {
        success: false,
        error: `Your blood group (${donor.bloodGroup || 'Unspecified'}) is clinically incompatible with requested blood group (${request.bloodGroup}).`,
      };
    }

    // 4. Atomic capacity reservation on DonationRequest
    const updatedRequest = await DonationRequest.findOneAndUpdate(
      {
        _id: request._id,
        status: { $in: ['pending', 'in_transit'] },
        $expr: { $lt: [{ $ifNull: ['$committedUnits', 0] }, '$quantity'] },
      },
      { $inc: { committedUnits: 1 } },
      { returnDocument: 'after' },
    ).lean();

    if (!updatedRequest) {
      return {
        success: false,
        error:
          'This emergency request has already been fully committed by other responding donors.',
      };
    }

    // 5. Create Donation commitment record with collision retry & capacity rollback on failure
    let newDonation: { donationId: string } | null = null;
    try {
      for (let attempt = 0; attempt < MAX_DONATION_ID_ATTEMPTS; attempt += 1) {
        const donationCode = generateDonationCode();
        try {
          const created = await Donation.create({
            donationId: donationCode,
            requestId: request._id,
            donorId: session.user.id,
            hospitalId: request.hospitalId,
            bloodGroup: request.bloodGroup,
            units: 1,
            status: 'accepted',
            donationDate: new Date(),
          });
          newDonation = { donationId: created.donationId };
          break;
        } catch (createError) {
          if (
            isDonationIdDuplicateError(createError) &&
            attempt < MAX_DONATION_ID_ATTEMPTS - 1
          ) {
            continue;
          }
          throw createError;
        }
      }
    } catch (creationError) {
      // Roll back reserved capacity if creating Donation failed
      await DonationRequest.updateOne(
        { _id: request._id, committedUnits: { $gt: 0 } },
        { $inc: { committedUnits: -1 } },
      ).catch((rollbackErr) => {
        console.error(
          '[Action: acceptDonationRequest] Capacity rollback failed:',
          rollbackErr,
        );
      });

      if (isDuplicateKeyError(creationError)) {
        return {
          success: false,
          error: 'You have already accepted and committed to this request.',
        };
      }
      throw creationError;
    }

    if (!newDonation) {
      await DonationRequest.updateOne(
        { _id: request._id, committedUnits: { $gt: 0 } },
        { $inc: { committedUnits: -1 } },
      ).catch(() => {});
      throw new Error('Failed to generate a unique donation identifier.');
    }

    // 6. If committed units now satisfy requested quantity, transition request status to 'accepted'
    if ((updatedRequest.committedUnits ?? 0) >= updatedRequest.quantity) {
      await DonationRequest.updateOne(
        {
          _id: request._id,
          status: { $in: ['pending', 'in_transit'] },
        },
        { $set: { status: 'accepted' } },
      );
    }

    // Revalidate paths across donor and hospital views
    const reqIdStr = request._id.toString();
    revalidatePath(`/donor/requests/${requestId}`);
    revalidatePath(`/donor/requests/${reqIdStr}`);
    revalidatePath('/donor/dashboard');
    revalidatePath('/donor/requests');
    revalidatePath(`/hospital/tracking/${reqIdStr}`);
    revalidatePath(`/hospital/tracking/${request.requestId}`);
    revalidatePath('/hospital/dashboard');
    revalidatePath('/hospital/tracking');

    return {
      success: true,
      data: { donationId: newDonation.donationId },
    };
  } catch (error) {
    console.error('[Action: acceptDonationRequest]', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'An unexpected error occurred while accepting the request.',
    };
  }
}

/**
 * Records a declined response from a donor without affecting donor availability.
 */
export async function declineDonationRequest(
  requestId: string,
): Promise<ActionResponse> {
  const session = await validateRoleAccess('donor');

  try {
    await connectToDatabase();

    const query = mongoose.Types.ObjectId.isValid(requestId)
      ? {
          $or: [{ _id: new mongoose.Types.ObjectId(requestId) }, { requestId }],
        }
      : { requestId };

    const request = await DonationRequest.findOne(query).lean();
    if (!request) {
      return { success: false, error: 'Emergency blood request not found.' };
    }

    if (request.status === 'completed' || request.status === 'declined') {
      return {
        success: false,
        error: `Cannot decline a request that is already ${request.status}.`,
      };
    }

    // Avoid duplicate records if already responded
    const existing = await Donation.findOne({
      requestId: request._id,
      donorId: session.user.id,
    }).lean();

    if (existing) {
      if (existing.status === 'accepted') {
        return {
          success: false,
          error: 'You have already accepted this request.',
        };
      }
      return { success: true };
    }

    // Record 'declined' response for tracking metrics
    for (let attempt = 0; attempt < MAX_DONATION_ID_ATTEMPTS; attempt += 1) {
      const donationCode = generateDonationCode();
      try {
        await Donation.create({
          donationId: donationCode,
          requestId: request._id,
          donorId: session.user.id,
          hospitalId: request.hospitalId,
          bloodGroup: request.bloodGroup,
          units: 1,
          status: 'declined',
          donationDate: new Date(),
        });
        break;
      } catch (createError) {
        if (
          isDonationIdDuplicateError(createError) &&
          attempt < MAX_DONATION_ID_ATTEMPTS - 1
        ) {
          continue;
        }
        throw createError;
      }
    }

    const reqIdStr = request._id.toString();
    revalidatePath(`/donor/requests/${requestId}`);
    revalidatePath(`/donor/requests/${reqIdStr}`);
    revalidatePath('/donor/dashboard');
    revalidatePath('/donor/requests');
    revalidatePath(`/hospital/tracking/${reqIdStr}`);
    revalidatePath('/hospital/dashboard');
    revalidatePath('/hospital/tracking');

    return { success: true };
  } catch (error) {
    console.error('[Action: declineDonationRequest]', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'An unexpected error occurred while declining the request.',
    };
  }
}

/**
 * Completes a blood collection intake:
 * 1. Validates viral screenings & barcode.
 * 2. Handles reactive viral screenings by quarantining the unit without counting it toward fulfillment.
 * 3. Calculates 35-day blood shelf-life expiry (CPD-A1 standard) for non-reactive units.
 * 4. Records `lastDonationDate` for 120-day medical cooldown without stripping `Donor.isEligible`.
 * 5. Atomically checks request completion & safely decrements hospital `activeRequestsCount`.
 * 6. Sends automated clinical thank-you email for cleared donations.
 */
export async function completeBloodDonation(
  donationId: string,
  payload: BloodIntakePayload,
): Promise<ActionResponse<CompleteBloodDonationResult>> {
  const session = await validateRoleAccess('hospital');

  try {
    await connectToDatabase();

    const validated = bloodIntakeSchema.safeParse(payload);
    if (!validated.success) {
      const firstError =
        validated.error.issues[0]?.message || 'Invalid clinical intake data.';
      return { success: false, error: firstError };
    }

    const { units, batchNumber, screeningResults, clinicalNotes } =
      validated.data;

    // Locate donation record
    const query = mongoose.Types.ObjectId.isValid(donationId)
      ? {
          $or: [
            { _id: new mongoose.Types.ObjectId(donationId) },
            { donationId },
          ],
        }
      : { donationId };

    const donation = await Donation.findOne(query);
    if (!donation) {
      return { success: false, error: 'Donation intake record not found.' };
    }

    if (
      donation.status === 'completed' ||
      donation.status === 'quarantined' ||
      donation.status === 'declined'
    ) {
      return {
        success: false,
        error: `This blood donation has already been finalized (status: ${donation.status}).`,
      };
    }

    if (donation.hospitalId.toString() !== session.user.id) {
      return {
        success: false,
        error:
          'Unauthorized: You can only complete blood intakes for your own facility requests.',
      };
    }

    const hospital = await Hospital.findById(session.user.id)
      .select('verificationStatus name')
      .lean();
    if (!hospital || hospital.verificationStatus !== 'verified') {
      return {
        success: false,
        error:
          'Your facility account is pending verification by an administrator. You cannot process blood intakes until approved.',
      };
    }

    const now = new Date();
    const isReactiveScreening =
      screeningResults.hiv === 'positive' ||
      screeningResults.hepatitisB === 'positive' ||
      screeningResults.hepatitisC === 'positive' ||
      screeningResults.syphilis === 'positive';

    if (isReactiveScreening) {
      // Quarantine reactive unit — do not fulfill request or send standard thank-you email
      donation.status = 'quarantined';
      donation.units = units;
      donation.batchNumber = batchNumber;
      donation.screeningResults = screeningResults;
      donation.clinicalNotes = clinicalNotes || '';
      donation.donationDate = now;
      await donation.save();

      // Still record recovery interval and donation history without clearing Donor.isEligible
      await Donor.findByIdAndUpdate(donation.donorId, {
        lastDonationDate: now,
        $addToSet: { history: donation._id },
      });

      // Release this unit's committed slot so another donor can fulfill the emergency request
      if (donation.requestId) {
        const request = await DonationRequest.findById(
          donation.requestId,
        ).lean();
        if (
          request &&
          request.status !== 'completed' &&
          request.status !== 'declined'
        ) {
          const nextCommitted = Math.max(0, (request.committedUnits ?? 1) - 1);
          const nextStatus =
            request.status === 'accepted' && nextCommitted < request.quantity
              ? 'pending'
              : request.status;

          await DonationRequest.updateOne(
            {
              _id: request._id,
              status: { $nin: ['completed', 'declined'] },
            },
            {
              $set: {
                committedUnits: nextCommitted,
                status: nextStatus,
              },
            },
          );
        }
      }

      revalidatePath('/hospital/dashboard');
      revalidatePath('/hospital/tracking');
      if (donation.requestId) {
        revalidatePath(`/hospital/tracking/${donation.requestId.toString()}`);
      }
      revalidatePath('/donor/dashboard');
      revalidatePath('/donor/requests');
      revalidatePath('/donor/profile');

      return {
        success: true,
        data: {
          quarantined: true,
          message:
            'Reactive viral screening detected. Unit placed in quarantine for confirmatory testing; not counted toward fulfillment.',
        },
      };
    }

    // 35 days CPD-A1 whole blood preservation standard
    const expiryDate = new Date(now.getTime() + 35 * 24 * 60 * 60 * 1000);
    // 120 days clinical recovery period
    const nextEligibleDate = new Date(
      now.getTime() + 120 * 24 * 60 * 60 * 1000,
    );

    // 1. Update Donation record with clinical intake ledger details
    donation.status = 'completed';
    donation.units = units;
    donation.batchNumber = batchNumber;
    donation.screeningResults = screeningResults;
    donation.clinicalNotes = clinicalNotes || '';
    donation.donationDate = now;
    donation.expiryDate = expiryDate;
    await donation.save();

    // 2. Apply 120-day medical cooldown timestamp while preserving Donor.isEligible
    await Donor.findByIdAndUpdate(donation.donorId, {
      lastDonationDate: now,
      $addToSet: { history: donation._id },
    });

    // 3. Aggregate completed units for the associated DonationRequest (excludes quarantined)
    if (donation.requestId) {
      const request = await DonationRequest.findById(donation.requestId).lean();
      if (request) {
        const completedAgg = await Donation.aggregate([
          {
            $match: {
              requestId: request._id,
              status: 'completed',
            },
          },
          {
            $group: {
              _id: null,
              totalUnits: { $sum: '$units' },
            },
          },
        ]);

        const totalCollected = completedAgg[0]?.totalUnits || 0;
        if (totalCollected >= request.quantity) {
          const transitionedRequest = await DonationRequest.findOneAndUpdate(
            {
              _id: request._id,
              status: { $ne: 'completed' },
            },
            { $set: { status: 'completed' } },
          );

          if (transitionedRequest) {
            await Hospital.findOneAndUpdate(
              {
                _id: session.user.id,
                activeRequestsCount: { $gt: 0 },
              },
              { $inc: { activeRequestsCount: -1 } },
            );
          }
        }
      }
    }

    // 4. Send Automated Thank-You & Recovery Email
    const donor = await Donor.findById(donation.donorId).lean();

    if (donor?.email) {
      const formattedDonationDate = new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(now);

      const formattedNextEligibleDate = new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(nextEligibleDate);

      try {
        await sendDonationThankYouEmail({
          to: donor.email,
          name: donor.fullName || 'Valued Donor',
          hospitalName:
            hospital?.name || session.user.name || 'Hospital Facility',
          bloodGroup: donation.bloodGroup,
          units,
          donationDate: formattedDonationDate,
          nextEligibleDate: formattedNextEligibleDate,
        });
      } catch (mailError) {
        console.error(
          '[Action: completeBloodDonation] Failed to send thank-you email:',
          mailError,
        );
      }
    }

    // Revalidate paths
    revalidatePath('/hospital/dashboard');
    revalidatePath('/hospital/tracking');
    if (donation.requestId) {
      revalidatePath(`/hospital/tracking/${donation.requestId.toString()}`);
    }
    revalidatePath('/donor/dashboard');
    revalidatePath('/donor/requests');
    revalidatePath('/donor/profile');

    return {
      success: true,
      data: {
        quarantined: false,
        message:
          'Blood intake successfully recorded! 120-day medical recovery period applied and thank-you email sent.',
      },
    };
  } catch (error) {
    console.error('[Action: completeBloodDonation]', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'An unexpected error occurred while completing the blood donation.',
    };
  }
}
