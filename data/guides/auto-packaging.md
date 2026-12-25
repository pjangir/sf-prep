title: Automatic packaging with GitHub Actions, managed and unmanaged
summary: Build a package version on every merge, test the install, then release with one click. Covers managed, unlocked and unmanaged packages.
topic: CI/CD & DevOps
order: 2
note: The YAML was checked for syntax and the commands against the Salesforce CLI's own help, but these workflows have not been run against real orgs. Try them in a sandbox first.
ref: https://developer.salesforce.com/docs/platform/pkg2-dev/guide/sfdx-pkg-user-permission.html
ref: https://developer.salesforce.com/docs/platform/pkg2-dev/guide/sfdx-dev-dev2gp-create-pkg-ver-promote.html
ref: https://developer.salesforce.com/docs/platform/salesforce-cli-reference/guide/cli_reference_package_version_create.html
ref: https://developer.salesforce.com/docs/platform/salesforce-cli-reference/guide/cli_reference_package1_version_create.html
ref: https://developer.salesforce.com/docs/platform/pkg1-dev/guide/packaging-developing-unmanaged.html
ref: https://developer.salesforce.com/docs/platform/api-metadata/guide/file-based-zip-file.html
ref: https://github.com/forcedotcom/cli/issues/3515
---
Every merge to `main` builds a package version and test-installs it. When you are happy with it, one click releases that same version.

## Pick the package type first

| | Managed (2GP) | Unlocked | Unmanaged |
| --- | --- | --- | --- |
| Best for | Selling to customers | Your own orgs | Templates and samples |
| Upgrades | Yes | Yes | No. Users install a fresh copy |
| Code hidden | Yes | No | No |
| Namespace | Required | Optional | None |
| Built from | Git, through a Dev Hub | Git, through a Dev Hub | An org, through Package Manager |
| Automation | Full | Full | Partial |

**If you say "unmanaged" but want upgrades, choose unlocked.** It has open code and no required namespace, and it uses the same pipeline as managed. True unmanaged packages are first-generation (1GP) only, so they have their own section below.

Steps 1 to 6 cover managed and unlocked packages.

## Step 1: Prepare the Dev Hub

The Dev Hub owns your packages, so use an org you will keep, normally production. For an AppExchange product, use your partner business org.

1. In Setup, open **Dev Hub** and turn on **Enable Dev Hub**. You can't turn it off again.
2. On the same page, turn on **Unlocked Packages and Second-Generation Managed Packages**.
3. **Managed only:** create a namespace in a separate Developer Edition org, then link it in the Dev Hub from the **Namespace Registries** tab. A namespace can't be changed later, so choose the name carefully.

## Step 2: Create the packaging user

Create a user in the Dev Hub, for example `ci.package@yourcompany.com`, with a permission set called `CI Packaging`:

| Permission | Why |
| --- | --- |
| API Enabled | The CLI works through the API |
| Create and Update Second-Generation Packages | Build package versions |
| Promote a package version to released | Release a version |
| Scratch Org Info: read, create, edit, delete | Dev Hub access |
| Active Scratch Org: read, delete | Dev Hub access |
| Namespace Registry: read | Managed packages with a linked namespace |

## Step 3: Create the client app

**Yes, the Dev Hub needs one too.** Follow steps 2 and 3 of [the deployment guide](guide:github-actions-deploy/step-3-create-the-client-app-in-salesforce) in the Dev Hub, and pre-authorize the `CI Packaging` permission set.

**Know this limit:** creating scratch orgs can fail with error `C-1016` when the Dev Hub login uses an External Client App. Salesforce's docs ask for a Connected App in that case, and only Salesforce Support can still switch those on. The pipeline below avoids the problem because it tests the install in a sandbox.

## Step 4: Create the package once

Run one of these on your computer:

```bash
# Managed
sf package create --name MyApp --package-type Managed --path force-app --target-dev-hub hub

# Unlocked, without a namespace
sf package create --name MyApp --package-type Unlocked --no-namespace --path force-app --target-dev-hub hub
```

The command adds the package ID to `sfdx-project.json`. Finish the file like this and commit it:

```json
{
  "packageDirectories": [
    {
      "path": "force-app",
      "default": true,
      "package": "MyApp",
      "versionName": "ver 1.0",
      "versionNumber": "1.0.0.NEXT"
    }
  ],
  "namespace": "myns",
  "sourceApiVersion": "62.0",
  "packageAliases": { "MyApp": "0Ho..." }
}
```

