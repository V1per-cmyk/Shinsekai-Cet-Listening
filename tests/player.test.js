import test from "node:test";
import assert from "node:assert/strict";
import { ListeningPlayer, formatTime } from "../frontend/player.js";
import { PlaybackCheckpoints } from "../frontend/checkpoints.js";
import { hostSnapshot, hostBusy, speak } from "../frontend/api.js";
import { checkAudioInterruption } from "../frontend/audioGuard.js";

class AudioStub extends EventTarget {
  paused = true;
  currentTime = 0;
  duration = 30;
  src = "";
  getAttribute(name) {
    return this[name];
  }
  load() {}
  async play() {
    this.paused = false;
    this.dispatchEvent(new Event("playing"));
  }
  pause() {
    if (!this.paused) {
      this.paused = true;
      this.dispatchEvent(new Event("pause"));
    }
  }
}

function fixture() {
  const audio = new AudioStub();
  const states = [],
    errors = [],
    times = [];
  const player = new ListeningPlayer(
    audio,
    (...value) => states.push(value),
    (...value) => times.push(value),
    (value) => errors.push(value),
  );
  return { audio, player, states, errors, times };
}

test("format time handles uninitialized and long recordings", () => {
  assert.equal(formatTime(NaN), "00:00");
  assert.equal(formatTime(-10), "00:00");
  assert.equal(formatTime(1156.31), "19:16");
});

test("playback state comes from media events, and play errors do not claim success", async () => {
  const { audio, player, states, errors } = fixture();
  await player.play();
  assert.deepEqual(errors, ["choose_audio"]);
  player.load("sample.mp3");
  audio.play = async () => {
    throw new Error("blocked");
  };
  await player.play();
  assert.deepEqual(states, []);
  assert.equal(errors.at(-1), "audio_failed");
});

test("A-B looping returns to A, and disabling loop stops at B", async () => {
  const { audio, player, states } = fixture();
  player.load("sample.mp3");
  assert.equal(player.setRange(2, 5), true);
  player.looping = true;
  await player.play();
  audio.currentTime = 5.1;
  audio.dispatchEvent(new Event("timeupdate"));
  assert.equal(audio.currentTime, 2);
  assert.equal(audio.paused, false);
  player.looping = false;
  audio.currentTime = 5.1;
  audio.dispatchEvent(new Event("timeupdate"));
  assert.equal(audio.paused, true);
  assert.equal(states.at(-1)[0], "paused");
  await player.play();
  assert.equal(audio.currentTime, 2);
});

test("invalid ranges reject and metadata restores a safe position", () => {
  const { audio, player, errors } = fixture();
  assert.equal(player.setRange(5, 2), false);
  assert.equal(player.setRange(0, 40), false);
  assert.equal(player.setRange(0, Infinity), false);
  player.load("sample.mp3", 100);
  audio.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(audio.currentTime, 29.9);
  assert.equal(errors.length, 3);
});

test("reloading resets the previous loop and dispose removes listeners", async () => {
  const { audio, player, states } = fixture();
  player.load("sample.mp3");
  player.setRange(2, 5);
  player.looping = true;
  player.load("another.mp3", 3);
  assert.equal(player.range, null);
  assert.equal(player.looping, false);
  await player.play();
  const count = states.length;
  player.dispose();
  audio.dispatchEvent(new Event("playing"));
  assert.equal(states.length, count);
  assert.equal(audio.paused, true);
});

test("slow checkpoint writes coalesce instead of delaying user actions indefinitely", async () => {
  const writes = [];
  const releases = [];
  const queue = new PlaybackCheckpoints((value) => {
    writes.push(value);
    return new Promise((resolve) => releases.push(resolve));
  });
  queue.push({ position: 1 });
  queue.push({ position: 2 });
  queue.push({ position: 3 });
  queue.push({ position: 4, state: "paused" });
  assert.equal(writes.length, 1);
  releases.shift()();
  await Promise.resolve();
  assert.deepEqual(writes, [{ position: 1 }, { position: 4, state: "paused" }]);
  releases.shift()();
  await Promise.resolve();
  assert.equal(queue.running, false);
});

