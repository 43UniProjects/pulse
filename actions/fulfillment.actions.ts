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
  calculateDistanceKm,
  getCooldownCutoffDate,
  isDonorPastCooldown,
  normalizeGeoCoordinates,
} from '@/lib/matching/blood-compatibility';
import { type BloodGroup } from '@/types/common.type';

const MAX_DONATION_ID_ATTEMPTS = 5;

const idParamSchema = z.string().trim().min(1).max(64);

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
  units: z.coerce.number().int().min(1).max(5).default(1),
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
 * Atomically releases 1 reserved unit from `committedUnits` (clamped at >= 0)
 * and reopens an `'accepted'` request back to `'pending'` if remaining committed
 * units are now below the requested quantity.
 */
async function releaseRequestCommitment(
  requestId: mongoose.Types.ObjectId,
): Promise<void> {
  await DonationRequest.updateOne(
    {
      _id: requestId,
      status: { $nin: ['completed', 'declined'] },
      committedUnits: { $gt: 0 },
    },
    { $inc: { committedUnits: -1 } },
  );

  await DonationRequest.updateOne(
    {
      _id: requestId,
      status: 'accepted',
      $expr: { $lt: [{ $ifNull: ['$committedUnits', 0] }, '$quantity'] },
    },
    { $set: { status: 'pending' } },
  );
}

