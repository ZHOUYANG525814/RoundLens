import { expect, type Download, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

export async function collectFiveDownloads(page: Page, individual: boolean): Promise<Map<string, Buffer>> {
  const downloads: Download[] = [];
  const listener = (download: Download) => downloads.push(download);
  page.on("download", listener);
  try {
    if (individual) {
      for (const artifact of ["master", "combination", "runStats", "qcReport", "config"]) {
        await page.getByRole("button", { name: `Download artifact ${artifact}`, exact: true }).click();
      }
    } else {
      await page.getByRole("button", { name: "Download all", exact: true }).click();
    }
    await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(5);
    const files = new Map<string, Buffer>();
    for (const download of downloads) {
      const path = await download.path();
      if (!path) throw new Error(`Browser did not retain ${download.suggestedFilename()}.`);
      files.set(download.suggestedFilename(), await readFile(path));
    }
    return files;
  } finally {
    page.off("download", listener);
  }
}
