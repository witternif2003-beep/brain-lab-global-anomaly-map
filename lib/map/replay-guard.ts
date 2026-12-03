import posthog from 'posthog-js';

type Replay = Pick<typeof posthog, 'sessionRecordingStarted' | 'stopSessionRecording' | 'startSessionRecording' | 'set_config'>;

/**
 * Phone crashes (PostHog `godseye_crash`, Nov 2026) kept coming back with the map's own GPU use at ~60% of its target; in phone
 * emulation, session replay added 100-200 MB of JavaScript memory at street zoom. On touch hardware, replay pauses while the map is
 * open; page views, visitor counts and `godseye_*` events keep being sent. Returns the function that resumes replay.
 * Replay is stopped even when it hasn't started yet: it starts once PostHog's remote config arrives, often after the map
 * mounts, and a heap profile at street zoom (Dec 2026) still showed 75% of retained allocations in the replay recorder.
 * `stopSessionRecording` sets `disable_session_recording`, so a late remote config can't start it.
 */
export function pauseReplayWhileMapOpen(touch: boolean, replay: Replay = posthog): () => void {
  if (!touch) return () => {};
  let wasRecording = false;
  try {
    wasRecording = replay.sessionRecordingStarted();
    replay.stopSessionRecording();
  } catch {
    return () => {};
  }
  return () => {
    try {
      if (wasRecording) replay.startSessionRecording();
      else replay.set_config({ disable_session_recording: false });
    } catch { /* replay unavailable */ }
  };
}
