import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { DEMO_ROUNDS } from "../src/tools/cdna-display/demo";

// The same synthetic label alphabet as the teaching example. Stream through
// real gzip input and OPFS. The DNA CSV exceeds the 16 MiB file-backed gate.
test("paired per-round gzip output, on-disk filtering and independent cleanup", async ({ page }) => {
  test.setTimeout(90000);
  const count = 320000;
  const alphabet = ["GCT", "TGT", "GAT", "GAA", "TTT", "GGT", "CAT", "ATT", "AAA", "CTT"];
  const button = (name: string) => page.getByRole("button", {name, exact:true});
  const save = async (name: string) => {
    const [file] = await Promise.all([page.waitForEvent("download"), button(name).click()]);
    return readFile(await file.path());
  };
  await page.goto("/");
  await button("Try with demo data").click();
  await page.getByText("One or more shards per round", {exact:true}).click();
  await button("Remove round 3").click();
  await button("Remove round 2").click();
  const files = page.locator('input[type="file"][multiple]');
  await expect(files).toHaveCount(2);
  for (let r = 0; r < 2; r++) {
    const prefix = DEMO_ROUNDS[r]!.fwPrimer;
    const suffix = "CAATCGATCGATCGATCGATGC";
    const quality = "I".repeat(prefix.length + 36 + suffix.length);
    const data = Buffer.alloc(count * (8 + String(count).length + 2 * quality.length));
    let pos = 0;
    for (let n = 0; n < count; n++) {
      const code = String(100000000000 + n).split("").map(d => alphabet[Number(d)]).join("");
      const id = n === 0 ? "NNN" + code.slice(3) : code;
      pos += data.write("@"+r+"_"+n+"\n"+prefix+id+suffix+"\n+\n"+quality+"\n",pos);
    }
    if (pos >= data.length) throw Error("Truncated input fixture");
    await files.nth(r).setInputFiles({
      name:"group_"+r+".fastq.gz", mimeType:"application/gzip", buffer:gzipSync(data.subarray(0,pos),{level:1}),
    });
  }
  await button("Continue").click();
  await button("Continue to Analyze").click();
  await page.getByLabel("Save DNA counts alongside peptide counts").check();
  await button("Count peptides and DNA").click();
  await expect(button("Download DNA counts")).toBeEnabled({timeout:45000});
  const full = await save("Download DNA counts");
  expect(full.length).toBeGreaterThan(16 * 1024 * 1024);
  const lines = full.toString().trimEnd().split("\n").slice(1);
  expect(lines.length).toBe(count);
  expect(lines.every(line => line.endsWith(",1,1"))).toBe(true);
  expect(lines).toContain("NNN" + "GCT".repeat(11) + ",X" + "A".repeat(11) + ",1,1");
  await button("Prepare filtered DNA").click();
  await expect(button("Download filtered DNA")).toBeVisible({timeout:20000});
  expect((await save("Download filtered DNA")).equals(full)).toBe(true);
  await page.getByRole("checkbox",{name:"Round_0",exact:true}).check();
  await page.getByRole("checkbox",{name:"Round_1",exact:true}).check();
  await button("Prepare filtered DNA Top 100").click();
  await expect(button("Download filtered DNA Top 100")).toBeEnabled({timeout:20000});
  const top = (await save("Download filtered DNA Top 100")).toString().trimEnd().split("\n").slice(1);
  expect(top.map(line=>line.split(",")[1])).toEqual(lines.map(line=>line.split(",")[0]!).sort().slice(0,100));
  page.once("dialog", dialog=>dialog.accept());
  await button("Clear filtered copies").click();
  await expect(page.getByText(/Filtered copies removed: 1/)).toBeVisible();
  await expect(button("Prepare filtered DNA")).toBeEnabled();
  await expect(button("Download filtered DNA Top 100")).toBeEnabled();
  expect((await save("Download DNA counts")).equals(full)).toBe(true);
  console.log("paired per-round verified", {rows:lines.length, dnaBytes:full.length, ranked:top.length});
});
