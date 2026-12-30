import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}
async function save(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, name).click()]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}
async function download(page: Page, name: string) {
  return (await save(page, name)).bytes.toString();
}
async function start(page: Page) {
  await page.goto("/");
  await button(page, "Try with demo data").click();
  await button(page, "Continue").click();
  await button(page, "Continue to Analyze").click();
  const saveDna = page.getByLabel("Save DNA counts alongside peptide counts");
  await expect(saveDna).not.toBeChecked();
  await saveDna.check();
  await button(page, "Count peptides and DNA").click();
}

function checkPair(peptide: string, dna: string) {
  const [header, ...rows] = peptide.trimEnd().split("\n");
  const [dnaHeader, ...dnaRows] = dna.trimEnd().split("\n");
  expect(dnaHeader).toBe("DNA_Seq," + header);
  const grouped = new Map<string, number[]>();
  const seen = new Set<string>();
  for (const line of dnaRows) {
    const [id, label, ...cells] = line.split(",");
    if (!id || !label || seen.has(id) || id.length !== label.length * 3) throw Error("Invalid DNA row");
    seen.add(id);
    const counts = grouped.get(label) ?? cells.map(() => 0);
    cells.forEach((cell, i) => { counts[i] += Number(cell); });
    grouped.set(label, counts);
  }
  expect([...grouped].map(([label, cells]) => [label, ...cells].join(","))).toEqual(rows);
  return { rows, dnaRows };
}

test("six CSVs share one saved run, with independent thresholds, paired rows and a single report", async ({ page }) => {
  await start(page);
  const peptide = await download(page, "Download peptide counts");
  const dna = await download(page, "Download DNA counts");
  const {rows,dnaRows} = checkPair(peptide, dna);
  expect(rows).toHaveLength(491);
  expect(dnaRows.length).toBe(rows.length + 1);
  expect(dnaRows).toContain(["TGC"+"GCT".repeat(11),"C"+"A".repeat(11),6,12,24,42].join(","));
  expect(dnaRows).toContain(["TGT"+"GCT".repeat(11),"C"+"A".repeat(11),6,12,24,43].join(","));
  await page.getByLabel("Peptide count >", {exact:true}).fill("1");
  await page.getByLabel("DNA count >", {exact:true}).fill("6");
  const levels = ["Peptide", "DNA"] as const;
  const names: string[] = [];
  const eligible = {
    Peptide: rows.filter(row => row.split(",").slice(1).every(x => Number(x)>1)),
    DNA: dnaRows.filter(row => row.split(",").slice(2).every(x => Number(x)>6)),
  };
  for (const level of levels) {
    await button(page,"Prepare filtered " + level).click();
    const file = await save(page,"Download filtered " + level);
    names.push(file.name);
    expect(file.bytes.toString().trimEnd().split("\n").slice(1)).toEqual(eligible[level]);
  }
  for (const name of ["Round_3","Round_0"]) await page.getByRole("checkbox",{name, exact:true}).check();
  for (const level of levels) {
    const title = "filtered " + level + " Top 100";
    await button(page,"Prepare "+title).click();
    const file = await save(page,"Download "+title);
    names.push(file.name);
    const ranked = file.bytes.toString().trimEnd().split("\n").slice(1);
    const offset = level === "DNA" ? 2 : 1;
    const expected = eligible[level].map(line=>line.split(",")).sort((a,b) =>
      Number(b[offset+3])*Number(a[offset])-Number(a[offset+3])*Number(b[offset]) ||
      (a[0]! < b[0]! ? -1 : 1)).slice(0,100);
    expect(ranked.map(row=>row.split(",").slice(1,-1))).toEqual(expected);
    expect(ranked.length).toBeGreaterThan(0);
  }
  const report = await save(page, "Download report");
  const xml = strFromU8(unzipSync(report.bytes)["word/document.xml"]!);
  for (const name of names) expect(xml).toContain(name);
  expect(xml).toContain("DNA and peptide counting report");
  await page.getByLabel("DNA count >", {exact:true}).fill("0");
  await expect(button(page,"Prepare filtered DNA Top 100")).toBeEnabled();
  await expect(button(page,"Download filtered Peptide Top 100")).toBeEnabled();
  const changed = await save(page, "Download report");
  const current = strFromU8(unzipSync(changed.bytes)["word/document.xml"]!);
  for (const name of names) expect(current.includes(name)).toBe(name.includes("_Peptide"));
});

// Each scenario gets a fresh browser context. A burst of eleven downloads
// in a single Chromium tab produced only ten download events in our run.
test("recovery retains both full files and supports fresh filtered downloads", async ({ page }) => {
  await start(page);
  const peptide = await download(page, "Download peptide counts");
  const dna = await download(page, "Download DNA counts");
  await page.reload();
  await button(page, "Resume and verify").click();
  expect(await download(page,"Download peptide counts")).toBe(peptide);
  expect(await download(page,"Download DNA counts")).toBe(dna);
  await button(page,"Prepare filtered DNA").click();
  const [header, ...rows] = dna.trimEnd().split("\n");
  const keep = rows.filter(row => row.split(",").slice(2).every(n => Number(n)>0));
  expect(await download(page,"Download filtered DNA")).toBe([header,...keep].join("\n")+"\n");
});

