import { clerkSetup } from '@clerk/testing/playwright';

// Fetches a Clerk testing token so signed-in journeys can bypass bot
// protection. Only needed (and only possible) when Clerk keys are present.
export default async function globalSetup() {
  if (process.env.E2E_CLERK_USER_EMAIL && process.env.CLERK_SECRET_KEY) await clerkSetup();
}
