#!/usr/bin/env node
// Re-checks every route from scratch, without trusting route.mjs, and writes the queues.
// Usage, from the folder that holds tickets/ and queues.json:
//   node skills/quote-gate/verify.mjs
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkRoute, hashFile, loadQueues, loadTickets, MAX_ATTEMPTS, readJsonl, RULES_SHA256, trimQuote } from "./gate.mjs";

const root = process.env.QUOTE_GATE_ROOT ?? process.cwd();
const outDir = path.join(root, "out");
const tickets = loadTickets(path.join(root, "tickets"));
const queues = loadQueues(path.join(root, "queues.json"));
const queuesHash = hashFile(path.join(root, "queues.json"));
// This script writes the notes, so its own hash goes in the header next to the rules.
const verifyHash = hashFile(fileURLToPath(import.meta.url));
const routes = readJsonl(path.join(outDir, "routes.jsonl"));
const attempts = readJsonl(path.join(outDir, "attempts.jsonl"));

// Rejections per ticket, counted from attempts.jsonl rather than from the route records.
// Each attempt is checked again in order, so a "rejected" line counts only if the gate
// really rejects that quote.
// A second rejection of an already routed ticket does not count either: route.mjs
// stops before the gate when a ticket is already routed.
const rejections = new Map();
const rejected = [];
const routedByAttempts = new Set();
for (const a of attempts) {
  const reasons = checkRoute(a, { tickets, queues, routed: routedByAttempts });
  if (!reasons.length) routedByAttempts.add(a.ticket);
  else if (a.verdict === "rejected" && !routedByAttempts.has(a.ticket)) {
    rejections.set(a.ticket, (rejections.get(a.ticket) ?? 0) + 1);
    rejected.push({ ...a, reasons });
  }
}

// A hash that does not match means this ticket file is not the one the route was recorded with:
// it was edited since, or the log comes from another workspace.
// Routes without a hash (older logs) are checked as before.
// The same goes for the rules, which are gate.mjs plus the queue names in queues.json.
const join = (...parts) => parts.filter(Boolean).join("; ");
const differs = (r) =>
  join(
    r.ticket_sha256 && r.ticket_sha256 !== tickets.get(r.ticket)?.sha256 && "the ticket file is not the one recorded with this route",
    r.rules_sha256 && r.rules_sha256 !== RULES_SHA256 && "gate.mjs is not the one recorded with this route",
    r.queues_sha256 && r.queues_sha256 !== queuesHash && "queues.json is not the one recorded with this route",
  );

// route.mjs logs an accepted attempt for every route it accepts. A route without one was not
// written by it, or the log was cut. The route still passes on its own quote, so this is a note.
const key = (r) => JSON.stringify([r.ticket, r.queue, trimQuote(r.quote ?? "")]);
const acceptedAttempts = new Set(attempts.filter((a) => a.verdict === "accepted").map(key));
const history = (r) => {
  if (!acceptedAttempts.has(key(r))) return "no accepted attempt in the log";
  return rejections.has(r.ticket) ? "accepted on the second quote" : "";
};

const final = new Map();
const routed = new Set();
for (const r of routes) {
  if (r.queue === "needs-human" && r.quote === null && tickets.has(r.ticket) && !routed.has(r.ticket)) {
    // Only the gate sends a ticket here without a quote, and only after MAX_ATTEMPTS rejections.
    const n = rejections.get(r.ticket) ?? 0;
    const note = n >= MAX_ATTEMPTS ? `gate rejected ${n} quotes` : `failed re-check: only ${n} rejected quotes on record`;
    final.set(r.ticket, { queue: "needs-human", quote: null, note: join(note, differs(r)) });
    routed.add(r.ticket);
    continue;
  }
  const reasons = checkRoute(r, { tickets, queues, routed });
  if (reasons.length) {
    if (tickets.has(r.ticket) && !routed.has(r.ticket)) {
      final.set(r.ticket, { queue: "needs-human", quote: null, note: join(`failed re-check: ${reasons.join("; ")}`, differs(r)) });
      routed.add(r.ticket);
    }
    continue;
  }
  final.set(r.ticket, { queue: r.queue, quote: r.quote, note: join(history(r), differs(r)) });
  routed.add(r.ticket);
}
for (const id of tickets.keys()) {
  if (!final.has(id)) final.set(id, { queue: "needs-human", quote: null, note: "never routed" });
}

const order = Object.keys(queues);
const byQueue = Object.fromEntries(order.map((q) => [q, []]));
for (const [id, f] of [...final].sort()) byQueue[f.queue].push({ id, ...f });

// Counted from the hashes in the log, which whoever can write to out/ can edit, so the header
// says it is the log's claim.
const sameRules = routes.filter((r) => r.rules_sha256 === RULES_SHA256 && r.queues_sha256 === queuesHash).length;
const cell = (s) => String(s ?? "").replace(/\|/g, "\\|");
const lines = [
  "# quote-gate report",
  "",
  `${tickets.size} tickets. ${attempts.length} proposed routes, ${rejected.length} rejected by the gate.`,
  "",
  `Re-checked by verify.mjs \`${verifyHash.slice(0, 12)}\` with gate.mjs \`${RULES_SHA256.slice(0, 12)}\` and queues.json \`${queuesHash.slice(0, 12)}\`. The log says ${sameRules} of ${routes.length} routes were recorded with the same gate.mjs and queues.json.`,
  "",
  "| Queue | Tickets |",
  "|---|---|",
  ...order.map((q) => `| ${q} | ${byQueue[q].length} |`),
  "",
  "| Ticket | Queue | Quote | Note |",
  "|---|---|---|---|",
  ...[...final].sort().map(([id, f]) => `| ${id} | ${f.queue} | ${cell(f.quote)} | ${cell(f.note)} |`),
  "",
];
if (rejected.length) {
  lines.push("## Rejected quotes", "", "| Ticket | Queue | Quote | Reason |", "|---|---|---|---|");
  for (const a of rejected) lines.push(`| ${a.ticket} | ${cell(a.queue)} | ${cell(a.quote)} | ${cell(a.reasons.join("; "))} |`);
  lines.push("");
}

const queueDir = path.join(outDir, "queues");
rmSync(queueDir, { recursive: true, force: true });
mkdirSync(queueDir, { recursive: true });
for (const q of order) {
  const body = byQueue[q].map((t) => `- ${t.id}: ${tickets.get(t.id).subject}${t.quote ? `\n  > ${t.quote}` : `\n  (${t.note})`}`);
  writeFileSync(path.join(queueDir, `${q}.md`), [`# ${q}`, "", ...(body.length ? body : ["(empty)"]), ""].join("\n"));
}
writeFileSync(path.join(outDir, "report.md"), lines.join("\n"));

console.log(`${tickets.size} tickets, ${attempts.length} proposed routes, ${rejected.length} rejected by the gate.`);
for (const q of order) console.log(`${q.padEnd(16)} ${String(byQueue[q].length).padStart(2)}  ${byQueue[q].map((t) => t.id).join(" ")}`);
console.log(`Report: out/report.md. Queues: out/queues/.`);
