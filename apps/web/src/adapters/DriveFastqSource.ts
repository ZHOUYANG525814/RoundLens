// IFastqSource that streams a Google Drive file via Drive API v3's
// files.get?alt=media endpoint. The fetch response body is a ReadableStream
// — no buffering into memory — so even multi-GB FASTQs work without OOM.
//
// Token refresh is delegated to the IAuthProvider so this class doesn't care
// whether the bearer is GIS, a backend-issued JWT, or a test stub.

import type { FastqSourceDescriptor, IAuthProvider, IFastqSource } from "@cdna/types";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";

export interface DriveFileMeta {
  id: string;
  name: string;
  sizeBytes: number | null;
}

export class DriveFastqSource implements IFastqSource {
  constructor(
    private readonly meta: DriveFileMeta,
    private readonly auth: IAuthProvider,
  ) {}

  describe(): FastqSourceDescriptor {
    return { id: this.meta.id, name: this.meta.name, sizeBytes: this.meta.sizeBytes };
  }

  async open(signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const token = await this.auth.getToken();
    // supportsAllDrives=true: required when the file is in a Shared Drive
    //   (team drive). Harmless when it isn't, so we always include it.
    // acknowledgeAbuse=true: lets us download files Google flagged for
    //   abuse-scanning without manual intervention; FASTQs don't normally
    //   trip this but it's a safe addition.
    const url =
      `${DRIVE_API_BASE}/files/${encodeURIComponent(this.meta.id)}` +
      `?alt=media&supportsAllDrives=true&acknowledgeAbuse=true`;
    const init: RequestInit = {
      headers: { Authorization: `Bearer ${token}` },
    };
    if (signal) init.signal = signal;
    const res = await fetch(url, init);
    const { name, sizeBytes } = this.meta;
    if (!res.ok || res.status === 206) {
      await res.body?.cancel().catch(() => {});
      const hint = res.status === 401 ? " Sign in to Drive again on Inputs." :
        res.status === 206 ? " Only a partial file was returned." : "";
      throw new Error(`Drive fetch failed for ${name} (HTTP ${res.status}).${hint}`);
    }
    if (!res.body) throw new Error(`No Drive response body for ${name}.`);
    if (/^(?:text\/html|application\/json)\b/i.test(res.headers.get("content-type") ?? "")) {
      await res.body.cancel().catch(() => {});
      throw new Error(`Drive did not return a FASTQ file for ${name}.`);
    }
    // Count the original file bytes before gzip decompression. A changed
    // or incomplete remote file must not silently contribute partial counts.
    let bytes = 0;
    return res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      flush() {
        if (!bytes) throw new Error(`Drive file is empty: ${name}.`);
        if (sizeBytes != null && bytes !== sizeBytes) {
          throw new Error(`Drive file size changed or download incomplete for ${name}. Reselect the file and try again.`);
        }
      },
    }));
  }
}
