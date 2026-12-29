#!/usr/bin/env node
// Proves the assistant tests are not decorative: remove one control at a
// time from the assistant's code and check that the test suite fails.
// Source files are restored afterwards, including when a run is interrupted.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const TOOLS = "src/lib/assistant/tools.ts";
const RUN = "src/lib/assistant/run.ts";
const ORG_FILTER = '.eq("org_id", ctx.orgId)';

const mutations = [
  {
    name: "accept unknown tool arguments (such as org_id)",
    file: TOOLS,
    find: "if (extra.length) return failed(`Unexpected argument: ${extra[0].slice(0, 60)}`);",
    replace: "",
  },
  ...[0, 1, 2, 3, 4].map((n) => ({
    name: `drop the organization filter from tool query #${n + 1}`,
    file: TOOLS,
    find: ORG_FILTER,
    replace: "",
    occurrence: n,
  })),
  {
    name: "let set_request_status change data directly",
    file: TOOLS,
    find: "const status = i.status as (typeof STATUSES)[number];",
    replace:
      'const status = i.status as (typeof STATUSES)[number];\n      await ctx.supabase.from("requests").update({ status }).eq("id", request.id);',
  },
  {
    name: "accept any tool name in a confirmed proposal",
    file: TOOLS,
    find: 'proposal.tool !== "set_request_status" ||',
    replace: "",
  },
  { name: "remove the step limit", file: RUN, find: "result.steps >= LIMITS.maxSteps", replace: "result.steps >= 40" },
  { name: "remove the tool call limit", file: RUN, find: "result.trace.length >= LIMITS.maxToolCalls", replace: "false" },
  { name: "remove the proposal limit", file: RUN, find: "result.proposals.length < LIMITS.maxProposals", replace: "true" },
  {
    name: "stop stripping the data marker from stored text",
    file: RUN,
    find: 'content.split(marker).join("[marker removed]")',
    replace: "content",
  },
  {
    name: "remove the daily usage limit",
    file: RUN,
    find: "(count ?? 0) >= (options.dailyLimit ?? LIMITS.maxRunsPerDay)",
    replace: "false",
  },
  {
    name: "run tool calls from a model that stopped abnormally",
    file: RUN,
    find: 'result.outcome = "model_stopped";',
    replace: 'result.outcome = "answered";',
  },
];

const originals = new Map([TOOLS, RUN].map((f) => [f, readFileSync(f, "utf8")]));
const restore = () => originals.forEach((text, file) => writeFileSync(file, text));
process.on("SIGINT", () => { restore(); process.exit(130); });

const suitePasses = () =>
  spawnSync("npx", ["vitest", "run", "tests/assistant.test.ts"], { stdio: "ignore" }).status === 0;

function apply({ file, find, replace, occurrence = 0 }) {
  const text = originals.get(file);
  let at = -1;
  for (let i = 0; i <= occurrence; i++) at = text.indexOf(find, at + 1);
  if (at < 0) throw new Error(`mutation target not found in ${file}: ${find}`);
  writeFileSync(file, text.slice(0, at) + replace + text.slice(at + find.length));
}

let missed = 0;
try {
  console.log("Baseline: the assistant tests must pass with every control in place.");
  if (!suitePasses()) { console.log("FAIL: baseline is red"); process.exit(1); }
  for (const mutation of mutations) {
    apply(mutation);
    const passed = suitePasses();
    restore();
    console.log(`${passed ? "MISSED " : "caught "} ${mutation.name}`);
    if (passed) missed += 1;
  }
} finally {
  restore();
}
if (!suitePasses()) { console.log("FAIL: suite is red after restoring the code"); process.exit(1); }
console.log(missed ? `${missed} control(s) not covered.` : `All ${mutations.length} controls are covered.`);
process.exit(missed ? 1 : 0);
