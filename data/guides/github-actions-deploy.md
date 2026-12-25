title: Deploy to QA, UAT and Production with GitHub Actions
summary: One repo, one branch per org. Set up the deploy user, the Salesforce client app and the workflow, with or without Apex tests.
topic: CI/CD & DevOps
order: 1
note: The YAML was checked for syntax and the commands against the Salesforce CLI's own help, but these workflows have not been run against real orgs. Try them in a sandbox first.
ref: https://developer.salesforce.com/docs/platform/sfdx-dev/guide/sfdx-dev-auth-eca.html
ref: https://developer.salesforce.com/docs/platform/sfdx-dev/guide/sfdx-dev-auth-jwt-flow.html
ref: https://help.salesforce.com/s/articleView?id=005228017&type=1
ref: https://developer.salesforce.com/docs/platform/salesforce-cli-reference/guide/cli_reference_project_deploy_start.html
ref: https://developer.salesforce.com/docs/platform/salesforce-cli-reference/guide/cli_reference_project_deploy_validate.html
ref: https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
ref: https://gearset.com/blog/what-are-salesforce-integration-user-licenses/
ref: https://github.com/scolladon/sfdx-git-delta
---
You merge a pull request, and GitHub deploys that branch to the matching Salesforce org. Nobody logs in, and no password is stored.

## How the branches map to orgs

| Branch | Org | GitHub environment | Apex tests |
| --- | --- | --- | --- |
| `dev` | Dev sandbox, where the team builds | none | none |
| `qa` | QA sandbox | `qa` | Off by default |
| `uat` | UAT sandbox | `uat` | On |
| `main` | Production | `production` | Always on |

Work moves one way: `dev` → `qa` → `uat` → `main`, each time through a pull request. Use **Create a merge commit** for these pull requests. Squashing between long-lived branches makes the same conflicts come back.

**What you need:** a Salesforce DX project in GitHub (`sfdx-project.json` and `force-app`), admin access to each org, and OpenSSL and the Salesforce CLI on your computer.

Do steps 1 to 4 once for each org: QA, UAT and production.

## Step 1: Create the deploy user

Use a separate user, so deployments don't stop when someone leaves the team.

1. In Setup, open **Users** and create a user such as `ci.deploy@yourcompany.com.qa`. A username must be unique across all Salesforce orgs, so end it with the org name.
2. Give it a **Salesforce** licence. The Salesforce Integration licence is often too limited to deploy flows, permissions and Apex.
3. Create a permission set called `CI Deploy` and assign it to the user. In **System Permissions**, turn on:

| Permission | Why |
| --- | --- |
| API Enabled | The CLI works through the API |
| Modify Metadata Through Metadata API Functions | Lets the user deploy |
| Customize Application | Objects, fields, layouts and flows |
| Author Apex | Apex classes and triggers |

Some metadata needs more than this. If a deployment fails on access, add the permission named in the error. Don't start with full System Administrator access.

## Step 2: Create a key and certificate

GitHub signs in with a private key. Salesforce holds only the matching certificate. Make one pair for each org:

```bash
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 365 \
  -keyout qa.key -out qa.crt -subj "/CN=github-actions-qa"
```

- `qa.crt` is public. You upload it to Salesforce.
- `qa.key` is secret. It goes into GitHub and nowhere else. **Never commit it.**

The certificate expires after 365 days, so add a calendar reminder. Salesforce recommends a certificate from a certificate authority. A self-signed one is enough to get started.

## Step 3: Create the client app in Salesforce

**Yes, you need a client app.** Use an **External Client App**. Since Spring '26, Salesforce has switched off new Connected Apps by default. Button names can differ slightly between releases.