- `NEXT` raises the build number each time.
- **Managed only:** after your first release, add `"ancestorVersion": "HIGHEST"` below `versionNumber`, so customers can upgrade from the last release. Don't add it earlier: the build fails when there is no release yet.
- For an unlocked package without a namespace, set `"namespace": ""`.
- After each release, raise the version yourself, for example to `1.1.0.NEXT`.

## Step 5: Build and test on every merge

In GitHub, create three environments:

| Environment | Org | Needs |
| --- | --- | --- |
| `package` | Dev Hub | The four login values, plus a secret called `INSTALL_KEY` |
| `package-test` | A sandbox | The four login values, plus the same `INSTALL_KEY` |
| `release` | Dev Hub | The four login values, plus required reviewers |

The four login values are `SF_JWT_KEY`, `SF_CLIENT_ID`, `SF_USERNAME` and `SF_LOGIN_URL`, as in the deployment guide. `INSTALL_KEY` is a password you choose, and people need it to install the package. The sandbox user also needs the **Download AppExchange Packages** permission.

Save this as `.github/workflows/package.yml`:

```yaml
name: Build package

on:
  push:
    branches: [main]
    paths: ['force-app/**', sfdx-project.json]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: package

env:
  PACKAGE: MyApp

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    environment: package
    outputs:
      version: ${{ steps.version.outputs.id }}
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm install --global @salesforce/cli
      - name: Log in to the Dev Hub
        env:
          JWT_KEY: ${{ secrets.SF_JWT_KEY }}
          CLIENT_ID: ${{ secrets.SF_CLIENT_ID }}
          SF_USER: ${{ vars.SF_USERNAME }}
          LOGIN_URL: ${{ vars.SF_LOGIN_URL }}
        run: |
          umask 077
          echo "$JWT_KEY" > "$RUNNER_TEMP/server.key"
          sf org login jwt --client-id "$CLIENT_ID" --jwt-key-file "$RUNNER_TEMP/server.key" \
            --username "$SF_USER" --instance-url "$LOGIN_URL" --alias hub
      - name: Create the version
        id: version
        env:
          INSTALL_KEY: ${{ secrets.INSTALL_KEY }}
        run: |
          sf package version create --package "$PACKAGE" --installation-key "$INSTALL_KEY" \
            --code-coverage --tag "$GITHUB_SHA" --wait 100 --target-dev-hub hub --json > version.json \
            || { cat version.json; exit 1; }
          id=$(jq -r '.result.SubscriberPackageVersionId' version.json)
          [[ "$id" == 04t* ]] || { cat version.json; exit 1; }
          echo "id=$id" >> "$GITHUB_OUTPUT"
          echo "Package version: $id" >> "$GITHUB_STEP_SUMMARY"

  test-install:
    needs: build
    runs-on: ubuntu-latest
    timeout-minutes: 90
    environment: package-test
    steps:
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm install --global @salesforce/cli
      - name: Log in to the test sandbox
        env:
          JWT_KEY: ${{ secrets.SF_JWT_KEY }}
          CLIENT_ID: ${{ secrets.SF_CLIENT_ID }}
          SF_USER: ${{ vars.SF_USERNAME }}
          LOGIN_URL: ${{ vars.SF_LOGIN_URL }}
        run: |
          umask 077
          echo "$JWT_KEY" > "$RUNNER_TEMP/server.key"
          sf org login jwt --client-id "$CLIENT_ID" --jwt-key-file "$RUNNER_TEMP/server.key" \
            --username "$SF_USER" --instance-url "$LOGIN_URL" --alias test
      - name: Install
        env:
          INSTALL_KEY: ${{ secrets.INSTALL_KEY }}
          VERSION: ${{ needs.build.outputs.version }}
        run: |
          sf package install --package "$VERSION" --installation-key "$INSTALL_KEY" \
            --target-org test --publish-wait 20 --wait 60 --no-prompt
```

`--code-coverage` runs your Apex tests during the build. Without it, you can't release the version.

**Managed packages:** a beta version can't be upgraded. Before the next test, uninstall the old beta from the sandbox or use a clean org.

## Step 6: Release with one click

This releases a version you have already tested, instead of building a new one. Save it as `.github/workflows/release.yml`:

