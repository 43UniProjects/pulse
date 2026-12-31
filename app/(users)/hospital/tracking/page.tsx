import { Metadata } from 'next';
import { Suspense } from 'react';
import GenericFallback from '@/components/fallback';
import { validateRoleAccess } from '@/lib/auth/guard';
import { connectToDatabase } from '@/lib/db/connect';
import { calculateDistanceKm } from '@/lib/geo';
import { DonationRequest } from '@/lib/models/donation-request.model';
import { Donation } from '@/lib/models/donation.model';
import { Hospital } from '@/lib/models/hospital.model';
import '@/lib/models/donor.model';
import HospitalTrackingClient, {
  TrackingRequestItem,
  RespondingDonorItem,
} from '@/app/(users)/hospital/tracking/tracking-client';

export const metadata: Metadata = {
  title: 'Emergency Tracking',
  description:
    'Monitor active blood requests and incoming donors in real-time.',
};

async function HospitalTrackingContent() {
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
            . Live request tracking and donor intake tools become available once
            an administrator approves your facility.
          </p>
        </div>
      </div>
    );
  }

  const requestsRaw = await DonationRequest.find({
    hospitalId: session.user.id,
    status: { $nin: ['completed', 'declined'] },
  })
    .sort({ createdAt: -1 })
    .lean();

  const requestIds = requestsRaw.map((r) => r._id);
  const requestCoordsMap = new Map<string, [number, number]>();
  const requestBloodGroupMap = new Map<string, string>();

  for (const req of requestsRaw) {
    const idStr = req._id.toString();
    if (
      Array.isArray(req.location?.coordinates) &&
      req.location.coordinates.length === 2
    ) {
      requestCoordsMap.set(idStr, [
        req.location.coordinates[0],
        req.location.coordinates[1],
      ]);
    }
    requestBloodGroupMap.set(idStr, req.bloodGroup);
  }

  interface PopulatedDonation {
    _id: unknown;
    requestId: unknown;
    donorId?: {
      _id: unknown;
      fullName?: string;
      phone?: string;
      bloodGroup?: string;
      location?: { coordinates?: [number, number] };
    } | null;
    bloodGroup?: string;
    units?: number;
    status: string;
  }

  const donationsRaw = (await Donation.find({
    requestId: { $in: requestIds },
    status: { $ne: 'declined' },
  })
    .populate('donorId', 'fullName phone bloodGroup location')
    .sort({ createdAt: -1 })
    .lean()) as unknown as PopulatedDonation[];

  const donationsByRequest: Record<string, RespondingDonorItem[]> = {};

  donationsRaw.forEach((d) => {
    const reqIdStr = d.requestId ? String(d.requestId) : '';
    if (!donationsByRequest[reqIdStr]) {
      donationsByRequest[reqIdStr] = [];
    }

    const donor = d.donorId;
    const hospitalCoords = requestCoordsMap.get(reqIdStr);
    const donorCoords = donor?.location?.coordinates;

    let distanceKm: number | null = null;
    if (
      hospitalCoords &&
      Array.isArray(donorCoords) &&
      donorCoords.length === 2
    ) {
      distanceKm = calculateDistanceKm(
        [donorCoords[0], donorCoords[1]],
        hospitalCoords,
      );
    }

    donationsByRequest[reqIdStr].push({
      _id: String(d._id),
      name: donor?.fullName || 'Anonymous Donor',
      phone: donor?.phone || 'Contact pending',
      bloodGroup:
        donor?.bloodGroup ||
        d.bloodGroup ||
        requestBloodGroupMap.get(reqIdStr) ||
        'Unknown',
      distanceKm,
      units: d.units ?? 1,
      status: (d.status as RespondingDonorItem['status']) || 'pending',
    });
  });

  const trackingRequests: TrackingRequestItem[] = requestsRaw.map((req) => {
    const reqIdStr = req._id.toString();
    const responses = donationsByRequest[reqIdStr] || [];
    const fulfilledUnits = responses
      .filter((r) => r.status === 'completed')
      .reduce((sum, r) => sum + (r.units || 1), 0);

    return {
      _id: reqIdStr,
      requestId: req.requestId,
      bloodGroup: req.bloodGroup,
      urgency: req.urgency,
      requiredUnits: req.quantity,
      fulfilledUnits,
      createdAt: req.createdAt
        ? new Date(req.createdAt).toISOString()
        : new Date().toISOString(),
      donationResponses: responses,
    };
  });

  return <HospitalTrackingClient initialRequests={trackingRequests} />;
}

export default function HospitalTrackingPage() {
  return (
    <Suspense fallback={<GenericFallback />}>
      <HospitalTrackingContent />
    </Suspense>
  );
}