1. In Setup, open **External Client App Manager** and choose **New External Client App**.
2. Name it `GitHub Actions`, add a contact email, and keep the distribution state **Local**.
3. Open the API section and turn on **Enable OAuth**.
4. Callback URL: `http://localhost:1717/OauthRedirect`. The field is required, but this login doesn't use it.
5. Add two OAuth scopes: **Manage user data via APIs (api)** and **Perform requests at any time (refresh_token, offline_access)**.
6. Under **Flow Enablement**, turn on **Enable JWT Bearer Flow** and upload `qa.crt`. Then create the app.
7. On the **Policies** tab, choose **Edit** and set **Permitted Users** to **Admin approved users are pre-authorized**.
8. In the app policies, select the `CI Deploy` permission set. Only users with it can use the app.
9. On the **Settings** tab, open the OAuth settings and copy the **Consumer Key**. You don't need the secret.

Test it on your computer before you touch GitHub:

```bash
sf org login jwt --client-id PASTE_CONSUMER_KEY --jwt-key-file qa.key \
  --username ci.deploy@yourcompany.com.qa \
  --instance-url https://yourdomain--qa.sandbox.my.salesforce.com --alias qa
sf org display --target-org qa
```

A new app can take a few minutes to work.

## Step 4: Add the login to GitHub

In the repository, open **Settings → Environments** and create `qa`, `uat` and `production`. Give each one the same four names with its own values:

| Type | Name | Value |
| --- | --- | --- |
| Secret | `SF_JWT_KEY` | The whole key file, including the BEGIN and END lines |
| Secret | `SF_CLIENT_ID` | The consumer key |
| Variable | `SF_USERNAME` | The deploy user |
| Variable | `SF_LOGIN_URL` | The org's My Domain URL |

Then protect them:

- In each environment, under **Deployment branches and tags**, allow only its own branch. For `production` that is `main`. No other branch can then read the production key.
- In `production`, add **Required reviewers**, so a person approves before the job starts.
- Create one more environment called `check` with the UAT values and no branch limit. Step 6 uses it.

**Check your GitHub plan.** Public repositories get all of this for free. In a private repository, environments need GitHub Pro, Team or Enterprise, and required reviewers need Enterprise.

## Step 5: Add the deploy workflow

Save this as `.github/workflows/deploy.yml` on every branch:

```yaml
name: Deploy to Salesforce

on:
  push:
    branches: [qa, uat, main]
    paths: ['force-app/**']
  workflow_dispatch:
    inputs:
      tests:
        description: Apex tests (production always runs them)
        type: choice
        options: [default, with tests, without tests]
        default: default

permissions:
  contents: read

concurrency:
  group: deploy-${{ github.ref_name }}

jobs:
  deploy:
    if: contains(fromJSON('["qa", "uat", "main"]'), github.ref_name)
    runs-on: ubuntu-latest
    timeout-minutes: 120
    environment: ${{ github.ref_name == 'main' && 'production' || github.ref_name }}
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm install --global @salesforce/cli

      - name: Log in to Salesforce
        env:
          JWT_KEY: ${{ secrets.SF_JWT_KEY }}
          CLIENT_ID: ${{ secrets.SF_CLIENT_ID }}
          SF_USER: ${{ vars.SF_USERNAME }}
          LOGIN_URL: ${{ vars.SF_LOGIN_URL }}
        run: |
          umask 077
          echo "$JWT_KEY" > "$RUNNER_TEMP/server.key"
          sf org login jwt --client-id "$CLIENT_ID" --jwt-key-file "$RUNNER_TEMP/server.key" \
            --username "$SF_USER" --instance-url "$LOGIN_URL" --alias target

      - name: Choose the test level
        env:
          TESTS: ${{ inputs.tests }}
        run: |
          case "$GITHUB_REF_NAME:$TESTS" in
            main:*)            level=RunLocalTests ;;
            *:"with tests")    level=RunLocalTests ;;
            *:"without tests") level=NoTestRun ;;
            qa:*)              level=NoTestRun ;;
            *)                 level=RunLocalTests ;;
          esac
          echo "TEST_LEVEL=$level" >> "$GITHUB_ENV"

      - name: Deploy
        run: |
          sf project deploy start --source-dir force-app --target-org target \
            --test-level "$TEST_LEVEL" --ignore-conflicts --wait 100
```

If a component or a test fails, Salesforce rolls back the whole deployment and the job turns red.

`--ignore-conflicts` makes Git win over changes made directly in a sandbox. Bring those changes into `dev` first, or they are overwritten.

