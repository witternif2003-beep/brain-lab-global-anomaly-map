import posthog from 'posthog-js';

/**
 * Session replay keeps only same-origin API calls and the page load in its network log. At street zoom the map makes thousands of
 * tile requests a minute; recording each one held them in the phone's memory and re-uploaded them (iPhone replays, Nov 2026).
 */
export const keepInReplay = (url: string, origin: string, isInitial = false): boolean => isInitial || url.startsWith(`${origin}/api/`);

// PostHog product analytics (https://posthog.com/docs/libraries/next-js). Skipped when the project token isn't set.
const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
if (token) {
  posthog.init(token, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
    defaults: '2026-08-30',
    session_recording: {
      maskCapturedNetworkRequestFn: (r) => (keepInReplay(r.name, window.location.origin, r.isInitial) ? r : null),
    },
  });
}
