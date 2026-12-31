import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db/connect', () => ({
  connectToDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/auth/guard', () => ({
  validateRoleAccess: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/mail', () => ({
  sendDonationThankYouEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/models/donation-request.model', () => ({
  DonationRequest: {
    findOne: vi.fn(),
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
    updateOne: vi.fn(),
    countDocuments: vi.fn(),
  },
}));

vi.mock('@/lib/models/donation.model', () => ({
  Donation: {
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    create: vi.fn(),
    exists: vi.fn(),
    updateOne: vi.fn(),
    updateMany: vi.fn(),
    aggregate: vi.fn(),
  },
}));

vi.mock('@/lib/models/donor.model', () => ({
  Donor: {
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn(),
  },
}));

vi.mock('@/lib/models/hospital.model', () => ({
  Hospital: {
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
}));

import { validateRoleAccess } from '@/lib/auth/guard';
import { sendDonationThankYouEmail } from '@/lib/mail';
import { DonationRequest } from '@/lib/models/donation-request.model';
import { Donation } from '@/lib/models/donation.model';
import { Donor } from '@/lib/models/donor.model';
import { Hospital } from '@/lib/models/hospital.model';
import {
  acceptDonationRequest,
  completeBloodDonation,
} from '@/actions/fulfillment.actions';

function makeLeanQuery<T>(value: T) {
  return {
    lean: vi.fn().mockResolvedValue(value),
  };
}

function makeSelectLeanQuery<T>(value: T) {
  return {
    select: vi.fn(() => ({
      lean: vi.fn().mockResolvedValue(value),
    })),
    lean: vi.fn().mockResolvedValue(value),
  };
}

describe('fulfillment server actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('propagates validateRoleAccess redirects outside try/catch', async () => {
    vi.mocked(validateRoleAccess).mockRejectedValueOnce(
      new Error('NEXT_REDIRECT'),
    );

    await expect(acceptDonationRequest('REQ-1')).rejects.toThrow(
      'NEXT_REDIRECT',
    );
  });

  describe('acceptDonationRequest', () => {
    const activeRequest = {
      _id: { toString: () => 'req-obj-1' },
      requestId: 'REQ-1001',
      hospitalId: { toString: () => 'hosp-1' },
      bloodGroup: 'A+',
      quantity: 2,
      committedUnits: 0,
      radiusKm: 10,
      location: { type: 'Point', coordinates: [79.8612, 6.9271] },
      notifiedDonors: [{ toString: () => 'donor-1' }],
      status: 'pending',
    };

    beforeEach(() => {
      vi.mocked(validateRoleAccess).mockResolvedValue({
        user: { id: 'donor-1', role: 'donor', name: 'Donor One' },
      } as never);
      vi.mocked(DonationRequest.findOne).mockReturnValue(
        makeLeanQuery(activeRequest) as never,
      );
      vi.mocked(DonationRequest.updateOne).mockResolvedValue({
        modifiedCount: 1,
      } as never);
      vi.mocked(Hospital.findById).mockReturnValue(
        makeSelectLeanQuery({ verificationStatus: 'verified' }) as never,
      );
      vi.mocked(Donation.exists).mockResolvedValue(null as never);
    });

    it('rejects non-string NoSQL operator payloads cleanly', async () => {
      const res = await acceptDonationRequest({
        $ne: null,
      } as unknown as string);
      expect(res.success).toBe(false);
      expect(res.error).toContain('Invalid emergency blood request');
      expect(vi.mocked(DonationRequest.findOne)).not.toHaveBeenCalled();
    });

    it('blocks donor who already has an active open accepted commitment', async () => {
      vi.mocked(Donation.findOne).mockReturnValueOnce(
        makeSelectLeanQuery({
          _id: 'don-open-1',
          requestId: { toString: () => 'other-req' },
        }) as never,
      );
      vi.mocked(DonationRequest.findById).mockReturnValueOnce(
        makeSelectLeanQuery({ status: 'pending' }) as never,
      );

      const res = await acceptDonationRequest('REQ-1001');
      expect(res.success).toBe(false);
      expect(res.error).toContain('active accepted donation commitment');
    });

    it('blocks clinically ineligible donor (isEligible: false)', async () => {
      vi.mocked(Donation.findOne)
        .mockReturnValueOnce(makeSelectLeanQuery(null) as never)
        .mockReturnValueOnce(makeLeanQuery(null) as never);
      vi.mocked(Donor.findById).mockReturnValue(
        makeLeanQuery({
          _id: 'donor-1',
          isEligible: false,
          isAvailable: true,
          bloodGroup: 'O-',
          lastDonationDate: null,
        }) as never,
      );

      const res = await acceptDonationRequest('REQ-1001');
      expect(res.success).toBe(false);
      expect(res.error).toContain('unverified');
    });

    it('blocks donor inside mandatory 120-day cooldown', async () => {
      vi.mocked(Donation.findOne)
        .mockReturnValueOnce(makeSelectLeanQuery(null) as never)
        .mockReturnValueOnce(makeLeanQuery(null) as never);
      const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
      vi.mocked(Donor.findById).mockReturnValue(
        makeLeanQuery({
          _id: 'donor-1',
          isEligible: true,
          isAvailable: true,
          bloodGroup: 'O-',
          lastDonationDate: tenDaysAgo,
        }) as never,
      );

      const res = await acceptDonationRequest('REQ-1001');
      expect(res.success).toBe(false);
      expect(res.error).toContain('120-day recovery period');
    });

    it('blocks donor with incompatible blood group', async () => {
      vi.mocked(Donation.findOne)
        .mockReturnValueOnce(makeSelectLeanQuery(null) as never)
        .mockReturnValueOnce(makeLeanQuery(null) as never);
      vi.mocked(Donor.findById).mockReturnValue(
        makeLeanQuery({
          _id: 'donor-1',
          isEligible: true,
          isAvailable: true,
          bloodGroup: 'B+',
          lastDonationDate: null,
        }) as never,
      );

      const res = await acceptDonationRequest('REQ-1001');
      expect(res.success).toBe(false);
      expect(res.error).toContain('clinically incompatible');
    });

    it('returns capacity error when request is already fully committed', async () => {
      vi.mocked(Donation.findOne)
        .mockReturnValueOnce(makeSelectLeanQuery(null) as never)
        .mockReturnValueOnce(makeLeanQuery(null) as never);
      vi.mocked(Donor.findById).mockReturnValue(
        makeLeanQuery({
          _id: 'donor-1',
          isEligible: true,
          isAvailable: true,
          bloodGroup: 'O-',
          lastDonationDate: null,
        }) as never,
      );
      vi.mocked(DonationRequest.findOneAndUpdate).mockReturnValue(
        makeLeanQuery(null) as never,
      );

      const res = await acceptDonationRequest('REQ-1001');
      expect(res.success).toBe(false);
      expect(res.error).toContain('already been fully committed');
      expect(vi.mocked(Donation.create)).not.toHaveBeenCalled();
    });

    it('persists donor actual bloodGroup (O- for A+ request) on Donation.create', async () => {
      vi.mocked(Donation.findOne)
        .mockReturnValueOnce(makeSelectLeanQuery(null) as never)
        .mockReturnValueOnce(makeLeanQuery(null) as never);
      vi.mocked(Donor.findById).mockReturnValue(
        makeLeanQuery({
          _id: 'donor-1',
          isEligible: true,
          isAvailable: true,
          bloodGroup: 'O-',
          lastDonationDate: null,
        }) as never,
      );
      vi.mocked(DonationRequest.findOneAndUpdate).mockReturnValue(
        makeLeanQuery({ ...activeRequest, committedUnits: 1 }) as never,
      );
      vi.mocked(Donation.create).mockResolvedValueOnce({
        donationId: 'DON-TEST1',
      } as never);

      const res = await acceptDonationRequest('REQ-1001');
      expect(res.success).toBe(true);
      expect(res.data?.donationId).toBe('DON-TEST1');
      expect(vi.mocked(Donation.create)).toHaveBeenCalledWith(
        expect.objectContaining({
          bloodGroup: 'O-',
          status: 'accepted',
        }),
      );
    });

    it('rolls back committedUnits and reopens accepted request to pending when Donation.create fails', async () => {
      vi.mocked(Donation.findOne)
        .mockReturnValueOnce(makeSelectLeanQuery(null) as never)
        .mockReturnValueOnce(makeLeanQuery(null) as never);
      vi.mocked(Donor.findById).mockReturnValue(
        makeLeanQuery({
          _id: 'donor-1',
          isEligible: true,
          isAvailable: true,
          bloodGroup: 'O-',
          lastDonationDate: null,
        }) as never,
      );
      vi.mocked(DonationRequest.findOneAndUpdate).mockReturnValue(
        makeLeanQuery({ ...activeRequest, committedUnits: 1 }) as never,
      );
      vi.mocked(Donation.create).mockRejectedValueOnce(
        new Error('DB write fail'),
      );

      const res = await acceptDonationRequest('REQ-1001');
      expect(res.success).toBe(false);
      expect(res.error).toBe(
        'An unexpected error occurred while accepting the request.',
      );
      expect(vi.mocked(DonationRequest.updateOne)).toHaveBeenNthCalledWith(
        1,
        {
          _id: activeRequest._id,
          status: { $nin: ['completed', 'declined'] },
          committedUnits: { $gt: 0 },
        },
        { $inc: { committedUnits: -1 } },
      );
      expect(vi.mocked(DonationRequest.updateOne)).toHaveBeenNthCalledWith(
        2,
        {
          _id: activeRequest._id,
          status: 'accepted',
          $expr: { $lt: [{ $ifNull: ['$committedUnits', 0] }, '$quantity'] },
        },
        { $set: { status: 'pending' } },
      );
    });
  });

  describe('completeBloodDonation', () => {
    const basePayload = {
      units: 1,
      batchNumber: 'BAG-2026-01',
      screeningResults: {
        hiv: 'negative' as const,
        hepatitisB: 'negative' as const,
        hepatitisC: 'negative' as const,
        syphilis: 'pending' as const,
        hemoglobinLevel: '14.0 g/dL',
      },
      clinicalNotes: 'Smooth draw',
    };

    beforeEach(() => {
      vi.mocked(validateRoleAccess).mockResolvedValue({
        user: { id: 'hosp-1', role: 'hospital', name: 'City Hospital' },
      } as never);
      vi.mocked(Hospital.findById).mockReturnValue(
        makeSelectLeanQuery({
          verificationStatus: 'verified',
          name: 'City Hospital',
        }) as never,
      );
    });

    it('rejects non-string NoSQL operator donationId payloads', async () => {
      const res = await completeBloodDonation(
        { $ne: null } as unknown as string,
        basePayload,
      );
      expect(res.success).toBe(false);
      expect(res.error).toContain('Invalid donation intake identifier');
      expect(vi.mocked(Donation.findOneAndUpdate)).not.toHaveBeenCalled();
    });

    it('completes non-reactive donation atomically, expires sibling accepted commitments, and syncs activeRequestsCount once', async () => {
      const completedDonation = {
        _id: 'don-obj-1',
        donationId: 'DON-1234',
        donorId: 'donor-1',
        hospitalId: { toString: () => 'hosp-1' },
        requestId: { toString: () => 'req-obj-1' },
        bloodGroup: 'O+',
        status: 'completed',
        units: 1,
      };
      vi.mocked(Donation.findOneAndUpdate).mockReturnValue(
        makeLeanQuery(completedDonation) as never,
      );
      vi.mocked(DonationRequest.findById).mockReturnValue(
        makeLeanQuery({
          _id: 'req-obj-1',
          quantity: 1,
          status: 'accepted',
        }) as never,
      );
      vi.mocked(Donation.aggregate).mockResolvedValue([{ totalUnits: 1 }]);
      vi.mocked(DonationRequest.findOneAndUpdate).mockResolvedValue({
        _id: 'req-obj-1',
        status: 'completed',
      } as never);
      vi.mocked(Donation.updateMany).mockResolvedValue({
        modifiedCount: 1,
      } as never);
      vi.mocked(DonationRequest.countDocuments).mockResolvedValue(2 as never);
      vi.mocked(Hospital.findByIdAndUpdate).mockResolvedValue({
        _id: 'hosp-1',
      } as never);
      vi.mocked(Donor.findByIdAndUpdate).mockResolvedValue({} as never);
      vi.mocked(Donor.findById).mockReturnValue(
        makeLeanQuery({
          email: 'donor@example.lk',
          fullName: 'Nimal',
        }) as never,
      );

      const res = await completeBloodDonation('DON-1234', basePayload);

      expect(res.success).toBe(true);
      expect(res.data?.quarantined).toBe(false);
      expect(vi.mocked(Donation.findOneAndUpdate)).toHaveBeenCalledWith(
        expect.objectContaining({
          donationId: 'DON-1234',
          hospitalId: 'hosp-1',
          status: { $in: ['accepted', 'in_transit'] },
        }),
        expect.objectContaining({
          $set: expect.objectContaining({ status: 'completed' }),
        }),
        { returnDocument: 'after' },
      );

      const donorUpdateArg = vi.mocked(Donor.findByIdAndUpdate).mock
        .calls[0]?.[1] as Record<string, unknown>;
      expect(donorUpdateArg).not.toHaveProperty('isEligible');
      expect(donorUpdateArg).toHaveProperty('lastDonationDate');

      expect(vi.mocked(Donation.updateMany)).toHaveBeenCalledWith(
        { requestId: 'req-obj-1', status: 'accepted' },
        { $set: { status: 'expired' } },
      );
      expect(vi.mocked(Hospital.findByIdAndUpdate)).toHaveBeenCalledWith(
        'hosp-1',
        { $set: { activeRequestsCount: 2 } },
      );
      expect(vi.mocked(sendDonationThankYouEmail)).toHaveBeenCalledTimes(1);

      // Verify no duplicate sibling expiry or count sync if request already transitioned concurrently
      vi.clearAllMocks();
      vi.mocked(validateRoleAccess).mockResolvedValue({
        user: { id: 'hosp-1', role: 'hospital', name: 'City Hospital' },
      } as never);
      vi.mocked(Hospital.findById).mockReturnValue(
        makeSelectLeanQuery({
          verificationStatus: 'verified',
          name: 'City Hospital',
        }) as never,
      );
      vi.mocked(Donation.findOneAndUpdate).mockReturnValue(
        makeLeanQuery(completedDonation) as never,
      );
      vi.mocked(DonationRequest.findById).mockReturnValue(
        makeLeanQuery({
          _id: 'req-obj-1',
          quantity: 1,
          status: 'completed',
        }) as never,
      );
      vi.mocked(Donation.aggregate).mockResolvedValue([{ totalUnits: 2 }]);
      vi.mocked(DonationRequest.findOneAndUpdate).mockResolvedValue(
        null as never,
      );
      vi.mocked(Donor.findById).mockReturnValue(makeLeanQuery(null) as never);

      await completeBloodDonation('DON-1234', basePayload);
      expect(vi.mocked(Donation.updateMany)).not.toHaveBeenCalled();
      expect(vi.mocked(Hospital.findByIdAndUpdate)).not.toHaveBeenCalled();
    });

    it('quarantines reactive screening atomically, releases committedUnits, reopens accepted request to pending, and skips thank-you email', async () => {
      const quarantinedDonation = {
        _id: 'don-obj-2',
        donationId: 'DON-5678',
        donorId: 'donor-2',
        hospitalId: { toString: () => 'hosp-1' },
        requestId: { toString: () => 'req-obj-2' },
        bloodGroup: 'A+',
        status: 'quarantined',
        units: 1,
      };
      vi.mocked(Donation.findOneAndUpdate).mockReturnValue(
        makeLeanQuery(quarantinedDonation) as never,
      );
      vi.mocked(Donor.findByIdAndUpdate).mockResolvedValue({} as never);
      vi.mocked(DonationRequest.updateOne).mockResolvedValue({
        modifiedCount: 1,
      } as never);

      const res = await completeBloodDonation('DON-5678', {
        ...basePayload,
        screeningResults: {
          ...basePayload.screeningResults,
          hepatitisB: 'positive',
        },
      });

      expect(res.success).toBe(true);
      expect(res.data?.quarantined).toBe(true);
      expect(vi.mocked(Donation.findOneAndUpdate)).toHaveBeenCalledWith(
        expect.objectContaining({
          donationId: 'DON-5678',
          hospitalId: 'hosp-1',
          status: { $in: ['accepted', 'in_transit'] },
        }),
        expect.objectContaining({
          $set: expect.objectContaining({ status: 'quarantined' }),
        }),
        { returnDocument: 'after' },
      );

      const donorUpdateArg = vi.mocked(Donor.findByIdAndUpdate).mock
        .calls[0]?.[1] as Record<string, unknown>;
      expect(donorUpdateArg).not.toHaveProperty('isEligible');
      expect(donorUpdateArg).toHaveProperty('lastDonationDate');

      expect(vi.mocked(DonationRequest.updateOne)).toHaveBeenNthCalledWith(
        1,
        {
          _id: quarantinedDonation.requestId,
          status: { $nin: ['completed', 'declined'] },
          committedUnits: { $gt: 0 },
        },
        { $inc: { committedUnits: -1 } },
      );
      expect(vi.mocked(DonationRequest.updateOne)).toHaveBeenNthCalledWith(
        2,
        {
          _id: quarantinedDonation.requestId,
          status: 'accepted',
          $expr: { $lt: [{ $ifNull: ['$committedUnits', 0] }, '$quantity'] },
        },
        { $set: { status: 'pending' } },
      );
      expect(vi.mocked(sendDonationThankYouEmail)).not.toHaveBeenCalled();
      expect(vi.mocked(Hospital.findByIdAndUpdate)).not.toHaveBeenCalled();
    });
  });
});
