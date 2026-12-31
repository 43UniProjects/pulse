import mongoose from 'mongoose';
import { connectToDatabase } from '@/lib/db/connect';
import { calculateDistanceKm } from '@/lib/geo';
import {
  DonationRequest,
  type IDonationRequestDocument,
} from '@/lib/models/donation-request.model';
import { Donation } from '@/lib/models/donation.model';
import { Donor } from '@/lib/models/donor.model';
import '@/lib/models/hospital.model';
import {
  buildNearbyRequestsNearSphereQuery,
  ensureGeoIndexOnce,
  evaluateDonorDashboardEligibility,
  mergeAndSortNearbyRequests,
  normalizeGeoCoordinates,
} from '@/lib/matching/blood-compatibility';
import { type BloodGroup } from '@/types/common.type';
import {
  DonationRequestEntity,
  RequestStatus,
} from '@/types/donor-request.type';
import { DonationEntity } from '@/types/donation.type';
import { DonorEntity } from '@/types/donor.type';

type LeanDonationRequest = Pick<
  IDonationRequestDocument,
  | '_id'
  | 'requestId'
  | 'hospitalId'
  | 'hospitalName'
  | 'address'
  | 'location'
  | 'bloodGroup'
  | 'quantity'
  | 'urgency'
  | 'status'
  | 'radiusKm'
  | 'notes'
  | 'matchedDonorsCount'
  | 'createdAt'
  | 'updatedAt'
>;

/**
 * Retrieves a donor's profile from MongoDB.
 */
export async function getDonorProfile(
  donorId: string,
): Promise<DonorEntity | null> {
  await connectToDatabase();
  const donor = await Donor.findById(donorId).lean();
  if (!donor) return null;

  return {
    ...donor,
    _id: donor._id.toString(),
    history: (donor.history || []).map((h) => String(h)),
    dateOfBirth: donor.dateOfBirth ? new Date(donor.dateOfBirth) : null,
    lastDonationDate: donor.lastDonationDate
      ? new Date(donor.lastDonationDate)
      : null,
    createdAt: donor.createdAt ? new Date(donor.createdAt) : undefined,
    updatedAt: donor.updatedAt ? new Date(donor.updatedAt) : undefined,
  } as unknown as DonorEntity;
}

/**
 * Retrieves a donor's completed physical donation history.
 */
export async function getDonationHistory(
  donorId: string,
): Promise<DonationEntity[]> {
  await connectToDatabase();
  const donations = await Donation.find({
    donorId,
    status: 'completed',
  })
    .populate('hospitalId', 'name address')
    .sort({ donationDate: -1 })
    .lean();

  return donations.map((d) => {
    interface PopulatedHospital {
      name?: string;
      address?: string;
    }
    const hospital = d.hospitalId as unknown as PopulatedHospital | null;
    const fallbackHospitalId = d.hospitalId
      ? String(d.hospitalId)
      : 'Unknown Hospital';

    return {
      ...d,
      _id: d._id.toString(),
      donorId: d.donorId.toString(),
      hospitalId: hospital?.name || fallbackHospitalId,
      requestId: d.requestId ? d.requestId.toString() : null,
      donationDate: d.donationDate
        ? new Date(d.donationDate).toISOString()
        : new Date().toISOString(),
      createdAt: d.createdAt
        ? new Date(d.createdAt).toISOString()
        : new Date().toISOString(),
      updatedAt: d.updatedAt
        ? new Date(d.updatedAt).toISOString()
        : new Date().toISOString(),
    } as unknown as DonationEntity;
  });
}

/**
 * Retrieves active emergency blood requests matched to the donor via `$nearSphere`
 * within their preferred radius, plus any open accepted commitment.
 */
