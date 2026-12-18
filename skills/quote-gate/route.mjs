#!/usr/bin/env node
// Proposes one route. Usage, from the folder that holds tickets/ and queues.json:
//   node skills/quote-gate/route.mjs <ticket-id> <queue> <quote...>
// Accepted routes go to out/routes.jsonl. Every attempt goes to out/attempts.jsonl.
// After MAX_ATTEMPTS rejected quotes the ticket is sent to needs-human.
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { checkRoute, loadQueues, loadTickets, MAX_ATTEMPTS, readJsonl, trimQuote } from "./gate.mjs";

const root = process.env.QUOTE_GATE_ROOT ?? process.cwd();
const outDir = path.join(root, "out");
const [ticket, queue, ...rest] = process.argv.slice(2);
const quote = rest.join(" ");

if (!ticket || !queue) {
  console.log("usage: node skills/quote-gate/route.mjs <ticket-id> <queue> <quote...>");
  process.exit(2);
}

const tickets = loadTickets(path.join(root, "tickets"));
const queues = loadQueues(path.join(root, "queues.json"));
mkdirSync(outDir, { recursive: true });
const routesFile = path.join(outDir, "routes.jsonl");
const attemptsFile = path.join(outDir, "attempts.jsonl");
const routes = readJsonl(routesFile);
const routed = new Set(routes.map((r) => r.ticket));
const rejectedBefore = readJsonl(attemptsFile).filter((a) => a.ticket === ticket && a.verdict === "rejected").length;
const at = new Date().toISOString();
const write = (file, record) => appendFileSync(file, `${JSON.stringify(record)}\n`);

if (routed.has(ticket)) {
  console.log(`DONE ${ticket} is already routed; move on to the next ticket.`);
  process.exit(1);
}

const reasons = checkRoute({ ticket, queue, quote }, { tickets, queues, routed });
const attempt = rejectedBefore + 1;
write(attemptsFile, { ticket, queue, quote, attempt, verdict: reasons.length ? "rejected" : "accepted", reasons, at });

if (reasons.length === 0) {
  write(routesFile, { ticket, queue, quote: trimQuote(quote), attempt, at });
  console.log(`ACCEPTED ${ticket} -> ${queue}`);
  process.exit(0);
}

if (!tickets.has(ticket)) {
  console.log(`REJECTED ${ticket}: ${reasons.join("; ")}.`);
  console.log("Check the ticket id: ids look like T-001, as in the file names in tickets/.");
  process.exit(1);
}

if (attempt >= MAX_ATTEMPTS) {
  write(routesFile, { ticket, queue: "needs-human", quote: null, attempt, at, reason: `gate rejected ${attempt} quotes` });
  console.log(`REJECTED ${ticket}: ${reasons.join("; ")}.`);
  console.log(`${ticket} goes to needs-human. Move on to the next ticket.`);
  process.exit(1);
}

console.log(`REJECTED ${ticket}: ${reasons.join("; ")}.`);
console.log(`Read ${ticket} again and retry once (${MAX_ATTEMPTS - attempt} attempt left).`);
process.exit(1);
