# Infrastructure

Bicep for the production deployment. Deployed at **resource group scope**, so the
subscription and resource group are chosen on the command line rather than written
down here.

Nothing in this directory assumes anything about PH+B. Every value that identifies an
organisation, region, person or environment is a parameter without a default.

## Files

| File | What |
|---|---|
| `main.bicep` | Every resource |
| `main.parameters.example.json` | Placeholder values. Copy to `main.parameters.json`, which is gitignored |

## Validate without an Azure subscription

Compiling is not deploying and needs no credentials. CI compiles the template
on every pull request and every push to `main` (job *Bicep compiles*; the
build runs the linter as part of compiling). Locally:

```bash
az bicep install
az bicep build --file infra/main.bicep --stdout > /dev/null
az bicep lint --file infra/main.bicep
```

## Deploy

```bash
cp infra/main.parameters.example.json infra/main.parameters.json
# fill it in, then:

# The images the app and the jobs are running NOW. A template deployment
# replaces the whole container app and every job, image included, so it has to
# be told which images to keep. None of them goes in the parameters file: a
# file names the image of the day it was written, and on 2026-11-11 the owner's
# file still named the cip-worker image of 2 November, 28 commits behind the
# job. Read them, every time.
IMAGE="$(az containerapp show -n <app> -g <resource-group> \
  --query properties.template.containers[0].image -o tsv)"
CIP="$(az containerapp job show -n <baseName>-cip-worker -g <resource-group> \
  --query properties.template.containers[0].image -o tsv)"
REPORTS="$(az containerapp job show -n <baseName>-bas-reports-worker -g <resource-group> \
  --query properties.template.containers[0].image -o tsv)"
KB="$(az containerapp job show -n <baseName>-kb-worker -g <resource-group> \
  --query properties.template.containers[0].image -o tsv)"
# CIP while enableCipWorker is on; REPORTS once enableBasReports is on (before
# the jobs exist, the bas-reports image built for them - runbook.md, "Reports:
# turning the jobs on"); KB while enableKbWorker is on. Leave out a parameter
# whose flag is off.

az deployment group create \
  --subscription <subscription-id> \
  --resource-group <resource-group> \
  --template-file infra/main.bicep \
  --parameters @infra/main.parameters.json \
  --parameters containerImage="$IMAGE" cipWorkerImage="$CIP" basReportsImage="$REPORTS" \
  --parameters kbWorkerImage="$KB"
```

**The `KB` line was added on 2026-12-07 and has not yet been used in a real
deployment.** `deploy.yml` builds and re-points the Knowledge Base worker on
a merge to `main` **only when the repository variable `AZURE_KB_WORKER_JOB` is
set, and on 2026-12-09 it was not**: the job was still running the image of
1 December (`kb-worker:b0258d9...`, 57 commits behind `main`), which is also
the value the owner's parameters file carried, so nothing had rolled back.
Reading the image from the job is right in both states; a file that names it
rolls the job back from the day the variable is set - the failure of
2026-11-11 again. Run `what-if` first, as always: it should show no
change to that job's image. The change-order engine's image (`coEngineImage`)
is different on purpose: no workflow moves it, so it lives in the parameters
file and changes only when a person builds a new one (`runbook.md` → *The
change-order shadow run*).

That is the whole routine command. **The two `@secure()` parameters,
`postgresAdminPassword` and `authSecret`, are omitted on a routine deployment, and
omitting them leaves the existing values untouched** (since 2026-10-21): the database
server keeps its current administrator password, the `DATABASE-URL` vault secret keeps
its current version, and `AUTH-SECRET` keeps its current version. Each parameter
defaults to empty, empty or whitespace means "do not touch", and the template never
sends an empty password or writes an empty secret version - the password property is
left out of the server request altogether and the two secret resources are not
deployed. `tests/deploy-guards.test.ts` → *the two secure parameters are optional, and
omitted means unchanged* pins it both ways.

They are supplied in exactly two situations, and a non-empty value **sets** the value
it names:

```bash
# FIRST deployment only: a server cannot be created without a password, and the
# container app's references to both secrets must resolve.
#
# Or a deliberate ROTATION of one or both. A new postgresAdminPassword rotates the
# server's password and writes a new DATABASE-URL version in the same deployment;
# a new authSecret signs every existing session out. Pass only the one you mean to
# rotate. Read the value in with `read -s` rather than typing it on the line.
az deployment group create \
  ... \
  --parameters containerImage="$IMAGE" \
  --parameters postgresAdminPassword="$PGPASSWORD" authSecret="$(npx auth secret --raw)"
```