function isDonorAuthorizedForRequest(
  donorId: string,
  donor: {
    bloodGroup?: string | null;
    isAvailable: boolean;
    isEligible: boolean;
    lastDonationDate?: Date | string | null;
    radiusPreferenceKm?: number | null;
    location?: { coordinates?: number[] } | null;
  },
  request: {
    bloodGroup: string;
    radiusKm?: number | null;
    location?: { coordinates?: number[] } | null;
    notifiedDonors?: Array<{ toString(): string }> | null;
  },
): boolean {
  const wasNotified = (request.notifiedDonors ?? []).some(
    (id) => id.toString() === donorId,
  );
  if (wasNotified) {
    return true;
  }

  if (!donor.isAvailable || !donor.isEligible) {
    return false;
  }

  if (!isDonorPastCooldown(donor.lastDonationDate)) {
    return false;
  }

  const compatibleDonorGroups =
    BLOOD_COMPATIBILITY[request.bloodGroup as BloodGroup] ?? [];
  if (
    !donor.bloodGroup ||
    !compatibleDonorGroups.includes(donor.bloodGroup as BloodGroup)
  ) {
    return false;
  }

  const donorCoords = normalizeGeoCoordinates(donor.location?.coordinates);
  const requestCoords = normalizeGeoCoordinates(request.location?.coordinates);
  const distanceKm = calculateDistanceKm(donorCoords, requestCoords);
  const maxAllowedRadius = Math.min(
    request.radiusKm ?? 10,
    donor.radiusPreferenceKm ?? 10,
  );

  return distanceKm <= maxAllowedRadius;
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
    const parsedId = idParamSchema.safeParse(requestId);
    if (!parsedId.success) {
      return {
        success: false,
        error: 'Invalid emergency blood request identifier.',
      };
    }
    const normalizedRequestId = parsedId.data;

    await connectToDatabase();

    const query = mongoose.Types.ObjectId.isValid(normalizedRequestId)
      ? {
          $or: [
            { _id: new mongoose.Types.ObjectId(normalizedRequestId) },
            { requestId: normalizedRequestId },
          ],
        }
      : { requestId: normalizedRequestId };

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

    // Verify posting hospital is verified before allowing acceptance
    const postingHospital = await Hospital.findById(request.hospitalId)
      .select('verificationStatus')
      .lean();
    if (!postingHospital || postingHospital.verificationStatus !== 'verified') {
      return {
        success: false,
        error: 'This emergency blood request is no longer available.',
      };
    }

    // 1. Check if the donor already has ANY open accepted emergency commitment
    // Auto-expire stale accepted commitments whose parent request already closed
    const activeCommitment = await Donation.findOne({
      donorId: session.user.id,
      status: 'accepted',
    })
      .select('_id requestId')
      .lean();

    if (activeCommitment) {
      let expiredStaleCommitment = false;
      if (activeCommitment.requestId) {
        const activeParent = await DonationRequest.findById(
          activeCommitment.requestId,
        )
          .select('status')
          .lean();

        if (
          !activeParent ||
          activeParent.status === 'completed' ||
          activeParent.status === 'declined'
        ) {
          await Donation.updateOne(
            { _id: activeCommitment._id, status: 'accepted' },
            { $set: { status: 'expired' } },
          );
          expiredStaleCommitment = true;
        }
      }

      if (!expiredStaleCommitment) {
        const sameRequest =
          activeCommitment.requestId?.toString() === request._id.toString();
        return {
          success: false,
          error: sameRequest
            ? 'You have already accepted and committed to this request.'
            : 'You already have an active accepted donation commitment. Please complete it before accepting another request.',
        };
      }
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

    // 3. Verify Donor Clinical Eligibility, Medical Cooldown, Authorization, and Blood Compatibility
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

    // Close cooldown race if another completed/quarantined donation was recorded within 120 days
    const recentDonationExists = await Donation.exists({
      donorId: session.user.id,
      status: { $in: ['completed', 'quarantined'] },
      donationDate: { $gt: getCooldownCutoffDate() },
    });

    if (recentDonationExists) {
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

    if (!isDonorAuthorizedForRequest(session.user.id, donor, request)) {
      return {
        success: false,
        error:
          'You are not within the eligible broadcast range or availability status for this request.',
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

    // 5. Create Donation commitment record with donor's actual bloodGroup & rollback on failure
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
            bloodGroup: donor.bloodGroup,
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
      // Roll back reserved capacity & reopen request if needed
      await releaseRequestCommitment(request._id).catch((rollbackErr) => {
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
      await releaseRequestCommitment(request._id).catch(() => {});
      return {
        success: false,
        error: 'Unable to reserve donation slot. Please try again.',
      };
    }

    // 6. If committed units now satisfy requested quantity, atomically transition status to 'accepted'
    if ((updatedRequest.committedUnits ?? 0) >= updatedRequest.quantity) {
      await DonationRequest.updateOne(
        {
          _id: request._id,
          status: { $in: ['pending', 'in_transit'] },
          $expr: { $gte: [{ $ifNull: ['$committedUnits', 0] }, '$quantity'] },
        },
        { $set: { status: 'accepted' } },
      );
    }

    // Revalidate paths across donor and hospital views
    const reqIdStr = request._id.toString();
    revalidatePath(`/donor/requests/${normalizedRequestId}`);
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
      error: 'An unexpected error occurred while accepting the request.',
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
    const parsedId = idParamSchema.safeParse(requestId);
    if (!parsedId.success) {
      return {
        success: false,
        error: 'Invalid emergency blood request identifier.',
      };
    }
    const normalizedRequestId = parsedId.data;

    await connectToDatabase();

    const query = mongoose.Types.ObjectId.isValid(normalizedRequestId)
      ? {
          $or: [
            { _id: new mongoose.Types.ObjectId(normalizedRequestId) },
            { requestId: normalizedRequestId },
          ],
        }
      : { requestId: normalizedRequestId };

    const request = await DonationRequest.findOne(query).lean();
    if (!request) {
      return { success: false, error: 'Emergency blood request not found.' };
    }

    if (request.status !== 'pending') {
      return {
        success: false,
        error: `Cannot decline a request that is currently ${request.status}.`,
      };
    }

    const donor = await Donor.findById(session.user.id).lean();
    if (
      !donor ||
      !isDonorAuthorizedForRequest(session.user.id, donor, request)
    ) {
      return {
        success: false,
        error: 'You are not authorized to respond to this emergency request.',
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
    try {
      for (let attempt = 0; attempt < MAX_DONATION_ID_ATTEMPTS; attempt += 1) {
        const donationCode = generateDonationCode();
        try {
          await Donation.create({
            donationId: donationCode,
            requestId: request._id,
            donorId: session.user.id,
            hospitalId: request.hospitalId,
            bloodGroup: donor.bloodGroup || request.bloodGroup,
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
    } catch (createError) {
      if (isDuplicateKeyError(createError)) {
        const racedExisting = await Donation.findOne({
          requestId: request._id,
          donorId: session.user.id,
        })
          .select('status')
          .lean();

        if (racedExisting?.status === 'accepted') {
          return {
            success: false,
            error: 'You have already accepted this request.',
          };
        }
        return { success: true };
      }
      throw createError;
    }

    const reqIdStr = request._id.toString();
    revalidatePath(`/donor/requests/${normalizedRequestId}`);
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
      error: 'An unexpected error occurred while declining the request.',
    };
  }
}

/**
 * Completes a blood collection intake atomically:
 * 1. Validates donation ID, hospital verification, viral screenings & barcode.
 * 2. Atomically transitions an `'accepted'`/`'in_transit'` donation owned by the hospital.
 * 3. Handles reactive viral screenings by quarantining the unit and releasing capacity.
 * 4. Calculates 35-day blood shelf-life expiry (CPD-A1 standard) for non-reactive units.
 * 5. Records `lastDonationDate` for 120-day medical cooldown without stripping `Donor.isEligible`.
 * 6. Atomically completes fulfilled requests, expires sibling `'accepted'` donations, and syncs `Hospital.activeRequestsCount`.
 * 7. Sends automated clinical thank-you email for cleared donations.
 */
export async function completeBloodDonation(
  donationId: string,
  payload: BloodIntakePayload,
): Promise<ActionResponse<CompleteBloodDonationResult>> {
  const session = await validateRoleAccess('hospital');

  try {
    const parsedId = idParamSchema.safeParse(donationId);
    if (!parsedId.success) {
      return { success: false, error: 'Invalid donation intake identifier.' };
    }
    const normalizedDonationId = parsedId.data;

    const validated = bloodIntakeSchema.safeParse(payload);
    if (!validated.success) {
      const firstError =
        validated.error.issues[0]?.message || 'Invalid clinical intake data.';
      return { success: false, error: firstError };
    }

    await connectToDatabase();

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

    const { units, batchNumber, screeningResults, clinicalNotes } =
      validated.data;

    const query = mongoose.Types.ObjectId.isValid(normalizedDonationId)
      ? {
          $or: [
            { _id: new mongoose.Types.ObjectId(normalizedDonationId) },
            { donationId: normalizedDonationId },
          ],
        }
      : { donationId: normalizedDonationId };

    const now = new Date();
    const isReactiveScreening =
      screeningResults.hiv === 'positive' ||
      screeningResults.hepatitisB === 'positive' ||
      screeningResults.hepatitisC === 'positive' ||
      screeningResults.syphilis === 'positive';

    // 35 days CPD-A1 whole blood preservation standard
    const expiryDate = new Date(now.getTime() + 35 * 24 * 60 * 60 * 1000);
    // 120 days clinical recovery period
    const nextEligibleDate = new Date(
      now.getTime() + 120 * 24 * 60 * 60 * 1000,
    );

    const updateSet = isReactiveScreening
      ? {
          status: 'quarantined' as const,
          units,
          batchNumber,
          screeningResults,
          clinicalNotes: clinicalNotes || '',
          donationDate: now,
        }
      : {
          status: 'completed' as const,
          units,
          batchNumber,
          screeningResults,
          clinicalNotes: clinicalNotes || '',
          donationDate: now,
          expiryDate,
        };

    // Single atomic transition guarded by ownership and open status
    const donation = await Donation.findOneAndUpdate(
      {
        ...query,
        hospitalId: session.user.id,
        status: { $in: ['accepted', 'in_transit'] },
      },
      { $set: updateSet },
      { returnDocument: 'after' },
    ).lean();

    if (!donation) {
      const existingOwned = await Donation.findOne({
        ...query,
        hospitalId: session.user.id,
      })
        .select('status')
        .lean();

      if (existingOwned) {
        return {
          success: false,
          error: `This blood donation has already been finalized (status: ${existingOwned.status}).`,
        };
      }

      return { success: false, error: 'Donation intake record not found.' };
    }

    // Apply 120-day medical cooldown timestamp while preserving Donor.isEligible
    await Donor.findByIdAndUpdate(donation.donorId, {
      lastDonationDate: now,
      $addToSet: { history: donation._id },
    });

    if (isReactiveScreening) {
      if (donation.requestId) {
        await releaseRequestCommitment(donation.requestId);
      }

      revalidatePath('/hospital/dashboard');
      revalidatePath('/hospital/tracking');
      revalidatePath('/hospital/profile');
      revalidatePath('/admin/dashboard');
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

    // Aggregate completed units for the associated DonationRequest (excludes quarantined)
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
            // Expire any remaining open accepted commitments on this fulfilled request
            await Donation.updateMany(
              { requestId: request._id, status: 'accepted' },
              { $set: { status: 'expired' } },
            );

            // Recompute & sync Hospital.activeRequestsCount accurately
            const activeCount = await DonationRequest.countDocuments({
              hospitalId: session.user.id,
              status: { $in: ['pending', 'accepted', 'in_transit'] },
            });
            await Hospital.findByIdAndUpdate(session.user.id, {
              $set: { activeRequestsCount: activeCount },
            });
          }
        }
      }
    }

    // Send Automated Thank-You & Recovery Email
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
            hospital.name || session.user.name || 'Hospital Facility',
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
    revalidatePath('/hospital/profile');
    revalidatePath('/admin/dashboard');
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
        'An unexpected error occurred while completing the blood donation.',
    };
  }
}