## Deploy with or without tests

| You want | Do this |
| --- | --- |
| The normal rule for the org | Merge the pull request |
| QA with tests, or UAT without | **Actions → Deploy to Salesforce → Run workflow**, pick the branch, then the option |
| Production without tests | Not possible for Apex. Salesforce requires the tests |

GitHub shows the **Run workflow** button only when the workflow file is on the repository's default branch.

| Test level | What runs | Where |
| --- | --- | --- |
| `NoTestRun` | Nothing | Sandboxes, Developer Edition and trial orgs only |
| `RunLocalTests` | All tests except those from installed packages | The default for production when the deployment has Apex |
| `RunSpecifiedTests` | Only the tests you name, with 75% coverage for each class and trigger | Urgent, small fixes |
| `RunAllTestsInOrg` | Everything, including package tests | Rarely needed |

## Step 6: Check pull requests before they merge

This runs a trial deployment with tests against UAT and saves nothing. Save it as `.github/workflows/check.yml`:

```yaml
name: Check pull request

on:
  pull_request:
    branches: [qa, uat, main]

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    environment: check
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm install --global @salesforce/cli
      - name: Log in to Salesforce
        env:
          JWT_KEY: ${{ secrets.SF_JWT_KEY }}
          CLIENT_ID: ${{ secrets.SF_CLIENT_ID }}
          SF_USER: ${{ vars.SF_USERNAME }}
          LOGIN_URL: ${{ vars.SF_LOGIN_URL }}
        run: |
          umask 077
          echo "$JWT_KEY" > "$RUNNER_TEMP/server.key"
          sf org login jwt --client-id "$CLIENT_ID" --jwt-key-file "$RUNNER_TEMP/server.key" \
            --username "$SF_USER" --instance-url "$LOGIN_URL" --alias target
      - name: Trial deployment
        run: |
          sf project deploy start --dry-run --source-dir force-app --target-org target \
            --test-level RunLocalTests --ignore-conflicts --wait 100
```

Then open **Settings → Rules → Rulesets**. Protect `qa`, `uat` and `main` so they need a pull request, one approval and this check.

## Your first run

1. Open a pull request from `dev` to `qa`. Wait for the green check, then merge.
2. Open the **Actions** tab and watch the deploy job.
3. In the QA org, open **Setup → Deployment Status**. The deployment is listed under your deploy user.
4. Repeat from `qa` to `uat`, then from `uat` to `main`. Production waits for its reviewer.

## Two upgrades for later

**Shorter production window.** If your tests take hours, run them before the release, then deploy without running them again:

```bash
sf project deploy validate --source-dir force-app --target-org target --test-level RunLocalTests --wait 240
sf project deploy quick --job-id PASTE_JOB_ID --target-org target
```

The job ID works for 10 days. Salesforce says to use these two commands for production only.

**Deploy only what changed.** The workflow deploys all of `force-app` and never deletes anything from the org. The community plugin `sfdx-git-delta` compares two commits and writes one list of changes and one of deletions. It is popular, but Salesforce doesn't support it.

## When it fails

| Error | Likely cause |
| --- | --- |
| `user hasn't approved this consumer` | Step 3, parts 7 and 8: the user is missing the permission set, or the policy isn't set |
| `invalid_client_id` or `invalid_client` | Wrong consumer key, or the new app isn't active yet |
| `invalid_grant` or `invalid assertion` | The key doesn't match the certificate, the certificate expired, or the username or login URL belongs to another org |
| Login works on your computer but not in GitHub | IP limits. Check the login IP ranges on the user's profile and the app's IP policy |
| The secrets are empty | The environment name is wrong, or its branch rule doesn't allow this branch |
| Coverage is below 75% in production only | Production has other code. Run all local tests in UAT first |

## Say it in an interview

"Each long-lived branch maps to one org, and changes move up through pull requests. GitHub signs in as a dedicated deploy user through an External Client App and the JWT flow, so no password is stored. Each org has its own key in a GitHub environment, and only `main` can read the production key. QA deploys without tests for speed, UAT runs all local tests, and production always runs them and waits for an approval."
