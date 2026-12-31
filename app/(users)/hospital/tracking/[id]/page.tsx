import { Suspense } from 'react';
import mongoose from 'mongoose';
import RequestTrackingClient, {
  TrackingDetailDonor,
  TrackingDetailRequest,
} from '@/app/(users)/hospital/tracking/[id]/request-tracking';
import GenericFallback from '@/components/fallback';
import { validateRoleAccess } from '@/lib/auth/guard';
import { connectToDatabase } from '@/lib/db/connect';
import { calculateDistanceKm } from '@/lib/geo';
import { DonationRequest } from '@/lib/models/donation-request.model';
import { Donation } from '@/lib/models/donation.model';
import { Hospital } from '@/lib/models/hospital.model';
import '@/lib/models/donor.model';

async function RequestTrackingContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await validateRoleAccess('hospital');
  await connectToDatabase();

  const hospital = await Hospital.findById(session.user.id)
    .select('verificationStatus')
    .lean();

  if (!hospital || hospital.verificationStatus !== 'verified') {
    const statusLabel = hospital?.verificationStatus || 'pending';
    return (
      <div className="max-w-3xl mx-auto p-8 text-center space-y-3">
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-6 space-y-2">
          <h1 className="text-lg font-semibold text-amber-600 dark:text-amber-400">
            Emergency Tracking Restricted
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Your facility verification status is currently{' '}
            <span className="font-semibold text-foreground uppercase">
              {statusLabel}
            </span>
            . Request tracking and blood intake tools become available once an
            administrator approves your facility.
          </p>
        </div>
      </div>
    );
  }

  const query = mongoose.Types.ObjectId.isValid(id)
    ? { $or: [{ _id: new mongoose.Types.ObjectId(id) }, { requestId: id }] }
    : { requestId: id };

  const request = await DonationRequest.findOne(query).lean();

  if (!request || request.hospitalId.toString() !== session.user.id) {
    return (
      <div className="p-8 max-w-5xl mx-auto text-center text-muted-foreground">
        Emergency blood request record not found or access restricted.
      </div>
    );
  }

  interface PopulatedDonation {
    _id: unknown;
    donationId?: string;
    donorId?: {
      _id: unknown;
      fullName?: string;
      phone?: string;
      bloodGroup?: string;
      isEligible?: boolean;
      location?: { coordinates?: [number, number] };
    } | null;
    bloodGroup: string;
    units: number;
    status: string;
    batchNumber?: string;
    donationDate?: Date | string;
    createdAt?: Date | string;
  }

  const donationsRaw = (await Donation.find({ requestId: request._id })
    .populate('donorId', 'fullName phone bloodGroup isEligible location')
    .sort({ createdAt: -1 })
    .lean()) as unknown as PopulatedDonation[];

  const hospitalCoords = request.location?.coordinates;

  const serializedRequest: TrackingDetailRequest = {
    _id: request._id.toString(),
    requestId: request.requestId,
    bloodGroup: request.bloodGroup,
    quantity: request.quantity,
    radiusKm: request.radiusKm,
    urgency: request.urgency,
    status: request.status,
  };

  const serializedDonors: TrackingDetailDonor[] = donationsRaw.map((d) => {
    let computedDistance = 'Nearby';
    const donorCoords = d.donorId?.location?.coordinates;

    if (
      donorCoords &&
      donorCoords.length === 2 &&
      hospitalCoords &&
      hospitalCoords.length === 2
    ) {
      const km = calculateDistanceKm(
        donorCoords as [number, number],
        hospitalCoords as [number, number],
      );
      computedDistance = `${km} km`;
    }

    const mappedStatus =
      d.status === 'accepted'
        ? 'Accepted'
        : d.status === 'completed'
          ? 'Completed'
          : d.status === 'quarantined'
            ? 'Quarantined'
            : d.status === 'declined'
              ? 'Declined'
              : 'Pending';

    return {
      donationId: d._id ? String(d._id) : d.donationId || '',
      donorId: d.donorId?._id ? String(d.donorId._id) : '',
      name: d.donorId?.fullName || 'Responding Donor',
      bloodGroup: d.donorId?.bloodGroup || d.bloodGroup || request.bloodGroup,
      distance: computedDistance,
      status: mappedStatus,
      phone: d.donorId?.phone || 'Pending',
      verified: Boolean(d.donorId?.isEligible),
      units: d.units || 1,
      batchNumber: d.batchNumber || '',
    };
  });

  return (
    <RequestTrackingClient
      id={id}
      requestData={serializedRequest}
      initialDonors={serializedDonors}
    />
  );
}

export default function RequestTracking({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<GenericFallback />}>
      <RequestTrackingContent params={params} />
    </Suspense>
  );
}
