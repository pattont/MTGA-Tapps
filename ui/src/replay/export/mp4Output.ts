import { StreamTarget } from 'mp4-muxer';

/** A fast-start MP4 has two writes back into its reserved header at finish.
 * Keep the encoded payload in Blob parts so we never need to allocate one
 * file-sized, contiguous JS buffer or copy the whole file to patch its header. */
export class Mp4Output {
  private parts: Blob[] = [];
  private length = 0;
  readonly target = new StreamTarget({
    onData: (data, position) => this.write(data, position),
  });

  private write(data: Uint8Array, position: number): void {
    const part = new Blob([data as Uint8Array<ArrayBuffer>]);
    if (position < this.length) {
      // mp4-muxer seeks back to fill the movie box and media-data length.
      const file = new Blob(this.parts);
      this.parts = [file.slice(0, position), part, file.slice(position + part.size)];
    } else {
      if (position > this.length) this.parts.push(new Blob([new Uint8Array(position - this.length)]));
      this.parts.push(part);
    }
    this.length = Math.max(this.length, position + part.size);
  }

  finish(): Blob {
    const file = new Blob(this.parts, { type: 'video/mp4' });
    this.parts = [];
    return file;
  }
}
