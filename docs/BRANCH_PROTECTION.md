# Protecting `main`

Once this branch is merged, protect `main` so every change arrives through a
reviewed pull request with green CI. Do this once, as the repository owner.

## In the GitHub UI

**Settings → Branches → Add branch ruleset** (or *Add classic rule*) for `main`:

- Require a pull request before merging
  - Required approvals: 1 (0 while you are the only developer; keep the PR flow)
  - Require review from Code Owners
  - Dismiss stale approvals when new commits are pushed
- Require status checks to pass: `build-and-test`, `docker-image`
  - Require branches to be up to date before merging
- Require conversation resolution before merging
- Block force pushes; restrict deletions
- Require linear history (squash or rebase merges only)

Also switch on, under **Settings → Code security**: Dependabot alerts,
Dependabot security updates, secret scanning and push protection, and
private vulnerability reporting (used by `SECURITY.md`).

## Or with the GitHub CLI

```bash
gh api -X PUT repos/Yadavkshivam/WorkFlow/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "contexts": ["build-and-test", "docker-image"] },
  "enforce_admins": false,
  "required_pull_request_reviews": {
    "required_approving_review_count": 0,
    "require_code_owner_reviews": true,
    "dismiss_stale_reviews": true
  },
  "restrictions": null,
  "required_linear_history": true,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON
```

`enforce_admins: false` lets you, as owner, merge in an emergency; set it to
`true` once there is a second maintainer.