test("resume both outputs after interruption, discard uncommitted tails and reject a damaged DNA file", async ({ page }) => {
  await page.route(/\/cdna\.worker[.-].*/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: [
      "const remove = FileSystemDirectoryHandle.prototype.removeEntry;",
      "FileSystemDirectoryHandle.prototype.removeEntry = function(name, options) {",
      "  if (name === 'p0') throw Error('Interrupted paired run');",
      "  return remove.call(this,name,options); };", await response.text()
    ].join("\n") });
  }, {times:1});
  await start(page);
  await expect(page.getByRole("alert")).toContainText("Interrupted paired run");
  const edit = async (append: boolean) => page.evaluate(async append => {
    const root = await navigator.storage.getDirectory();
    for await (const [id] of root.entries()) {
      if (!id.startsWith("rl-ngs-t6-")) continue;
      const dir = await root.getDirectoryHandle(id);
      for (const file of (append ? ["counts.csv","dna.csv"] : ["dna.csv"])) {
        const handle = await dir.getFileHandle(file);
        const size = (await handle.getFile()).size;
        const out = await handle.createWritable({keepExistingData:true});
        await out.seek(append ? size : 0);
        await out.write("!");
        await out.close();
      }
      return;
    }
    throw Error("Missing workspace");
  },append);
  // Flip a bit inside the packed DNA of an uncommitted partition, leaving
  // the peptide hash, payload size and counts unchanged. Undo it afterwards.
  const flip = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for await (const [id] of root.entries()) {
      if (!id.startsWith("rl-ngs-t6-")) continue;
      const dir = await root.getDirectoryHandle(id);
      const meta = await (await dir.getFileHandle("segments.json")).getFile();
      const {segments} = JSON.parse(JSON.parse(await meta.text()).body);
      const segment = segments.find((s: {id:number;records:number})=>s.id >= 16 && s.records);
      const bin = await dir.getFileHandle("p" + segment.fileId);
      const pos = segment.extents[0] + 10;
      const data = new Uint8Array(await (await bin.getFile()).slice(pos,pos+1).arrayBuffer());
      data[0] = data[0]! ^ 1;
      const out = await bin.createWritable({keepExistingData:true});
      await out.seek(pos);
      await out.write(data);
      await out.close();
      return;
    }
    throw Error("Missing test workspace");
  });
  await flip();
  await page.reload();
  await button(page,"Resume and verify").click();
  await expect(page.getByText(/Damaged DNA partition/)).toBeVisible();
  await expect(button(page,"Download DNA counts")).toHaveCount(0);
  await flip();
  await edit(true);
  await page.reload();
  await button(page,"Resume and verify").click();
  const {rows,dnaRows} = checkPair(await download(page,"Download peptide counts"),await download(page,"Download DNA counts"));
  expect(dnaRows.length).toBe(rows.length+1);
  await edit(false);
  await button(page,"Resume and verify").click();
  await expect(page.getByText("Damaged checkpoint CSV")).toBeVisible();
  await expect(button(page,"Download DNA counts")).toHaveCount(0);
  await expect(button(page,"Download peptide counts")).toHaveCount(0);
});

test("translated download controls keep current labels when preparing and changing rounds", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.setViewportSize({width:768,height:900});
  await start(page);
  await expect(button(page,"Download DNA counts")).toBeVisible();
  const wrap = () => page.locator("fieldset").first().evaluate(panel => {
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    const list: Text[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.data.trim() && !node.parentElement?.closest("font,input,textarea,svg,[translate=no]")) list.push(node);
    }
    for (const node of list) {
      const span = document.createElement("font");
      span.textContent = node.data;
      node.replaceWith(span);
    }
  });
  await wrap();
  const check = (name:string) => page.getByRole("checkbox",{name,exact:true});
  await check("Round_1").check();
  await check("Round_0").check();
  await expect(page.getByText("Normalized ratio · Round_1 share ÷ Round_0 share")).toBeVisible();
  await wrap();
  await button(page,"Prepare filtered DNA Top 100").click();
  await expect(button(page,"Download filtered DNA Top 100")).toBeVisible();
  const csv = await download(page,"Download filtered DNA Top 100");
  expect(csv).toMatch(/^Rank,DNA_Seq,Peptide_Seq,/);
  await wrap();
  await check("Round_0").uncheck();
  await expect(button(page,"Prepare filtered DNA Top 100")).toBeDisabled();
  expect(errors).toEqual([]);
});

test("turning DNA off keeps the exact peptide output and the paired run remains recoverable", async ({ page }) => {
  await start(page);
  const paired = await download(page, "Download peptide counts");
  const dna = await download(page, "Download DNA counts");
  await button(page, "Run again").click();
  const option = page.getByLabel("Save DNA counts alongside peptide counts");
  await expect(option).toBeChecked();
  await option.uncheck();
  await button(page, "Count peptides").click();
  expect(await download(page, "Download counts")).toBe(paired);
  await expect(button(page, "Download DNA counts")).toHaveCount(0);
  await button(page, "New run").click();
  const previous = page.getByText(/Peptide \+ DNA/).locator("..");
  await previous.getByRole("button", { name:"Resume and verify" }).click();
  expect(await download(page,"Download DNA counts")).toBe(dna);
});
