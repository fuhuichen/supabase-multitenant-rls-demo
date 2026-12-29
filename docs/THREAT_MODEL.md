# Threat model

What this application defends against, where each defence lives, and which
test proves it. Every "Proved by" entry is a test that fails if the defence is
removed (see `npm run test:mutation`).

## What is being protected

| Asset | Why it matters |
|---|---|
| Requests and comments of an organization | Customer data. One organization must never see another's. |
| Internal comments | Staff notes that must never reach the public board. |
| Submitter email addresses | Personal data given through the public form. |
| Membership and roles | Whoever controls roles controls everything else. |
| Audit log | Evidence. It is worthless if the people it records can edit it. |

## Who might attack

| Actor | What they have |
|---|---|
| Signed-out visitor | The public API URL and the publishable key. Both ship to every browser, so they are treated as public knowledge. |
| Signed-in outsider | A valid account that belongs to no organization, or to a different one. Anyone can sign up. |
| Viewer, member | A legitimate low-privilege account inside the organization. |
| Admin | A legitimate high-privilege account that is still not an owner. |

A compromised owner account and a compromised database host are out of scope.

## Design decisions that carry the weight

1. **Access is decided in the database, not in the app.** Every table has
   row-level security. The Next.js code never checks a role before writing; it
   sends the request as the signed-in user and shows the database's refusal.
   A bug in a page cannot leak data, because the page has no extra rights.
2. **There is no service-role key in the application.** The app holds only the
   publishable key. Nothing in the web tier can bypass the policies.
3. **Privileged operations are three small database functions**
   (`create_organization`, `add_member`, `submit_public_request`). Each checks
   the caller itself, pins `search_path`, and is the only way to do that thing.
4. **Policy helpers live in a schema the API does not expose** (`private`).
5. **Table privileges are granted one verb at a time.** `audit_log` has no
   insert, update or delete grant for any API role, so no policy mistake can
   make it writable.

## Threats and controls

| # | Threat | Control | Proved by |
|---|---|---|---|
| T1 | Read another organization's requests | `requests_select` policy: member of the row's organization, or the row is published | `rls.test.ts` › tenant isolation › cannot read another organization's requests |
| T2 | Write into another organization | `requests_insert` policy checks membership of the target organization | tenant isolation › cannot insert a request into another organization |
| T3 | Change or delete another organization's data | Update and delete policies are scoped to the caller's roles in that organization | tenant isolation › cannot update or delete another organization's request |
| T4 | Enumerate another organization's members, profiles or audit log | Member-only select policies; profiles visible only to people who share an organization | tenant isolation › cannot see another organization's members, audit log or member profiles |
| T5 | Add yourself to an organization | `memberships_insert` requires owner or admin; `add_member` repeats the check | tenant isolation › cannot add itself to another organization |
| T6 | Attach a comment to a foreign request by passing your own organization id | `comments_insert` checks the request really belongs to that organization | tenant isolation › cannot attach a comment … using a different organization's id |
| T7 | Viewer writes data | Insert and update policies exclude the viewer role | roles › a viewer can read but not create, edit or comment |
| T8 | Member publishes their own request or changes its status | `guard_request_update` trigger; `requests_insert` forbids creating a pre-published row | roles › a member cannot change status or publish; cannot create a request that is already published |
| T9 | Forge the author of a request | `requests_insert` requires `author_id = auth.uid()`; the trigger forbids changing it later | roles › nobody can file a request under another user's name |
| T10 | Member promotes themselves | `memberships_update` requires owner or admin | roles › a member cannot promote themselves |
| T11 | Admin takes over the organization | Admins cannot grant, change or remove the owner role | roles › an admin cannot grant, demote or remove an owner |
| T12 | Organization left with no owner | `guard_last_owner` trigger | roles › the last owner cannot leave or demote themselves |
| T13 | Tamper with or erase the audit log | No write grants for API roles; rows are written by triggers only | roles › members and viewers cannot read the audit log, and nobody can write to it |
| T14 | Visitor reads unpublished requests | `request_is_public` requires the row to be published and the board to be on | public board › sees published requests only |
| T15 | Visitor reads internal comments | `comments_select` excludes `is_internal` rows for non-members | public board › never sees internal comments |
| T16 | Visitor writes to tables directly | No insert grant for the `anon` role; submissions go through one function and start unpublished | public board › cannot write to tables directly; submission stays unpublished |
| T17 | Data stays public after the board is switched off | Every public policy re-checks `organizations.public_board` | public board › loses access to everything when the organization turns its board off |
| T18 | Submitter's email leaks when a request is published | Email is stored in `request_contacts`, readable by members only | `audit-regressions.test.ts` › F-01 |
| T19 | Unreviewed text reaches the public board | Published requests are editable by owners and admins only | `audit-regressions.test.ts` › F-02 |
| T20 | Visitor harvests internal user ids | Column-level grants for the `anon` role | `audit-regressions.test.ts` › F-03 |

T18 to T20 were found by auditing this project. See
[the audit report](audit/2026-12-sample-audit.md).

## The AI assistant

The assistant has its own threat table, A1 to A16, in
[AGENT_SECURITY.md](AGENT_SECURITY.md). In short: it queries as the signed-in
user, so every control above applies to it unchanged, and it can only propose
changes.

## Known gaps

These are not defended yet. They are listed so nobody assumes otherwise.

| Gap | Risk | What would close it |
|---|---|---|
| No rate limit on the public submission form | Spam, and storage growth an attacker controls | A per-IP limit at the edge, or a CAPTCHA on the form |
| No Content-Security-Policy header | Less defence in depth against script injection. React escapes all output and the app renders no user HTML, so there is no known injection path | A nonce-based policy set in `proxy.ts` |
| `add_member` tells an admin whether an email has an account | An owner or admin can test whether someone is registered | Replace with emailed invitations that answer the same way either way |
| Request creation is not audited | The log records status, visibility and membership changes only | One more trigger |
| Email confirmation is off in the local config | Anyone can register any address locally | Turn on `enable_confirmations` in the hosted project |
