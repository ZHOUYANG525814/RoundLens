import { expect, test, type Page } from "@playwright/test";

const fastq = (name: string) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from("@read\nACGT\n+\nIIII\n"),
});

async function holdSlowFile(page: Page) {
  // A slow local or compressed file can finish validation after a second pick.
  await page.addInitScript(() => {
    const stream = File.prototype.stream;
    File.prototype.stream = function () {
      const bytes = stream.call(this);
      if (this.name !== "slow.fastq") return bytes;
      return bytes.pipeThrough(new TransformStream({
        async transform(chunk, controller) {
          document.documentElement.setAttribute("data-test-file-read", "pending");
          await new Promise<void>((resolve) => {
            window.addEventListener("release-test-fastq", () => resolve(), { once: true });
          });
          controller.enqueue(chunk);
          document.documentElement.removeAttribute("data-test-file-read");
        },
      }));
    };
  });
}

for (const mode of ["pooled", "per-round", "Nanopore"] as const) {
  test(`${mode} waits for file validation and retains overlapping file selections`, async ({ page }) => {
    await holdSlowFile(page);
    await page.goto("/");
    const nanopore = mode === "Nanopore";
    if (nanopore) {
      await page.getByRole("button", { name: "Nanopore", exact: true }).click();
      await page.getByRole("button", { name: "Load demo" }).click();
    } else {
      if (mode === "pooled") {
        await page.getByRole("button", { name: "One or more shards per round" }).click();
      }
      await page.getByRole("button", { name: /Try with demo data/ }).click();
      await expect(page.getByText(/Demo data loaded/)).toBeVisible();
    }
    const files = page.locator('input[type="file"][multiple]');
    if (mode === "per-round") {
      await page.getByRole("button", { name: "One or more shards per round" }).click();
      await files.nth(0).setInputFiles(fastq("baseline.fastq"));
      for (let i = 1; i < await files.count(); i++) await files.nth(i).setInputFiles(fastq(`selection-${i}.fastq`));
    }
    const next = page.getByRole("button", { name: nanopore ? "Continue to Design" : "Continue", exact: true });
    await expect(next).toBeEnabled();
    const file = files.first();
    await file.setInputFiles(fastq("slow.fastq"));
    await expect(page.locator("html")).toHaveAttribute("data-test-file-read", "pending");
    await expect(next).toBeDisabled();
    await file.setInputFiles(fastq("fast.fastq"));
    const fast = page.getByRole("button", { name: /^Remove fast\.fastq\b/ });
    await expect(fast).toBeVisible();
    await expect(next).toBeDisabled();
    await page.evaluate(() => window.dispatchEvent(new Event("release-test-fastq")));
    await expect(page.getByRole("button", { name: /^Remove slow\.fastq\b/ })).toBeVisible();
    await expect(fast).toBeVisible();
    await expect(next).toBeEnabled();
    await next.click();
    await expect(page.getByRole("button", { name: "Continue to Analyze" })).toBeEnabled();
  });
}

test("clearing pooled files discards an in-flight selection", async ({ page }) => {
  await holdSlowFile(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  const files = page.locator('input[type="file"][multiple]');
  await files.setInputFiles(fastq("slow.fastq"));
  await expect(page.locator("html")).toHaveAttribute("data-test-file-read", "pending");
  await page.getByRole("button", { name: "Clear all" }).click();
  await files.setInputFiles(fastq("new.fastq"));
  await expect(page.getByRole("button", { name: "Remove new.fastq" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("release-test-fastq")));
  await expect(page.locator("html")).not.toHaveAttribute("data-test-file-read", "pending");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove new.fastq" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove slow.fastq" })).toHaveCount(0);
});
