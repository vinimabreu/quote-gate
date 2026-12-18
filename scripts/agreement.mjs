#!/usr/bin/env node
// Compares the gate's final routes with a reference routing.
// Usage: node scripts/agreement.mjs <run-folder> [reference.json]
// The run folder holds routes.jsonl and attempts.jsonl, directly or inside out/.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJsonl } from "../skills/quote-gate/gate.mjs";

const runDir = process.argv[2] ?? process.cwd();
const refFile = process.argv[3] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "test", "reference-routes.json");
const reference = new Map(JSON.parse(readFileSync(refFile, "utf8")).map((r) => [r.ticket, r.queue]));
const dataDir = existsSync(path.join(runDir, "routes.jsonl")) ? runDir : path.join(runDir, "out");
const routes = new Map(readJsonl(path.join(dataDir, "routes.jsonl")).map((r) => [r.ticket, r]));
const attempts = readJsonl(path.join(dataDir, "attempts.jsonl"));

let same = 0;
const diff = [];
for (const [ticket, queue] of reference) {
  const got = routes.get(ticket)?.queue ?? "(not routed)";
  if (got === queue) same++;
  else diff.push(`${ticket}: reference ${queue}, run ${got}`);
}
const rejected = attempts.filter((a) => a.verdict === "rejected");
console.log(`agreement ${same}/${reference.size}; proposed ${attempts.length}; rejected ${rejected.length}`);
for (const line of diff) console.log(`  ${line}`);
for (const a of rejected) console.log(`  rejected ${a.ticket} ${a.queue}: ${a.reasons.join("; ")} | ${a.quote}`);
