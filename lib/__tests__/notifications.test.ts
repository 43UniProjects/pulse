import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { escapeHtml } from '@/lib/utils';

vi.mock('web-push', () => ({
  sendNotification: vi.fn(),
  setVapidDetails: vi.fn(),
}));

vi.mock('@/lib/models/push-subscription.model', () => ({
  PushSubscription: {
    find: vi.fn(),
    deleteMany: vi.fn(),
  },
}));

vi.mock('@/lib/mail', () => ({
  transporter: {
    sendMail: vi.fn(),
  },
}));

import { sendNotification, setVapidDetails } from 'web-push';
import { PushSubscription } from '@/lib/models/push-subscription.model';
import { transporter } from '@/lib/mail';
import {
  buildEmergencyPushPayload,
  dispatchPushAlerts,
  isAllowedPushEndpoint,
  resetVapidConfigCacheForTests,
} from '@/lib/notifications/push-alert';
import { dispatchEmergencyEmailAlerts } from '@/lib/notifications/email-alert';

describe('notification helpers and dispatchers', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    resetVapidConfigCacheForTests();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    resetVapidConfigCacheForTests();
    process.env = { ...originalEnv };
  });

  it('escapes HTML injection payloads safely via escapeHtml', () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;',
    );
    expect(escapeHtml("O'Reilly & Co")).toBe('O&#39;Reilly &amp; Co');
    expect(escapeHtml('Normal clinical text 123')).toBe(
      'Normal clinical text 123',
    );
  });

  it('builds standardized Web Push payloads for critical, high, and normal urgency', () => {
    const critical = buildEmergencyPushPayload({
      requestObjectId: 'req123',
      requestId: 'REQ-A1B2',
      bloodGroup: 'O-',
      urgency: 'critical',
      hospitalName: 'National Hospital',
      quantity: 1,
    });
    expect(critical.title).toBe('CRITICAL: O- Blood Needed');
    expect(critical.body).toContain('1 unit of O- blood (REQ-A1B2)');
    expect(critical.url).toBe('/donor/requests/req123');
    expect(critical.tag).toBe('pulse-request-req123');

    const high = buildEmergencyPushPayload({
      requestObjectId: 'req456',
      requestId: 'REQ-C3D4',
      bloodGroup: 'A+',
      urgency: 'high',
      hospitalName: 'City Clinic',
      quantity: 3,
    });
    expect(high.title).toBe('URGENT: A+ Blood Needed');
    expect(high.body).toContain('3 units of A+ blood (REQ-C3D4)');

    const normal = buildEmergencyPushPayload({
      requestObjectId: 'req789',
      requestId: 'REQ-E5F6',
      bloodGroup: 'AB+',
      urgency: 'normal',
      hospitalName: 'General Ward',
    });
    expect(normal.title).toBe('BLOOD REQUEST: AB+ Blood Needed');
    expect(normal.body).toBe(
      'General Ward needs AB+ blood (REQ-E5F6). Tap to view and respond.',
    );
  });

  it('skips dispatchPushAlerts cleanly when VAPID env vars are missing', async () => {
    delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;

    const payload = buildEmergencyPushPayload({
      requestObjectId: 'req1',
      requestId: 'REQ-1',
      bloodGroup: 'O+',
      urgency: 'critical',
      hospitalName: 'Central Hospital',
      quantity: 1,
    });

    const result = await dispatchPushAlerts({
      donorIds: ['donor1'],
      payload,
    });

    expect(result).toEqual({
      attempted: 0,
      sent: 0,
      failed: 0,
      removedStale: 0,
      skipped: true,
    });
    expect(vi.mocked(setVapidDetails)).not.toHaveBeenCalled();
    expect(vi.mocked(PushSubscription.find)).not.toHaveBeenCalled();
  });

  it('validates push endpoints strictly against SSRF allowlist', () => {
    expect(
      isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/token-1'),
    ).toBe(true);
    expect(
      isAllowedPushEndpoint(
        'https://updates.push.services.mozilla.com/wpush/v2/token-2',
      ),
    ).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/Qtoken')).toBe(
      true,
    );
    expect(
      isAllowedPushEndpoint('https://wns2-bl2p.notify.windows.com/?token=123'),
    ).toBe(true);

    // Block non-HTTPS, IP literals, metadata/internal hosts, credentials, ports, and arbitrary domains
    expect(
      isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/token-1'),
    ).toBe(false);
    expect(isAllowedPushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isAllowedPushEndpoint('https://169.254.169.254/latest')).toBe(false);
    expect(isAllowedPushEndpoint('https://[::1]/push')).toBe(false);
    expect(isAllowedPushEndpoint('https://localhost/push')).toBe(false);
    expect(
      isAllowedPushEndpoint('https://user:pass@fcm.googleapis.com/send'),
    ).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com:8443/send')).toBe(
      false,
    );
    expect(isAllowedPushEndpoint('https://evil.example.com/push')).toBe(false);
    expect(
      isAllowedPushEndpoint('https://fcm.googleapis.com.evil.com/send'),
    ).toBe(false);
  });

  it('dispatches push alerts with Promise.allSettled, ignores disallowed endpoints, and prunes only 404/410 subscriptions', async () => {
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'pub-key';
    process.env.VAPID_PRIVATE_KEY = 'priv-key';
    process.env.VAPID_SUBJECT = 'mailto:ops@pulse.lk';

    vi.mocked(PushSubscription.find).mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: 'sub-ok',
          endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
          expirationTime: null,
          keys: { p256dh: 'p1', auth: 'a1' },
        },
        {
          _id: 'sub-404',
          endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/404',
          expirationTime: null,
          keys: { p256dh: 'p2', auth: 'a2' },
        },
        {
          _id: 'sub-410',
          endpoint: 'https://web.push.apple.com/410',
          expirationTime: null,
          keys: { p256dh: 'p3', auth: 'a3' },
        },
        {
          _id: 'sub-500',
          endpoint: 'https://wns2.notify.windows.com/500',
          expirationTime: null,
          keys: { p256dh: 'p4', auth: 'a4' },
        },
        {
          _id: 'sub-ssrf',
          endpoint: 'https://169.254.169.254/latest/meta-data',
          expirationTime: null,
          keys: { p256dh: 'p5', auth: 'a5' },
        },
      ]),
    } as never);

    vi.mocked(PushSubscription.deleteMany).mockResolvedValue({
      deletedCount: 2,
    } as never);

    vi.mocked(sendNotification)
      .mockResolvedValueOnce({ statusCode: 201 } as never)
      .mockRejectedValueOnce({ statusCode: 404 })
      .mockRejectedValueOnce({ statusCode: 410 })
      .mockRejectedValueOnce({ statusCode: 500 });

    const payload = buildEmergencyPushPayload({
      requestObjectId: 'req1',
      requestId: 'REQ-1',
      bloodGroup: 'B+',
      urgency: 'critical',
      hospitalName: 'Central Hospital',
      quantity: 2,
    });

    const result = await dispatchPushAlerts({
      donorIds: ['donor1', 'donor2'],
      payload,
    });

    expect(result).toEqual({
      attempted: 4,
      sent: 1,
      failed: 3,
      removedStale: 2,
    });
    expect(vi.mocked(PushSubscription.deleteMany)).toHaveBeenCalledWith({
      _id: { $in: ['sub-404', 'sub-410'] },
    });
  });

  it('skips dispatchEmergencyEmailAlerts when SMTP credentials are missing', async () => {
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASSWORD;

    const result = await dispatchEmergencyEmailAlerts({
      donorsWithDistance: [
        {
          donor: { fullName: 'Kamal', email: 'kamal@example.lk' },
          distanceKm: 2.3,
        },
      ],
      request: {
        _id: 'req1',
        requestId: 'REQ-1',
        bloodGroup: 'A+',
        quantity: 1,
        urgency: 'high',
      },
      hospital: {
        name: 'General Hospital',
        address: 'Colombo 08',
      },
    });

    expect(result).toEqual({
      attempted: 0,
      sent: 0,
      failed: 0,
      skipped: true,
    });
    expect(vi.mocked(transporter.sendMail)).not.toHaveBeenCalled();
  });

  it('filters blank emails and isolates per-recipient SMTP errors', async () => {
    process.env.SMTP_USER = 'alerts@pulse.lk';
    process.env.SMTP_PASSWORD = 'secret';

    vi.mocked(transporter.sendMail)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('Mailbox unavailable'))
      .mockResolvedValueOnce({} as never);

    const result = await dispatchEmergencyEmailAlerts({
      donorsWithDistance: [
        {
          donor: { fullName: 'Blank', email: '   ' },
          distanceKm: 1.0,
        },
        {
          donor: { fullName: 'Donor One', email: 'one@example.lk' },
          distanceKm: 1.5,
        },
        {
          donor: { fullName: 'Donor Two', email: 'two@example.lk' },
          distanceKm: 3.1,
        },
        {
          donor: { fullName: 'Donor Three', email: 'three@example.lk' },
          distanceKm: 4.8,
        },
      ],
      request: {
        _id: 'req1',
        requestId: 'REQ-1',
        bloodGroup: 'O-',
        quantity: 2,
        urgency: 'critical',
        notes: 'Urgent trauma bay <urgent>',
      },
      hospital: {
        name: 'Teaching Hospital',
        address: 'Colombo',
        hotline: '+94112223344',
      },
    });

    expect(result).toEqual({
      attempted: 3,
      sent: 2,
      failed: 1,
    });
    expect(vi.mocked(transporter.sendMail)).toHaveBeenCalledTimes(3);
  });
});
