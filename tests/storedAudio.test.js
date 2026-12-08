import assert from "node:assert/strict";
import test from "node:test";
import { StoredAudio } from "../frontend/storedAudio.js";

const attempt = { id: "attempt", audio_asset_id: "a".repeat(32), audio_sha256: "b".repeat(64) };

test("saved audio is reassembled from bounded chunks without choosing a local file", async () => {
  const original = globalThis.fetch;
  const previousLocation = globalThis.location;
  const data = new Uint8Array(300000).map((_, index) => index % 251);
  const reads = [];
  globalThis.location = { search: "" };
  globalThis.fetch = async (_url, options) => {
    const values = JSON.parse(options.body).values;
    let result;
    if (values.action === "info")
      result = {
        blob_id: attempt.audio_asset_id,
        size: data.length,
        media_type: "audio/wav",
        sha256: attempt.audio_sha256,
      };
    else {
      reads.push(values);
      result = { data: Buffer.from(data.subarray(values.offset, values.offset + values.length)).toString("base64") };
    }
    return { ok: true, json: async () => ({ result }) };
  };
  let url;
  try {
    const loader = new StoredAudio(
      (value) => {
        url = value;
      },
      (code) => assert.fail(code),
    );
    await loader.load(attempt);
    assert.equal(loader.pendingAttempt, null);
    assert.equal(reads.length, 2);
    assert.ok(reads.every((read) => read.length <= 256 * 1024));
    assert.deepEqual(new Uint8Array(await (await original(url)).arrayBuffer()), data);
  } finally {
    if (url) URL.revokeObjectURL(url);
    globalThis.fetch = original;
    globalThis.location = previousLocation;
  }
});

test("cancelled audio loads cannot replace a newer practice session", async () => {
  const original = globalThis.fetch;
  const previousLocation = globalThis.location;
  let release;
  globalThis.location = { search: "" };
  globalThis.fetch = async () => {
    await new Promise((resolve) => {
      release = resolve;
    });
    return {
      ok: true,
      json: async () => ({
        result: { blob_id: attempt.audio_asset_id, size: 1, media_type: "audio/wav", sha256: attempt.audio_sha256 },
      }),
    };
  };
  try {
    const loader = new StoredAudio(
      () => assert.fail("A cancelled load became ready"),
      () => assert.fail("A cancelled load emitted an error"),
    );
    const pending = loader.load(attempt);
    loader.cancel();
    release();
    await pending;
    assert.equal(loader.pendingAttempt, null);
  } finally {
    globalThis.fetch = original;
    globalThis.location = previousLocation;
  }
});

test("mismatched audio metadata does not bind or play an asset", async () => {
  const original = globalThis.fetch;
  const previousLocation = globalThis.location;
  globalThis.location = { search: "" };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ result: { size: 10, sha256: "wrong" } }) });
  let failure;
  try {
    const loader = new StoredAudio(
      () => assert.fail("Invalid audio became ready"),
      (code) => {
        failure = code;
      },
    );
    await loader.load(attempt);
    assert.equal(failure, "audio_mismatch");
    assert.equal(loader.pendingAttempt, null);
  } finally {
    globalThis.fetch = original;
    globalThis.location = previousLocation;
  }
});
