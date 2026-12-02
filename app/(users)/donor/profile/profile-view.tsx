import {
  User,
  MapPin,
  Droplet,
  ShieldCheck,
  Clock,
  Activity,
  Phone,
  Mail,
  Edit3,
} from 'lucide-react';
import { DonorEntity } from '@/types/donor.type';
import { calculateClinicalEligibility } from '@/lib/matching/blood-compatibility';

export default function DonorProfileView({
  donor,
  historyCount,
  completedDonations,
  onEdit,
}: {
  donor: DonorEntity;
  historyCount: number;
  completedDonations: number;
  onEdit: () => void;
}) {
  const isClinicallyEligible = calculateClinicalEligibility(donor);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-border pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Donor Profile
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage your personal information and clinical eligibility.
          </p>
        </div>
        <button
          onClick={onEdit}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium bg-secondary text-secondary-foreground border border-border rounded-md hover:bg-secondary/80 transition-colors"
        >
          <Edit3 className="w-4 h-4" />
          Edit Profile
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Identity Card (Spans 2 columns on large screens) */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-card border border-border rounded-xl p-6 shadow-sm flex flex-col sm:flex-row items-center sm:items-start gap-6">
            {/* Blood Group Avatar */}
            <div className="shrink-0 w-24 h-24 rounded-2xl bg-primary/10 border border-primary/20 flex flex-col items-center justify-center text-primary">
              <Droplet className="w-6 h-6 mb-1 opacity-80" />
              <span className="text-2xl font-bold">{donor.bloodGroup}</span>
            </div>

            {/* Core Info */}
            <div className="flex-1 text-center sm:text-left space-y-1">
              <h2 className="text-2xl font-semibold text-foreground">
                {donor.fullName}
              </h2>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 text-sm text-muted-foreground mt-2">
                <span className="flex items-center justify-center sm:justify-start gap-1.5">
                  <User className="w-4 h-4" /> ID: PLS-
                  {typeof donor._id === 'string'
                    ? donor._id.substring(donor._id.length - 4)
                    : '0000'}
                </span>
                <span className="hidden sm:inline">•</span>
                <span className="flex items-center justify-center sm:justify-start gap-1.5">
                  <MapPin className="w-4 h-4" />{' '}
                  {donor.address || 'Address not set'}
                </span>
              </div>
            </div>
          </div>

          {/* Contact & Demographics */}
          <div className="bg-card border border-border rounded-xl p-6 shadow-sm">
            <h3 className="text-sm font-semibold uppercase tracking-widest text-muted-foreground mb-4">
              Contact & Registration
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-1">
                  Email Address
                </p>
                <p className="text-sm font-medium text-foreground flex items-center gap-2">
                  <Mail className="w-4 h-4 text-muted-foreground" />
                  {donor.email}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-1">
                  Phone (SMS Alerts)
                </p>
                <p className="text-sm font-medium text-foreground flex items-center gap-2">
                  <Phone className="w-4 h-4 text-muted-foreground" />
                  {donor.phone}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-1">
                  Date of Birth
                </p>
                <p className="text-sm font-medium text-foreground">
                  {donor.dateOfBirth
                    ? new Date(donor.dateOfBirth).toLocaleDateString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })
                    : 'Not specified'}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-1">
                  Account Status
                </p>
                {donor.isEligible ? (
                  <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    Verified
                  </p>
                ) : (
                  <p className="text-sm font-medium text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                    <Clock className="w-4 h-4" />
                    Pending Verification
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Sidebar: Clinical Eligibility & Stats */}
        <div className="space-y-6">
          {/* Eligibility Card */}
          <div className="bg-card border border-border rounded-xl p-6 shadow-sm relative overflow-hidden">
            <div
              className={`absolute top-0 left-0 right-0 h-1.5 ${
                isClinicallyEligible ? 'bg-primary' : 'bg-yellow-500'
              }`}
            />

            <h3 className="text-sm font-semibold uppercase tracking-widest text-muted-foreground mb-4 mt-1">
              Clinical Status
            </h3>

            <div className="flex items-center gap-3 mb-4">
              <div
                className={`p-2.5 rounded-full ${
                  isClinicallyEligible
                    ? 'bg-primary/10 text-primary'
                    : 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400'
                }`}
              >
                <Activity className="w-5 h-5" />
              </div>
              <div>
                <p className="text-lg font-semibold text-foreground">
                  {isClinicallyEligible
                    ? 'Eligible to Donate'
                    : !donor.isEligible
                      ? 'Pending Verification'
                      : 'In Recovery Period'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {isClinicallyEligible
                    ? '4-month waiting period cleared'
                    : !donor.isEligible
                      ? 'Hospital health verification required'
                      : '120-day post-donation rest active'}
                </p>
              </div>
            </div>

            <div className="bg-secondary/50 rounded-lg p-3 border border-border">
              <p className="text-xs text-muted-foreground flex items-start gap-2">
                <Clock className="w-4 h-4 shrink-0 text-primary" />
                <span>
                  You will automatically be excluded from emergency pings for
                  120 days following a completed donation.
                </span>
              </p>
            </div>
          </div>

          {/* Stats Card */}
          <div className="bg-card border border-border rounded-xl p-6 shadow-sm">
            <h3 className="text-sm font-semibold uppercase tracking-widest text-muted-foreground mb-4">
              Impact Overview
            </h3>

            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 rounded-lg border border-border bg-background">
                <span className="text-sm font-medium text-muted-foreground">
                  Total Donations
                </span>
                <span className="text-xl font-bold text-foreground font-tabular">
                  {completedDonations}
                </span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg border border-border bg-background">
                <span className="text-sm font-medium text-muted-foreground">
                  Emergencies Responded
                </span>
                <span className="text-xl font-bold text-foreground font-tabular">
                  {historyCount}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
