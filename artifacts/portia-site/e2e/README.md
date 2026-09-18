# Browser test fixtures

Manager-only browser checks should use `createClinicOperatorFixture` from
`clinic-operator-fixture.ts`. It creates an isolated development Clerk user, a
local user identity link, an active app-owned organization, and an active
`org_admin`, `bcba`, or `rbt` membership. It never creates learner or clinical
records and refuses to run with live Clerk keys.

Use `fixture.signIn(page, operator)` for programmatic Clerk authentication. Do
not drive Clerk's sign-in UI.

Always call `fixture.cleanup()` from `test.afterAll`. Cleanup deletes the
organization (and its memberships), local user rows and identity links, then
the Clerk users. The fixture uses unique emails, so interrupted runs cannot
attach to real users or existing clinics.

In Replit, start the configured API Server and Portia web workflows before
running browser checks. The runner uses the workspace proxy so the browser and
API share the same origin.

Run the focused manager check with:

```sh
pnpm test:portia-site:e2e -- manager-auth.spec.ts
```