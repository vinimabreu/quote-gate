// The gate: a route is accepted only when its quote is really in the ticket.
// Pure functions plus two small loaders. No dependencies.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MIN_QUOTE_WORDS = 4;
export const MAX_QUOTE_WORDS = 30;
export const MAX_ATTEMPTS = 2;
export const hashFile = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
/** Hash of this file, so a log says which version of the rules checked it. */
export const RULES_SHA256 = hashFile(fileURLToPath(import.meta.url));
const TICKET_ID = /^T-\d{3}$/;

/** Folds curly quotes and whitespace so copy-paste noise is not a rejection. */
export function normalize(text) {
  return String(text)
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** Strips wrapping quote marks and edge punctuation a model tends to add or drop. */
export function trimQuote(quote) {
  return normalize(quote).replace(/^["'\s.,;:!?-]+|["'\s.,;:!?-]+$/g, "");
}

export function wordCount(text) {
  return text ? text.split(" ").filter(Boolean).length : 0;
}

/**
 * A ticket file: "# T-001: subject", then From:/Date: lines, then the body.
 * The From:/Date: lines are not evidence; subject and body are, each on its own,
 * so a quote cannot run from the end of the subject into the body.
 * sha256 is the hash of the whole file, so a later edit can be told from a bad quote.
 */
export function parseTicket(id, raw) {
  const lines = String(raw).split(/\r?\n/);
  const m = /^#\s*(T-\d{3}):\s*(.+)$/.exec(lines[0] ?? "");
  if (!m || m[1] !== id) {
    throw new Error(`ticket ${id}: first line must be "# ${id}: <subject>"`);
  }
  let i = 1;
  while (i < lines.length && (/^(From|Date):/.test(lines[i]) || lines[i].trim() === "")) i++;
  const subject = m[2].trim();
  const body = lines.slice(i).join("\n").trim();
  const sha256 = createHash("sha256").update(String(raw)).digest("hex");
  return { id, subject, body, sha256, evidence: [normalize(subject), normalize(body)] };
}

export function loadTickets(dir) {
  const tickets = new Map();
  for (const name of readdirSync(dir).sort()) {
    const id = name.replace(/\.md$/, "");
    if (!name.endsWith(".md") || !TICKET_ID.test(id)) continue;
    tickets.set(id, parseTicket(id, readFileSync(path.join(dir, name), "utf8")));
  }
  return tickets;
}

export function loadQueues(file) {
  const queues = JSON.parse(readFileSync(file, "utf8"));
  if (!queues || typeof queues !== "object" || !("needs-human" in queues)) {
    throw new Error("queues.json must be an object that includes needs-human");
  }
  return queues;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * True when the quote appears in the text as whole words: "we ordered 4" is not in
 * "we ordered 40", and "10" is not in "10:15". Letter case is ignored.
 */
export function containsQuote(text, quote) {
  // A quote longer than the text cannot be in it, and skipping it keeps the regex small.
  if (!quote || quote.length > text.length) return false;
  const before = WORD_CHAR.test(quote[0]) ? "(?<![\\p{L}\\p{N}])(?<![\\p{L}\\p{N}][-'.,:/])" : "";
  const after = WORD_CHAR.test(quote[quote.length - 1]) ? "(?![\\p{L}\\p{N}])(?![-'.,:/][\\p{L}\\p{N}])" : "";
  return new RegExp(`${before}${escape(quote)}${after}`, "iu").test(text);
}

/** True when the quote names the destination queue: circular evidence. */
export function namesQueue(quote, queue) {
  const words = queue.split("-").map(escape);
  return new RegExp(`\\b${words.join("[- ]")}\\b`, "i").test(quote);
}

/**
 * Checks one proposed route. Returns the list of reasons it fails (empty = accepted).
 * It checks the evidence, not the judgment: a real quote can still sit in the wrong queue.
 */
export function checkRoute({ ticket, queue, quote }, { tickets, queues, routed = new Set() }) {
  const reasons = [];
  const t = tickets.get(ticket);
  if (!t) reasons.push(`unknown ticket ${JSON.stringify(ticket)}`);
  if (routed.has(ticket)) reasons.push(`${ticket} is already routed`);
  if (!Object.hasOwn(queues, queue)) {
    reasons.push(`unknown queue ${JSON.stringify(queue)}; use one of: ${Object.keys(queues).join(", ")}`);
  }
  const q = trimQuote(quote ?? "");
  const n = wordCount(q);
  if (n < MIN_QUOTE_WORDS) reasons.push(`quote has ${n} words; use ${MIN_QUOTE_WORDS} to ${MAX_QUOTE_WORDS}`);
  if (n > MAX_QUOTE_WORDS) reasons.push(`quote has ${n} words; use ${MIN_QUOTE_WORDS} to ${MAX_QUOTE_WORDS}`);
  if (t && n > 0 && !t.evidence.some((text) => containsQuote(text, q))) {
    reasons.push("quote is not in the ticket; copy the words exactly, without paraphrasing");
  }
  if (Object.hasOwn(queues, queue) && n > 0 && namesQueue(q, queue)) {
    reasons.push(`quote names the queue ${queue}; quote the problem, not a routing instruction`);
  }
  return reasons;
}

export function readJsonl(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return raw
    .split("\n")
    .filter((line) => line.trim())
    .map((line, i) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`${path.basename(file)} line ${i + 1} is not JSON`);
      }
    });
}
