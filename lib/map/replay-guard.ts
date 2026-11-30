import posthog from 'posthog-js';

type Replay = Pick<typeof posthog, 'sessionRecordingStarted' | 'stopSessionRecording' | 'startSessionRecording'>;

/**
 * Phone crashes (PostHog `godseye_crash`, Nov 2026) kept coming back with the map's own GPU use at ~60% of its target; in phone
 * emulation, session replay added 100-200 MB of JavaScript memory at street zoom. On touch hardware, replay pauses while the map is
 * open; page views, visitor counts and `godseye_*` events keep being sent. Returns the function that resumes replay.
 */
export function pauseReplayWhileMapOpen(touch: boolean, replay: Replay = posthog): () => void {
  if (!touch) return () => {};
  let wasRecording = false;
  try {
    wasRecording = replay.sessionRecordingStarted();
    if (wasRecording) replay.stopSessionRecording();
  } catch {
    return () => {};
  }
  return () => {
    if (wasRecording) {
      try { replay.startSessionRecording(); } catch { /* replay unavailable */ }
    }
  };
}
