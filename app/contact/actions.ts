'use server';

import mongoose from 'mongoose';
import { headers } from 'next/headers';
import { after } from 'next/server';
import { saveContactMessage } from '@/app/contact/data';
import { contactSchema } from '@/app/contact/schema';
import { auth } from '@/lib/auth/config';
import { connectToDatabase } from '@/lib/db/connect';
import { Contact } from '@/lib/models/contact.model';
import { User } from '@/lib/models/user.model';
import { transporter } from '@/lib/mail';
import { escapeHtml } from '@/lib/utils';

const GUEST_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const GUEST_RATE_LIMIT_MAX_SUBMISSIONS = 5;

export interface ContactActionState {
  error?: string;
  success?: boolean;
  fieldErrors?: Record<string, string[]>;
}

function resolveAuthenticatedSenderName(
  sessionName?: string | null,
  fallbackName?: unknown,
  email?: string,
): string {
  const trimmedSession = sessionName?.trim() ?? '';
  if (trimmedSession.length >= 2) {
    return trimmedSession;
  }

  const trimmedFallback =
    typeof fallbackName === 'string' ? fallbackName.trim() : '';
  if (trimmedFallback.length >= 2) {
    return trimmedFallback;
  }

  const emailPrefix = email?.split('@')[0]?.trim() ?? '';
  if (emailPrefix.length >= 2) {
    return emailPrefix;
  }

  return 'Pulse Member';
}

export async function submitContactMessage(
  _prevState: ContactActionState | null,
  formData: FormData,
): Promise<ContactActionState> {
  const rawData = Object.fromEntries(formData.entries());

  // 1. Secure Session Retrieval via Better Auth
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  const user = session?.user;

  let resolvedRole = 'guest';
  let candidatePayload: Record<string, unknown> = { ...rawData };

  try {
    await connectToDatabase();

    if (user) {
      if (!mongoose.Types.ObjectId.isValid(user.id)) {
        return {
          error: 'Unable to verify your session. Please sign in again.',
        };
      }

      const dbUser = await User.findById(user.id)
        .select('isActive role name email')
        .lean();

      if (!dbUser || dbUser.isActive === false) {
        return {
          error:
            'Your account is currently suspended or inactive. Please email support@pulsenetwork.lk directly for assistance.',
        };
      }

      resolvedRole = dbUser.role || 'donor';
      const trustedEmail = dbUser.email || user.email;
      const trustedName = resolveAuthenticatedSenderName(
        dbUser.name || user.name,
        rawData.name,
        trustedEmail,
      );

      candidatePayload = {
        ...rawData,
        userId: user.id,
        senderRole: resolvedRole,
        name: trustedName,
        email: trustedEmail,
      };
    } else {
      candidatePayload = {
        ...rawData,
        senderRole: 'guest',
      };
    }

    // 2. Payload Validation
    const validation = contactSchema.safeParse(candidatePayload);

    if (!validation.success) {
      const fieldErrors: Record<string, string[]> = {};
      validation.error.issues.forEach((issue) => {
        const field = String(issue.path[0]);
        if (!fieldErrors[field]) fieldErrors[field] = [];
        fieldErrors[field].push(issue.message);
      });
      return {
        fieldErrors,
        error: 'Please check the highlighted fields and try again.',
      };
    }

    const normalizedEmail = validation.data.email.trim().toLowerCase();

    // 3. Rate-limit guest submissions (max 5 in 15 minutes per email)
    if (!user) {
      const windowStart = new Date(Date.now() - GUEST_RATE_LIMIT_WINDOW_MS);
      const recentCount = await Contact.countDocuments({
        userId: null,
        email: normalizedEmail,
        createdAt: { $gte: windowStart },
      });

      if (recentCount >= GUEST_RATE_LIMIT_MAX_SUBMISSIONS) {
        return {
          error:
            'You have reached the submission limit for this email address. Please wait 15 minutes before sending another message.',
        };
      }
    }

    const roleTargetMap: Record<string, string> = {
      admin: 'developer',
      donor: 'admin',
      hospital: 'admin',
    };

    const contactPayload: Record<string, unknown> = {
      userId: user ? user.id : null,
      name: validation.data.name,
      email: normalizedEmail,
      senderRole: user ? resolvedRole : 'guest',
      department: validation.data.department,
      subject: validation.data.subject,
      message: validation.data.message,
      status: 'pending',
      targetAudience: user
        ? roleTargetMap[resolvedRole.toLowerCase()] || 'developer'
        : validation.data.department === 'technical'
          ? 'developer'
          : 'admin',
    };

    // 4. Database Operation
    await saveContactMessage(contactPayload);

    // 5. Best-effort support desk email notification if SMTP is configured (non-blocking)
    const supportRecipient =
      process.env.SUPPORT_NOTIFICATION_EMAIL || process.env.SMTP_USER;
    if (
      supportRecipient &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASSWORD
    ) {
      const safeName = escapeHtml(validation.data.name);
      const safeEmail = escapeHtml(normalizedEmail);
      const safeDepartment = escapeHtml(validation.data.department);
      const safeRole = escapeHtml(user ? resolvedRole : 'guest');
      const safeSubject = escapeHtml(validation.data.subject);
      const safeMessage = escapeHtml(validation.data.message).replace(
        /\n/g,
        '<br />',
      );
      const mailOptions = {
        from:
          process.env.SMTP_FROM_EMAIL ||
          `"Pulse Network" <${process.env.SMTP_USER}>`,
        to: supportRecipient,
        replyTo: normalizedEmail,
        subject: `[Pulse Contact - ${validation.data.department}] ${validation.data.subject}`,
        text: `New contact ticket from ${validation.data.name} (${normalizedEmail}, role: ${user ? resolvedRole : 'guest'})\nDepartment: ${validation.data.department}\nSubject: ${validation.data.subject}\n\n${validation.data.message}`,
        html: `<p><strong>From:</strong> ${safeName} (${safeEmail})</p><p><strong>Role:</strong> ${safeRole} | <strong>Department:</strong> ${safeDepartment}</p><p><strong>Subject:</strong> ${safeSubject}</p><hr /><p>${safeMessage}</p>`,
      };

      after(async () => {
        try {
          await transporter.sendMail(mailOptions);
        } catch (mailError) {
          console.error(
            '[Action: submitContactMessage] Notification email failed:',
            mailError,
          );
        }
      });
    }

    return { success: true };
  } catch (error: unknown) {
    // Standardized Backend Error Logging
    console.error('[Action: submitContactMessage] Exception:', error);

    return {
      error:
        'An unexpected error occurred while sending your message. Please try again later.',
    };
  }
}