```yaml
name: Release package

on:
  workflow_dispatch:
    inputs:
      version:
        description: Package version ID from the build (starts with 04t)
        type: string
        required: true

permissions:
  contents: read

jobs:
  release:
    runs-on: ubuntu-latest
    environment: release
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm install --global @salesforce/cli
      - name: Log in to the Dev Hub
        env:
          JWT_KEY: ${{ secrets.SF_JWT_KEY }}
          CLIENT_ID: ${{ secrets.SF_CLIENT_ID }}
          SF_USER: ${{ vars.SF_USERNAME }}
          LOGIN_URL: ${{ vars.SF_LOGIN_URL }}
        run: |
          umask 077
          echo "$JWT_KEY" > "$RUNNER_TEMP/server.key"
          sf org login jwt --client-id "$CLIENT_ID" --jwt-key-file "$RUNNER_TEMP/server.key" \
            --username "$SF_USER" --instance-url "$LOGIN_URL" --alias hub
      - name: Promote
        env:
          VERSION: ${{ inputs.version }}
        run: |
          sf package version promote --package "$VERSION" --target-dev-hub hub --no-prompt
          echo "Install link: https://login.salesforce.com/packaging/installPackage.apexp?p0=$VERSION" >> "$GITHUB_STEP_SUMMARY"
```

1. Open the last green **Build package** run and copy the `04t` ID from its summary.
2. Go to **Actions → Release package → Run workflow** and paste the ID.
3. Approve it. Share the install link and the installation key.

A release can't be undone. If you find a problem, build and release a higher version.

## True unmanaged packages

An unmanaged package is a copy of components in one Developer Edition org. The usual way is by hand: **Setup → Package Manager → New**, add the components, then **Upload**. You can automate the upload after a one-time setup:

1. In a Developer Edition org with no namespace, create the package in **Package Manager**. Copy its ID, which starts with `033`, from the page address.
2. Create a user and client app in that org, as in the deployment guide. The user also needs the **Create AppExchange Packages** and **Upload AppExchange Packages** permissions.
3. Create an environment called `unmanaged` with the four login values and two variables: `PACKAGE_ID` and `PACKAGE_NAME`, which is the exact package name.

Save this as `.github/workflows/unmanaged.yml`:

```yaml
name: Upload unmanaged package

on:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  upload:
    runs-on: ubuntu-latest
    timeout-minutes: 90
    environment: unmanaged
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm install --global @salesforce/cli
      - name: Log in to the packaging org
        env:
          JWT_KEY: ${{ secrets.SF_JWT_KEY }}
          CLIENT_ID: ${{ secrets.SF_CLIENT_ID }}
          SF_USER: ${{ vars.SF_USERNAME }}
          LOGIN_URL: ${{ vars.SF_LOGIN_URL }}
        run: |
          umask 077
          echo "$JWT_KEY" > "$RUNNER_TEMP/server.key"
          sf org login jwt --client-id "$CLIENT_ID" --jwt-key-file "$RUNNER_TEMP/server.key" \
            --username "$SF_USER" --instance-url "$LOGIN_URL" --alias source
      - name: Deploy into the package
        env:
          PACKAGE_NAME: ${{ vars.PACKAGE_NAME }}
        run: |
          sf project convert source --source-dir force-app --output-dir mdapi --package-name "$PACKAGE_NAME"
          sf project deploy start --metadata-dir mdapi --target-org source --test-level RunLocalTests --wait 60
      - name: Upload a new version
        env:
          PACKAGE_ID: ${{ vars.PACKAGE_ID }}
        run: |
          sf package1 version create --package-id "$PACKAGE_ID" --name "Build $GITHUB_RUN_NUMBER" \
            --version "1.$GITHUB_RUN_NUMBER" --target-org source --wait 60
```

Leaving out `--managed-released` is what makes the version unmanaged. The output shows the `04t` ID for the install link.

**Test this one in a spare org first.** The CLI help confirms the commands, but not that a deployment adds every new component to an existing unmanaged package. After the first run, compare the package's component list with your repository.

## When it fails

| Error | Likely cause |
| --- | --- |
| The version can't be promoted | It was built without `--code-coverage`, or coverage is below 75% |
| Can't create a version with this number | That number is already released. Raise `versionNumber` in `sfdx-project.json` |
| Missing dependency during the build | The package uses something outside `force-app`. Include it, or add the other package under `dependencies` |
| No matching ancestor | `ancestorVersion` is set, but nothing has been released yet. Remove it until the first release |
| The package isn't available when installing | The new version hasn't reached that org yet. Raise `--publish-wait` |
| `C-1016` when creating a scratch org | The External Client App limit in step 3 |

## Say it in an interview

"Every merge to `main` builds a second-generation package version from Git, with tests and coverage, and installs it in a test org. Releasing is a separate, approved job that promotes the exact version we tested. For internal apps I use unlocked packages with the same pipeline. I avoid unmanaged packages for anything that needs upgrades, because users can only install a fresh copy."
