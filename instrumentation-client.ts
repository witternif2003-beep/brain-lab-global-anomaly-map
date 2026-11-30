import posthog from 'posthog-js';

// PostHog product analytics (https://posthog.com/docs/libraries/next-js). Skipped when the project token isn't set.
const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
if (token) {
  posthog.init(token, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
    defaults: '2026-08-30',
  });
}
