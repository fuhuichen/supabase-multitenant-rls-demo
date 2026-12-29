# RequestDesk

A multi-tenant request tracker on Next.js and Supabase, built to show one
thing properly: **tenant isolation and role-based access that you can verify
yourself**, including for the AI assistant built into it.

- 30 tests attack the running API as six different actors and check what each
  one can read and write.
- 23 more attack the AI assistant with a scripted hostile model: it asks for
  other tenants' data, obeys instructions hidden in a document, invents tools
  and never stops. See [assistant security](docs/AGENT_SECURITY.md).
- Two mutation checks confirm the tests notice when protection is removed:
  one switches row-level security off table by table, the other deletes the
  assistant's controls from its code one at a time.
- A [threat model](docs/THREAT_MODEL.md) maps every threat to the rule that
  stops it and the test that proves it.
- A [sample audit report](docs/audit/2026-12-sample-audit.md) documents three
  real flaws found in the first version, how they were reproduced, and how
  they were fixed. Supabase's built-in security advisor reported no issues on
  that version.

Stack: Next.js 16 (App Router, TypeScript), Supabase (PostgreSQL, row-level
security, Auth), Tailwind CSS, Vitest, Claude API for the assistant.

## What it does

- Organizations with four roles: owner, admin, member, viewer.
- Requests with a status workflow and comments, including internal notes.
- A public board and submission form per organization. Submissions stay
  private until staff publish them.
- Member management.
- An audit log of status, visibility and membership changes, written by
  database triggers.
- An AI assistant that answers from the organization's requests and knowledge
  base. It sees only what the person asking can see, and it proposes changes
  instead of making them.

## How access control works

1. **The database decides.** Every table has row-level security. The Next.js
   code never checks a role before writing. It acts as the signed-in user and
   shows whatever the database answers.
2. **No service-role key.** The application holds only the publishable key, so
   no bug in the web tier can bypass a policy.
3. **Three privileged functions**, each checking its caller:
   `create_organization`, `add_member`, `submit_public_request`.
4. **Least privilege on tables.** For example, no API role has any write grant
   on `audit_log`.

5. **The assistant gets no access of its own.** Its tools query as the
   signed-in user, so the same policies apply to it. The model is assumed to
   be hostile; see [assistant security](docs/AGENT_SECURITY.md).

The schema is in [`supabase/migrations`](supabase/migrations).

## Run it

Needs Node.js 22 or later and Docker.

```
npm install
npm run db:start      # local Supabase in Docker
cp .env.example .env.local
npx supabase status   # copy the publishable key into .env.local
npm run dev
```

Open http://localhost:3000, create an account, then create an organization.
The public board is at `/b/<your-url-name>`.

The assistant page needs Claude API credentials on the server
(`ANTHROPIC_API_KEY` in `.env.local`). Without them the page loads and
questions are disabled. The tests do not need them.

## Test it

```
npm test              # 53 tests: 30 on access control, 23 on the assistant
npm run test:mutation # proves the tests fail when protection is removed
```

The tests use only the publishable key and ordinary user sessions, the same
access a real attacker has.

## Using it as a starting point

The organization, membership, role and audit-log parts are generic. To build
something else on top, replace the `requests` and `comments` tables with your
own, copy the policy pattern (`private.is_member`, `private.has_role`), and
extend the tests with the new tables before writing any pages.

## Known gaps

Listed in the [threat model](docs/THREAT_MODEL.md#known-gaps). The main ones:
no rate limit on the public form, no Content-Security-Policy header, and
members are added directly by email instead of by invitation.

## License

MIT
