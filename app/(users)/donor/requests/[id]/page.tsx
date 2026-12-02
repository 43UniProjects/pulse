import type { Metadata } from 'next';
import { Suspense } from 'react';
import mongoose from 'mongoose';
import RequestDetailClient, {
  SerializedRequestData,
} from '@/app/(users)/donor/requests/[id]/request-details-form';
import GenericFallback from '@/components/fallback';
import { validateRoleAccess } from '@/lib/auth/guard';
import { connectToDatabase } from '@/lib/db/connect';
import { calculateDistanceKm } from '@/lib/geo';
import { DonationRequest } from '@/lib/models/donation-request.model';
import { Donation } from '@/lib/models/donation.model';
import { Donor } from '@/lib/models/donor.model';
import '@/lib/models/hospital.model';
import {
  BLOOD_COMPATIBILITY,
  calculateClinicalEligibility,
  normalizeGeoCoordinates,
} from '@/lib/matching/blood-compatibility';
import { type BloodGroup } from '@/types/common.type';

export const metadata: Metadata = {
  title: 'Request Details',
  description: 'View emergency blood request details and donor eligibility.',
};

async function RequestPageContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await validateRoleAccess('donor');
  await connectToDatabase();

  const query = mongoose.Types.ObjectId.isValid(id)
    ? {
        $or: [{ _id: new mongoose.Types.ObjectId(id) }, { requestId: id }],
      }
    : { requestId: id };

  const rawReq = await DonationRequest.findOne(query)
    .populate('hospitalId', 'name address hotline location verificationStatus')
    .lean();

  if (!rawReq) {
    return (
      <div className="p-8 max-w-4xl mx-auto font-sans text-center text-muted-foreground">
        Emergency blood request not found or has expired.
      </div>
    );
  }

  // 1. Fetch current donor's geospatial coordinates, status & blood group
  const donor = await Donor.findById(session.user.id)
    .select(
      'location isAvailable isEligible bloodGroup lastDonationDate radiusPreferenceKm',
    )
    .lean();

  const donorBloodGroup = (donor?.bloodGroup as BloodGroup) || '';
  const isCompatible = donorBloodGroup
    ? (BLOOD_COMPATIBILITY[rawReq.bloodGroup as BloodGroup] || []).includes(
        donorBloodGroup,
      )
    : false;

  const isEligible = calculateClinicalEligibility({
    isEligible: Boolean(donor?.isEligible),
    lastDonationDate: donor?.lastDonationDate,
  });
  const inCooldown = Boolean(donor?.isEligible && !isEligible);

  // 2. Fetch existing response status for this specific donor
  const userDonation = await Donation.findOne({
    requestId: rawReq._id,
    donorId: session.user.id,
  })
    .sort({ createdAt: -1 })
    .lean();

  const initialResponse = userDonation?.status || 'pending';

  // 3. Resolve hospital coordinates
  interface PopulatedHospital {
    _id?: unknown;
    name?: string;
    address?: string;
    hotline?: string;
    verificationStatus?: string;
    location?: { coordinates?: [number, number] };
  }

  const hospital = rawReq.hospitalId as unknown as PopulatedHospital | null;
  const hospitalCoords = normalizeGeoCoordinates(
    hospital?.location?.coordinates || rawReq.location?.coordinates,
  );
  const hospitalLng = hospitalCoords[0];
  const hospitalLat = hospitalCoords[1];

  const donorCoords = normalizeGeoCoordinates(donor?.location?.coordinates);
  const distanceKm = calculateDistanceKm(donorCoords, hospitalCoords);
  const computedDistance = `${distanceKm} km`;

  // 4. Authorize donor access to this request (responded, notified, or eligible nearby pending request)
  const wasNotified = Array.isArray(rawReq.notifiedDonors)
    ? rawReq.notifiedDonors.some(
        (notifiedId) => notifiedId.toString() === session.user.id,
      )
    : false;
  const maxAllowedRadius = Math.min(
    rawReq.radiusKm ?? 10,
    donor?.radiusPreferenceKm ?? 10,
  );
  const isAuthorizedForView =
    Boolean(userDonation) ||
    wasNotified ||
    (rawReq.status === 'pending' &&
      hospital?.verificationStatus === 'verified' &&
      isCompatible &&
      distanceKm <= maxAllowedRadius);

  if (!isAuthorizedForView) {
    return (
      <div className="p-8 max-w-4xl mx-auto font-sans text-center text-muted-foreground">
        Emergency blood request not found or is not available for your account.
      </div>
    );
  }

  // 5. Serialize request data cleanly for client component boundary
  const serializedRequest: SerializedRequestData = {
    _id: rawReq._id.toString(),
    requestId: rawReq.requestId,
    hospitalName: hospital?.name || rawReq.hospitalName || 'Hospital Facility',
    hospitalAddress: hospital?.address || rawReq.address,
    hospitalHotline: hospital?.hotline || '',
    hospitalCoords: {
      lat: hospitalLat,
      lng: hospitalLng,
    },
    bloodGroup: rawReq.bloodGroup,
    quantity: rawReq.quantity,
    urgency: rawReq.urgency,
    status: rawReq.status,
    radiusKm: rawReq.radiusKm,
    notes: rawReq.notes || '',
    distance: computedDistance,
    createdAt: rawReq.createdAt
      ? new Date(rawReq.createdAt).toISOString()
      : new Date().toISOString(),
  };

  return (
    <RequestDetailClient
      request={serializedRequest}
      initialResponseStatus={initialResponse}
      isCompatible={isCompatible}
      isEligible={isEligible}
      inCooldown={inCooldown}
      donorBloodGroup={donorBloodGroup}
    />
  );
}

export default function RequestPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<GenericFallback />}>
      <RequestPageContent params={params} />
    </Suspense>
  );
}