Until 2026-10-21 both were required on every deployment and whatever was typed was
set, which is how a value mistyped at the prompt on 2026-10-13 rotated the production
administrator password. See *A template deployment rotated the database administrator
password* in `runbook.md`. The values are passed on the command line and never written
to a file; Azure does not log the value of a secure parameter.

**`containerImage` is required and is never in the parameters file.** Two things write
the container app, and each owns half of it. The deploy workflow runs
`az containerapp update --image`, which sets the image and keeps every other setting
from the running revision - env vars, probes, scale, secrets. A template deployment is
the other way round: it sets every other setting from `main.bicep` and, because a
deployment replaces the whole resource, the image too. So a template deployment has to
carry the running image forward, and the parameter used to default to the public
placeholder instead. The parameters file never set it, and on 2026-10-13 a routine
redeploy (turning the two Key Vault flags on) put the placeholder back: revision
`0000053`, a hello-world listening on `:80` under probes for `:3000`, `ActivationFailed`.
Forgetting the parameter now fails at validation before anything is created, and
`tests/deploy-guards.test.ts` fails the build if a default comes back. See
*A template deployment fails activation* in `runbook.md`.

The corollary matters in the other direction too: **a change to env vars, probes or
scale in `main.bicep` reaches production only through a template deployment.** The
workflow never applies it. The readiness-probe tuning of 2026-09-30 sat in the template
for two weeks while every CI revision kept the old values, until that same redeploy
carried it.

**`Contributor` on the resource group is NOT sufficient.** Verified against a real
subscription, not inferred from the role name. Two things in this template are outside
it:

- **Resource provider registration** is a subscription-scoped action. On a new
  subscription all six providers this template needs are `NotRegistered`, and an RG
  Contributor gets `AuthorizationFailed` on `.../register/action`. Someone with
  subscription scope has to do it once.
- **The two role assignments** (`AcrPull`, `Key Vault Secrets User`) need
  `Microsoft.Authorization/roleAssignments/write`, which is in Contributor's
  `notActions`. `az deployment group what-if` reports this before creating anything.

So the deploying principal needs `User Access Administrator` (or `Owner`) **on the
resource group**, plus that one-off provider registration. The full detail, the exact
error text, and the two grant options are under *Deploying to Azure (Phase 7 Part B)* in
`runbook.md`.

Run `what-if` first — it catches both without creating anything:

```bash
az deployment group what-if   --subscription <subscription-id>   --resource-group <resource-group>   --template-file infra/main.bicep   --parameters @infra/main.parameters.json   --parameters containerImage="$IMAGE" cipWorkerImage="$CIP" basReportsImage="$REPORTS"
```

With the two secure parameters omitted, what-if shows no change on the server's
password or on either vault secret. If it reports `Microsoft.KeyVault/vaults/secrets`
`DATABASE-URL` or `AUTH-SECRET` as *Modify* or *Create*, a value was passed - stop and
check whether a rotation was intended.

**What-if must show no *Delete* lines and no `scale` changes under
`Microsoft.App/containerApps/<app>`; if it does, reconcile first.** The two
*Delete* lines the runbook lists as noise, `exposedPort 0` and `runningStatus`, are
the only exceptions, and they appear on every run. Any other *Delete* is
something the live app carries that the template or the parameters file does not
say; a change under `properties.template.scale` (`minReplicas`, `maxReplicas`, a
rule such as `http-scaler`) is the same thing for the app's scale, which the
template has declared in full since 2026-11-12 (`appMinReplicas`,
`appMaxReplicas`, `appHttpConcurrentRequests`). Settle each in the parameters file
or the template, run what-if again, and deploy only when the app's block shows
nothing but the noise the runbook lists.

If `Microsoft.App/containerApps/<app>` shows a `properties.configuration.secrets`
entry as *Delete*, or an env entry's `secretRef` going to `null`, a Key Vault flag
in the parameters file is off for a secret the live app carries by hand - set the
flag and run what-if again; do not deploy. Env entries created with `''` are plain
parameters the file does not set; the probes going to `httpGet /api/health` are the
template correcting a by-hand edit. All three happened on 2026-11-11; `runbook.md` →
*A template what-if shows the container app losing a secret, gaining blank
variables, or changing its probes* has the record and the list of what-if noise
that means nothing. And with `enableDbBackup` true before the backup exists,
what-if lists nothing for a Contributor - it fails on `roleAssignments/write`
first; the same runbook section says what to do.

## Custom domain

