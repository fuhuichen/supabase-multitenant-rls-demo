# Access-control audit: RequestDesk

| | |
|---|---|
| Report date | 28 December 2026 |
| Application | RequestDesk, a multi-tenant request tracker (Next.js 16, Supabase, PostgreSQL) |
| Version reviewed | Migration `20261228000000_init.sql` and the application code of the same date |
| Environment | Local Supabase stack, synthetic data only |
| Retest | Same day, after migration `20261229000000_audit_fixes.sql` |

> **About this document.** This is a sample report. I wrote the application
> and then audited it, so it is not an independent audit, and it should not be
> read as one. It is published to show the method, the level of evidence and
> the report format I use on client work. The findings are real: each one was
> reproduced against the running system before it was fixed, and each has a
> test in this repository.

## Summary

The application keeps organizations apart correctly. I could not read, change
or delete one organization's data from another, in any role.

I found three problems, all at the edge between private data and the public
board. The most serious one exposed the email address of anyone who used the
public form, as soon as staff published their request. All three are fixed and
retested.

| ID | Finding | Severity | Status |
|---|---|---|---|
| F-01 | Submitter's email is readable by anyone once the request is published | High | Fixed, retested |
| F-02 | A member can rewrite a request after staff published it | Medium | Fixed, retested |
| F-03 | Signed-out visitors can read internal user ids | Low | Fixed, retested |
| F-04 | No rate limit on the public submission form | Low | Open, accepted for now |
| F-05 | No Content-Security-Policy header | Low | Open, accepted for now |
| F-06 | Admins can test whether an email address has an account | Informational | Open, accepted for now |
| F-07 | Weak password rules and missing security headers | Low | Fixed |

**Supabase's own security advisor reported no issues** on the version that
contained F-01, F-02 and F-03. That is expected: the advisor checks that
protection is switched on and structured safely. It cannot know that an email
address should stay private after a row becomes public. Findings of this kind
only appear when someone tests what each role can actually do.

## Scope

In scope: the database schema, row-level security policies, triggers and
functions; the table privileges of the `anon` and `authenticated` roles; the
Next.js server actions and pages; the Supabase auth settings in
`supabase/config.jsonc`.

Out of scope: the hosting platform, denial of service, the Supabase platform
itself, and anything requiring a compromised owner account.

## Method

1. **Inventory.** Listed every table, policy, trigger, function and grant, and
   every place the application reads or writes.
2. **Automated checks.** Ran `supabase db advisors --type security --level info`.
   Result: no issues.
3. **Access matrix.** Wrote down what each of six actors should be able to do
   with each table: signed-out visitor, signed-in outsider, viewer, member,
   admin, owner.
4. **Attack testing.** For every cell of that matrix, made the request through
   the public API with that actor's session and compared the result with the
   expectation. No service-role key was used at any point, so the results are
   what a real attacker would get.
5. **Verifying the tests.** Switched row-level security off on each of the
   seven tables in turn and confirmed the test suite failed every time
   (`npm run test:mutation`). A suite that stays green with protection off
   proves nothing.
6. **Retest.** After the fixes, reran everything. 30 of 30 tests pass.

## Findings

### F-01 Submitter's email is readable by anyone once the request is published

**Severity: High.** Personal data of people outside the organization is
exposed to the whole internet, without any login.

**What happens.** The public form lets a visitor leave an email address and
tells them only staff can see it. The address was stored in
`requests.contact_email`. While the request is unpublished, only members can
read the row. When staff tick "Show on public board", the policy
`requests_select` makes the whole row readable by everyone, and the email
address is part of that row.

The public page does not display the address, so nobody would notice in the
browser. The API returns it to anyone who asks.

**How to reproduce** (before the fix):

1. Submit a request through `/b/<slug>` with an email address.
2. As an owner, publish it.
3. With only the publishable key and no login:
   `GET /rest/v1/requests?select=*&id=eq.<id>`
4. The response contains `contact_email`.

The same request also succeeds for any signed-in user from another
organization.

**Root cause.** Row-level security decides which rows a caller sees, not which
columns. A table that mixes public and private columns in one row will leak
the private ones the moment the row becomes visible.

**Fix.** The address moved to a new table, `request_contacts`, readable only by
members of the organization. `requests.contact_email` was dropped and
`submit_public_request` writes to the new table.

