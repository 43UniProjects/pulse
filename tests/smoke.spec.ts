import { expect, test } from '@playwright/test';

test.describe('Pulse application smoke suite', () => {
  test('landing page loads cleanly with zero uncaught errors and CTAs', async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    const response = await page.goto('/');
    expect(response?.status()).toBe(200);

    await expect(page.getByText('Pulse').first()).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Register as Donor/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Register as Hospital/i }).first(),
    ).toBeVisible();

    expect(pageErrors).toHaveLength(0);
  });

  test('public routes render expected headings', async ({ page }) => {
    const routes: Array<{ path: string; heading: RegExp }> = [
      { path: '/privacy', heading: /Privacy Policy/i },
      { path: '/terms', heading: /Terms of Service/i },
      { path: '/support', heading: /Help Center/i },
      { path: '/contact', heading: /Contact 24\/7/i },
      { path: '/login', heading: /Login/i },
      { path: '/register', heading: /Register/i },
    ];

    for (const route of routes) {
      const response = await page.goto(route.path);
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole('heading', { name: route.heading }).first(),
      ).toBeVisible();
    }
  });

  test('register page syncs hospital tab from query param and validates empty submission', async ({
    page,
  }) => {
    await page.goto('/register?type=hospital');

    await expect(page.getByPlaceholder('nawaloka_admin')).toBeVisible();
    await expect(page.getByPlaceholder('admin@nawaloka.lk')).toBeVisible();

    const submitButton = page.getByRole('button', { name: /Create Account/i });
    await expect(submitButton).toBeEnabled();
    await submitButton.click();

    await expect(
      page.getByText(/Username must be at least 3 characters/i),
    ).toBeVisible();
    await expect(page.getByText(/Invalid email address/i)).toBeVisible();
  });

  test('unauthenticated users are redirected from protected role dashboards to login', async ({
    page,
  }) => {
    for (const protectedPath of [
      '/donor/dashboard',
      '/hospital/dashboard',
      '/admin/dashboard',
    ]) {
      await page
        .goto(protectedPath, { waitUntil: 'domcontentloaded' })
        .catch(() => {});
      await expect(page).toHaveURL(/\/login/);
      await expect(
        page.getByRole('heading', { name: /^Login$/i }),
      ).toBeVisible();
    }
  });

  test('unauthorized suspended query renders suspended-account notice', async ({
    page,
  }) => {
    await page.goto('/unauthorized?reason=suspended');
    await expect(
      page.getByRole('heading', { name: /Account Suspended/i }),
    ).toBeVisible();
    await expect(
      page.getByText(/Your account has been suspended/i),
    ).toBeVisible();
  });

  test('health endpoint returns 200 ok with database connectivity', async ({
    request,
  }) => {
    const response = await request.get('/api/health');
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { status?: string };
    expect(body.status).toBe('ok');
  });

  test('guest contact form accepts technical department submission cleanly', async ({
    page,
  }, testInfo) => {
    await page.goto('/contact');

    const uniqueEmail = `guest-${testInfo.project.name}-${Date.now()}@pulse-test.lk`;

    await page.getByLabel(/Full Name/i).fill('Playwright Guest');
    await page.getByLabel(/Email Address/i).fill(uniqueEmail);
    await page.getByLabel(/Department/i).selectOption('technical');
    await page
      .getByLabel(/Subject/i)
      .fill('E2E Technical Support Verification');
    await page
      .getByLabel(/Message/i)
      .fill(
        'Verifying guest contact ticket submission with department mapping.',
      );

    const submitButton = page.getByRole('button', { name: /Send Message/i });
    await expect(submitButton).toBeEnabled();
    await submitButton.click();

    await expect(page.getByRole('status')).toContainText(
      /Message sent successfully!/i,
      { timeout: 10_000 },
    );
  });
});
