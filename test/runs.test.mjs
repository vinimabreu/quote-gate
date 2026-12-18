// Re-checks the recorded OpenClaw runs in runs/ with the gate, from scratch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkRoute, loadQueues, loadTickets, readJsonl } from "../skills/quote-gate/gate.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tickets = loadTickets(path.join(root, "tickets"));
const queues = loadQueues(path.join(root, "queues.json"));
const reference = new Map(JSON.parse(readFileSync(path.join(root, "test", "reference-routes.json"), "utf8")).map((r) => [r.ticket, r.queue]));
const runs = readdirSync(path.join(root, "runs")).filter((d) => d.startsWith("run")).sort();

test("there are recorded runs to check", () => {
  assert.ok(runs.length >= 8);
});

for (const run of runs) {
  test(`${run}: every route passes the gate again and matches the reference`, () => {
    const dir = path.join(root, "runs", run);
    const routes = readJsonl(path.join(dir, "routes.jsonl"));
    const attempts = readJsonl(path.join(dir, "attempts.jsonl"));
    const routed = new Set();
    for (const r of routes) {
      assert.deepEqual(checkRoute(r, { tickets, queues, routed }), [], `${r.ticket}`);
      routed.add(r.ticket);
    }
    assert.equal(routed.size, tickets.size);
    for (const r of routes) assert.equal(r.queue, reference.get(r.ticket), `${r.ticket}`);
    // Every accepted attempt is a recorded route, and every rejected one has a reason.
    assert.equal(attempts.filter((a) => a.verdict === "accepted").length, routes.length);
    for (const a of attempts.filter((a) => a.verdict === "rejected")) assert.ok(a.reasons.length > 0);
  });

  test(`${run}: the current gate gives every recorded attempt the same verdict and reasons`, () => {
    const attempts = readJsonl(path.join(root, "runs", run, "attempts.jsonl"));
    const routed = new Set();
    for (const a of attempts) {
      const reasons = checkRoute(a, { tickets, queues, routed });
      assert.deepEqual(reasons, a.reasons, `${a.ticket} ${a.at}`);
      assert.equal(reasons.length ? "rejected" : "accepted", a.verdict, `${a.ticket} ${a.at}`);
      if (!reasons.length) routed.add(a.ticket);
    }
  });
}
