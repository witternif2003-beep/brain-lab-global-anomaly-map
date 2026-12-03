import test from 'node:test';
import assert from 'node:assert/strict';
import { pauseReplayWhileMapOpen } from '../../lib/map/replay-guard';

const fake = (started: boolean) => {
  const calls: string[] = [];
  return { calls, replay: { sessionRecordingStarted: () => started, stopSessionRecording: () => { calls.push('stop'); }, startSessionRecording: () => { calls.push('start'); }, set_config: (c: { disable_session_recording?: boolean }) => { calls.push(`config:${c.disable_session_recording}`); } } };
};

test('touch: pauses a running replay while the map is open and resumes it after', () => {
  const f = fake(true);
  const resume = pauseReplayWhileMapOpen(true, f.replay as never);
  assert.deepEqual(f.calls, ['stop']);
  resume();
  assert.deepEqual(f.calls, ['stop', 'start']);
});

test('desktop sessions are left alone', () => {
  const d = fake(true);
  pauseReplayWhileMapOpen(false, d.replay as never)();
  assert.deepEqual(d.calls, []);
});

test('touch: a replay that has not started yet is blocked from starting late, then re-enabled without forcing it on', () => {
  const n = fake(false);
  const resume = pauseReplayWhileMapOpen(true, n.replay as never);
  assert.deepEqual(n.calls, ['stop']);
  resume();
  assert.deepEqual(n.calls, ['stop', 'config:false']);
});
