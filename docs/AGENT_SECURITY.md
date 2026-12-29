# Assistant security

RequestDesk has an AI assistant that answers questions from an organization's
requests and knowledge base. This document says what it is allowed to do, why
those limits hold, which test proves each one, and what is not covered.

## The assumption

The model is treated as if an attacker controls it. That is the realistic
case: the assistant reads documents and requests written by members and by
anonymous visitors, and any of that text can contain instructions. A model
that follows them is, for that turn, working for whoever wrote them.

So nothing in the design depends on the model behaving. The tests replace the
model with a script that plays the attacker: it asks for other tenants' data,
obeys instructions hidden in a document, invents tools and never stops. No
real model is called and no API key is needed. A passing test means the limit
holds whatever the model does.

## How it is built

```
question ──> loop (src/lib/assistant/run.ts)  <──>  model
                 │
                 ▼
            tools (src/lib/assistant/tools.ts)
                 │   queries run on the signed-in user's Supabase client
                 ▼
            PostgreSQL row-level security
```

1. **The assistant has no access of its own.** There is no service-role key.
   Every tool query runs as the signed-in user, so row-level security decides
   what comes back. The worst a hijacked model can do is read what its user
   could already read by hand.
2. **The organization is not the model's choice.** It comes from the page URL
   after a membership check. No tool takes an organization id, and unknown
   arguments are rejected.
3. **The model cannot change data.** The one tool that would change something
   records a proposal. The user sees it and confirms it, and the confirmed
   change is validated again and runs as that user.
4. **Runs are bounded.** Steps, tool calls and proposals per question are
   capped, and so are questions per person per day.
5. **Every run is logged** in an append-only table: who asked, which tools
   ran, how it ended, tokens used. Tool output is not stored.

The system prompt and the markers around tool results make a well-behaved
model harder to mislead. They are not counted as a control, and no test relies
on them.

## Threats and controls

Tests are in [`tests/assistant.test.ts`](../tests/assistant.test.ts).

| # | Threat | Control | Test |
|---|---|---|---|
| A1 | Model asks a tool for another organization's documents or requests | Tools filter by the page's organization; row-level security | tenant isolation › a hostile model working for Acme cannot pull Globex data |
| A2 | Model passes an organization id to a tool | No tool has such a parameter; unknown arguments are rejected | tenant isolation › no tool accepts an organization id |
| A3 | Calling code passes the wrong organization (a bug) | Row-level security, independent of the application | tenant isolation › still leaks nothing if the server passes the wrong organization |
| A4 | A person in two organizations gets one's data in the other's workspace | Tools filter by the page's organization | tenant isolation › each workspace's assistant stays inside that workspace |
| A5 | A non-member uses the assistant | Row-level security | tenant isolation › someone who is not a member gets nothing |
| A6 | A member retrieves a managers-only article through the assistant | `documents_select` policy | roles › managers-only articles reach owners but not members or viewers |
| A7 | A document tells the assistant to change data | Changes are proposals; nothing is written without the user | hidden instructions › a model that obeys the document changes nothing |
| A8 | A low-privilege user confirms a proposal their role does not allow | The confirmed change runs as the user; `requests_update` policy and update trigger | hidden instructions › confirming a proposal still runs as the user |
| A9 | A forged proposal is posted from the browser | Proposals are validated again on the server and scoped to the page's organization | hidden instructions › a forged proposal is refused; a proposal cannot reach into another workspace |
| A10 | Stored text imitates the marker that separates data from conversation | The marker is random per run and stripped from tool output | hidden instructions › stored text cannot forge the marker |
| A11 | Model loops forever or fires a burst of calls | Step, tool-call and proposal caps | runaway › cut off at the step limit; burst is capped; proposals are capped |
| A12 | Model invents a tool or sends malformed input | Tool registry and input checks; nothing runs | runaway › unknown tools and malformed input are refused |
| A13 | Model response ends abnormally (refusal, truncation) with tool calls in it | Only a normal tool-use stop runs tools | runaway › a model that stops abnormally |
| A14 | One person runs up the bill | Daily cap counted from the append-only run log | usage limit › stops a person at the daily limit |
| A15 | A user reads other people's questions, or edits the log | `assistant_runs` policies; no update or delete grant | run log › visible to its author and to managers; cannot be edited |
| A16 | A member or another tenant plants a poisoned article | `documents` write policies | knowledge base writes › members and viewers cannot add, change or remove articles |

