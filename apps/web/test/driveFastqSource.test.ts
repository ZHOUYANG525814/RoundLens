import { afterEach, describe, expect, it, vi } from "vitest";
import type { IAuthProvider } from "@cdna/types";
import { DriveFastqSource } from "../src/adapters/DriveFastqSource";
import { gzipSync } from "node:zlib";
import { runPipeline } from "@cdna/core";
import { DEMO_ROUNDS, loadDemoFastq } from "../src/tools/cdna-display/demo";
import { DriveAuthProvider } from "../src/adapters/DriveAuthProvider";
import { AutoDecompressFastqSource } from "../src/adapters/AutoDecompressFastqSource";

afterEach(() => vi.unstubAllGlobals());

describe("DriveFastqSource token lifecycle", () => {
  it("requests a fresh token every time a file stream is opened", async () => {
    let tokenCalls = 0;
    const auth: IAuthProvider = {
      async signIn() {}, async signOut() {}, isSignedIn: () => true,
      async getToken() { tokenCalls++; return `token-${tokenCalls}`; },
    };
    const authorizations: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      authorizations.push(new Headers(init?.headers).get("Authorization") ?? "");
      return new Response(new Uint8Array([1, 2, 3]));
    }));
    const source = new DriveFastqSource({ id: "drive-id", name: "reads.fastq", sizeBytes: 3 }, auth);
    await source.open();
    await source.open();
    expect(tokenCalls).toBe(2);
    expect(authorizations).toEqual(["Bearer token-1", "Bearer token-2"]);
  });
});

const auth: IAuthProvider = {
  async signIn() {}, async signOut() {}, isSignedIn: () => true,
  async getToken() { return "test-token"; },
};
const sourceFor = (sizeBytes: number | null, name = "demo.fastq") =>
  new DriveFastqSource({ id: "drive-id", name, sizeBytes }, auth);

describe("Drive streaming without live credentials", () => {
  it.each([false, true])("processes reads before the last network chunk (gzip=%s)", async compressed => {
    const file = await loadDemoFastq();
    const data = new Uint8Array(await file.arrayBuffer());
    const bytes = compressed ? gzipSync(data) : data;
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
    const fetch = vi.fn(async () => new Response(body));
    vi.stubGlobal("fetch", fetch);
    const source = new AutoDecompressFastqSource(sourceFor(bytes.length, compressed ? "demo.fastq.gz" : "demo.fastq"));
    const sums = [0, 0, 0, 0];
    const job = runPipeline({
      sources: [source], rounds: DEMO_ROUNDS.map(r => ({ ...r, cdsStart: r.cdsStart!, cdsEnd: r.cdsEnd! })),
      settings: { adaptive: true, filterStop: true, minMeanPhred: 20, minMeanPhredCds: 20 },
      pseudocount: 0.5, useWasm: false,
      onAcceptedDna(round) { sums[round]!++; },
    });
    const cut = Math.floor(bytes.length / 2);
    controller.enqueue(bytes.subarray(0, cut));
    try {
      await vi.waitFor(() => expect(sums[0]).toBeGreaterThan(0));
    } finally {
      controller.enqueue(bytes.subarray(cut));
      controller.close();
    }
    await job;
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/files/drive-id?alt=media"), expect.anything());
    expect(sums).toEqual([874, 894, 892, 936]);
  });

  it.each([401, 403, 404, 206])("rejects HTTP %i without printing the response", async status => {
    vi.stubGlobal("fetch", async () => new Response("private response", { status }));
    await expect(sourceFor(null).open()).rejects.toThrow(new RegExp("HTTP " + status));
  });

  it("rejects empty, incomplete and HTML downloads", async () => {
    vi.stubGlobal("fetch", async () => new Response("wrong content", { headers: { "content-type": "text/html" } }));
    await expect(sourceFor(null).open()).rejects.toThrow(/FASTQ/);
    vi.stubGlobal("fetch", async () => new Response(""));
    await expect(new Response(await sourceFor(null).open()).text()).rejects.toThrow(/empty/);
    vi.stubGlobal("fetch", async () => new Response("partial"));
    await expect(new Response(await sourceFor(123).open()).text()).rejects.toThrow(/incomplete/);
  });

  it("fails in place if the run token expires instead of redirecting", async () => {
    const url = { hash: "", href: "http://localhost/" };
    vi.stubGlobal("window", { location: url });
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    const provider = new DriveAuthProvider({ clientId: "test-id" });
    await expect(provider.getRunToken()).rejects.toThrow(/expired/);
    expect(url.href).toBe("http://localhost/");
  });
});