**Retest.** `audit-regressions.test.ts` › F-01. A signed-out visitor and a
signed-in outsider each read every table they can reach, and the address
appears nowhere. Staff can still read it.

### F-02 A member can rewrite a request after staff published it

**Severity: Medium.** Needs a legitimate member account, but defeats the
review step that publication is meant to be.

**What happens.** Members may edit the title and body of their own requests.
Only owners and admins may publish. Nothing stopped a member from editing
their request after it was published, so a member could get harmless text
approved and then replace it with anything. The new text appeared on the
public board immediately, under the organization's name.

**How to reproduce** (before the fix):

1. As a member, create a request.
2. As an owner, publish it.
3. As the member:
   `PATCH /rest/v1/requests?id=eq.<id>` with a new `title` and `body`.
4. The public board shows the new text.

**Root cause.** The update trigger blocked changes to `status` and `is_public`
by non-staff, but did not consider that the text of an already public row is
itself public.

**Fix.** `guard_request_update` now refuses any change to a published request
unless the caller is an owner or admin.

**Retest.** `audit-regressions.test.ts` › F-02. The member's update is refused
and the public title is unchanged. An owner can still edit.

### F-03 Signed-out visitors can read internal user ids

**Severity: Low.** The ids are random and cannot be turned into names or
emails by a visitor, because `profiles` is not readable. They still let a
visitor tell which published requests and comments came from the same person,
and they are data the public board never needed.

**What happens.** The `anon` role had `select` on whole tables, so published
rows returned `requests.author_id`, `comments.author_id` and
`organizations.created_by`.

**Fix.** Table-wide grants for `anon` were replaced with column-level grants
covering only what the public board displays.

**Retest.** `audit-regressions.test.ts` › F-03. Selecting any of the three
columns as a signed-out visitor is refused.

**Residual risk.** A signed-in user from outside the organization can still
read `author_id` on published rows. Closing that fully means serving the
public board from a view. Accepted at this severity.

### F-04 No rate limit on the public submission form

**Severity: Low. Open.** Anyone can call `submit_public_request` as often as
they like. Submissions start unpublished, so this cannot deface the board, but
it can flood staff with junk and grow the database. Field lengths are capped
(title 200, body 5,000 characters).

**Recommendation.** A per-IP limit at the edge or a CAPTCHA on the form before
this is exposed to real traffic.

### F-05 No Content-Security-Policy header

**Severity: Low. Open.** I found no way to inject script: React escapes every
value and the app renders no user-supplied HTML. A policy would limit the
damage if that ever changed.

**Recommendation.** A nonce-based policy set in `proxy.ts`.

### F-06 Admins can test whether an email address has an account

**Severity: Informational. Open.** `add_member` answers "No account uses that
email yet" for unknown addresses. Only owners and admins can call it, and only
for their own organization.

**Recommendation.** Replace direct adding with emailed invitations that respond
the same way whether or not the address is registered.

### F-07 Weak password rules and missing security headers

**Severity: Low. Fixed.** The auth config accepted six-character passwords
with no composition rule, and responses carried no hardening headers.

**Fix.** Minimum length is now 10 with upper case, lower case and digits
required. Responses now send `X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`, `Permissions-Policy` and `Strict-Transport-Security`, and
no longer advertise the framework.

## What was tested and held

Listed so the reader can see coverage, not only failures. Each line is a
passing test in `tests/rls.test.ts`.

| Area | Checks | Result |
|---|---|---|
| Separation between organizations | Read, insert, update, delete across organizations; member, profile and audit-log enumeration; joining uninvited; cross-organization comment | 6 of 6 held |
| Roles inside an organization | Viewer write attempts; member status change, self-publish, editing others' requests, forged author, self-promotion; admin acting on owners; last-owner removal; audit-log read and write; organization deletion | 12 of 12 held |
| Public board | Unpublished rows; internal comments; private tables; direct writes; form submissions; board switched off | 6 of 6 held |

## Limits of this review

- One reviewer, one day, and the reviewer is the author.
- Tested on a local stack. A hosted project has settings this review did not
  see: dashboard auth options, network restrictions, backups, storage buckets.
- No storage buckets, edge functions or realtime channels exist in this
  application, so those areas were not exercised.
- The absence of a finding is not proof of absence. The access matrix covers
  the behaviours listed above and nothing else.

## Reproducing this report

```
npm install
npm run db:start
npm test              # 30 tests
npm run test:mutation # confirms the tests fail when protection is removed
```
