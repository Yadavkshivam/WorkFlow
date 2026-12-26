## What and why
<!-- What does this change do, and what problem does it solve? Link the issue. -->

## How it was tested
<!-- Commands run, screenshots for UI changes, edge cases covered. -->

## Checklist
- [ ] `npm run lint`, `npx tsc --noEmit` and `npm test` pass locally
- [ ] New behaviour has tests (unit or integration)
- [ ] Database changes come with a migration (`npx prisma migrate dev --name ...`) and are backwards compatible
- [ ] New environment variables are added to `.env.example` and `docs/DEPLOYMENT.md`
- [ ] No secrets, personal data or real customer documents in code, tests or logs
- [ ] Workspace scoping: every new query filters by `workspaceId` and checks the caller's role
