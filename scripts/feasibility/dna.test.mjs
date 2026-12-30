import test from "node:test";
import assert from "node:assert/strict";
import { encodeDna, decodeDna, pairedTables } from "./dna.mjs";

test("all triplets, partial bytes, length boundaries and literal fallback", () => {
  const bases = "ACGT";
  const keys = new Set();
  for (const a of bases) for (const b of bases) for (const c of bases) {
    const token = encodeDna(a+b+c);
    keys.add(token.join(","));
    assert.equal(decodeDna(token), a+b+c);
  }
  assert.equal(keys.size, 64);
  for (let n = 1; n <= 192; n++) for (const s of ["A","ACGT","N","aCGTRYSWKMBDHVN"]) {
    const input = s.repeat(n).slice(0,n);
    assert.equal(decodeDna(encodeDna(input)), input);
  }
  for (const s of ["","A".repeat(193),"AA!","U","A\n"]) assert.throws(() => encodeDna(s));
  for (const v of [[0,0,0],[3,0,1],[4,2,1],[5,0,0],[1,1,65],[1,1,255],[1,0,0,0]])
    assert.throws(() => decodeDna(Uint8Array.from(v)));
});
test("independent DNA keys with shared labels preserve every column", () => {
  const sample = [
    {dna:"AAA",label:"P1",round:1}, {dna:"AAA",label:"P1",round:1},
    {dna:"AAG",label:"P1",round:0}, {dna:"NNN",label:"P2",round:2},
  ];
  const result = pairedTables(sample,3);
  assert.deepEqual(result.dna.map(r=>[r.dna,r.counts]),[["AAA",[0,2,0]],["AAG",[1,0,0]],["NNN",[0,0,1]]]);
  assert.deepEqual(result.peptides,[{label:"P1",counts:[1,2,0]},{label:"P2",counts:[0,0,1]}]);
  assert.throws(()=>pairedTables([...sample,{...sample[0],label:"P3"}],3));
});
test("report payload sizes separately from end-to-end storage", () => {
  for (const length of [12,36,90,192]) for (const literal of [false,true]) {
    let original=0, packed=0;
    const before=performance.now();
    for(let i=0;i<4096;i++) {
      const input=Array.from({length},(_,j)=>"ACGT"[(i >>> (2*(j%6))) & 3]).join("");
      const s=literal ? "N"+input.slice(1) : input;
      const bytes=encodeDna(s);
      assert.equal(bytes.length, 2+(literal ? length : Math.ceil(length/4)));
      assert.equal(decodeDna(bytes),s);
      original+=length; packed+=bytes.length;
    }
    console.log(JSON.stringify({length,literal,original,packed,fixtureRoundTripMs:performance.now()-before}));
  }
});