test("failed host status checks reject and active replies block practice audio", async () => {
  const previousFetch = globalThis.fetch;
  const previousLocation = globalThis.location;
  globalThis.location = new URL("http://localhost/");
  globalThis.fetch = async () => ({ ok: false });
  try {
    await assert.rejects(hostSnapshot(), /request_failed/);
    assert.equal(hostBusy({ status: "generating" }), true);
    assert.equal(hostBusy({ activePlayback: { playbackId: "voice" } }), true);
    assert.equal(hostBusy({ status: "idle", activePlayback: null }), false);
    assert.equal(hostBusy({ status: "idle", asrRunning: true }), true);
    assert.equal(hostBusy({ status: "idle", asrEnabled: true, asrRunning: false }), false);
  } finally {
    globalThis.fetch = previousFetch;
    globalThis.location = previousLocation;
  }
});

test("microphone capture and connection failure pause audio without automatic resumption", async () => {
  let pauses = 0;
  let requests = 0;
  const audio = {
    paused: false,
    pause() {
      this.paused = true;
      pauses++;
    },
  };
  await checkAudioInterruption(audio, async () => ({ asrRunning: true }));
  assert.equal(pauses, 1);
  await checkAudioInterruption(audio, async () => {
    requests++;
    return { status: "idle" };
  });
  assert.equal(requests, 0);
  assert.equal(audio.paused, true);
  audio.paused = false;
  await checkAudioInterruption(audio, async () => {
    throw new Error("offline");
  });
  assert.equal(pauses, 2);
});

test("character commands forward only a plugin-scoped token across cookie paths", async () => {
  const previousFetch = globalThis.fetch;
  const previousLocation = globalThis.location;
  const calls = [];
  globalThis.location = new URL("http://localhost/?shinsekai_bridge_token=shp1.test.signature");
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      json: async () =>
        url.endsWith("snapshot")
          ? { behavior: { behaviorId: "cet_listening.practice", stateVersion: 2 } }
          : { status: "accepted" },
    };
  };
  try {
    await speak("q1", "attempt-1");
    assert.equal(calls[1].options.headers["X-Shinsekai-Bridge-Token"], "shp1.test.signature");
    globalThis.location = new URL("http://localhost/?shinsekai_bridge_token=master-token");
    await speak("q1", "attempt-1");
    assert.equal(calls[3].options.headers["X-Shinsekai-Bridge-Token"], undefined);
    assert.equal(calls.filter((call) => call.url.endsWith("companion")).length, 2);
    assert.deepEqual(JSON.parse(calls[1].options.body).values, {
      question_id: "q1",
      attempt_id: "attempt-1",
      question: "",
    });
  } finally {
    globalThis.fetch = previousFetch;
    globalThis.location = previousLocation;
  }
});

test("client microphone loading and continuous ASR pause listening until the user resumes", async () => {
  const audio = new AudioStub();
  audio.paused = false;
  const owner = { asrAudioSource: "client", asrOwnerRendererId: "chat-renderer" };
  await checkAudioInterruption(audio, async () => ({
    ...owner,
    status: "idle",
    asrEnabled: true,
    asrLoading: true,
    asrRunning: false,
  }));
  assert.equal(audio.paused, true);
  await checkAudioInterruption(audio, async () => ({
    ...owner,
    status: "paused",
    asrEnabled: true,
    asrLoading: false,
    asrRunning: false,
  }));
  assert.equal(audio.paused, true);
  audio.paused = false;
  await checkAudioInterruption(audio, async () => ({
    ...owner,
    status: "listening",
    asrEnabled: true,
    asrLoading: false,
    asrRunning: true,
  }));
  assert.equal(audio.paused, true);
  assert.equal(hostBusy({ ...owner, status: "idle", asrEnabled: true, asrLoading: false, asrRunning: false }), false);
});
