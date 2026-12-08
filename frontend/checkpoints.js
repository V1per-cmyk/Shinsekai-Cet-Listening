// Keep at most one in-flight checkpoint and the newest pending position.
// User actions must never wait behind a growing queue of playback heartbeats.
export class PlaybackCheckpoints {
  constructor(send) {
    this.send = send;
    this.pending = null;
    this.running = false;
    this.idle = Promise.resolve();
  }

  push(value) {
    this.pending = value;
    if (!this.running) this.idle = this.flush();
  }

  async flush() {
    this.running = true;
    while (this.pending) {
      const latest = this.pending;
      this.pending = null;
      try {
        await this.send(latest);
      } catch {
        /* The caller presents errors. */
      }
    }
    this.running = false;
  }
}
