import { describe, expect, it } from "vitest";
import type { TableCheck } from "../src/tools/cdna-display/viz/countStream";
import { exportCounts, type Selection } from "../src/tools/cdna-display/exports/countExport";

const header = "Peptide_Seq,Count_A,Count_B,Count_C\n";
const source = "ZZ,3,1,1\nBB,2,2,2\nAA,4,4,3\nCC,0,5,1\nDD,1,0,4\n";
const table = {samples:["A","B","C"], rows:5, columns:[{total:10},{total:12},{total:11}]};
const ratio = {kind:"top",minimum:0,earlier:0,later:1} as const;
const filtered = {kind:"filtered",minimum:1} as const;
async function run(selection: Selection, input = header + source, meta: TableCheck = table) {
  let text = "";
  const info = await exportCounts(new Blob([input]), meta, selection, "custom.csv",
    async s => { text += s; }, new AbortController().signal, () => {});
  return { info, text };
}
describe("custom CSV from verified count rows", () => {
  it("requires strictly greater in all columns, preserving input order", async () => {
    expect((await run(filtered)).text).toBe(header+"BB,2,2,2\nAA,4,4,3\n");
    expect((await run({...filtered,minimum:4})).text).toBe(header);
    expect((await run({...filtered,minimum:0})).info.written).toBe(3);
  });
  it("uses original totals, excludes all zero counts and breaks ties by ID", async () => {
    const {text,info} = await run(ratio);
    expect(info).toMatchObject({written:3,passing:3});
    const lines = text.trim().split("\n");
    expect(lines[0]).toBe("Rank,Peptide_Seq,Count_A,Count_B,Count_C,Normalized_ratio");
    expect(lines.slice(1).map(line=>line.split(",")[1])).toEqual(["AA","BB","ZZ"]);
    expect(Number(lines[1]!.split(",").at(-1))).toBeCloseTo(10/12);
    const smaller = await run({...ratio,minimum:1});
    expect(smaller.text).toBe(lines.slice(0,3).join("\n")+"\n");
    expect(smaller.info).toMatchObject({written:2,passing:2});
  });
  it("rejects even a high ratio at the threshold in an unchecked round", async () => {
    const input = header+"AA,2,1,90\nBB,3,2,6\nCC,2,0,30\n";
    const meta = {...table,rows:3,columns:[{total:7},{total:3},{total:126}]};
    const {text,info} = await run({...ratio,later:2,minimum:1},input,meta);
    expect(info).toMatchObject({passing:1,written:1});
    expect(text.trim().split("\n")[1]).toMatch(/^1,BB,3,2,6,/);
    const empty = await run({...ratio,later:2,minimum:2},input,meta);
    expect(empty.info.written).toBe(0);
    expect(empty.text.trim().split("\n")).toHaveLength(1);
  });
  it("orders close integer ratios exactly", async () => {
    const input = header+"AA,4000000001,4000000000,1\nBB,4000000002,4000000001,1\n";
    const r = await run(ratio,input,{...table,rows:2,columns:[{total:8000000003},{total:8000000001},{total:2}]});
    expect(r.text.split("\n")[1]).toMatch(/^1,BB,/);
  });
  it("matches a complete reference sort for filtered Top 100, including cutoff ties",async()=>{
    const entries = Array.from({length:3200},(_,i)=>({
      id:String.fromCharCode(65+Math.floor(i/676),65+Math.floor(i/26)%26,65+i%26),
      a:i%13+1, b:(i*31)%83, c:i%3
    })).reverse();
    const input = header+entries.map(r=>[r.id,r.a,r.b,r.c].join(",")+"\n").join("");
    const columns = (["a","b","c"] as const).map(k=>({total:entries.reduce((n,r)=>n+r[k],0)}));
    const {text,info} = await run(ratio,
      input,{...table,rows:entries.length,columns});
    const expected = entries.filter(x=>x.a>0 && x.b>0 && x.c>0).sort((x,y)=>y.b*x.a-x.b*y.a ||
      (x.id<y.id ? -1 : x.id>y.id ? 1 : 0)).slice(0,100);
    expect(info.written).toBe(100);
    expect(text.trim().split("\n").slice(1).map(s=>s.split(",")[1])).toEqual(expected.map(x=>x.id));
  });
  it("refuses corrupt tables and invalid options",async()=>{
    for(const text of [header+source.slice(0,-1), header+source.replace(",3,",",4,"), "bad\n"+source,
      header+source.replace("ZZ","=Z"),header+source.replace(",2,",",-1,"),header+source+"extra\n"])
      await expect(run(filtered,text)).rejects.toThrow();
    for (const indices of [{earlier:1,later:1},{earlier:2,later:1},{earlier:0,later:3}])
      await expect(run({...ratio,...indices})).rejects.toThrow();
    for (const minimum of [null,undefined,-1,0.5,NaN])
      await expect(run({...ratio,minimum} as Selection)).rejects.toThrow();
    await expect(run({...filtered,minimum:-1})).rejects.toThrow();
    await expect(run(ratio,header+source,{...table,columns:[{total:0},...table.columns.slice(1)]})).rejects.toThrow();
  });
  it("propagates cancellation and write errors",async()=>{
    const abort=new AbortController();
    const data=new Blob([header,source]);
    await expect(exportCounts(data,table,ratio,"x.csv",async()=>abort.abort(),abort.signal,()=>{})).rejects.toThrow();
    await expect(exportCounts(data,table,filtered,"x.csv",async()=>{throw Error("full");},
      new AbortController().signal,()=>{})).rejects.toThrow("full");
  });
});

describe("independent tables from one completed run", () => {
  const dnaHeader = "DNA_Seq,Peptide_Seq,Count_A,Count_B,Count_C\n";
  const dna = dnaHeader + "AAA,K,1,2,2\nAAG,K,3,3,4\nTTT,F,2,4,2\n";
  const columns = [{total:6},{total:9},{total:8}];
  const meta: TableCheck = {level:"DNA",samples:["A","B","C"],rows:3,columns};
  it("keeps paired labels and applies each threshold to its own original counts",async()=>{
    const all = await run({...filtered,minimum:0},dna,meta);
    expect(all.text).toBe(dna);
    const subset = await run(filtered,dna,meta);
    expect(subset.text).toBe(dnaHeader+"AAG,K,3,3,4\nTTT,F,2,4,2\n");
    const top = await run({...ratio,minimum:1},dna,meta);
    expect(top.info).toMatchObject({level:"DNA",passing:2,written:2});
    expect(top.text.split("\n")[0]).toBe("Rank,DNA_Seq,Peptide_Seq,Count_A,Count_B,Count_C,Normalized_ratio");
    expect(top.text.split("\n")[1]).toMatch(/^1,TTT,F,2,4,2,/);
    const peptide = header+"K,4,5,6\nF,2,4,2\n";
    const peptideMeta = {...meta,level:"Peptide" as const,rows:2};
    const peptideTop = await run({...ratio,minimum:2},peptide,peptideMeta);
    expect(peptideTop.info).toMatchObject({level:"Peptide",passing:1,written:1});
    expect(peptideTop.text.split("\n")[1]).toMatch(/^1,K,4,5,6,/);
    await expect(run(filtered,peptide,meta)).rejects.toThrow(/header/);
    await expect(run(filtered,dna,peptideMeta)).rejects.toThrow(/header/);
    await expect(run(filtered,dna.replace("AAA","A!A"),meta)).rejects.toThrow(/DNA identifier/);
  });
});
