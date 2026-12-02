import { expect, test, type Locator, type Page } from "@playwright/test";

// Copy from a plain text field so the browser delivers a real paste event on
// all three engines without relying on clipboard API permissions.
async function pasteText(page: Page, target: Locator, text: string) {
  const source = await page.evaluateHandle((value) => {
    const field = document.createElement("textarea");
    field.value = value;
    document.body.appendChild(field);
    field.select();
    return field;
  }, text);
  await page.keyboard.press("ControlOrMeta+c");
  await source.evaluate((field) => field.remove());
  await source.dispose();
  await target.press("ControlOrMeta+a");
  await target.press("ControlOrMeta+v");
}

test("NGS keeps the design visible after pasting into an empty reference with simulated browser translation markup", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel("Project name", { exact: true }).fill("paste_check");
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "reads.fastq", mimeType: "text/plain", buffer: Buffer.from("@read1\nACGT\n+\nIIII\n"),
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const reference = page.getByPlaceholder(/Paste sequence here/);
  await expect(page.getByText(/coding sequence \(CDS\) is the stretch of DNA that encodes your peptide/)).toBeVisible();
  const hint = page.getByText(/^0 nucleotides.*Reference sequence is required/);
  await expect(reference).toHaveValue("");
  await hint.evaluate((element) => {
    // A page translator can replace each original text node with a font element.
    for (const node of Array.from(element.childNodes)) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const font = document.createElement("font");
      font.textContent = node.textContent;
      element.replaceChild(font, node);
    }
  });

  const sequence = "ACGT".repeat(13);
  await pasteText(page, reference, sequence);
  await expect(reference).toHaveValue(sequence);
  await expect(page.getByText(`${sequence.length} nucleotides`, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to Analyze" })).toBeDisabled();
  expect(errors).toEqual([]);
});

test("NGS paste and FASTA import accept one record and invalidate a rejected reference", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const reference = page.getByPlaceholder(/Paste sequence here/);
  const analyze = page.getByRole("button", { name: "Continue to Analyze" });
  const sequence = await reference.inputValue();
  await expect(page.getByText("Full read-through", { exact: true })).toHaveCount(2);
  await pasteText(page, reference, "A".repeat(sequence.length));
  await expect(page.getByText("Forward primer not found", { exact: true })).toHaveCount(2);
  await expect(analyze).toBeDisabled();

  const record = `>reference-template\r\n${sequence.slice(0, 60).toLowerCase()}\r\n${sequence.slice(60)}\r\n`;
  await pasteText(page, reference, record);
  await expect(reference).toHaveValue(sequence);
  await expect(page.getByText("Full read-through", { exact: true })).toHaveCount(2);
  await expect(analyze).toBeEnabled();

  await pasteText(page, reference, record + ">second\nACGT");
  await expect(page.getByText(/FASTA input must contain a single record/)).toBeVisible();
  await expect(analyze).toBeDisabled();
  await expect(page.getByRole("heading", { name: "Coding sequence coordinates" })).toHaveCount(0);

  const longestReference = sequence.padEnd(50_000, "A");
  await pasteText(page, reference, `>reference-template\n${longestReference}\n`);
  await expect(reference).toHaveValue(longestReference);
  await expect(analyze).toBeEnabled();
  await pasteText(page, reference, longestReference + "A");
  await expect(page.getByText(/Reference too long/).first()).toBeVisible();
  await expect(analyze).toBeDisabled();

  await page.locator('input[type="file"][accept=".fasta,.fa,.txt"]').setInputFiles({
    name: "reference.fa", mimeType: "text/plain", buffer: Buffer.from(record),
  });
  await expect(reference).toHaveValue(sequence);
  await expect(analyze).toBeEnabled();
  expect(errors).toEqual([]);
});

test("Nanopore reference paste with a fractional CDS start keeps the design editable", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Nanopore" }).click();
  await page.getByRole("button", { name: "Load demo" }).click();
  await page.getByRole("button", { name: "Continue to Design" }).click();
  const reference = page.getByPlaceholder(/Amplicon reference/);
  const sequence = await reference.inputValue();
  const cdsStart = page.getByRole("spinbutton", { name: "Coding sequence start" });
  await expect(cdsStart).toHaveAccessibleDescription(/first and last bases, counting from 1 at the start of the pasted reference/);
  const firstCodon = page.getByRole("button", { name: /^[A-Z*?]1$/ });
  const analyze = page.getByRole("button", { name: "Continue to Analyze" });

  await cdsStart.fill("1.5");
  await reference.fill("");
  await pasteText(page, reference, sequence);
  await expect(reference).toHaveValue(sequence);
  await expect(firstCodon).toHaveCount(0);
  await expect(analyze).toBeDisabled();

  await cdsStart.fill("1");
  await firstCodon.click();
  await expect(page.getByRole("button", { name: /^Remove target [A-Z*?]1$/ })).toBeVisible();
  await expect(analyze).toBeEnabled();
  expect(errors).toEqual([]);
});