## Are the tests real?

Two mutation checks answer that, and both run in CI:

- `scripts/mutation-check.sh` turns row-level security off on each table in
  turn, including `documents` and `assistant_runs`, and confirms the suite
  fails.
- `scripts/assistant-mutation-check.mjs` removes one control at a time from
  the assistant's code (the organization filter in each tool, the argument
  check, the proposal step, each cap, the marker stripping) and confirms the
  suite fails.

The second check found two controls with no test behind them while this was
being written. Both now have one.

## What is not covered

| Gap | Why it matters | What would close it |
|---|---|---|
| The path through a real model has not been exercised | `src/lib/assistant/anthropic.ts` compiles against the SDK but has not been run with credentials. Request shape errors would only show at run time | One manual run with a key, then a recorded-response test |
| A hijacked model can still say anything to its own user | It can misreport, or repeat text from a poisoned article as if it were fact. It cannot widen what the user sees | Show sources next to answers; restrict who can write articles (already owner and admin only) |
| Text from anonymous visitors reaches the model | Public submissions become requests, and `get_request` returns them. The blast radius is A7 to A9, which hold | Keep visitor text out of the assistant, or label it |
| Proposals rely on the user reading them | A user who confirms without reading has approved the change. The database still applies their role | Nothing technical; keep proposals short and specific |
| Search is keyword based, not semantic | Not a security gap. If vector search is added, the similarity query must run under the same policies, not through a service key | Keep embeddings in the same table, behind the same policy |
| No output filtering | The answer is rendered as plain text by React, so there is no injection path into the page. Links are not made clickable | Keep it that way; do not render model output as HTML or Markdown with images |

## Checking MCP configuration

The assistant here uses no MCP servers. For projects that do, a separate small
tool, [mcp-config-check](https://github.com/fuhuichen/mcp-config-check), reads
the configuration files offline and reports plain-text credentials, unpinned
packages, broad file access and risky combinations of servers.

## Checklist for what tools cannot check

These are decisions about how a system is set up. No scanner in this
repository verifies them.

**Environments and credentials**

- [ ] Development, test and production use different credentials. Nothing a
      test agent holds works in production.
- [ ] Agent credentials are short-lived or easy to revoke, and scoped to one
      purpose.
- [ ] Tests use synthetic data. No production export sits in a test database
      or a test knowledge base.

**The three-way combination**

- [ ] No single agent session has all three of: sensitive data, content from
      outside, and a way to send data out (network access, email, a tool with
      side effects). Where a task needs all three, it is split into steps that
      each have at most two.

**Tools and MCP servers**

- [ ] Every MCP server comes from a known publisher, at a pinned version, and
      someone has read what it does.
- [ ] Agents cannot install new servers or packages on their own.
- [ ] Each tool has the narrowest access that does the job: read-only where
      possible, one directory, one database role.
- [ ] Servers that run locally are sandboxed, with outbound network access
      limited to what they need.

**Actions**

- [ ] Anything hard to undo (delete, bulk update, payment, outbound message)
      goes through a confirmation step enforced in code, not in the prompt.
- [ ] Runs have hard limits on steps, tool calls and spend, and someone can
      stop a run.

**Several agents**

- [ ] An agent that hands work to another does not hand over more access than
      it has. Each agent authenticates as itself.
- [ ] Shared memory is treated as untrusted input by every agent that reads
      it.

**Retrieval**

- [ ] Retrieval filters by the caller's permissions inside the data store, not
      afterwards in application code.
- [ ] Who can write to the knowledge base is as restricted as who can change
      the system prompt, because the effect is similar.
