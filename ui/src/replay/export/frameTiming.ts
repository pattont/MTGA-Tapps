/** One planned tick is always 1/fps. Only an already rendered, settled
 * picture can span several ticks. Never cross a new event or a seek point.
 * mp4-muxer uses the preceding sample delta for its last sample, so keep
 * the last two samples exactly one tick apart even on a long closing hold. */
export function frameDuration(frames: Int32Array, index: number, keyEvery: number): number {
  const end = Math.min(frames.length - 2, index + keyEvery - (index % keyEvery));
  let next = index + 1;
  while (next < end && frames[next] === frames[index]) next += 1;
  return next - index;
}

export class VariableTimingError extends Error {
  constructor() {
    super('This encoder could not preserve variable frame timing.');
  }
}

/** Some encoders reorder frames or rewrite timestamps. Never pair a hold
 * with the wrong picture. A constant offset is harmless, as in Firefox. */
export class FrameTiming {
  private readonly submitted: { timestamp: number; duration: number }[] = [];
  private offset = 0;
  private received = 0;

  submit(timestamp: number, duration: number): void {
    this.submitted.push({ timestamp, duration });
  }

  receive(timestamp: number) {
    const expected = this.submitted[this.received];
    if (!this.received) this.offset = timestamp;
    if (!expected || Math.abs(timestamp - this.offset - expected.timestamp) > 1000) throw new VariableTimingError();
    this.received += 1;
    return expected;
  }

  verify(): void {
    if (this.received !== this.submitted.length) throw new VariableTimingError();
  }
}
