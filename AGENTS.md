# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

# Commands

- Run development server: `bun run dev`.

- Run type checking: `bun run typecheck`.

- Run formatting and linting: `bun run lint` / `bun run lint:fix`.

- Run unit tests: `bun run test`.

- Run E2E tests: `bun run test:e2e`.

# Testing

- Frameworks: Use Vitest (`lib/__tests__/`) for unit testing and Playwright (`tests/`) for end-to-end (E2E) testing.

- Execution: Ensure code is formatted and tested locally before committing to bypass Husky pre-commit hook failures.

# Project Structure

- `app/`: Next.js 16 App Router (`cacheComponents: true`) pages, layouts, and API routes (including `/api/auth/[...all]` and `/api/health`).

- `types/`: Shared TypeScript interfaces and enums (`*type.ts`). Represents Application State.

- `lib/models/`: Mongoose 9 schemas (`*model.ts`). Represents Database State.

- `actions/`: Next.js Server Actions (`*actions.ts`).

- `lib/`: Core auth (`lib/auth/`), DB (`lib/db/`), matching (`lib/matching/`), geospatial (`lib/geo.ts`), mail (`lib/mail.ts`), and utilities (`lib/utils.ts`).

- `components/`: Reusable UI components. Create components whenever necessary for readability, but do not over-engineer or create single-use component files unnecessarily.

- `scripts/`: Standalone operational scripts (e.g., `scripts/seed-admin.ts`).

# Code Style & Architecture

- **Client vs. Server:** Keep Server-side and Client-side (`'use client'`) code strictly separated.

- **UI & Styling Stack:** Build accessible components using `@base-ui/react`. Use Tailwind CSS v4 for styling. Manage class names dynamically using `cn` (`@/lib/utils`), `clsx`, `tailwind-merge`, and `class-variance-authority`. Use `lucide-react` for icons.

- **Validation:** Use `zod` (v4) for all form and data schema validation.

- **Database & Types Synchronization:** Maintain strict parity between `.type.ts` and `.model.ts` files. Omit populated relational fields from Mongoose document interfaces.

- **Data Architecture:** The `users` collection is the source of truth for authentication (email/base role/suspension/onboarding state), while Better Auth stores hashed scrypt passwords in the `accounts` collection. Passwords are NOT stored in the profile collections (`donors`, `hospitals`, `admins`). Use `better-auth` (`lib/auth/config.ts`, `lib/auth/client.ts`, `lib/auth/guard.ts`) for all authentication and role-guarding logic.

- **Suspension vs. Onboarding:** `User.isActive` strictly controls administrative suspension (`false` blocks access and redirects to `/unauthorized?reason=suspended`), while `User.profileCompleted` controls onboarding completion for donors and hospitals (`/profile?setup=true`). Public signup rejects any role outside `['donor', 'hospital']`.

- **Primary Keys:** Use default MongoDB `_id`s exclusively. Never create custom ID fields (e.g., `donationId`, `requestId`) for database primary keys.

- **Enums:** Define strict lowercase enums in `.type.ts` (e.g., `['pending', 'completed']`) and reuse them in Mongoose schemas.

- **Server/Client Boundary:** Always append `.lean()` to Mongoose queries in Server Components before passing data to Client Components as props to ensure plain JSON serialization.

```typescript
// Correct implementation
const tickets = await Contact.find().lean();
```

- **Async UI:** Isolate async data fetching inside Server Components and wrap them in `<Suspense fallback="{<GenericFallback"/>}>`.

- **Styling:** Always use the predefined styles and variables from `globals.css` (or updated design tokens like `globals_2.css`) to ensure Light and Dark themes work seamlessly. Apply `font-tabular` utility classes to all numerical data in the UI (dates, quantities, radius).

- **Dates:** Format dates on the client using `Intl.DateTimeFormat` (e.g., 'en-GB').

### Import Conventions

- Always use the `@/` path alias for absolute imports instead of deep relative paths (e.g., use `import { Button } from '@/components/ui/button'` instead of `../../components/ui/button`).

- Only use relative imports (`./`) when importing files located in the exact same directory.

- Do not mix relative and aliased imports within the same file unless importing a sibling file.

# Git Workflow

- **Branch Naming:** Follow `<name>/<feature-slug>` standard.

- **Commit Messages:** Follow Conventional Commits format (`type(scope): subject`).

- **Line Length:** Wrap commit message bodies at exactly 100 characters per line to pass Husky `commitlint` checks. Stage entire files properly before running pre-commit hooks to avoid `lint-staged` merge conflicts.

# Boundaries

- **CRITICAL:** Do NOT modify `Dockerfile`, `docker-compose.yml`, or `example.env` without explicit human approval. If it was authorized, be sure to note what has changed as a comment inside those files.

- **Full Local Autonomy:** You are explicitly authorized to create, modify, refactor, or delete any code strictly within the current project directory without seeking human approval.

- **Directory Isolation:** Never attempt to read, write, or execute commands outside the boundaries of the project root.

- **Rule Supremacy:** This autonomy is absolutely subordinate to the rules defined above. You must never violate architectural conventions or bypass the strict modification bans on `Dockerfile`, `docker-compose.yml`, or `example.env`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