export async function getDonationRequests(
  donorId: string,
): Promise<DonationRequestEntity[]> {
  if (!donorId) {
    return [];
  }

  await connectToDatabase();

  const [donations, donorDoc] = await Promise.all([
    Donation.find({ donorId }).select('requestId status').lean(),
    Donor.findById(donorId).lean(),
  ]);

  if (!donorDoc) {
    return [];
  }

  const donorCoordinates = normalizeGeoCoordinates(
    donorDoc.location?.coordinates,
  );
  const donorRadiusKm =
    typeof donorDoc.radiusPreferenceKm === 'number' &&
    donorDoc.radiusPreferenceKm > 0
      ? donorDoc.radiusPreferenceKm
      : 10;
  const donorBloodGroup = (donorDoc.bloodGroup as BloodGroup) || '';

  const eligibility = evaluateDonorDashboardEligibility({
    bloodGroup: donorBloodGroup,
    isEligible: Boolean(donorDoc.isEligible),
    isAvailable: Boolean(donorDoc.isAvailable),
    lastDonationDate: donorDoc.lastDonationDate,
  });
  const canRespondToNewRequests =
    eligibility.eligible && Boolean(donorBloodGroup);

  const donationByRequestId = new Map<string, string>();
  const excludedObjectIds: mongoose.Types.ObjectId[] = [];
  const acceptedRequestIds: mongoose.Types.ObjectId[] = [];

  for (const d of donations) {
    if (d.requestId) {
      const reqIdStr = String(d.requestId);
      donationByRequestId.set(reqIdStr, d.status || '');

      if (mongoose.Types.ObjectId.isValid(reqIdStr)) {
        const oid = new mongoose.Types.ObjectId(reqIdStr);
        if (
          d.status === 'declined' ||
          d.status === 'completed' ||
          d.status === 'quarantined'
        ) {
          excludedObjectIds.push(oid);
        } else if (d.status === 'accepted') {
          acceptedRequestIds.push(oid);
          excludedObjectIds.push(oid);
        }
      }
    }
  }

  if (canRespondToNewRequests && donorBloodGroup) {
    await ensureGeoIndexOnce('DonationRequest', () =>
      DonationRequest.createIndexes(),
    );
  }

  const excludedFilter =
    excludedObjectIds.length > 0 ? { _id: { $nin: excludedObjectIds } } : {};

  const [nearbyRequestsRaw, notifiedRequestsRaw, acceptedRequestsRaw] =
    await Promise.all([
      canRespondToNewRequests && donorBloodGroup
        ? (DonationRequest.find({
            ...buildNearbyRequestsNearSphereQuery({
              donorBloodGroup,
              donorCoordinates,
              radiusKm: donorRadiusKm,
            }),
            ...excludedFilter,
          })
            .limit(25)
            .lean() as Promise<LeanDonationRequest[]>)
        : Promise.resolve<LeanDonationRequest[]>([]),
      canRespondToNewRequests
        ? (DonationRequest.find({
            status: 'pending',
            notifiedDonors: donorId,
            ...excludedFilter,
          })
            .sort({ createdAt: -1 })
            .limit(25)
            .lean() as Promise<LeanDonationRequest[]>)
        : Promise.resolve<LeanDonationRequest[]>([]),
      acceptedRequestIds.length > 0
        ? (DonationRequest.find({
            _id: { $in: acceptedRequestIds },
            status: { $nin: ['completed', 'declined'] },
          }).lean() as Promise<LeanDonationRequest[]>)
        : Promise.resolve<LeanDonationRequest[]>([]),
    ]);

  const sortedMerged = mergeAndSortNearbyRequests(
    [...nearbyRequestsRaw, ...acceptedRequestsRaw],
    notifiedRequestsRaw,
    donorCoordinates,
    25,
  );

  return sortedMerged.map(({ req }) => {
    const reqIdStr = req._id.toString();
    const donorResponse = donationByRequestId.get(reqIdStr);
    const reqCoords = normalizeGeoCoordinates(req.location?.coordinates);
    const distanceKm = calculateDistanceKm(donorCoordinates, reqCoords);

    return {
      _id: reqIdStr,
      requestId: req.requestId,
      hospitalId: req.hospitalId.toString(),
      hospitalName: req.hospitalName,
      address: req.address,
      location: {
        type: 'Point',
        coordinates: reqCoords,
      },
      bloodGroup: req.bloodGroup,
      quantity: req.quantity,
      urgency: req.urgency,
      radiusKm: req.radiusKm,
      matchedDonorsCount: req.matchedDonorsCount ?? 0,
      distance: `${distanceKm.toFixed(1)} km`,
      status: (donorResponse === 'accepted'
        ? 'accepted'
        : req.status) as RequestStatus,
      notes: req.notes || '',
      timePosted: req.createdAt
        ? new Intl.DateTimeFormat('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
            day: '2-digit',
            month: 'short',
          }).format(new Date(req.createdAt))
        : 'Recent',
      createdAt: req.createdAt
        ? new Date(req.createdAt).toISOString()
        : new Date().toISOString(),
      updatedAt: req.updatedAt
        ? new Date(req.updatedAt).toISOString()
        : new Date().toISOString(),
    } as DonationRequestEntity;
  });
}
