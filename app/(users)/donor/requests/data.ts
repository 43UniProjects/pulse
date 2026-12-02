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
  calculateClinicalEligibility,
  DEFAULT_COLOMBO_COORDS,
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

export { calculateClinicalEligibility };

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
  | 'notifiedDonors'
  | 'fulfilledBy'
  | 'createdAt'
  | 'updatedAt'
>;

/**
 * Retrieves a specific donation request by MongoDB ObjectId or requestId code.
 */
export async function getDonationRequest(
  id: string,
): Promise<DonationRequestEntity | null> {
  await connectToDatabase();
  const query = mongoose.Types.ObjectId.isValid(id)
    ? { $or: [{ _id: new mongoose.Types.ObjectId(id) }, { requestId: id }] }
    : { requestId: id };

  const req = await DonationRequest.findOne(query).lean();
  if (!req) return null;

  return {
    ...req,
    _id: req._id.toString(),
    hospitalId: req.hospitalId.toString(),
    createdAt: req.createdAt
      ? new Date(req.createdAt).toISOString()
      : new Date().toISOString(),
    updatedAt: req.updatedAt
      ? new Date(req.updatedAt).toISOString()
      : new Date().toISOString(),
  } as unknown as DonationRequestEntity;
}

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

    return {
      ...d,
      _id: d._id.toString(),
      donorId: d.donorId.toString(),
      hospitalId: hospital?.name || d.hospitalId.toString(),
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
  donorId?: string,
): Promise<DonationRequestEntity[]> {
  await connectToDatabase();

  let donorCoordinates: [number, number] = DEFAULT_COLOMBO_COORDS;
  let donorRadiusKm = 10;
  let donorBloodGroup: BloodGroup | '' = '';
  let donorCreatedAtTime = 0;
  let canRespondToNewRequests = true;
  let userDonations: { requestId?: unknown; status?: string }[] = [];

  if (donorId) {
    const [donations, donorDoc] = await Promise.all([
      Donation.find({ donorId }).select('requestId status').lean(),
      Donor.findById(donorId).lean(),
    ]);

    userDonations = donations as unknown as {
      requestId?: unknown;
      status?: string;
    }[];

    if (donorDoc) {
      donorCoordinates = normalizeGeoCoordinates(
        donorDoc.location?.coordinates,
      );
      donorRadiusKm =
        typeof donorDoc.radiusPreferenceKm === 'number' &&
        donorDoc.radiusPreferenceKm > 0
          ? donorDoc.radiusPreferenceKm
          : 10;
      donorBloodGroup = (donorDoc.bloodGroup as BloodGroup) || '';
      donorCreatedAtTime = donorDoc.createdAt
        ? new Date(donorDoc.createdAt).getTime()
        : 0;

      const eligibility = evaluateDonorDashboardEligibility({
        bloodGroup: donorBloodGroup,
        isEligible: Boolean(donorDoc.isEligible),
        isAvailable: Boolean(donorDoc.isAvailable),
        lastDonationDate: donorDoc.lastDonationDate,
      });
      canRespondToNewRequests =
        eligibility.eligible && Boolean(donorBloodGroup);
    } else {
      canRespondToNewRequests = false;
    }
  }

  const donationByRequestId = new Map<string, string>();
  const excludedRequestIds = new Set<string>();
  const acceptedRequestIds: mongoose.Types.ObjectId[] = [];

  for (const d of userDonations) {
    if (d.requestId) {
      const reqIdStr = String(d.requestId);
      donationByRequestId.set(reqIdStr, d.status || '');

      if (
        d.status === 'declined' ||
        d.status === 'completed' ||
        d.status === 'quarantined'
      ) {
        excludedRequestIds.add(reqIdStr);
      } else if (
        d.status === 'accepted' &&
        mongoose.Types.ObjectId.isValid(reqIdStr)
      ) {
        acceptedRequestIds.push(new mongoose.Types.ObjectId(reqIdStr));
      }
    }
  }

  if (canRespondToNewRequests && donorBloodGroup) {
    await ensureGeoIndexOnce('DonationRequest', () =>
      DonationRequest.createIndexes(),
    );
  }

  const [nearbyRequestsRaw, notifiedRequestsRaw, acceptedRequestsRaw] =
    await Promise.all([
      canRespondToNewRequests && donorBloodGroup
        ? (DonationRequest.find(
            buildNearbyRequestsNearSphereQuery({
              donorBloodGroup,
              donorCoordinates,
              radiusKm: donorRadiusKm,
            }),
          )
            .limit(25)
            .lean() as Promise<LeanDonationRequest[]>)
        : donorId
          ? Promise.resolve<LeanDonationRequest[]>([])
          : (DonationRequest.find({
              status: { $in: ['pending', 'in_transit'] },
            })
              .sort({ createdAt: -1 })
              .limit(25)
              .lean() as Promise<LeanDonationRequest[]>),
      canRespondToNewRequests && donorId
        ? (DonationRequest.find({
            status: 'pending',
            notifiedDonors: donorId,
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

  const filteredRequests = sortedMerged.filter(({ req }) => {
    const reqIdStr = req._id.toString();
    if (excludedRequestIds.has(reqIdStr)) return false;

    const isAcceptedByDonor = donationByRequestId.get(reqIdStr) === 'accepted';
    if (!isAcceptedByDonor && donorCreatedAtTime > 0 && req.createdAt) {
      const reqCreatedTime = new Date(req.createdAt).getTime();
      if (reqCreatedTime < donorCreatedAtTime) return false;
    }
    return true;
  });

  return filteredRequests.map(({ req }) => {
    const reqIdStr = req._id.toString();
    const donorResponse = donationByRequestId.get(reqIdStr);
    const reqCoords = normalizeGeoCoordinates(req.location?.coordinates);
    const distanceKm = calculateDistanceKm(donorCoordinates, reqCoords);

    return {
      ...req,
      _id: reqIdStr,
      hospitalId: req.hospitalId.toString(),
      location: {
        type: 'Point',
        coordinates: reqCoords,
      },
      distance: `${distanceKm.toFixed(1)} km`,
      fulfilledBy: req.fulfilledBy ? req.fulfilledBy.toString() : undefined,
      notifiedDonors: Array.isArray(req.notifiedDonors)
        ? req.notifiedDonors.map((id) => id.toString())
        : [],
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
