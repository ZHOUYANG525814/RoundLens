import { expect, test } from "@playwright/test";

test("NGS checks round names on Inputs and rechecks the design after a reference paste", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();

  const next = page.getByRole("button", { name: "Continue", exact: true });
  const baselineName = await page.getByRole("textbox", { name: "Round 0 name" }).inputValue();
  const selectedRound = page.getByRole("textbox", { name: "Round 1 name" });
  const selectedName = await selectedRound.inputValue();
  const steps = page.getByRole("navigation", { name: "Pipeline progress" });

  await selectedRound.fill("");
  await expect(next).toBeDisabled();
  await expect(page.getByText(/Round 1.*name is required/i)).toBeVisible();
  await expect(steps.getByRole("button", { name: /Design/ })).toBeDisabled();
  await selectedRound.fill(baselineName);
  await expect(next).toBeDisabled();
  await expect(page.getByText(/Round names must be unique/i)).toBeVisible();
  await selectedRound.fill(selectedName);
  await next.click();

  const analyze = page.getByRole("button", { name: "Continue to Analyze" });
  const reference = page.getByPlaceholder(/Paste sequence here/);
  const originalReference = await reference.inputValue();
  await reference.press("ControlOrMeta+a");
  await reference.press("ControlOrMeta+x");
  await expect(reference).toHaveValue("");
  await expect(analyze).toBeDisabled();

  const cdsStarts = page.getByRole("spinbutton", { name: "Coding sequence start", exact: true });
  await reference.fill(originalReference + "A");
  await expect(cdsStarts).toHaveCount(4);
  await expect(analyze).toBeEnabled();
  await reference.press("ControlOrMeta+a");
  await reference.press("ControlOrMeta+v");
  await expect(reference).toHaveValue(originalReference);
  await expect(cdsStarts).toHaveCount(4);
  await analyze.click();
  await expect(steps.getByRole("button", { name: /Results/ })).toBeDisabled();
  await page.getByRole("button", { name: "Count peptides" }).click();
  await expect(page.getByRole("heading", { name: "Downloads" })).toBeVisible({ timeout: 20_000 });

  await steps.getByRole("button", { name: /Inputs/ }).click();
  await selectedRound.fill("");
  await expect(next).toBeDisabled();
  await expect(steps.getByRole("button", { name: /Analyze/ })).toBeDisabled();
  await selectedRound.fill(selectedName);
  await next.click();
  await analyze.click();
  await expect(page.getByRole("button", { name: "Count peptides" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "View results" })).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test("NGS waits for a replacement FASTA and discards reads superseded by editing or leaving Design", async ({ page }) => {
  await page.addInitScript(() => {
    const readText = File.prototype.text;
    File.prototype.text = function () {
      if (this.name !== "held-reference.fa") return readText.call(this);
      return new Promise<string>((resolve) => {
        window.addEventListener("release-test-fasta", async (event) => {
          resolve(await readText.call(this));
          window.setTimeout((event as CustomEvent<() => void>).detail, 0);
        }, { once: true });
      });
    };
  });
  const finishFileRead = () => page.evaluate(() =>
    new Promise<void>((resolve) => {
      window.dispatchEvent(new CustomEvent("release-test-fasta", { detail: resolve }));
    })
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();

  const reference = page.getByPlaceholder(/Paste sequence here/);
  const originalReference = await reference.inputValue();
  const analyze = page.getByRole("button", { name: "Continue to Analyze" });
  const fastaInput = page.locator('input[type="file"][accept=".fasta,.fa,.txt"]');
  const file = {
    name: "held-reference.fa",
    mimeType: "text/plain",
    buffer: Buffer.from(">unrelated reference\n" + "A".repeat(100)),
  };

  await expect(analyze).toBeEnabled();
  await fastaInput.setInputFiles(file);
  await expect(analyze).toBeDisabled();
  await reference.fill(originalReference + "A");
  await finishFileRead();
  await expect(reference).toHaveValue(originalReference + "A");
  await expect(analyze).toBeEnabled();

  await fastaInput.setInputFiles(file);
  await expect(analyze).toBeDisabled();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await next.click();
  await reference.fill(originalReference + "CC");
  await finishFileRead();
  await expect(reference).toHaveValue(originalReference + "CC");
  await expect(analyze).toBeEnabled();
});

test("Nanopore rechecks missing targets and source files after returning from Analyze", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nanopore" }).click();
  await page.getByRole("button", { name: "Load demo" }).click();
  const design = page.getByRole("button", { name: "Continue to Design" });
  const analyze = page.getByRole("button", { name: "Continue to Analyze" });
  const steps = page.getByRole("navigation", { name: "Pipeline progress" });
  await design.click();
  await analyze.click();

  await steps.getByRole("button", { name: /Design/ }).click();
  const targets = page.getByRole("button", { name: /^Remove target / });
  while (await targets.count()) await targets.first().click();
  await expect(analyze).toBeDisabled();
  await expect(steps.getByRole("button", { name: /Analyze/ })).toBeDisabled();
  await page.getByRole("textbox", { name: "Direct target positions" }).fill("AA:1");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await analyze.click();
  await expect(page.getByRole("button", { name: "Run analysis" })).toBeEnabled();
  await expect(steps.getByRole("button", { name: /Results/ })).toBeDisabled();

  await steps.getByRole("button", { name: /Inputs/ }).click();
  await page.getByRole("button", { name: /^Remove .+ from Round 0$/ }).click();
  await expect(design).toBeDisabled();
  await expect(page.getByText(/Every round needs at least one FASTQ/)).toBeVisible();
  await expect(steps.getByRole("button", { name: /Analyze/ })).toBeDisabled();
  await page.getByLabel("Add local reads").first().setInputFiles({
    name: "baseline.fastq",
    mimeType: "text/plain",
    buffer: Buffer.from("@baseline\nACGT\n+\nIIII\n"),
  });
  await design.click();
  await expect(analyze).toBeEnabled();
});
