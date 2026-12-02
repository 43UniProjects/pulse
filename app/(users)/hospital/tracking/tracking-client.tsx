'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  MapPin,
  Activity,
  Droplet,
  Phone,
  Navigation,
  CheckCircle,
  AlertTriangle,
  Clock,
} from 'lucide-react';
import { RequestUrgency } from '@/types/donor-request.type';
import { DonationStatus } from '@/types/donation.type';

export interface RespondingDonorItem {
  _id: string;
  name: string;
  phone: string;
  bloodGroup: string;
  distanceKm: number | null;
  units: number;
  status: DonationStatus;
}

export interface TrackingRequestItem {
  _id: string;
  requestId?: string;
  bloodGroup: string;
  urgency: RequestUrgency;
  requiredUnits: number;
  fulfilledUnits: number;
  createdAt: string;
  donationResponses: RespondingDonorItem[];
}

function ResponseStatusBadge({
  status,
  distanceKm,
}: {
  status: DonationStatus;
  distanceKm: number | null;
}) {
  if (status === 'completed') {
    return (
      <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1 rounded-sm text-xs font-semibold">
        <CheckCircle className="w-3.5 h-3.5" />
        Completed
      </div>
    );
  }

  if (status === 'quarantined') {
    return (
      <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 px-3 py-1 rounded-sm text-xs font-semibold">
        <AlertTriangle className="w-3.5 h-3.5" />
        Quarantined
      </div>
    );
  }

  if (status === 'accepted' || status === 'in_transit') {
    return (
      <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400 bg-blue-500/10 border border-blue-500/20 px-3 py-1 rounded-sm text-xs font-semibold font-tabular">
        <Navigation className="w-3.5 h-3.5" />
        Accepted
        {distanceKm !== null ? ` · ${distanceKm.toFixed(1)} km` : ''}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 text-muted-foreground bg-secondary border border-border px-3 py-1 rounded-sm text-xs font-medium capitalize">
      <Clock className="w-3.5 h-3.5" />
      {status.replace('_', ' ')}
    </div>
  );
}

export default function HospitalTrackingClient({
  initialRequests,
}: {
  initialRequests: TrackingRequestItem[];
}) {
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(
    initialRequests[0]?._id ?? null,
  );
  const selectedRequest =
    initialRequests.find((req) => req._id === selectedRequestId) ??
    initialRequests[0] ??
    null;

  return (
    <div className="max-w-7xl mx-auto p-6 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Emergency Tracking
          </h1>
          <p className="text-muted-foreground mt-1">
            Monitor active blood requests and incoming donors in real-time.
          </p>
        </div>
        <div className="flex items-center gap-2 bg-primary/10 text-primary px-4 py-2 rounded-md font-medium border border-primary/20 font-tabular">
          <Activity className="w-5 h-5 animate-pulse" />
          <span>{initialRequests.length} Active Requests</span>
        </div>
      </div>

      {initialRequests.length === 0 || !selectedRequest ? (
        <div className="bg-card border border-border rounded-xl p-12 text-center text-muted-foreground">
          <p className="text-base mb-4">
            No active requests currently being tracked.
          </p>
          <Link
            href="/hospital/post-request"
            className="inline-block bg-primary text-primary-foreground font-medium text-sm px-4 py-2 rounded-md hover:bg-primary/90 transition-colors"
          >
            Post a Blood Request
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left Column: Active Requests List */}
          <div className="lg:col-span-1 space-y-4">
            <h2 className="text-lg font-semibold text-foreground">
              Active Requests
            </h2>
            <div className="space-y-3">
              {initialRequests.map((donationRequest) => (
                <button
                  key={donationRequest._id}
                  onClick={() => setSelectedRequestId(donationRequest._id)}
                  className={`w-full text-left p-4 rounded-lg border transition-all cursor-pointer ${
                    selectedRequest._id === donationRequest._id
                      ? 'border-primary bg-primary/5 shadow-sm'
                      : 'border-border bg-card hover:border-primary/50'
                  }`}
                >
                  <div className="flex justify-between items-start mb-2">
                    <div className="flex items-center gap-2 text-foreground">
                      <Droplet className="w-5 h-5 text-primary" />
                      <span className="font-bold text-lg">
                        {donationRequest.bloodGroup}
                      </span>
                    </div>
                    <span
                      className={`text-xs font-bold px-2 py-1 rounded-sm uppercase ${
                        donationRequest.urgency === 'critical'
                          ? 'bg-destructive/10 text-destructive'
                          : 'bg-orange-500/10 text-orange-600 dark:text-orange-400'
                      }`}
                    >
                      {donationRequest.urgency}
                    </span>
                  </div>
                  <div className="text-sm text-muted-foreground flex justify-between font-tabular">
                    <span>
                      Units: {donationRequest.fulfilledUnits} /{' '}
                      {donationRequest.requiredUnits}
                    </span>
                    <span>
                      {donationRequest.donationResponses.length} Responding
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Right Column: Tracking Details */}
          <div className="lg:col-span-2">
            <div className="bg-card text-card-foreground border border-border rounded-lg overflow-hidden shadow-sm">
              {/* Tracking Header */}
              <div className="p-6 border-b border-border flex justify-between items-center bg-secondary/30">
                <div>
                  <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
                    Tracking{' '}
                    <span className="text-primary">
                      {selectedRequest.bloodGroup}
                    </span>{' '}
                    Request
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1 font-tabular">
                    Request ID:{' '}
                    {selectedRequest.requestId || selectedRequest._id}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-bold text-foreground font-tabular">
                    {selectedRequest.requiredUnits > 0
                      ? Math.round(
                          (selectedRequest.fulfilledUnits /
                            selectedRequest.requiredUnits) *
                            100,
                        )
                      : 0}
                    %
                  </div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wider">
                    Fulfillment
                  </p>
                </div>
              </div>

              {/* Responding Donors List */}
              <div className="p-6">
                <h4 className="font-semibold text-foreground mb-4 flex items-center gap-2">
                  <MapPin className="w-5 h-5 text-muted-foreground" />
                  Live Donor Status
                </h4>

                {selectedRequest.donationResponses.length === 0 ? (
                  <p className="text-muted-foreground text-center py-8">
                    Waiting for donors to accept this request...
                  </p>
                ) : (
                  <div className="space-y-4">
                    {selectedRequest.donationResponses.map(
                      (donationResponse) => (
                        <div
                          key={donationResponse._id}
                          className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-4 rounded-md border border-border bg-secondary/20 gap-4"
                        >
                          <div>
                            <p className="font-semibold text-foreground">
                              {donationResponse.name}{' '}
                              <span className="text-xs font-bold text-primary font-tabular">
                                ({donationResponse.bloodGroup})
                              </span>
                            </p>
                            <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1 font-tabular">
                              <Phone className="w-3 h-3" />{' '}
                              {donationResponse.phone}
                            </p>
                          </div>

                          <div className="flex items-center gap-4 w-full sm:w-auto justify-between sm:justify-end">
                            <ResponseStatusBadge
                              status={donationResponse.status}
                              distanceKm={donationResponse.distanceKm}
                            />

                            <Link
                              href={`/hospital/tracking/${selectedRequest._id}`}
                              className="px-4 py-2 text-sm font-medium bg-background text-foreground border border-input rounded-md hover:bg-accent hover:text-accent-foreground transition-colors"
                            >
                              Details
                            </Link>
                          </div>
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
