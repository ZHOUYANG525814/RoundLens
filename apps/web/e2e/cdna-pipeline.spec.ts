import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { resolve } from "node:path";
import { collectFiveDownloads } from "./downloads";

test("runs a 10k-read gzip multi-shard cDNA job end to end", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();

  const fixture = await readFile(resolve(import.meta.dirname, "../../../packages/core/test/fixtures/sample_1k.fastq"), "utf8");
  const lines = fixture.trimEnd().split("\n");
  const midpoint = Math.floor(lines.length / 8) * 4;
  const firstHalf = lines.slice(0, midpoint).join("\n") + "\n";
  const secondHalf = lines.slice(midpoint).join("\n") + "\n";
  const shardA = gzipSync(Buffer.from(firstHalf.repeat(10)));
  const shardB = gzipSync(Buffer.from(secondHalf.repeat(10)));
  await page.locator('input[type="file"][multiple]').setInputFiles([
    { name: "shard-a.fastq.gz", mimeType: "application/gzip", buffer: shardA },
    { name: "shard-b.fastq.gz", mimeType: "application/gzip", buffer: shardB },
  ]);
  await expect(page.getByText("shard-a.fastq.gz")).toBeVisible();
  await expect(page.getByText("shard-b.fastq.gz")).toBeVisible();

  await page.getByRole("button", { name: /^Continue$/ }).click();
  await expect(page.getByRole("button", { name: /Continue to Analyze/ })).toBeEnabled();
  await page.getByRole("button", { name: /Continue to Analyze/ }).click();
  await page.getByRole("button", { name: /^Run analysis$/ }).click();
  await expect(page.getByRole("heading", { name: "Downloads" })).toBeVisible({ timeout: 240_000 });
  await expect(page.getByText("10,000", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Run again" }).click();
  await expect(page.getByRole("heading", { name: "Run pipeline" })).toBeVisible();
  await expect(page.getByText("shard-a.fastq.gz")).toBeVisible();
  await expect(page.getByRole("button", { name: "Run analysis" })).toBeEnabled();
});

test("can cancel a cDNA worker and run again with the same gzip shards", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();

  const fixture = await readFile(resolve(import.meta.dirname, "../../../packages/core/test/fixtures/sample_1k.fastq"), "utf8");
  const compressed = gzipSync(Buffer.from(fixture.repeat(10)));
  await page.locator('input[type="file"][multiple]').setInputFiles([
    { name: "rerun.fastq.gz", mimeType: "application/gzip", buffer: compressed },
  ]);
  await page.getByRole("button", { name: /^Continue$/ }).click();
  await page.getByRole("button", { name: /Continue to Analyze/ }).click();

  // Hold the first Comlink run request so a fast worker can't finish before
  // the browser clicks Cancel. The second run uses the real worker and data.
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    const held = new Promise<void>((resolve) => {
      Worker.prototype.postMessage = function (message, options) {
        if (message?.type === "APPLY" && message.path?.[0] === "run") {
          Worker.prototype.postMessage = post;
          resolve();
          return;
        }
        Reflect.apply(post, this, [message, options]);
      };
    });
    Object.assign(window, { firstJobHeld: held });
  });
  await page.getByRole("button", { name: /^Run analysis$/ }).click();
  await page.evaluate(() => (window as Window & { firstJobHeld: Promise<void> }).firstJobHeld);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Cancelled.")).toBeVisible();
  await page.getByRole("button", { name: "Run analysis" }).click();
  await expect(page.getByRole("heading", { name: "Downloads" })).toBeVisible({ timeout: 240_000 });
  await expect(page.getByText("10,000", { exact: true }).first()).toBeVisible();
});

test("a valid multiplexed file with no assigned reads preserves the results of the other files", async ({ page, browserName }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "unassigned.fastq",
    mimeType: "text/plain",
    buffer: Buffer.from("@low_quality\nACGT\n+\n!!!!\n"),
  });
  await expect(page.getByText("unassigned.fastq", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue to Analyze", exact: true }).click();
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Downloads" })).toBeVisible();
  const files = await collectFiveDownloads(page, browserName === "webkit");
  const stats = JSON.parse(files.get("test_ngs_demo_run_stats.json")!.toString("utf8"));
  expect(stats.global_unassigned).toBe(93);
  expect(stats.unassigned_breakdown.low_quality).toBe(43);
  expect(stats.rounds.Round_0.passed_qc).toBe(459);
  expect(stats.rounds.Round_1.passed_qc).toBe(449);
});