The container app answers at its own address, `<app>.<env-suffix>.azurecontainerapps.io`,
and that address never stops working. A custom hostname (`customDomainName`, e.g.
`platform.phb1899.com`) is **added beside it**, with a free Azure managed
certificate issued on the environment and renewed by Azure - nothing a person has
to renew, which is what prohibition 7 requires. It lives in the template rather
than in a one-off `az containerapp hostname bind` for the same reason
`containerImage` does: a template deployment replaces the whole container app, and
a hostname the template did not know about would be removed by the next routine
redeploy, silently.

**Two DNS records first.** Azure checks both when it issues the certificate, and the
deployment fails on the certificate if either is missing or has not propagated:

| Record | Name | Value |
|---|---|---|
| CNAME | `<hostname>` | the app's own FQDN (`az containerapp show … --query properties.configuration.ingress.fqdn`) |
| TXT | `asuid.<hostname>` | the environment's verification id (`az containerapp show … --query properties.customDomainVerificationId`) |

The verification id is a public value, not a secret. Check both with `nslookup
-type=CNAME <hostname>` and `nslookup -type=TXT asuid.<hostname>` before deploying.

**Two passes, because Azure will not issue a certificate for a hostname no app
carries, and the app cannot bind a certificate that does not exist yet.**
`customDomainBound` defaults to **true**, so the parameters file carries only the
hostname and no later deployment has to remember anything. The one exception is the
first deployment that sets the hostname: it passes the binding off on the command
line, adds the hostname to the ingress and issues the certificate, and nothing else.

```bash
# Pass 1 - the ONLY time customDomainBound is passed. Adds the hostname
# (unbound) and issues the managed certificate. Set customDomainName in
# infra/main.parameters.json first.
az deployment group create \
  --subscription <subscription-id> \
  --resource-group <resource-group> \
  --template-file infra/main.bicep \
  --parameters @infra/main.parameters.json \
  --parameters containerImage="$IMAGE" customDomainBound=false

# Pass 2 - the routine command from *Deploy*, exactly as written there.
# Binds the hostname to the certificate. Every deployment from here on is
# this command, and keeps the binding.
az deployment group create \
  --subscription <subscription-id> \
  --resource-group <resource-group> \
  --template-file infra/main.bicep \
  --parameters @infra/main.parameters.json \
  --parameters containerImage="$IMAGE"
```

`$IMAGE` is the running image, read as under *Deploy*, on both passes. Two outputs
appear once the hostname is set: `customDomainUrl` and `customDomainSsoRedirectUri`.

**The custom domain does not move sign-in.** `authUrl` stays whatever it is, so
Auth.js keeps building its callback on the app's own address, and the SSO app
registration keeps its existing redirect URI. Sign-in from the custom hostname
needs a **second** redirect URI on that registration, added beside the first
(`customDomainSsoRedirectUri` is the value; `runbook.md` → *What to ask IT for* →
Request 5 is the request), and only then is `authUrl` changed to the custom
hostname - a separate, later deployment. Changing `authUrl` before the redirect
URI exists breaks sign-in at both addresses. For `platform.phb1899.com` every
step of this is done (hostname 2026-10-21, redirect URI and `authUrl`
2026-10-22) and `authUrl` in the parameters file is the custom hostname; the
sequence stays here for the next hostname, and for the day a parameters file
with the old `authUrl` quietly moves sign-in back.

**To confirm it works:** `curl -sSI https://<hostname>/api/health` returns `200`
with no certificate warning, the certificate's subject is the hostname, and
`az containerapp show … --query properties.configuration.ingress.customDomains`
reads `bindingType: SniEnabled`. The app's own address still answers `200`.
`runbook.md` → *The custom domain answers with a certificate warning* has the
failure modes.

## What gets created

- Log Analytics workspace — Container Apps requires one
- Container Apps managed environment and container app
- Optionally a custom hostname on the container app with a free managed
  certificate on the environment (`customDomainName`; empty by default, and
  empty attaches nothing; see *Custom domain* above)
- Azure Container Registry (Basic)
- Key Vault (RBAC authorization)
- PostgreSQL Flexible Server, plus the application database
- User-assigned managed identity, with `AcrPull` on the registry and
  `Key Vault Secrets User` on the vault
- Optionally a resource-group budget (`enableBudget`, off by default)
- Optionally the Cost Intelligence run worker, a Container Apps Job (`enableCipWorker`,
  off by default and on in production since 2026-10-20; see `runbook.md`, "Cost
  Intelligence worker in Azure")
- Optionally the two BAS Reports jobs (`enableBasReports`, off by default; see *Reports:
  turning the jobs on* in `runbook.md`): a scheduler job on a cron (`basReportsSchedulerCron`,
  every fifteen minutes, UTC) and a worker job on a PostgreSQL scaler that counts queued
  report runs, two executions at most, both from one `bas-reports:<sha>` image
  (`Dockerfile.bas-reports` - Node and Playwright's Chromium, for the PDF - built by
  `deploy.yml` on merge) passed as `basReportsImage`.
  The same identity, registry pull and vault read as the web app; no role assignment is
  added.
- Optionally the nightly database backup (`enableDbBackup`, off by default; see
  `runbook.md`, "Nightly database backup"): a geo-redundant storage account with
  shared-key access disabled, one blob container (`dumps`), a lifecycle rule that
  deletes a dump after `dbBackupRetentionDays` (90) with 14 days of soft delete
  after, a `Storage Blob Data Contributor` assignment for the identity scoped to
  that container, and a scheduled Container Apps Job (`dbBackupCron`, 08:30 UTC)
  that runs `pg_dump` from the `db-backup:pg<postgresVersion>` image and uploads
  as the identity, refusing a dump under `dbBackupMinBytes` (10 MB). The image
  is built by hand - next section
- Three plain values for the Needs Review tab (`coReviewAppTenantId`,
  `coReviewAppClientId`, `coReviewSharePointFolder`; blank by default, and blank
  leaves the tab "not connected"; see `runbook.md`, "Needs Review". Blank in
  production until 2026-11-30, by decision, while the registration had no
  federated credential; the credential and the folder grant were both
  confirmed that day and the three went into the parameters file -
  `runbook.md`, "Request 5 status", and `docs/needs-review-verification.md`)
- Optionally the Phase 12 Part E shadow run (`enableCoShadow`, off by default;
  see `docs/phase-12-part-e-plan.md` and `runbook.md`, "The change-order shadow
  run"): three Container Apps Jobs from the `phb-co-engine` image
  (`coEngineImage`, read from the running job before a redeploy like
  `containerImage`) - the feed on `coShadowFeedCron`, the collector on
  `coShadowCollectCron`, and the Part D classify job on a manual trigger. The
  live tree is read as `phb-co-engine-reader` (Read only), the copy is written
  as `phb-co-engine`, both through the managed identity's federated
  credentials; the feed and the classify job carry the Change Orders Anthropic
  key, by reference, and the collector does not. Nine plain values name the two apps, the tenant, the drive, the
  copy's root and the two live tracker workbooks - the workbook paths are
  configuration here and spelled nowhere in code
- Optionally the alerts (`enableAlerts`, off by default; built 2026-11-02,
  brought up to `main` 2026-12-08, deployed 2026-12-10; see `runbook.md`,
  "Alerts (Phase 13 Part B)", and "Where Phase 13 stands (2026-12-11)" there:
  the address must be verified with Azure within thirty minutes of the first
  deployment that names it, or no email is sent - it was missed on the 10th
  and done on the 11th):
  one action group emailing `alertContactEmails` (a shared mailbox or M365
  group, never a person - the deployment fails if the flag is on and the list
  is empty), a failure rule for every job that exists, a silence rule for every
  scheduled job, a scaler rule for every event-driven job, and three metric
  rules on the database (alive, storage) and the web app (5xx). A job added to
  the template without a place in those lists fails
  `tests/deploy-guards.test.ts`. Every threshold and
  window is a parameter with a default and a reason
- Optionally the BAS collector check (`enableBasCollectorCheck`, off by
  default): a half-hourly Container Apps Job from the same `db-backup` image
  that reads the collector's newest successful run and fails past
  `basCollectorSilenceMinutes`, so the job-failure alert is the collector's
  alert. Needs the backup image, like `enableDbBackup`
- Optionally the Phase 14 production jobs (`enableCoLive`, off by default,
  **on in production since cutover on 2026-12-11**, and turned on only after
  the laptop's two scheduled tasks are disabled; see `docs/PHASE-14.md` and
  `runbook.md`, "Cutover: turning the live engine on"): two scheduled Container Apps Jobs from the same
  `coEngineImage` - the intake engine on `coLiveIntakeCron` and the response
  classifier on `coLiveClassifierCron`, an hour apart as on the laptop -
  against the LIVE change-order tree, whose root is `coLiveRoot` (blank until
  the day, spelled nowhere in code). The classifier alone carries the Change
  Orders Anthropic key, by reference, and reads the two live tracker
  workbooks by downloading them, read-only (`coLiveBidTrackerPath`,
  `coLiveMasterPath`, the shadow's values). After cutover, turning the flag
  off stops the pipeline

## The backup image is built by hand

The backup job runs `infra/db-backup/Dockerfile`: the official `postgres:17-alpine`
image plus `curl`, `openssl`, `infra/db-backup/backup.sh` and - since Phase 13
Part B - `infra/db-backup/collector-check.sh`, the BAS collector check, which the
check job runs from the same image by its own path (it needs only psql and the
backup script's URL parser, which it sources). No application code is in it and
**no workflow builds it**: a merge to `main` that changes `infra/db-backup/`
reaches either job only when a person rebuilds the image, and it is rebuilt for
nothing else but a change of PostgreSQL major. The tag is the major, and the
template names the image as `db-backup:pg${postgresVersion}`, so the `pg_dump`
client and the server are one number (`tests/db-backup-script.test.ts` holds the
Dockerfile's default to the template's).

```bash
az acr build --registry <registry-name> --image db-backup:pg17 infra/db-backup
```

The job pulls the tag at the start of every execution, so a rebuilt image needs
no deployment: the next run uses it. `runbook.md` → *Nightly database backup* →
*After a change to the script or the image* has the steps and the check.
`enableBasCollectorCheck` runs the same image and **needs it rebuilt from a
`main` that carries `collector-check.sh` before the flag is turned on**: an image
built before Phase 13 Part B merged has no such path, every execution of the
check would fail on its first line, and with the alerts on each failure is an
email.

For the first time only: `enableDbBackup: true` in the parameters file and a
template deployment after the build. The job references the image, so a
deployment with the flag on and no image fails at the job - build first.
`runbook.md` → *Nightly database backup* → *Turning it on* has the whole
sequence, the first-run check, and the restore procedure.

`npm run db:backup:verify` runs the image for real with nothing in Azure, and CI
runs it on every pull request: it builds the image with Docker, migrates a
throwaway PostgreSQL 17 (with pgvector) with the real migrations, and asserts
that an empty database is refused, that a dump **bigger than the container's
memory** lands with a verified MD5, that the uploaded bytes restore into an
empty database, that no request carries the password, and that five kinds of
failure exit non-zero. The memory half is there because production lacked it:
the upload held the dump in memory and every execution from 2026-11-23 to
2026-12-04 was OOM-killed (`runbook.md` → *The nightly backup failed*).

`postgresBackupRetentionDays` is the server's **own** point-in-time retention,
parameterised the same day so that a template deployment cannot silently reset
a value raised in the portal. Its default is **35** since 2026-12-09 - the live
value (read 2026-12-04) and the most the service allows; it was 7 before, the
live value on 2026-10-21. Read it before a deployment and pass what the server
holds, or the number you mean. `main.parameters.example.json` shows 35 since
2026-12-10; it showed 7 until then, so a file copied from it earlier must be
given the live value.

## Four things that are deliberate

**The database collation is set explicitly to `en_US.utf8`.** Every department and
position list is `ORDER BY name ASC`, so the ordering belongs to the database. `C` or
`POSIX` compares raw bytes and sorts `AI` before `Administrative`. It is also the
Flexible Server default — set anyway, because a default can change and this cannot be
corrected later without a dump and restore. See the collation section of
`runbook.md`.

**The identity is user-assigned, not system-assigned.** It has to exist before the
container app so IT can bind a federated identity credential to it, and because
`CLAUDE.md` prohibition 6 forbids binding anything to an individual.

**`GRAPH_CLIENT_SECRET` is not defined at all.** Production authenticates to Graph with
the managed identity and a federated credential. `createGraphCredential` throws if a
secret is present with `NODE_ENV=production` — a test asserts the Bicep does not supply
one either.

**The database has no auto-stop, and the budget cannot stop anything.** The container app
may scale to zero freely (`appMinReplicas`, 0 by default; the live app keeps one replica
warm since 2026-11-12, `runbook.md` → *Keeping one replica warm*); the database must not,
because the BAS collector's source data
rolls off the JACE after about 42 hours. PostgreSQL Flexible Server has no auto-stop
property to disable — only a manual `stop` — so the reachable failure is a full disk,
which makes the server refuse writes. `postgresStorageAutoGrow` is the guard: Azure
defaults it to `Disabled` and this template defaults it to `Enabled`, because the
failure it prevents destroys data held nowhere else while the cost of a larger disk is
recoverable. The budget carries notification contacts only and no action group, so no
spending threshold can stop the server.

## Four secrets are set by hand, not by the template

Four secrets are issued elsewhere and pasted into the vault once, by a person:
the Anthropic API key (next heading), the Change Orders module's own Anthropic
key (the heading after it), the BAS credential key and the Analyze database
URL. The template knows their names only - `ANTHROPIC-API-KEY`,
`CO-ANTHROPIC-API-KEY`, `BAS-CREDENTIAL-KEY` and `BAS-ASK-DATABASE-URL` - and
references each from the container app behind a boolean parameter. All four
are read under the managed identity's existing **Key Vault Secrets User**
grant on the vault; no new role assignment is needed, and
`tests/deploy-guards.test.ts` asserts that from the template's grants.
A fifth, Freeze Protection's `FP-ANTHROPIC-API-KEY` (2026-11-04), is wired the
same way behind `fpAnthropicApiKeyInKeyVault`; its heading follows the Change
Orders one. It is also the one that was put on the live app by hand and not in
the parameters file: from 2026-11-05 to 2026-11-11 the app carried the reference
while the flag held its default, and the next template deployment would have
removed it. `runbook.md` → *A template what-if shows the container app losing a
secret, gaining blank variables, or changing its probes* has the record.

All four exist in the production vault as of 2026-10-21, and the first three
flags are on; `coAnthropicApiKeyInKeyVault` stays false, for good: the web app
never reads that key. Since 2026-12-01 the classifier's jobs read it through
their own reference, behind `enableCoShadow`. `FP-ANTHROPIC-API-KEY` exists and the live app has referenced it
since 2026-11-05, so `fpAnthropicApiKeyInKeyVault` belongs in the parameters
file as `true` from 2026-11-11 on. `runbook.md` → *Secrets set by hand in Key Vault* carries the
dated status, and the commands below are for re-setting or rotating one.

## The Anthropic API key is set by hand, not by the template

`DATABASE-URL` and `AUTH-SECRET` are written into Key Vault by the template from
secure parameters, on the deployment that supplies them - the first one, and a
deliberate rotation; a deployment that omits them leaves both alone (see *Deploy*).
The Anthropic API key is different: it is issued once by the Anthropic Console, and
the person holding it puts it in the vault themselves. The template never sees the value - it knows only
the name, `ANTHROPIC-API-KEY`, and references it from the container app as the
`ANTHROPIC_API_KEY` environment variable when `anthropicApiKeyInKeyVault` is true.

Order matters. Container Apps resolves every Key Vault reference when it creates a
revision, so the secret has to exist before the parameter is turned on.

```powershell
# 1. Find the vault. Its name carries a hash suffix, so read it rather than guess it.
az keyvault list --resource-group <resource-group> --query "[].name" -o tsv

# 2. Set the secret. Read-Host keeps the key out of the command line and the
#    shell history; it is echoed to the screen, so do this at your own desk.
az keyvault secret set --vault-name <vault-name> --name ANTHROPIC-API-KEY --value (Read-Host "Anthropic API key")

# 3. Confirm it exists WITHOUT printing it.
az keyvault secret show --vault-name <vault-name> --name ANTHROPIC-API-KEY --query "{enabled:attributes.enabled, updated:attributes.updated}"

# 4. Set anthropicApiKeyInKeyVault to true in infra/main.parameters.json and redeploy.
```

The vault uses RBAC, so setting a secret needs **Key Vault Secrets Officer** on the
vault. `Contributor` and `Owner` on the resource group are management-plane roles
and do not grant it - expect `ForbiddenByRbac` without it, the same shape as the
three permission walls under *Deploying to Azure* in `runbook.md`.

The key does not expire, which is what prohibition 7 requires; it can be revoked in
the Anthropic Console. To rotate, run step 2 again with the new key - a new version
of the same secret - and create a new revision so the app picks it up.

## The Change Orders Anthropic key is a second key, set the same way

`CO_ANTHROPIC_API_KEY` is the Change Orders module's **own** Anthropic API key
(2026-10-16): a second key, issued separately in the Anthropic Console, so the
change-order pipeline and BAS Analyze are billed, rate-limited and revoked
independently of each other. It is wired exactly like the key above - Key Vault
`CO-ANTHROPIC-API-KEY`, referenced from the container app as
`CO_ANTHROPIC_API_KEY` when `coAnthropicApiKeyInKeyVault` is true - and it is
deliberately **not** the SDK's default variable name, because a client built
without an explicit key would otherwise read the BAS key silently
(`runbook.md` → *The Change Orders Anthropic key, the same way*). **What reads
it is the change-order classifier** (`phb-co-engine`, Phase 12 Part D), which
runs as Container Apps Jobs that carry the reference themselves, behind
`enableCoShadow`. The web app has no code that reads it, so
`coAnthropicApiKeyInKeyVault` stays false: turning it on would hand the key to
a process with no use for it. Absent from the vault, the secret stops the
classifier's model calls and nothing else, and it fails the deployment of
those jobs while `enableCoShadow` is true.

```powershell
# 1. Same vault as above.
# 2. Set the secret. A DIFFERENT key from ANTHROPIC-API-KEY - create one in the
#    Anthropic Console for the change-order pipeline. Read-Host keeps it out of
#    the command line and the shell history.
az keyvault secret set --vault-name <vault-name> --name CO-ANTHROPIC-API-KEY --value (Read-Host "Change Orders Anthropic API key")

# 3. Confirm it exists WITHOUT printing it.
az keyvault secret show --vault-name <vault-name> --name CO-ANTHROPIC-API-KEY --query "{enabled:attributes.enabled, updated:attributes.updated}"

# 4. Nothing to redeploy for a rotation: the jobs read the reference at each execution.
#    Leave coAnthropicApiKeyInKeyVault false (see above).
```

## The Freeze Protection Anthropic key is a third key, set the same way

`FP_ANTHROPIC_API_KEY` is the Freeze Protection module's own Anthropic API key
(2026-11-04), read by the equipment schedule import and nothing else. Key Vault
`FP-ANTHROPIC-API-KEY`, referenced as `FP_ANTHROPIC_API_KEY` from the **web
container app only** when `fpAnthropicApiKeyInKeyVault` is true. Absent, the
import says it is not set up and units are added by hand.

```powershell
az keyvault secret set --vault-name <vault-name> --name FP-ANTHROPIC-API-KEY --value (Read-Host "Freeze Protection Anthropic API key")
az keyvault secret show --vault-name <vault-name> --name FP-ANTHROPIC-API-KEY --query "{enabled:attributes.enabled, updated:attributes.updated}"
# Then fpAnthropicApiKeyInKeyVault: true in infra/main.parameters.json.
```

Set the secret BEFORE the flag: a reference to a missing secret fails the
whole revision. `deploy.yml` only swaps images, so until the next template
deployment, add the same secret reference (`fp-anthropic-api-key`) and env var
by hand on the container app (runbook → *The import says "Schedule import is
not set up"*).

**And the flag the same day the reference is added by hand.** Steps 1-3 of that
runbook route change the live app and nothing in the repository; until the flag
is in the parameters file they are drift, and a template deployment removes what
they added. That is what the what-if of 2026-11-11 found, six days after the
reference went live - `runbook.md` → *A template what-if shows the container app
losing a secret, gaining blank variables, or changing its probes*.

## The Knowledge Base Anthropic key is a third key, set the same way

`KB_ANTHROPIC_API_KEY` (2026-11-10) is the Knowledge Base's own key: Claude
Haiku re-sorts search results and Claude Sonnet writes answers with it. Wired
exactly like the Change Orders key - Key Vault `KB-ANTHROPIC-API-KEY`,
referenced as `KB_ANTHROPIC_API_KEY` when `kbAnthropicApiKeyInKeyVault` is
true - and never a fallback to either other key. Absent, KB search keeps its
own order and answers say they are not configured; nothing else changes.

```powershell
# A DIFFERENT key from the other two - create one in the Anthropic Console for the KB.
az keyvault secret set --vault-name <vault-name> --name KB-ANTHROPIC-API-KEY --value (Read-Host "Knowledge Base Anthropic API key")
az keyvault secret show --vault-name <vault-name> --name KB-ANTHROPIC-API-KEY --query "{enabled:attributes.enabled, updated:attributes.updated}"
# Then kbAnthropicApiKeyInKeyVault = true in infra/main.parameters.json, and redeploy.
```

## The BAS credential key is copied from the collector, byte for byte

`BAS_CREDENTIAL_KEY` is the AES-256 key that encrypts Niagara station passwords in
`bas_station_credentials`. It is **not generated for Azure**: every stored credential
was encrypted on the office PC under the collector's key, and the collector keeps
using that key wherever it runs. The value in the vault must be the value in the
collector's `.env` on the office PC, byte for byte - one character out and every
stored credential is unreadable ciphertext (`runbook.md` → *The BAS credential key,
the same way*). `BAS_CREDENTIAL_KEY_VERSION` is not a secret; it is the
`basCredentialKeyVersion` parameter, default `"1"`, which is what the office PC's rows
carry.

```powershell
# 1. Same vault as above.
# 2. Set the secret from the collector's .env. Read-Host keeps it out of the
#    command line and the shell history.
az keyvault secret set --vault-name <vault-name> --name BAS-CREDENTIAL-KEY --value (Read-Host "BAS_CREDENTIAL_KEY, exactly as in the collector .env")

# 3. Confirm it exists WITHOUT printing it. A 32-byte key is 44 base64
#    characters; a different length is a truncated or padded paste.
az keyvault secret show --vault-name <vault-name> --name BAS-CREDENTIAL-KEY --query "{enabled:attributes.enabled, updated:attributes.updated, length:length(value)}"

# 4. Set basCredentialKeyInKeyVault to true in infra/main.parameters.json and redeploy.
```

To confirm it works on the deployed site: Settings → a station that has a stored
login → the login panel shows the username and *password set* rather than
`decrypt_failed` or *not configured*, and *Replace* is offered. Do not re-enter a
password to make a red panel go green - that re-encrypts it under whatever key the
container has, and if that key is wrong the collector can no longer read it.

## The Analyze database URL is the bas_analyze role on this server

`BAS_ASK_DATABASE_URL` is the connection URL the Analyze tab's SQL runs through:
a separate, read-only PostgreSQL role, `bas_analyze`, on the **same** server and
database as the platform. It is not `DATABASE_URL`, which can write. The role is
created by `scripts/setup-bas-analyze-role.sql`, run as the server administrator
with a password you choose at run time (the file's header has the exact command,
including how to do it from the portal's Cloud Shell when you are off the office
network), and the URL is then built by hand and pasted into the vault once.

```powershell
# 1. Create or rotate the role on the Azure database (see the script's header;
#    it prompts for nothing itself - you pass the password as -v pw=...). It
#    prints the URL shape at the end and the password nowhere.

# 2. Same vault as above. Set the secret from the URL you built:
#      postgresql://bas_analyze:<password>@<server>.postgres.database.azure.com:5432/phb_platform?sslmode=require
#    Read-Host keeps it out of the command line and the shell history.
az keyvault secret set --vault-name <vault-name> --name BAS-ASK-DATABASE-URL --value (Read-Host "BAS_ASK_DATABASE_URL for the bas_analyze role")

# 3. Confirm it exists WITHOUT printing it.
az keyvault secret show --vault-name <vault-name> --name BAS-ASK-DATABASE-URL --query "{enabled:attributes.enabled, updated:attributes.updated}"

# 4. Set basAskDatabaseUrlInKeyVault to true in infra/main.parameters.json and
#    redeploy - with the RUNNING image, as under *Deploy*.
```

To confirm it works on the deployed site: `/bas/analyze` shows the *Things people
ask* chips instead of *Analyze is not configured on this server*, and one real
question - "When did the collector last run, and did it succeed?" - comes back as
an answer with its evidence panel. A *permission denied* answer means the role
is missing a grant: `runbook.md` → *Analyze answers "permission denied" for every
question*. To rotate, run the script again with a new password, set the secret
again, and create a new revision.

## First deployment ordering

The container app needs an image and its secrets before it can start, and its own URL
before Auth.js can build a callback. So the first pass is not a single command:

1. Deploy with `containerImage=mcr.microsoft.com/k8se/quickstart:latest`, passed
   explicitly on the command line. That public placeholder lets the app resource exist
   before the registry has anything in it. It listens on `:80`, not `:3000`, so its
   revision never passes the probes - expected on this one pass and a fault on any
   other. This is the only time the placeholder is ever passed.
2. Take `containerAppUrl` from the outputs, and redeploy with `authUrl` set to it (still
   the placeholder image: nothing else exists yet).
3. Give IT the `ssoRedirectUri` output and the `managedIdentityClientId` output — the
   redirect URI goes on the SSO app registration, and the federated credential is bound
   to that identity. Neither can be requested before this deployment exists.
4. Push to `main`. CI builds the real image, runs migrations, and deploys it.
5. Run the production seed **once**, by hand. See `runbook.md`.
6. Set the hand-set secrets as above - `BAS-CREDENTIAL-KEY` from the collector's
   `.env`, `ANTHROPIC-API-KEY` from the Anthropic Console, `BAS-ASK-DATABASE-URL` from
   the `bas_analyze` role the script creates - then redeploy with
   `basCredentialKeyInKeyVault=true`, `anthropicApiKeyInKeyVault=true` and
   `basAskDatabaseUrlInKeyVault=true`. Nothing before this step needs any of them.
   `CO-ANTHROPIC-API-KEY` must be in the vault before `enableCoShadow` is turned
   on, because the classifier's jobs reference it; `coAnthropicApiKeyInKeyVault`
   stays false.
   From here on every redeploy passes the **running** image, read with the
   `az containerapp show` line under *Deploy* - step 4 has put a real one there, and
   the placeholder must never come back.
7. Build the backup image (*The backup image is built by hand*), set
   `enableDbBackup: true`, redeploy, start one execution by hand and check the
   dump landed - `runbook.md` → *Nightly database backup* → *Turning it on*. Until
   this step the readings exist only on the server.
