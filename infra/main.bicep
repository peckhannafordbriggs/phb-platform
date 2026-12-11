// PHB Platform - production infrastructure.
//
// Deployed at RESOURCE GROUP scope. The subscription and resource group are
// therefore chosen on the command line, not written down here:
//
//   az deployment group create \
//     --subscription <subscription-id> \
//     --resource-group <resource-group> \
//     --template-file infra/main.bicep \
//     --parameters @infra/main.parameters.json \
//     --parameters containerImage="$IMAGE"   # the image the app runs NOW; see containerImage
//
// Nothing in this file assumes anything about PH+B. Every value that identifies
// an organisation, a region, a person or an environment is a parameter without a
// default. `az bicep build --file infra/main.bicep` should be run before any
// deployment - see infra/README.md.

targetScope = 'resourceGroup'

// ---------------------------------------------------------------------------
// Naming and placement
// ---------------------------------------------------------------------------

@description('Azure region for every resource. No default: the right region is a decision about where the data lives.')
param location string

@minLength(3)
@maxLength(11)
@description('Short lowercase prefix for generated resource names, e.g. "phbplat". Kept short because a registry name is capped at 50 characters and has a uniqueness suffix appended.')
param namePrefix string

@description('Environment discriminator that becomes part of every resource name, e.g. "prod".')
param environmentName string

// Globally-unique names (registry, key vault, database server) need a suffix
// that is stable for a given resource group but not guessable across tenants.
var uniqueSuffix = take(uniqueString(resourceGroup().id), 6)
var baseName = toLower('${namePrefix}-${environmentName}')

var logAnalyticsName = '${baseName}-logs'
var managedEnvironmentName = '${baseName}-env'
var containerAppName = '${baseName}-app'
var identityName = '${baseName}-identity'
// Registry names are alphanumeric only.
var registryName = toLower(replace('${namePrefix}${environmentName}${uniqueSuffix}', '-', ''))
var keyVaultName = take('${baseName}-kv-${uniqueSuffix}', 24)
var postgresServerName = '${baseName}-pg-${uniqueSuffix}'
// The jobs, named here so that the alert rules (Phase 13 Part B) can name
// them without reading a resource that may not be deployed.
var cipWorkerJobName = '${baseName}-cip-worker'
var kbWorkerJobName = '${baseName}-kb-worker'
// 30 and 31 characters with the production baseName, under Azure's cap of
// 32; the scheduler's resource has the story of the name that was 34.
var basReportsSchedulerJobName = '${baseName}-bas-reports-sched'
var basReportsWorkerJobName = '${baseName}-bas-reports-worker'
var dbBackupJobName = '${baseName}-db-backup'
var basCollectorCheckJobName = '${baseName}-bas-collector-check'
var coShadowFeedJobName = '${baseName}-co-shadow-feed'
var coShadowCollectJobName = '${baseName}-co-shadow-collect'
var coClassifyJobName = '${baseName}-co-classify'
// The Phase 14 production jobs, named for the laptop's two scheduled tasks
// (co-intake-scrub, co-response-classifier). The classifier's suffix is
// shortened: '-co-response-classifier' is 35 characters with the production
// baseName against Azure's cap of 32, and this is 31.
var coLiveIntakeJobName = '${baseName}-co-intake-scrub'
var coLiveClassifierJobName = '${baseName}-co-resp-classifier'

@description('Tags applied to every resource. Cost centre, owner group, and so on.')
param tags object = {}

// ---------------------------------------------------------------------------
// Container image
// ---------------------------------------------------------------------------

// NO DEFAULT, deliberately. Two things write this container app and each owns
// half of it: the deploy workflow (`az containerapp update --image`) sets the
// image and keeps everything else from the running revision, while a template
// deployment sets everything else and - because a deployment replaces the
// whole resource - the image too. This used to default to the public
// placeholder `mcr.microsoft.com/k8se/quickstart:latest`, and the parameters
// file never set it, so every routine template deployment after the first real
// deploy silently put the placeholder back. On 2026-10-13 that produced
// revision 0000053: a hello-world listening on :80 under probes for :3000,
// ActivationFailed, with the console log reading "Listening on :80..." - the
// placeholder's own line; Next prints "Ready in", never that. Making it
// required means a deployment that forgets it fails at parameter validation,
// before anything is created. Read the running image first:
//
//   az containerapp show -n <app> -g <rg> \
//     --query properties.template.containers[0].image -o tsv
//
// Only the very first deployment, when the registry is empty, passes the
// placeholder - explicitly, on the command line. infra/README.md has both
// commands; runbook.md -> "A template deployment fails activation".
@description('Image the container app runs. Required. Pass the image the app is running now (read it with `az containerapp show`), or the public placeholder on the very first deployment only.')
param containerImage string

// The image's own default. The Dockerfile sets PORT=3000 and EXPOSE 3000, the
// template does NOT set a PORT environment variable, and this one parameter
// feeds the ingress target port and both probes - so the image decides where
// the process listens and the template decides where the platform looks, and
// tests/deploy-guards.test.ts holds the two numbers equal. Do not add a PORT
// env entry below: the workflow path would carry it forward and the Dockerfile
// would stop being the single place the port is decided.
@description('Port the application listens on. Must equal PORT and EXPOSE in the Dockerfile; a test asserts it.')
param containerPort int = 3000

@description('CPU cores per replica. 0.5 with 1Gi is the smallest Container Apps combination that is not memory starved for a Node server.')
param containerCpu string = '0.5'

@description('Memory per replica.')
param containerMemory string = '1Gi'

// The web app's scale, parameterised in full since 2026-11-12. A what-if
// that day showed the live app at minReplicas 1 with an HTTP scale rule the
// template did not declare - a by-hand change (runbook.md, "A template
// what-if shows the container app losing a secret, gaining blank variables,
// or changing its probes", the 2026-11-12 record). A template deployment
// would have reverted both. The three parameters below let the parameters
// file say what the live app is, so it is no longer drift.

@description('Replicas kept running with no traffic. 0 scales to zero, with a cold start of about 30 s on the first request after five idle minutes (runbook.md, "A cold start takes about 30 seconds"); 1 keeps one replica warm, about $10 a month at this container size (runbook.md, "Keeping one replica warm"). The live app has carried 1 since 2026-11-12; the parameters file says so.')
@minValue(0)
param appMinReplicas int = 0

@description('Upper bound on replicas. Small on purpose: Graph throttling concentrates on one mailbox through one app identity.')
@minValue(1)
param appMaxReplicas int = 3

@description('The HTTP scale rule (http-scaler): concurrent requests per replica before KEDA adds another, up to appMaxReplicas. 10 is the Azure default and what the live app carried by hand from 2026-11-12; declared here so it is no longer drift.')
@minValue(1)
param appHttpConcurrentRequests int = 10

// ---------------------------------------------------------------------------
// PostgreSQL
// ---------------------------------------------------------------------------

@description('PostgreSQL major version.')
param postgresVersion string = '17'

@description('Flexible Server SKU name, e.g. Standard_B1ms.')
param postgresSkuName string

@description('Flexible Server tier: Burstable, GeneralPurpose or MemoryOptimized.')
@allowed([
  'Burstable'
  'GeneralPurpose'
  'MemoryOptimized'
])
param postgresSkuTier string

@description('Provisioned storage in GB.')
param postgresStorageGb int = 32

@description('Grow storage automatically when it approaches full. Defaults to Enabled, which is NOT the Azure default - a full disk makes the server refuse writes, which for this deployment is indistinguishable from the server being down. See the note above the resource before turning it off.')
@allowed([
  'Enabled'
  'Disabled'
])
param postgresStorageAutoGrow string = 'Enabled'

// Point-in-time retention is a parameter so that a template deployment cannot
// quietly reset a value somebody raised in the portal - the same drift that
// put the placeholder image back on 2026-10-13. The default is what the live
// server holds: 35, read with `az postgres flexible-server show` on
// 2026-12-04. It was 7 until 2026-12-09, the live value when this was
// parameterised on 2026-10-21; the server was raised to 35 afterwards, and
// from then a deployment from any parameters file that left this out would
// have cut the restore window back to a week and discarded the older restore
// points for good. The default is now the longest the service allows, so
// leaving it out can no longer shorten anything. These backups live WITH the
// server and are lost with it; the nightly dump job below is the copy that
// is not.
@minValue(7)
@maxValue(35)
@description('Days of point-in-time restore the server keeps. Read the live value before a deployment and pass it; a lower number here shortens production\'s restore window on the next deployment.')
param postgresBackupRetentionDays int = 35

@description('Administrator login for the database server. Not an email address, and not a person.')
param postgresAdminUsername string

// The two @secure() parameters below are OPTIONAL, and omitting one changes
// nothing (2026-10-21). Until then both were required on every deployment and
// whatever was typed was SET: on 2026-10-13 a value mistyped at the prompt
// rotated the production administrator password. Empty - the default - means
// "leave the existing value untouched": the server keeps its current password
// and DATABASE-URL keeps its current version; the session secret keeps its
// current version. Non-empty behaves as it always did. The decision is made
// ONCE, in the two `set…` variables below, and every use of either parameter
// is behind its variable, so an empty default can never set an empty password
// or create an empty secret version. See infra/README.md -> Deploy.
@secure()
@description('Administrator password. Optional: leave empty (the default) and the server keeps its current password and the DATABASE-URL secret keeps its current version. Required on the FIRST deployment, because a server cannot be created without one, and supplied again only when you mean to rotate it - a non-empty value SETS the password. Never commit it.')
param postgresAdminPassword string = ''

@description('Application database name.')
param databaseName string = 'phb_platform'

// ---------------------------------------------------------------------------
// Application configuration
// ---------------------------------------------------------------------------

@description('Comma-separated verified email domains permitted to sign in. Confirm the full list with IT.')
param allowedEmailDomains string

@description('Comma-separated bootstrap administrator addresses. If this is wrong when the seed runs, production comes up with zero admins and there is no UI path to fix it.')
param bootstrapAdminEmails string

@description('Public URL of the deployed app, used by Auth.js to build callback URLs. Leave empty on the first deployment - the URL does not exist until the container app does - then redeploy with it set.')
param authUrl string = ''

@secure()
@description('Auth.js session secret. Optional: leave empty (the default) and the AUTH-SECRET vault secret keeps its current version. Required on the first deployment (the container app references the secret and the reference must resolve), and supplied again only to rotate it, which signs every existing session out. Generate with `npx auth secret`.')
param authSecret string = ''

// ---------------------------------------------------------------------------
// Custom domain (2026-10-21)
// ---------------------------------------------------------------------------
//
// The app's own address (<app>.<env-suffix>.azurecontainerapps.io) always
// works and nothing here replaces it; a custom hostname is ADDED beside it,
// with a free Azure managed certificate issued on the environment. Two DNS
// records have to exist before the hostname is set, and both are checked by
// Azure when the certificate is issued:
//
//   CNAME  <hostname>        -> <app>.<env-suffix>.azurecontainerapps.io
//   TXT    asuid.<hostname>  -> the environment's customDomainVerificationId
//                               (a public UUID-like value, not a secret)
//
// A managed certificate cannot be issued for a hostname the app does not yet
// carry, and the app cannot bind a certificate that does not yet exist. So the
// FIRST deployment with customDomainName set runs with customDomainBound=false
// on the command line (hostname added, certificate issued), and every one after
// it runs with the default, true (hostname bound to the certificate). The
// default is true so that the parameters file never needs to carry the
// binding and a routine redeploy cannot drop it - exactly the placeholder-image
// rule above, in the other direction. authUrl is NOT changed by any of this:
// sign-in keeps building its callback on whatever authUrl says until the SSO
// app registration carries the new redirect URI as well.

@description('Custom hostname for the container app, e.g. "platform.example.com". Empty (the default) attaches no custom domain. Before setting it, the CNAME and the asuid TXT record described above must be live. The azurecontainerapps.io address the app already has keeps working beside it.')
param customDomainName string = ''

@description('Whether the custom hostname is bound to its managed certificate. Pass false ONLY on the first deployment that sets customDomainName: that pass adds the hostname and issues the certificate, which cannot be bound until it exists. Every later deployment leaves this at its default, true. Never write it into the parameters file.')
param customDomainBound bool = true

// Whitespace counts as empty: a stray space at a prompt must not become the
// administrator password. These two variables are the ONLY place the
// "was a value supplied" decision is made; every use of either secure
// parameter below is conditional on one of them.
var setPostgresAdminPassword = !empty(trim(postgresAdminPassword))
var setAuthSecret = !empty(trim(authSecret))

@description('Client ID of the SSO app registration. Not a secret; it appears in every authorization URL.')
param ssoClientId string

@description('Entra tenant ID. Not a secret.')
param ssoTenantId string

@description('Client ID of the Graph app registration. Empty until IT creates it; the mailbox module reports itself unconfigured until then.')
param graphClientId string = ''

@description('Graph app registration tenant ID.')
param graphTenantId string = ''

@description('Mailbox the Change Orders module may touch.')
param coMailbox string = ''

@description('Set to true once the Anthropic API key exists in Key Vault as ANTHROPIC-API-KEY - placed there by hand with `az keyvault secret set`, never as a template parameter. The container app then reads it by reference. Leave false until the secret exists: Container Apps resolves every Key Vault reference when it creates the revision, and a reference to a secret that is not there fails the whole deployment.')
param anthropicApiKeyInKeyVault bool = false

@description('Set to true once the Change Orders module\'s own Anthropic API key exists in Key Vault as CO-ANTHROPIC-API-KEY - a SECOND key, issued separately in the Anthropic Console so the change-order pipeline is billed, rate-limited and revoked independently of BAS Analyze, placed in the vault by hand, never as a template parameter. Read by the container app as CO_ANTHROPIC_API_KEY (lib/env.ts decides the name); nothing reads it until Phase 12 Part D is built, and absent it disables that and nothing else. Same conditional as the Anthropic key above, for the same reason.')
param coAnthropicApiKeyInKeyVault bool = false

@description('Set to true once the Freeze Protection module\'s own Anthropic API key exists in Key Vault as FP-ANTHROPIC-API-KEY - a third key, issued separately in the Anthropic Console, placed in the vault by hand, never as a template parameter. Read by the web container app only, as FP_ANTHROPIC_API_KEY (lib/env.ts decides the name); absent it disables the equipment schedule import and nothing else. Same conditional as the Anthropic key above, for the same reason.')
param fpAnthropicApiKeyInKeyVault bool = false

@description('Set to true once the Knowledge Base\'s own Anthropic API key exists in Key Vault as KB-ANTHROPIC-API-KEY - a THIRD key, issued separately in the Anthropic Console so KB search re-sorting and answers are billed, rate-limited and revoked independently of BAS Analyze and Change Orders, placed in the vault by hand, never as a template parameter. Read by the container app as KB_ANTHROPIC_API_KEY (lib/env.ts decides the name); absent, KB search keeps its own order and writes no answers, and nothing else changes. Same conditional as the Anthropic key above, for the same reason.')
param kbAnthropicApiKeyInKeyVault bool = false

@description('Set to true once the BAS credential key exists in Key Vault as BAS-CREDENTIAL-KEY - the 32-byte base64 AES key that encrypts Niagara station passwords in bas_station_credentials, placed there by hand, never as a template parameter. It MUST be byte-identical to the BAS_CREDENTIAL_KEY in the .env of the collector on the office PC: every stored credential was encrypted under that key, and a different one turns them all into unreadable ciphertext. Same conditional as the Anthropic key, for the same reason.')
param basCredentialKeyInKeyVault bool = false

@description('BAS_CREDENTIAL_KEY_VERSION: the integer stamped on a credential row when a password is saved, so a key rotation does not need a flag day. Not a secret - a plain value. 1 is the version the key on the office PC carries and the default in the code; change it only when introducing a new key, together with the secret above.')
param basCredentialKeyVersion string = '1'

@description('Set to true once the Analyze database URL exists in Key Vault as BAS-ASK-DATABASE-URL - the connection URL of the bas_analyze role on THIS server (scripts/setup-bas-analyze-role.sql creates the role and the operator chooses its password at run time), placed in the vault by hand, never as a template parameter. Read by the container app as BAS_ASK_DATABASE_URL; absent, the Analyze tab says it is not configured and nothing else changes. Same conditional as the two secrets above, for the same reason.')
param basAskDatabaseUrlInKeyVault bool = false

// ---------------------------------------------------------------------------
// Cost Intelligence
// ---------------------------------------------------------------------------

@description('Create the Cost Intelligence run worker job. Off until the ANTHROPIC-API-KEY-CIP secret exists in the vault - the job cannot be created without it. See runbook.md, "Cost Intelligence worker in Azure".')
param enableCipWorker bool = false

@description('Worker image. Required when enableCipWorker is true: the image the job runs now (`az containerapp job show`), or on first enable a cip-worker image built with `az acr build`. No placeholder default, so a redeploy cannot reset it.')
param cipWorkerImage string = ''

@description('Tenant ID of the CIP app registration (SharePoint access). Not a secret.')
param cipAppTenantId string = ''

@description('Client ID of the CIP app registration. Production signs in as it with the managed identity and a federated credential; no secret.')
param cipAppClientId string = ''

@description('SharePoint skills folder, as ids:<driveId>/<itemId>.')
param cipSharePointSkillsFolder string = ''

@description('SharePoint BID-DOC folder, as ids:<driveId>/<itemId>.')
param cipSharePointProjectsFolder string = ''

// ---------------------------------------------------------------------------
// Knowledge Base
// ---------------------------------------------------------------------------

@description('Create the Knowledge Base sync worker job. Off until a kb-worker image is in the registry - the job cannot be created without one. See runbook.md, "Knowledge Base worker in Azure".')
param enableKbWorker bool = false

@description('KB worker image. Required when enableKbWorker is true: the image the job runs now (`az containerapp job show`), or on first enable a kb-worker image built with `az acr build`. No placeholder default, so a redeploy cannot reset it.')
param kbWorkerImage string = ''

@description('Tenant ID of the KB app registration (read on the Knowledge Base library). Not a secret.')
param kbAppTenantId string = ''

@description('Client ID of the KB app registration. Production signs in as it with the managed identity and a federated credential; no secret.')
param kbAppClientId string = ''

@description('The folder holding the Knowledge Base project folders, as ids:<driveId>/<itemId>: +++CURATED_FOLDERS in the Knowledge Base site\'s Documents library (ids:<driveId> alone is the whole library). `npm run kb:source:check -- "<folder URL>"` checks the KB app can read it and prints the value.')
param kbSharePointLibraryUrl string = ''

@description('Azure OpenAI (Foundry) endpoint for Knowledge Base embeddings: the resource URL or the deployment\'s Target URI; only its host is used. Not a secret. Both the app and the KB worker read it; they sign in with the managed identity (role Cognitive Services OpenAI User on the resource), never a key.')
param kbEmbeddingEndpoint string = ''

@description('Name of the text-embedding-3-small deployment on that resource.')
param kbEmbeddingDeployment string = ''

// Change Orders → Needs Review (2026-10-21). A third app registration,
// phb-platform-co-review, read-only on the automation's _needs_review folder
// through Files.SelectedOperations.Selected - never the mail app, whose
// mailbox fence is load-bearing, and never a secret: production signs in as
// it with the managed identity and a federated credential, as the CIP app
// does. All three values are identifiers, not secrets. Blank leaves the
// Needs Review tab reporting itself not configured and nothing else changes.
@description('Tenant ID of the phb-platform-co-review app registration. Not a secret.')
param coReviewAppTenantId string = ''

@description('Client ID of the phb-platform-co-review app registration. Production signs in as it with the managed identity and a federated credential; no secret.')
param coReviewAppClientId string = ''

@description('The _needs_review folder, as ids:<driveId>/<itemId> or its browser URL.')
param coReviewSharePointFolder string = ''

@description('Model the skills run on. Empty means the default in lib/modules/cost-intelligence/runs.ts.')
param cipRunModel string = ''

// ---------------------------------------------------------------------------
// Knowledge Base sync worker
//
// The same shape as the CIP worker: a Container Apps Job that runs only while
// there is work. The admin's Index button writes a `queued` kb_sync_runs row
// (Check now a `queued` kb_source_checks row, and the daily library check is
// due once a day from 06:00 New York); every 15 seconds the scaler counts them
// and starts an execution, which runs
// `kb-worker.ts --once` - claims the sync with FOR UPDATE SKIP LOCKED, lists
// the library, reads every new or changed file, and exits. One at a time: the
// database allows one queued-or-running sync (kb_sync_runs_one_active_key).
//
// The first index of a whole library can take hours; replicaTimeout is four.
// A sync cut off by it stops sending heartbeats, is closed by the next one,
// and the files it had not reached stay pending for the next press. No retry.
//
// Reads SharePoint as the KB app registration through the managed identity's
// federated credential (request KB-3). No secret: the job holds only the
// database URL, by reference.
// ---------------------------------------------------------------------------

resource kbWorkerJob 'Microsoft.App/jobs@2024-03-01' = if (enableKbWorker) {
  name: kbWorkerJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Event'
      replicaTimeout: 14400
      replicaRetryLimit: 0
      eventTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
        scale: {
          minExecutions: 0
          maxExecutions: 1
          pollingInterval: 15
          rules: [
            {
              // Queued syncs, queued library checks (Check now), and 1 while
              // today's library check is due (kb_source_check_due(), the
              // 20261130120000_kb_source_checks migration): the daily SharePoint
              // change check needs no schedule of its own. The worker writes a
              // check's row before listing, so a due check stops being due the
              // moment it starts, even if it then fails.
              name: 'kb-work'
              type: 'postgresql'
              metadata: {
                query: 'SELECT (SELECT count(*) FROM kb_sync_runs WHERE status = \'queued\') + (SELECT count(*) FROM kb_source_checks WHERE status = \'queued\') + kb_source_check_due()'
                targetQueryValue: '1'
              }
              auth: [
                {
                  secretRef: 'database-url'
                  triggerParameter: 'connection'
                }
              ]
            }
          ]
        }
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${databaseUrlSecret.name}'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'kb-worker'
          image: kbWorkerImage
          command: [
            'npx'
            'tsx'
            'scripts/kb-worker.ts'
            '--once'
          ]
          resources: {
            cpu: json('2.0')
            memory: '4Gi'
          }
          env: [
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            {
              name: 'NODE_ENV'
              value: 'production'
            }
            {
              name: 'GRAPH_MANAGED_IDENTITY_CLIENT_ID'
              value: identity.properties.clientId
            }
            {
              name: 'PHB_PLATFORM_KB_APP_TENANT_ID'
              value: kbAppTenantId
            }
            {
              name: 'PHB_PLATFORM_KB_APP_CLIENT_ID'
              value: kbAppClientId
            }
            {
              name: 'KB_SHAREPOINT_LIBRARY_URL'
              value: kbSharePointLibraryUrl
            }
            {
              name: 'KB_EMBEDDING_ENDPOINT'
              value: kbEmbeddingEndpoint
            }
            {
              name: 'KB_EMBEDDING_DEPLOYMENT'
              value: kbEmbeddingDeployment
            }
          ]
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

// ---------------------------------------------------------------------------
// BAS Reports jobs (Reports, Phase 3): a scheduler and a worker
// ---------------------------------------------------------------------------

@description('Create the two BAS Reports jobs: the scheduler on a cron and the worker on a scaler. Off by default for the reason enableCipWorker is: the jobs name an image that has to be in the registry first.')
param enableBasReports bool = false

@description('The BAS Reports jobs image, for both jobs. Required when enableBasReports is true: the image the jobs run now (`az containerapp job show`), or on first enable a bas-reports image built with `az acr build`. No placeholder default, so a redeploy cannot reset it.')
param basReportsImage string = ''

@description('When the scheduler runs, as a cron in UTC. Every fifteen minutes: a report due at 06:00 in its building\'s zone is queued within fifteen minutes of that, and the scheduler itself collapses the ticks it missed into one run.')
param basReportsSchedulerCron string = '*/15 * * * *'

// The report email (Reports, Phase 4, the email half - 2026-11-17). The
// worker sends each finished run from the BAS mailbox through its own app
// registration, phb-platform-bas-mail (Vitis Request 7: Graph Mail.Send,
// application, fenced to the one mailbox by an Exchange
// ApplicationAccessPolicy, with a federated identity credential for this
// deployment's managed identity). Every value here is an identifier, not a
// secret, and NO Key Vault secret is added: production signs in as the app
// with the managed identity's token, exactly as the Change Orders mail app
// does, and the worker refuses to send with a client secret set.
@description('Client ID of the phb-platform-bas-mail app registration (Request 7). Not a secret. Blank: the worker reports the email as not configured and sends nothing.')
param basMailClientId string = ''

@description('Tenant ID of the phb-platform-bas-mail app registration. Not a secret.')
param basMailTenantId string = ''

@description('The mailbox report email is sent from. Blank means the controls team mailbox named in lib/modules/bas/reports/job-env.ts (DEFAULT_BAS_MAILBOX); no address is written in this file.')
param basMailbox string = ''

@description('The report email send gate, mirroring PHB_ALLOW_SEND. False: every delivery is recorded as not sent and nothing leaves the platform. Set true only once Request 7 is complete and a Send to me has been verified (runbook: Turning report email on).')
param basReportsAllowSend bool = false

// The platform alerts (2026-12-09): the last step of the scheduler job
// checks that the BAS collector is still succeeding against every station it
// connects to and that last night's dump is in the backup container, and
// emails the people who hold the right when either stops (lib/alerts/). The
// email goes through the report sender above, under the same send gate. This
// is the ONE switch that turns the step off, for maintenance: true unless
// somebody says otherwise, because alerts that are off by accident are the
// failure they exist to prevent.
@description('The platform alerts (collector silent, backup missing), sent by the BAS Reports scheduler job. True by default. False skips the whole step - no check, no email, no reminder, no recovery email, no test alert - until it is true again (runbook: Turning the platform alerts off for maintenance).')
param platformAlertsEnabled bool = true


// ---------------------------------------------------------------------------
// Phase 12 Part E - the change-order shadow run
// ---------------------------------------------------------------------------
//
// Three scheduled Container Apps Jobs, all behind enableCoShadow, off by
// default for the reason enableDbBackup is: they name an image that has to be
// in the registry first (phb-co-engine:<tag>, built from the phb-co-engine
// repository with `az acr build`). docs/phase-12-part-e-plan.md section 5 is
// the schedule; runbook.md "The change-order shadow run" is the operation.
//
//   feed      hourly at :45 on weekdays. Reads the LIVE change-order tree as
//             the READER app (phb-co-engine-reader: Files.SelectedOperations
//             .Selected, Read on the one folder, GET only by construction),
//             writes the COPY as the engine app (phb-co-engine: Sites.Selected,
//             Write on the site, the live folder refused by name in code),
//             takes the state snapshot at the UTC hours a quarter before the
//             laptop's two runs, builds the batch and runs the classifier's
//             pass on it with the Change Orders Anthropic key by reference.
//   collect   after each laptop run plus three hours and at the end of the
//             day: the laptop's answers, the comparison, the report, STOP.
//             No model call, so no key.
//   classify  the Part D job kept for one batch by hand during an
//             investigation. Manual trigger. (infra/classify-job.yaml.template
//             in phb-co-engine is the by-hand spec it replaces.)
//
// Container Apps evaluates a cron in UTC. The window runs under Eastern
// STANDARD time (DST ended 2026-11-01), so the laptop's 08:00 and 13:00 are
// 13:00 and 18:00 UTC; the feed's snapshot hours are 12 and 17; the collector
// runs at 16:00, 21:00 and 23:00 UTC. The next shift is March 2027 and is a
// deliberate change to these defaults in a commit that says so.
//
// Every identity below is a plain value: two app registrations' client ids
// and the tenant, authenticated with the managed identity through federated
// credentials. Nothing here expires and nothing here is a secret except the
// one Key Vault reference the feed carries.

@description('Create the three Phase 12 Part E shadow-run jobs: feed, collect and the Part D classify job, against the COPY of the change-order tree, never the live one. Off by default: the jobs name an image that has to be in the registry first (coEngineImage). See docs/phase-12-part-e-plan.md and runbook.md, "The change-order shadow run".')
param enableCoShadow bool = false

@description('The phb-co-engine image the shadow jobs run, as <registry>/phb-co-engine:<tag>. Required when enableCoShadow is true: the image the jobs run now (`az containerapp job show`), or on first enable the tag built with `az acr build` from the phb-co-engine repository. No placeholder default, so a redeploy cannot reset it.')
param coEngineImage string = ''

@description('Client ID of the phb-co-engine app registration (Sites.Selected, Write on the AI Sandbox site). The copy is written as it. Not a secret.')
param coEngineAppClientId string = ''

@description('Client ID of the phb-co-engine-reader app registration (Files.SelectedOperations.Selected, Read on the live folder). The live tree is read as it and only as it. Not a secret.')
param coReaderAppClientId string = ''

@description('Tenant ID both change-order app registrations live in. Not a secret.')
param coGraphTenantId string = ''

@description('Drive id of the AI Sandbox library (Documents), which holds both the live tree and the copy.')
param coShadowDriveId string = ''

@description('Drive-relative root of the shadow copy, a sibling top-level folder outside every watched folder; must contain "scratch", e.g. /phb-co-engine scratch/part-e-shadow-2026-11-09.')
param coShadowRoot string = ''

@description('Drive-relative path of the live bid tracker workbook, downloaded by the reader app at each snapshot and its tables read in memory (never the Graph workbook API, which refused the reader on 2026-11-30). Configuration on the job, never spelled in code.')
param coShadowBidTrackerPath string = ''

@description('Drive-relative path of the live master tracker workbook, read the same way.')
param coShadowMasterPath string = ''

@description('When the feed runs, as a cron in UTC. The default is every weekday hour at :45 from 11:45 to 22:45 UTC; the runs whose hour is in coShadowSnapshotHoursUtc also take the state snapshot.')
param coShadowFeedCron string = '45 11-22 * * 1-5'

@description('The UTC hours at which a feed run takes the state snapshot: a quarter before each laptop classifier run. 12,17 under Eastern standard time (08:00 and 13:00 ET).')
param coShadowSnapshotHoursUtc string = '12,17'

@description('When the collector runs, as a cron in UTC. The default is each laptop run plus three hours and the end of the day, under Eastern standard time.')
param coShadowCollectCron string = '0 16,21,23 * * 1-5'

@description('Which model judgments the shadow classifier runs: a comma-separated subset of bid_leader,classify,qa,match. All four for the window.')
param coShadowClassifierSteps string = 'bid_leader,classify,qa,match'

// ---------------------------------------------------------------------------
// The change-order engine on the LIVE tree (Phase 14)
// ---------------------------------------------------------------------------
//
// Two scheduled Container Apps Jobs behind enableCoLive, off by default and
// OFF UNTIL CUTOVER DAY: the intake engine and the response classifier on
// the laptop's own schedule, against the real change-order tree. They
// replace the laptop's two scheduled tasks (docs/PHASE-14.md 3.1 and 3.3)
// and must never run beside them (3.4): turning this flag on IS the
// repoint, made only after the laptop's tasks are disabled, on the day,
// from the checklist. The image is the phb-co-engine image the shadow runs
// (coEngineImage), built from a commit that carries the cutover change -
// the store addresses the live tree when its root says so (1.2). Nothing
// here spells the live folder: coLiveRoot is filled in the gitignored
// parameters file on the day, and the drive is the shadow's (one library
// holds the live tree and the copy).
//
//   intake      the laptop's co-intake-scrub: 07:00 and 12:00 America/New_York
//   classifier  the laptop's co-response-classifier: 08:00 and 13:00, an
//               hour after the intake on purpose (docs/PHASE-13.md: preserve
//               the ordering, not just the times)
//
// Container Apps evaluates a cron in UTC. The defaults are Eastern STANDARD
// time (12:00 and 17:00, 13:00 and 18:00 UTC); March 2027 moves them by an
// hour in a commit that says so, or the DST decision Phase 13 records
// governs. One execution at a time, no retry: a retry would be a second
// run against the live tree, and a failed run is for a person to re-run
// once after reading the log (Phase 13 Part B alerts it).
//
// After cutover, pausing these jobs - the flag off, or `az containerapp
// job stop` - STOPS THE PIPELINE, the opposite of the shadow, which was
// free to pause (docs/PHASE-14.md 3.2; runbook.md, "Cutover").

@description('Create the two Phase 14 production jobs, the intake engine and the response classifier, against the LIVE change-order tree on the laptop schedule. OFF until cutover day, and turned on only after the laptop two scheduled tasks are disabled (docs/PHASE-14.md 3.1 to 3.4): two instances on the live tree is the one thing this template must never produce. Needs coEngineImage, coEngineAppClientId, coGraphTenantId and coShadowDriveId as the shadow does.')
param enableCoLive bool = false

@description('Drive-relative root of the live change-order tree in the AI Sandbox library: the top-level folder every flow depends on, with its one A. Configuration on the day, spelled nowhere in code; blank until cutover.')
param coLiveRoot string = ''

@description('Drive-relative path of the live Bid Tracker workbook, downloaded and read in memory by the classifier (read-only, never saved back: prohibition 4). The same value the shadow read at every snapshot (coShadowBidTrackerPath).')
param coLiveBidTrackerPath string = ''

@description('Drive-relative path of the live master tracker, read the same way (the same value as coShadowMasterPath).')
param coLiveMasterPath string = ''

@description('When the intake engine runs, as a cron in UTC. Default: the laptop 07:00 and 12:00 ET under Eastern standard time.')
param coLiveIntakeCron string = '0 12,17 * * 1-5'

@description('When the response classifier runs, as a cron in UTC. Default: the laptop 08:00 and 13:00 ET under Eastern standard time, an hour after the intake.')
param coLiveClassifierCron string = '0 13,18 * * 1-5'

@description('Which model judgments the live classifier runs: a comma-separated subset of bid_leader,classify,qa,match. All four, as the shadow window ran them.')
param coLiveClassifierSteps string = 'bid_leader,classify,qa,match'

// ---------------------------------------------------------------------------
// Nightly database backup
// ---------------------------------------------------------------------------

@description('Create the nightly database backup: a storage account with a blob container, a 90-day lifecycle rule, and a scheduled Container Apps Job that runs pg_dump and uploads the dump as the managed identity. Off by default so a fresh deployment is not refused on an image that is not in the registry yet - build it first (infra/README.md), then turn this on. See runbook.md, "Nightly database backup".')
param enableDbBackup bool = false

// Container Apps evaluates this in UTC and there is no time-zone setting on a
// job, so a fixed local time does not exist: 08:30 UTC is 03:30 in New York
// under standard time and 04:30 under daylight time. Either is the quiet part
// of the night for a building-automation database.
@description('When the backup runs, as a cron expression in UTC. The default is 08:30 UTC: 03:30 America/New_York in winter, 04:30 in summer.')
param dbBackupCron string = '30 8 * * *'

@minValue(1)
@description('Days a dump is kept in blob storage before the lifecycle rule deletes it.')
param dbBackupRetentionDays int = 90

// An empty, freshly migrated platform database dumps to 0.4 MB and no
// production dump has been under 534 MB (2026-11-23), so ten megabytes is far
// from both. Deliberately not tight: a refused dump is a night with no
// backup. The same number is the script's own default
// (infra/db-backup/backup.sh), so the job behaves the same before and after
// the deployment that first passes it; tests/db-backup-script.test.ts holds
// the two to each other.
@minValue(1)
@description('The smallest dump, in bytes, the backup job will upload. A dump under it is too small to be this database: nothing is uploaded and the execution is Failed. See runbook.md, "The nightly backup failed".')
param dbBackupMinBytes int = 10000000

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------

@description('Create a resource-group budget. Off by default so a deployment cannot fail on a missing contact address.')
param enableBudget bool = false

@description('Monthly budget amount in the billing currency.')
param budgetAmount int = 50

@description('Addresses notified when the budget thresholds are crossed. Required when enableBudget is true.')
param budgetContactEmails array = []

@description('First day of the budget period, YYYY-MM-01. Azure rejects a start date in the past.')
param budgetStartDate string = ''

// ---------------------------------------------------------------------------
// Alerts (Phase 13 Part B) - noticing failure, and noticing silence
// ---------------------------------------------------------------------------
//
// Two different problems, and the second cannot be solved from inside a job.
// A job that ran and exited non-zero leaves a failure event in the
// environment's system log; a job that never ran leaves nothing, so the
// absence check lives outside it as a scheduled query over the same log that
// fires when an expected window passes with no completed execution. Both
// kinds of rule, and the three metric rules beside them, email ONE action
// group, and everything is behind enableAlerts. docs/PHASE-13.md -> Part B
// is the specification; runbook.md -> "Alerts" is the operation; the live
// facts the queries rest on (which Reason_s a finished execution logs, which
// a failed one logs) are in docs/phase-13-verification.md.
//
// Every number a person might want to change is a parameter below. Nothing
// here is specific to PH+B except through the parameters file.

@description('Create the alert rules and the action group they email. Off by default for two reasons: the action group needs an address, and the log-based rules are validated against the Log Analytics workspace when they are deployed, so they need an environment that has written ContainerAppSystemLogs_CL at least once (a fresh environment has not). See runbook.md, "Alerts".')
param enableAlerts bool = false

@description('Addresses every alert is emailed to. Required when enableAlerts is true - the deployment fails if it is on and this is empty, because an alert that goes nowhere is worse than none. A shared mailbox or an M365 group, NEVER a person: an alert bound to an individual stops being read the day they leave, silently (CLAUDE.md prohibition 6; docs/PHASE-13.md, Dependencies).')
param alertContactEmails array = []

@minValue(1)
@description('Server errors (HTTP 5xx) from the container app within fifteen minutes before the alert fires. 5 by observation: a routine revision rollout produced 1-2 in an hour on 2026-10-30, and the one burst worth an email (26 October: 143 in two hours, during a run of revision restarts) is far above it.')
param alertAppServerErrorsPer15Min int = 5

@minValue(50)
@maxValue(99)
@description('Storage percent on the database server above which the alert fires. autoGrow is the guard against a full disk; this is the warning that it is doing its job, or that it was turned off. 13 percent on 2026-11-02.')
param alertDbStoragePercent int = 85

@minValue(1)
@description('KEDAScalerFailed events from one event-driven worker (Cost Intelligence, Knowledge Base, BAS Reports) within thirty minutes before its alert fires. A scaler polls the database every 15 to 30 s; a server restart of a minute leaves three or four (2026-10-23, 03:50 UTC: four from the Cost Intelligence worker, then fine; 2026-11-17, 04:30 UTC: three each from it and the Reports worker), and a scaler that cannot reach the database at all leaves one every poll - the state in which queued runs stay Queued forever. Read against thirty days of the live log on 2026-12-08: no worker passed 4 in any half hour.')
param alertScalerFailuresPer30Min int = 4

@minValue(1)
@maxValue(47)
@description('Hours without a completed nightly backup execution before the silence alert fires. The backup runs once a day (dbBackupCron), so 26 gives it two hours of slack. The ceiling is two days, because that is the longest window a log alert rule can look back over.')
param alertDbBackupSilenceHours int = 26

@minValue(1)
@maxValue(47)
@description('Hours without a completed BAS Reports scheduler execution before its silence alert fires. The scheduler runs every ten or fifteen minutes around the clock (basReportsSchedulerCron), so 1 is four to six missed runs. Read against 26 days of the live log on 2026-12-08: the longest gap between two completed executions was twelve minutes, and this rule would not have fired once.')
param alertBasReportsSchedulerSilenceHours int = 1

// --- The BAS collector check: a job whose failure IS the collector's alert --
//
// The collector runs on the office PC and writes bas_ingest_runs every
// fifteen minutes. Azure Monitor cannot read a table, so this job reads it:
// every half hour it asks for the newest successful collector run and exits
// non-zero when that run is older than basCollectorSilenceMinutes. The job
// failure rule above then emails; the job silence rule catches the check
// itself not running. Same image as the nightly backup (it holds psql), same
// secret by reference, one more script in that image.

@description('Create the BAS collector check job. Needs the db-backup image in the registry (infra/README.md, "The backup image is built by hand"), rebuilt from a main that carries collector-check.sh - an image built before Phase 13 Part B merged has no such script and every execution would fail. Off by default for that reason, like enableDbBackup. See runbook.md, "Alerts" -> "The BAS collector is silent".')
param enableBasCollectorCheck bool = false

@description('When the collector check runs, as a cron in UTC. Every half hour by default; the collector writes every fifteen minutes.')
param basCollectorCheckCron string = '*/30 * * * *'

@minValue(15)
@description('Minutes since the newest successful collector run (status ok or partial) after which the check fails and the alert fires. 60 by default: the collector runs every fifteen minutes, so this is four missed passes, and a change-of-value point can roll its history off the JACE in about two hours (runbook.md, "The roll horizon column shows two numbers") - the alert has to arrive before that, not after.')
param basCollectorSilenceMinutes int = 60

@minValue(1)
@maxValue(47)
@description('Hours without a completed collector-check execution before ITS silence alert fires - the check not running is a different failure from the collector not running, and is the one a crashed check cannot report. 3 gives a half-hourly job six missed runs.')
param alertBasCollectorCheckSilenceHours int = 3

// --- The shadow run's two scheduled jobs (Phase 12 Part E) --------------------
//
// Written on 2026-11-02, before any shadow job had run, and back-tested on
// 2026-12-08 against the jobs' first week in the live log: the feed's band
// never read a silence that was not there, and the collector's did every
// morning until its last hour moved from 7 to 6. Neither rule has fired in
// Azure. The windows assume the crons in the Part E section, in UTC under
// Eastern standard time; when those move (March 2027), these move with them
// in the same commit. docs/phase-13-verification.md has the back-test.

@minValue(1)
@maxValue(47)
@description('Hours without a completed feed execution, during the check band, before the alert fires. The feed runs hourly at :45 (coShadowFeedCron); 2 is one missed run plus slack.')
param alertCoShadowFeedSilenceHours int = 2

@minValue(0)
@maxValue(23)
@description('First UTC hour of the band in which the feed silence check is live. 14: by then the 12:45 feed has completed and the 2-hour lookback contains it. Weekdays only, by the feed\'s cron.')
param alertCoShadowFeedCheckFromHourUtc int = 14

@minValue(0)
@maxValue(23)
@description('Last UTC hour of the feed silence band, inclusive. 23: the last feed is at 22:45. Between the end of this band and the start of the next, the feed is not expected and its silence is not alerted on.')
param alertCoShadowFeedCheckToHourUtc int = 23

@minValue(1)
@maxValue(47)
@description('Hours without a completed collector execution, during the check band, before the alert fires. The collector runs at 16:00, 21:00 and 23:00 UTC (coShadowCollectCron); 8 covers the longest gap between two consecutive runs within one weekday (16:00 to 23:00 is seven) with an hour of slack.')
param alertCoShadowCollectSilenceHours int = 8

@minValue(0)
@maxValue(23)
@description('First UTC hour of the collector silence band. The band may wrap midnight: 21 through 6 means 21:00-23:59 and 00:00-06:59, which with an 8-hour lookback expects the 16:00 run from 21:00 and the 23:00 run until 06:59 the next morning. The weekday test is made on the start of the lookback, so a Monday morning does not expect a Sunday run.')
param alertCoShadowCollectCheckFromHourUtc int = 21

@minValue(0)
@maxValue(23)
@description('Last UTC hour of the collector silence band, inclusive. 6, not 7: the 23:00 run completes two to five minutes after the hour, so from 07:05 an 8-hour lookback no longer holds it. Back-tested on 2026-12-08 against the first week the jobs ran: with 7 the rule read a silence that was not there on four mornings of four (07:15 to 07:45 UTC), with 6 on none.')
param alertCoShadowCollectCheckToHourUtc int = 6

// --- The two production change-order jobs (Phase 14) --------------------------
//
// Written on 2026-12-09, when the cutover branch was brought up to a main
// that had gained the alerts, and before either job has existed: nothing
// here has been back-tested against a real execution, as the shadow's bands
// were. Each job runs twice a weekday, five hours apart, with a 30-minute
// timeout; a six-hour lookback holds the earlier run until the later one is
// due, and each band opens an hour after the day's first run and closes
// while the lookback still holds the last (the guard test does that
// arithmetic). The windows assume the crons in the Phase 14 section, in UTC
// under Eastern standard time; when those move (March 2027), these move with
// them in the same commit.

@minValue(1)
@maxValue(47)
@description('Hours without a completed production intake execution, during the check band, before the alert fires. The intake runs at 12:00 and 17:00 UTC on weekdays (coLiveIntakeCron); 6 is the five hours between the two plus an hour of slack.')
param alertCoLiveIntakeSilenceHours int = 6

@minValue(0)
@maxValue(23)
@description('First UTC hour of the band in which the production intake silence check is live. 13: by then the 12:00 run has completed or timed out (30 minutes) and the 6-hour lookback contains it. Weekdays only, by the job\'s cron.')
param alertCoLiveIntakeCheckFromHourUtc int = 13

@minValue(0)
@maxValue(23)
@description('Last UTC hour of the production intake silence band, inclusive. 22: the last run of the day starts at 17:00, and through 22:59 a 6-hour lookback still holds it. After that the job is not expected until the next weekday and its silence is not alerted on.')
param alertCoLiveIntakeCheckToHourUtc int = 22

@minValue(1)
@maxValue(47)
@description('Hours without a completed production classifier execution, during the check band, before the alert fires. The classifier runs at 13:00 and 18:00 UTC on weekdays (coLiveClassifierCron), an hour after the intake; 6 as for the intake.')
param alertCoLiveClassifierSilenceHours int = 6

@minValue(0)
@maxValue(23)
@description('First UTC hour of the production classifier silence band. 14: an hour after the 13:00 run, as the intake band is an hour after the 12:00 run.')
param alertCoLiveClassifierCheckFromHourUtc int = 14

@minValue(0)
@maxValue(23)
@description('Last UTC hour of the production classifier silence band, inclusive. 23: the last run of the day starts at 18:00, and through 23:59 a 6-hour lookback still holds it.')
param alertCoLiveClassifierCheckToHourUtc int = 23

// ---------------------------------------------------------------------------
// Observability
// ---------------------------------------------------------------------------

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2022-10-01' = {
  name: logAnalyticsName
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
  }
}

// ---------------------------------------------------------------------------
// Identity
//
// One user-assigned identity, used for three things: pulling from the registry,
// reading secrets from Key Vault, and - in a later phase - federating to the
// Graph app registration. User-assigned rather than system-assigned because it
// has to exist before the container app does, so IT can bind a federated
// credential to it. CLAUDE.md prohibition 6: never bind anything to a person.
// ---------------------------------------------------------------------------

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: identityName
  location: location
  tags: tags
}

// ---------------------------------------------------------------------------
// Container registry
// ---------------------------------------------------------------------------

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: registryName
  location: location
  tags: tags
  sku: {
    name: 'Basic'
  }
  properties: {
    // The identity pulls with Entra credentials. Admin user is a shared
    // username and password that cannot be attributed to anyone.
    adminUserEnabled: false
  }
}

// AcrPull, by role definition GUID. The name must be deterministic for the
// assignment to be idempotent across redeployments.
var acrPullRoleId = '7f951dda-4ed3-4680-a7ca-43fe172d538d'

resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, identity.id, acrPullRoleId)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPullRoleId)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------------------------------------------------------------------------
// Key Vault
// ---------------------------------------------------------------------------

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: keyVaultName
  location: location
  tags: tags
  properties: {
    sku: {
      family: 'A'
      name: 'standard'
    }
    tenantId: subscription().tenantId
    // RBAC rather than access policies: role assignments are visible in the
    // same place as every other permission, and are what the identity below
    // actually uses.
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    // enablePurgeProtection is deliberately not set. Once enabled it cannot be
    // turned off, and a vault name is then unusable for 90 days after deletion -
    // which is exactly what hurts while a first deployment is still being
    // iterated on. Turn it on once the deployment has settled.
    publicNetworkAccess: 'Enabled'
  }
}

// Key Vault Secrets User - read secret values, nothing else.
var keyVaultSecretsUserRoleId = '4633458b-17de-408a-b874-0445c86b69e6'

resource keyVaultRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: keyVault
  name: guid(keyVault.id, identity.id, keyVaultSecretsUserRoleId)
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      keyVaultSecretsUserRoleId
    )
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------------------------------------------------------------------------
// PostgreSQL Flexible Server
// ---------------------------------------------------------------------------

// THIS SERVER MUST NOT STOP ACCEPTING WRITES.
//
// The container app scales to zero freely - a cold start costs a few seconds.
// The database is not equivalent: the BAS collector writes into bas_readings on
// a cadence, and the JACE only retains about 42 hours before the controller
// rolls the data off. Time the database spends unable to accept a write is data
// that stops existing anywhere. See docs/08-bas-and-niagara.md.
//
// Two mechanisms could take writes away, and they are NOT the same thing:
//
//   Auto-stop. Does not exist for PostgreSQL Flexible Server. There is no
//   auto-stop, auto-pause or auto-shutdown property on this resource type and
//   no such flag on `az postgres flexible-server create` - only a MANUAL
//   `az postgres flexible-server stop`, which a person has to run and which
//   auto-restarts after 7 days. (Auto-pause is an Azure SQL serverless
//   feature. Do not go looking for it here again.) Nothing below disables it
//   because there is nothing to set.
//
//   A full disk. This one is real and reachable. At 100% the server refuses
//   writes, which for the collector is indistinguishable from the server being
//   down, and recovery needs a person to notice and resize. `autoGrow` is the
//   guard. Azure defaults it to Disabled; this template defaults it to Enabled
//   and states so, because the failure it prevents destroys data that exists
//   nowhere else, and the cost of growing a disk is recoverable while the
//   readings are not. Turning it off is a decision to monitor free space by
//   hand.
//
// No budget action, cost policy or automation is attached to this server. The
// budget below only sends mail; a budget that could stop a resource would put
// the paragraph above at the mercy of a spending threshold.
resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: postgresServerName
  location: location
  tags: tags
  sku: {
    name: postgresSkuName
    tier: postgresSkuTier
  }
  properties: {
    version: postgresVersion
    administratorLogin: postgresAdminUsername
    // The password is present in the request ONLY when one was supplied. A
    // flexible server PUT without administratorLoginPassword keeps the
    // current password; one with it SETS it, whatever it is. Spreading an
    // empty object leaves the property out of the request altogether, which
    // is not the same as sending it empty or null.
    ...(setPostgresAdminPassword ? { administratorLoginPassword: postgresAdminPassword } : {})
    storage: {
      storageSizeGB: postgresStorageGb
      autoGrow: postgresStorageAutoGrow
    }
    backup: {
      backupRetentionDays: postgresBackupRetentionDays
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: {
      mode: 'Disabled'
    }
    network: {
      publicNetworkAccess: 'Enabled'
    }
  }
}

// THE COLLATION IS LOAD-BEARING.
//
// Every department and position list is ORDER BY name ASC, so the ordering is
// the database's, not the application's. `C` or `POSIX` compares raw bytes and
// sorts every uppercase letter before every lowercase one, which puts `AI`
// ahead of `Administrative` and the lists in visibly the wrong order.
//
// en_US.utf8 is also the Flexible Server default, and it is set explicitly here
// anyway: a default is something that can change, and this cannot be corrected
// later without a dump and restore. See runbook.md.
resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: databaseName
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}

// Lets other Azure services - the container app - reach the server. This is the
// documented 0.0.0.0 sentinel, which means "Azure internal traffic", NOT the
// whole internet.
resource allowAzureServices 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = {
  parent: postgres
  name: 'AllowAllAzureServicesAndResourcesWithinAzureIps'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

// Extensions a migration may CREATE. Flexible Server refuses CREATE EXTENSION
// for anything not on this list, and a refused migration stops `migrate
// deploy` and with it every later deploy of the platform.
//
// VECTOR (pgvector) is the Knowledge Base search index -
// prisma/migrations/20261027120000_add_kb_index. The value REPLACES the whole
// list: to allow another extension, append to it with a comma, never set it
// to the new one alone. Deploying this template is not part of CI, so a live
// server needs the same value set by hand first, and so does any server a
// backup is restored onto - runbook.md -> *A migration fails with "extension
// "vector" is not allow-listed"*.
resource allowedExtensions 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: postgres
  name: 'azure.extensions'
  properties: {
    value: 'VECTOR'
    source: 'user-override'
  }
}

// ---------------------------------------------------------------------------
// Secrets
//
// Written into Key Vault from secure parameters, so no value is ever in this
// repository or in a parameters file that gets committed. Azure does not log
// the value of a parameter marked @secure().
//
// Both secret resources are CONDITIONAL on their parameter having been
// supplied (2026-10-21). A deployment that omits the parameter does not touch
// the secret: no PUT, no new version, the container app's reference keeps
// resolving to the version already there. A deployment that supplies it writes
// a new version, exactly as before. The resources keep their symbolic names so
// the container app and the worker job still depend on them, and ARM ignores a
// dependency on a resource whose condition is false.
//
// Key Vault secret names allow alphanumerics and hyphens only, hence the naming
// that differs from the environment variables they become.
// ---------------------------------------------------------------------------

// Only meaningful when a password was supplied; with none it would be a URL
// with an empty password, and the conditional below is what keeps that URL
// from ever being written.
var databaseUrl = 'postgresql://${postgresAdminUsername}:${uriComponent(postgresAdminPassword)}@${postgres.properties.fullyQualifiedDomainName}:5432/${databaseName}?sslmode=require'

resource databaseUrlSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = if (setPostgresAdminPassword) {
  parent: keyVault
  name: 'DATABASE-URL'
  properties: {
    value: databaseUrl
  }
}

resource authSecretSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = if (setAuthSecret) {
  parent: keyVault
  name: 'AUTH-SECRET'
  properties: {
    value: authSecret
  }
}

// The Anthropic API key is deliberately NOT a resource here and not a
// parameter. The two secrets above are generated at deploy time and were, until
// 2026-10-21, passed on every deploy; this one is issued once by the Anthropic
// Console and pasted into the vault once, by the person holding it, so a
// routine redeploy never needs it on the command line and can never overwrite
// it with a blank. The template only knows the name it is stored under.
// infra/README.md has the command; runbook.md has what goes wrong.
var anthropicApiKeySecretName = 'ANTHROPIC-API-KEY'

// The Change Orders module's Anthropic key is the same shape and a DIFFERENT
// key (2026-10-16): issued separately in the Anthropic Console, pasted into
// the vault once by hand, so the change-order pipeline and BAS Analyze are
// billed, rate-limited and revoked independently. The template knows the
// name only.
var coAnthropicApiKeySecretName = 'CO-ANTHROPIC-API-KEY'

// Freeze Protection's key, the same shape and a different key (2026-11-04):
// read by the web app's equipment schedule import, nothing else. The template
// knows the name only.
var fpAnthropicApiKeySecretName = 'FP-ANTHROPIC-API-KEY'

// The Knowledge Base's Anthropic key (2026-11-10): the same shape, a third
// key, so KB answers are billed and revoked on their own.
var kbAnthropicApiKeySecretName = 'KB-ANTHROPIC-API-KEY'

// The BAS credential key is the same shape: issued once (generated on the
// office PC, where the collector already uses it), pasted into the vault once
// by hand, never on a deploy's command line. The template knows the name only.
var basCredentialKeySecretName = 'BAS-CREDENTIAL-KEY'

// The Analyze database URL is the third of the same shape: the bas_analyze
// role's connection URL on this server, built by the operator after running
// scripts/setup-bas-analyze-role.sql, pasted into the vault once, never on a
// deploy's command line. The template knows the name only.
var basAskDatabaseUrlSecretName = 'BAS-ASK-DATABASE-URL'

var hasCustomDomain = !empty(trim(customDomainName))
var managedCertificateName = 'mc-${replace(toLower(trim(customDomainName)), '.', '-')}'
// Built with resourceId() rather than a symbolic reference ON PURPOSE. The
// certificate depends on the app (the hostname must be on the app before Azure
// will issue for it), so a symbolic reference from the app back to the
// certificate would be a cycle. The id is a string the app carries; on the
// bound pass the certificate already exists, because the unbound pass made it.
var managedCertificateId = resourceId('Microsoft.App/managedEnvironments/managedCertificates', managedEnvironmentName, managedCertificateName)
// The one custom-domain entry the ingress carries, in one of its two states.
// A bound entry names the certificate; an unbound one does not carry the key
// at all, which is not the same as carrying it empty.
var customDomains = hasCustomDomain
  ? [
      customDomainBound
        ? {
            name: trim(customDomainName)
            bindingType: 'SniEnabled'
            certificateId: managedCertificateId
          }
        : {
            name: trim(customDomainName)
            bindingType: 'Disabled'
          }
    ]
  : []

// ---------------------------------------------------------------------------
// Container Apps
// ---------------------------------------------------------------------------

resource managedEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: managedEnvironmentName
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
  }
}

resource containerApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: containerAppName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: managedEnvironment.id
    configuration: {
      ingress: {
        // Reachable from the internet. Sign-in is still gated by Entra, the
        // tenant check and the domain allow-list.
        external: true
        targetPort: containerPort
        transport: 'auto'
        allowInsecure: false
        // The custom hostname, if any, beside the app's own address. See the
        // Custom domain section above for the two-pass binding.
        customDomains: customDomains
        traffic: [
          {
            latestRevision: true
            weight: 100
          }
        ]
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${databaseUrlSecret.name}'
          identity: identity.id
        }
        {
          name: 'auth-secret'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${authSecretSecret.name}'
          identity: identity.id
        }
        // Conditional, because a reference to a secret that is not in the
        // vault fails the revision - see the anthropicApiKeyInKeyVault param.
        ...(anthropicApiKeyInKeyVault
          ? [
              {
                name: 'anthropic-api-key'
                keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${anthropicApiKeySecretName}'
                identity: identity.id
              }
            ]
          : [])
        ...(coAnthropicApiKeyInKeyVault
          ? [
              {
                name: 'co-anthropic-api-key'
                keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${coAnthropicApiKeySecretName}'
                identity: identity.id
              }
            ]
          : [])
        ...(fpAnthropicApiKeyInKeyVault
          ? [
              {
                name: 'fp-anthropic-api-key'
                keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${fpAnthropicApiKeySecretName}'
                identity: identity.id
              }
            ]
          : [])
        ...(kbAnthropicApiKeyInKeyVault
          ? [
              {
                name: 'kb-anthropic-api-key'
                keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${kbAnthropicApiKeySecretName}'
                identity: identity.id
              }
            ]
          : [])
        ...(basCredentialKeyInKeyVault
          ? [
              {
                name: 'bas-credential-key'
                keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${basCredentialKeySecretName}'
                identity: identity.id
              }
            ]
          : [])
        ...(basAskDatabaseUrlInKeyVault
          ? [
              {
                name: 'bas-ask-database-url'
                keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${basAskDatabaseUrlSecretName}'
                identity: identity.id
              }
            ]
          : [])
      ]
    }
    template: {
      containers: [
        {
          name: 'web'
          image: containerImage
          resources: {
            cpu: json(containerCpu)
            memory: containerMemory
          }
          env: [
            // Secrets by reference. The value never appears in the resource
            // definition, the deployment history, or `az containerapp show`.
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            {
              name: 'AUTH_SECRET'
              secretRef: 'auth-secret'
            }
            // Everything below is configuration, not secret.
            {
              name: 'NODE_ENV'
              value: 'production'
            }
            {
              name: 'AUTH_URL'
              value: authUrl
            }
            {
              name: 'AUTH_MICROSOFT_ENTRA_ID_ID'
              value: ssoClientId
            }
            {
              name: 'AUTH_MICROSOFT_ENTRA_ID_TENANT_ID'
              value: ssoTenantId
            }
            {
              name: 'ALLOWED_EMAIL_DOMAINS'
              value: allowedEmailDomains
            }
            {
              name: 'BOOTSTRAP_ADMIN_EMAIL'
              value: bootstrapAdminEmails
            }
            // CLAUDE.md prohibition 1 still holds: nothing in this system
            // sends automatically. This gate was 'false' from the first
            // deployment until 2026-10-14, when the platform owner opened it
            // after a supervised test send on 2026-09-29 (a ZZTEST draft to the
            // operator's own address, which arrived and appeared in Sent
            // Items). It is 'true' here so a template deployment does not
            // close it again; every send is still one human, one draft, one
            // deliberate action. Exactly the lowercase string - 'TRUE' and
            // 'True' leave the gate shut. tests/deploy-guards.test.ts holds
            // this value. To close it in an emergency, see runbook.md ->
            // "The send gate is open, deliberately".
            {
              name: 'PHB_ALLOW_SEND'
              value: 'true'
            }
            {
              name: 'GRAPH_CLIENT_ID'
              value: graphClientId
            }
            {
              name: 'GRAPH_TENANT_ID'
              value: graphTenantId
            }
            // Deliberately absent: GRAPH_CLIENT_SECRET. Production authenticates
            // to Graph with the managed identity and a federated credential, and
            // createGraphCredential throws if a secret is set in production.
            {
              name: 'GRAPH_MANAGED_IDENTITY_CLIENT_ID'
              value: identity.properties.clientId
            }
            {
              name: 'CO_MAILBOX'
              value: coMailbox
            }
            // BAS Analyze's key, read lazily by readAnalyzeEnv in
            // lib/modules/bas/analyze/env.ts. Absent disables the Analyze tab
            // (B5) and nothing else; the platform boots without it. By
            // reference like the two secrets at the top of this list - never
            // a plain value. It is the Anthropic SDK's default variable name,
            // which is why Change Orders has its own entry below.
            ...(anthropicApiKeyInKeyVault
              ? [
                  {
                    name: 'ANTHROPIC_API_KEY'
                    secretRef: 'anthropic-api-key'
                  }
                ]
              : [])
            // Change Orders' key, read lazily by readChangeOrderAnthropicEnv
            // in lib/modules/change-orders/anthropic-env.ts - a different key
            // from the one above, never a fallback to it. Nothing reads it
            // until Phase 12 Part D; absent then disables the engine's model
            // calls and nothing else. By reference, never a plain value.
            ...(coAnthropicApiKeyInKeyVault
              ? [
                  {
                    name: 'CO_ANTHROPIC_API_KEY'
                    secretRef: 'co-anthropic-api-key'
                  }
                ]
              : [])
            // Freeze Protection's key, read lazily by
            // readFreezeProtectionAnthropicEnv for the equipment schedule
            // import. A third key, never a fallback to either above. Absent
            // disables the import and nothing else. By reference only.
            ...(fpAnthropicApiKeyInKeyVault
              ? [
                  {
                    name: 'FP_ANTHROPIC_API_KEY'
                    secretRef: 'fp-anthropic-api-key'
                  }
                ]
              : [])
            // The Knowledge Base's key, read lazily by readKbAnthropicEnv in
            // lib/modules/knowledge-base/anthropic.ts. A third key, never a
            // fallback to either above. Absent: search keeps its own order
            // and no answers are written. By reference, never a plain value.
            ...(kbAnthropicApiKeyInKeyVault
              ? [
                  {
                    name: 'KB_ANTHROPIC_API_KEY'
                    secretRef: 'kb-anthropic-api-key'
                  }
                ]
              : [])
            // Read lazily by credentialKeyState in lib/modules/bas/credentials.ts.
            // Absent disables storing and decrypting station logins and nothing
            // else. By reference, like the key above - never a plain value. The
            // version beside it is a plain integer, not a secret, read only
            // when a password is saved (currentKeyVersion).
            ...(basCredentialKeyInKeyVault
              ? [
                  {
                    name: 'BAS_CREDENTIAL_KEY'
                    secretRef: 'bas-credential-key'
                  }
                  {
                    name: 'BAS_CREDENTIAL_KEY_VERSION'
                    value: basCredentialKeyVersion
                  }
                ]
              : [])
            // Read lazily by readAnalyzeEnv in lib/modules/bas/analyze/env.ts,
            // beside the Anthropic key: the Analyze tab needs both and says
            // which is missing. By reference, like the others - never a plain
            // value, and never DATABASE_URL: this is the read-only bas_analyze
            // role, not the platform's own connection.
            ...(basAskDatabaseUrlInKeyVault
              ? [
                  {
                    name: 'BAS_ASK_DATABASE_URL'
                    secretRef: 'bas-ask-database-url'
                  }
                ]
              : [])
            // Cost Intelligence: skill sync, project sync and the file tree read
            // SharePoint as the CIP app. No secret: the managed identity above.
            {
              name: 'PHB_PLATFORM_CIP_APP_TENANT_ID'
              value: cipAppTenantId
            }
            {
              name: 'PHB_PLATFORM_CIP_APP_CLIENT_ID'
              value: cipAppClientId
            }
            {
              name: 'CIP_SHAREPOINT_SKILLS_FOLDER'
              value: cipSharePointSkillsFolder
            }
            {
              name: 'CIP_SHAREPOINT_PROJECTS_FOLDER'
              value: cipSharePointProjectsFolder
            }
            // Change Orders → Needs Review: the _needs_review folder, read as
            // the phb-platform-co-review app. No secret: the managed identity
            // above. The names are decided in lib/env.ts.
            {
              name: 'PHB_PLATFORM_CO_REVIEW_APP_TENANT_ID'
              value: coReviewAppTenantId
            }
            {
              name: 'PHB_PLATFORM_CO_REVIEW_APP_CLIENT_ID'
              value: coReviewAppClientId
            }
            {
              name: 'CO_REVIEW_SHAREPOINT_FOLDER'
              value: coReviewSharePointFolder
            }
            {
              name: 'KB_EMBEDDING_ENDPOINT'
              value: kbEmbeddingEndpoint
            }
            {
              name: 'KB_EMBEDDING_DEPLOYMENT'
              value: kbEmbeddingDeployment
            }
            // The KB source, the same three values the worker job carries.
            // Index now (queueKbSync) runs HERE and refuses to queue a sync
            // when the source is not configured, so the job alone is not
            // enough. Identifiers, not secrets: the app reads SharePoint
            // through the managed identity's federated credential.
            {
              name: 'PHB_PLATFORM_KB_APP_TENANT_ID'
              value: kbAppTenantId
            }
            {
              name: 'PHB_PLATFORM_KB_APP_CLIENT_ID'
              value: kbAppClientId
            }
            {
              name: 'KB_SHAREPOINT_LIBRARY_URL'
              value: kbSharePointLibraryUrl
            }
          ]
          probes: [
            {
              type: 'Liveness'
              httpGet: {
                path: '/api/health'
                port: containerPort
              }
              initialDelaySeconds: 10
              periodSeconds: 30
              failureThreshold: 3
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/api/health'
                port: containerPort
              }
              // Tuned from a measured cold start (2026-09-30, runbook.md ->
              // "A cold start takes about 30 seconds"): the web container is
              // listening 1.7 s after it starts, and with a 5 s initial delay
              // and a 10 s period the readiness gate alone cost 8 to 12 of the
              // 30 s. 1 s and 2 s take most of that back. /api/health touches
              // nothing, so a 2 s period costs the process nothing to answer.
              initialDelaySeconds: 1
              periodSeconds: 2
              failureThreshold: 3
            }
          ]
        }
      ]
      scale: {
        minReplicas: appMinReplicas
        maxReplicas: appMaxReplicas
        // The one rule the live app carries. Scale-rule metadata is strings
        // on the wire, so the int parameter is stringified here.
        rules: [
          {
            name: 'http-scaler'
            http: {
              metadata: {
                concurrentRequests: string(appHttpConcurrentRequests)
              }
            }
          }
        ]
      }
    }
  }
  // The app cannot start until it may pull its image and read its secrets.
  // Without these, a first deployment fails on a race that looks like a
  // permissions bug.
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

// ---------------------------------------------------------------------------
// Custom domain: the free managed certificate
// ---------------------------------------------------------------------------

// Issued by Azure on the environment for the hostname, validated through the
// CNAME. Deployed AFTER the container app, because Azure refuses to issue for
// a hostname no app in the environment carries; the app carries it from its
// first (unbound) pass on. Re-deploying an issued certificate is a no-op, and
// Azure renews it on its own - nothing here expires on a schedule a person has
// to keep (prohibition 7).
resource managedCertificate 'Microsoft.App/managedEnvironments/managedCertificates@2024-03-01' = if (hasCustomDomain) {
  parent: managedEnvironment
  name: managedCertificateName
  location: location
  tags: tags
  properties: {
    subjectName: trim(customDomainName)
    domainControlValidation: 'CNAME'
  }
  dependsOn: [
    containerApp
  ]
}

// ---------------------------------------------------------------------------
// Cost Intelligence run worker
//
// A Container Apps Job, not an app: it runs only while there is work. Every
// 15 seconds the scaler counts queued runs (and running ones whose worker
// stopped sending heartbeats) and starts one execution per run; each one runs
// `cip-worker.ts --once` - claims one run with FOR UPDATE SKIP LOCKED, works on
// it until it finishes or waits on a question, and exits. No retry: a failed
// run stays Failed and says why.
//
// ANTHROPIC-API-KEY-CIP is created in the vault by hand, never through a
// parameter, so the key is in no deployment history. It is Cost Intelligence's
// own key, separate from the platform's ANTHROPIC-API-KEY, so its spend shows
// on its own and it can be revoked alone. The job cannot be created until it
// exists, hence enableCipWorker.
// ---------------------------------------------------------------------------

resource cipWorkerJob 'Microsoft.App/jobs@2024-03-01' = if (enableCipWorker) {
  name: cipWorkerJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Event'
      // One run, including the agent's work, gets an hour.
      replicaTimeout: 3600
      replicaRetryLimit: 0
      eventTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
        scale: {
          minExecutions: 0
          maxExecutions: 3
          pollingInterval: 15
          rules: [
            {
              name: 'cip-runs-to-work-on'
              type: 'postgresql'
              metadata: {
                query: 'SELECT count(*) FROM cip_runs WHERE status = \'queued\' OR (status = \'running\' AND heartbeat_at < now() - interval \'10 minutes\')'
                targetQueryValue: '1'
              }
              auth: [
                {
                  secretRef: 'database-url'
                  triggerParameter: 'connection'
                }
              ]
            }
          ]
        }
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${databaseUrlSecret.name}'
          identity: identity.id
        }
        {
          name: 'anthropic-api-key'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/ANTHROPIC-API-KEY-CIP'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'cip-worker'
          image: cipWorkerImage
          command: [
            'npx'
            'tsx'
            'scripts/cip-worker.ts'
            '--once'
          ]
          resources: {
            cpu: json('2.0')
            memory: '4Gi'
          }
          env: [
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            {
              name: 'ANTHROPIC_API_KEY'
              secretRef: 'anthropic-api-key'
            }
            {
              name: 'NODE_ENV'
              value: 'production'
            }
            {
              name: 'GRAPH_MANAGED_IDENTITY_CLIENT_ID'
              value: identity.properties.clientId
            }
            {
              name: 'PHB_PLATFORM_CIP_APP_TENANT_ID'
              value: cipAppTenantId
            }
            {
              name: 'PHB_PLATFORM_CIP_APP_CLIENT_ID'
              value: cipAppClientId
            }
            {
              name: 'CIP_SHAREPOINT_SKILLS_FOLDER'
              value: cipSharePointSkillsFolder
            }
            {
              name: 'CIP_SHAREPOINT_PROJECTS_FOLDER'
              value: cipSharePointProjectsFolder
            }
            {
              name: 'CIP_RUN_MODEL'
              value: cipRunModel
            }
          ]
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

// ---------------------------------------------------------------------------
// BAS Reports jobs (Reports, Phase 3)
//
// Two Container Apps Jobs from one image, behind enableBasReports:
//
//   the SCHEDULER, on a cron (basReportsSchedulerCron, UTC): one pass of
//   scripts/bas-reports-scheduler.ts, which queues ONE run for every active
//   report whose next run time has passed and advances that time in the
//   same transaction - a report that missed several ticks gets one run,
//   never a backfill - and pauses reports whose owner's account is
//   disabled. Its last step is the platform alerts (2026-12-09): it
//   needs the database, and for that step the report sender's plain values
//   and the backup container's address - no secret beyond DATABASE-URL;
//
//   the WORKER, on a scaler that counts queued runs, stalled ones, queued
//   PDF renders and - since 2026-11-17 - report emails that are due, exactly
//   like the Cost Intelligence worker: every
//   fifteen seconds the count is read, and one execution per run starts,
//   two at most. Each execution runs scripts/bas-reports-worker.ts, which
//   claims runs with FOR UPDATE SKIP LOCKED, heartbeats every 30 s while
//   the engine works, prints each finished run's page to PDF with the
//   Chromium the image carries (Phase 4, 2026-11-13; 2Gi is room for one
//   page at a time), and exits when the queue is empty or its drain window
//   closes. The replica timeout, 30 minutes, is above the longest time cap
//   a definition may set (25 minutes) plus the worker's drain window (4),
//   so a run is never killed by the platform before its own cap stops it.
//
// The same identity, the same registry pull and the same vault read the
// identity already holds: NO role assignment is added, so a Contributor can
// deploy this as the CIP worker was deployed. The worker reads three secrets
// by reference - DATABASE-URL, BAS-ASK-DATABASE-URL (the read-only role,
// for Phase 6's planner questions) and ANTHROPIC-API-KEY (the BAS key, the
// one Analyze uses) - and the scheduler only DATABASE-URL, because it calls
// no model and should hold no key it never reads. The scheduler sends the
// platform alerts (and only those - never a report) as the same sender app,
// through the managed identity, which is not a secret either.
// ---------------------------------------------------------------------------

resource basReportsSchedulerJob 'Microsoft.App/jobs@2024-03-01' = if (enableBasReports) {
  // 30 characters with the production baseName. Azure caps a Container Apps
  // Job name at 32 and '-bas-reports-scheduler' took this one to 34: the first
  // deployment (2026-11-11) failed on it with ContainerAppInvalidName after
  // the worker below had already been created. The worker keeps its name (31)
  // because it exists. tests/deploy-guards.test.ts computes every app and job
  // name with the production values and holds each to the rule. The name
  // is a variable since Phase 13 Part B, so the alert rules can name the job.
  name: basReportsSchedulerJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Schedule'
      // A pass is a handful of queries; ten minutes is the ceiling for a
      // database that is slow to answer, after which the execution is Failed
      // and the next tick runs the same pass again.
      replicaTimeout: 600
      replicaRetryLimit: 1
      scheduleTriggerConfig: {
        cronExpression: basReportsSchedulerCron
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${databaseUrlSecret.name}'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'bas-reports-scheduler'
          image: basReportsImage
          command: [
            'npx'
            'tsx'
            'scripts/bas-reports-scheduler.ts'
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            {
              name: 'NODE_ENV'
              value: 'production'
            }
            // The platform alerts (2026-12-09), the last step of every pass
            // (lib/alerts/pass.ts). Identifiers and switches, never a
            // secret, and NO role assignment: the email goes through the
            // report sender, so the job carries the six plain values the
            // worker below carries for it, written by the same expressions -
            // one gate, basReportsAllowSend, closes report email and alert
            // email together - and the backup check lists the dumps
            // container as this job's identity, which already holds Storage
            // Blob Data Contributor on it (backupBlobWrite).
            {
              name: 'BAS_MAIL_CLIENT_ID'
              value: basMailClientId
            }
            {
              name: 'BAS_MAIL_TENANT_ID'
              value: basMailTenantId
            }
            {
              name: 'BAS_MAILBOX'
              value: basMailbox
            }
            {
              name: 'BAS_REPORTS_ALLOW_SEND'
              value: basReportsAllowSend ? 'true' : 'false'
            }
            {
              name: 'GRAPH_MANAGED_IDENTITY_CLIENT_ID'
              value: identity.properties.clientId
            }
            {
              name: 'PLATFORM_URL'
              value: authUrl
            }
            // The one switch. The step runs unless this is exactly 'false'.
            {
              name: 'PLATFORM_ALERTS_ENABLED'
              value: platformAlertsEnabled ? 'true' : 'false'
            }
            // Where the nightly dumps are: the backup job's own values,
            // blank when the backup is not deployed, and the step then says
            // the backup was not checked. Built from the name for the reason
            // the backup job's entry gives (BCP318).
            {
              name: 'BACKUP_BLOB_ENDPOINT'
              value: enableDbBackup ? 'https://${backupStorageAccountName}.blob.${environment().suffixes.storage}/' : ''
            }
            {
              name: 'BACKUP_CONTAINER'
              value: enableDbBackup ? dbBackupContainerName : ''
            }
            // The backup job's size floor: a newest dump under it is a
            // missing backup.
            {
              name: 'BACKUP_MIN_BYTES'
              value: string(dbBackupMinBytes)
            }
          ]
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

resource basReportsWorkerJob 'Microsoft.App/jobs@2024-03-01' = if (enableBasReports) {
  name: basReportsWorkerJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Event'
      // Above the longest time cap a definition may carry (25 minutes,
      // lib/validation/bas-reports.ts) plus the worker's drain window (4,
      // lib/modules/bas/reports/worker.ts). The engine's own cap stops a
      // run; this stops a worker that has lost its mind.
      replicaTimeout: 1800
      replicaRetryLimit: 0
      eventTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
        scale: {
          minExecutions: 0
          maxExecutions: 2
          pollingInterval: 15
          rules: [
            {
              name: 'bas-report-runs-to-work-on'
              type: 'postgresql'
              metadata: {
                // The same predicate the worker claims by: queued, or
                // running with no heartbeat for ten minutes, or - since
                // Phase 4 (2026-11-13) - a PDF render queued, by the engine
                // as it stores a page or by Retry PDF, so a retry wakes a
                // worker on its own. A run that stalled twice is in this
                // count until the next execution fails it, which is the
                // first thing an execution does; a run or render nobody has
                // claimed for an hour is failed by the scheduler's pass
                // (lib/modules/bas/reports/queue-guards.ts), so a worker that
                // cannot start does not hold the count above zero with the
                // scaler restarting it all night (2026-11-12).
                //
                // Since 2026-11-17 the count also holds the report emails that
                // are due - pending, their time come, an attempt left - which
                // is what deliveries.ts claims, so a Resend, a Send to me or a
                // retry after its backoff wakes a worker too. The scheduler's
                // pass fails a delivery due for an hour and never taken.
                query: 'SELECT (SELECT count(*) FROM bas_report_runs WHERE status = \'queued\' OR (status = \'running\' AND heartbeat_at < now() - interval \'10 minutes\') OR pdf_status = \'queued\') + (SELECT count(*) FROM bas_report_deliveries WHERE status = \'pending\' AND next_attempt_at <= now() AND attempts < 3) AS count'
                targetQueryValue: '1'
              }
              auth: [
                {
                  secretRef: 'database-url'
                  triggerParameter: 'connection'
                }
              ]
            }
          ]
        }
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${databaseUrlSecret.name}'
          identity: identity.id
        }
        {
          name: 'bas-ask-database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${basAskDatabaseUrlSecretName}'
          identity: identity.id
        }
        {
          name: 'anthropic-api-key'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${anthropicApiKeySecretName}'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'bas-reports-worker'
          image: basReportsImage
          command: [
            'npx'
            'tsx'
            'scripts/bas-reports-worker.ts'
          ]
          resources: {
            cpu: json('1.0')
            memory: '2Gi'
          }
          env: [
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            {
              name: 'BAS_ASK_DATABASE_URL'
              secretRef: 'bas-ask-database-url'
            }
            {
              name: 'ANTHROPIC_API_KEY'
              secretRef: 'anthropic-api-key'
            }
            {
              name: 'NODE_ENV'
              value: 'production'
            }
            // The report email (2026-11-17): identifiers, never a secret.
            {
              name: 'BAS_MAIL_CLIENT_ID'
              value: basMailClientId
            }
            {
              name: 'BAS_MAIL_TENANT_ID'
              value: basMailTenantId
            }
            {
              name: 'BAS_MAILBOX'
              value: basMailbox
            }
            // The send gate, set EXPLICITLY on every deployment from a
            // boolean, so it is never absent and never a hand-typed string:
            // the worker opens it for exactly 'true' and nothing else, as
            // PHB_ALLOW_SEND's guard does. tests/deploy-guards.test.ts holds
            // the expression. The worker is the only process that sends a
            // report; the scheduler carries the same gate, by the same
            // expression, for the platform alerts (2026-12-09).
            {
              name: 'BAS_REPORTS_ALLOW_SEND'
              value: basReportsAllowSend ? 'true' : 'false'
            }
            // The platform's one identity, which the federated credential
            // on phb-platform-bas-mail names; the CIP worker reads the same
            // variable for the same reason.
            {
              name: 'GRAPH_MANAGED_IDENTITY_CLIENT_ID'
              value: identity.properties.clientId
            }
            // Where the email's link points: the platform's own address.
            {
              name: 'PLATFORM_URL'
              value: authUrl
            }
          ]
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

// ---------------------------------------------------------------------------
// Nightly database backup
//
// The readings in this database exist nowhere else once the JACE rolls them
// off, and the server's own point-in-time backups are lost with the server.
// This is the copy that is not: a pg_dump every night, as a Container Apps
// Job on a schedule, uploaded to a blob container that nothing else writes.
//
// Three pieces, all behind enableDbBackup, which is off by default for the
// same reason enableCipWorker is - the job names an image that has to be in
// the registry before the job can be created:
//
//   the storage account, one container (`dumps`), a lifecycle rule that
//   deletes a dump after dbBackupRetentionDays, and blob soft delete for the
//   fortnight after;
//   a Storage Blob Data Contributor assignment for the platform's identity,
//   scoped to that one container - the only credential the upload has. The
//   account refuses shared-key access altogether, so there is no account key
//   to leak and no SAS to expire (prohibition 7);
//   the job, running infra/db-backup/backup.sh from an image built once
//   (`db-backup:pg17`) from infra/db-backup/Dockerfile. It reads DATABASE-URL
//   by reference, the same secret the app and the CIP worker read, and the
//   script moves the password into libpq's own environment variables so that
//   pg_dump runs with no connection argument at all.
//
// Why the administrator's connection and not a backup role of its own. The
// office PC's dump runs as `bas_backup`, a member of pg_read_all_data; on an
// Azure Flexible Server at PostgreSQL 16 and later the administrator is not a
// superuser and holds that predefined role without ADMIN OPTION, so it cannot
// grant it (Microsoft Q&A 1767915, azure-service-operator issue 4639). The
// alternative is per-table grants, and that is the exact shape that failed the
// office backup silently for three weeks when a migration added a table the
// role had never been granted (runbook.md -> "Repointing the collector also
// repoints the nightly backup"). A dump as the owner of every object is
// complete by construction and stays complete through every migration, and
// enabling it is one parameter flip rather than a role, a password and a
// vault secret first. The cost is that the job holds a credential that can
// write; what bounds it is that the image holds pg_dump, curl and this script
// and nothing else, and the secret is by reference and never printed.
// ---------------------------------------------------------------------------

// Storage account names: 3-24 characters, lowercase letters and digits only,
// globally unique. 11 + 4 + 2 + 6 at the longest prefix is 23.
var backupStorageAccountName = toLower(replace('${namePrefix}${environmentName}bk${uniqueSuffix}', '-', ''))
var dbBackupContainerName = 'dumps'

// Built once, from infra/db-backup/Dockerfile, into this registry; named by
// the server's major version so the client cannot drift from it. Not a
// parameter: nothing in the image changes with the application, so there is
// no per-commit tag for a redeploy to get wrong.
var dbBackupImage = '${registry.properties.loginServer}/db-backup:pg${postgresVersion}'

resource backupStorage 'Microsoft.Storage/storageAccounts@2023-05-01' = if (enableDbBackup) {
  name: backupStorageAccountName
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: {
    // Geo-redundant: the second copy sits in the paired region. The server's
    // own backups are locally redundant and in the same region as the server,
    // so a regional loss is the one event they cannot answer and the one this
    // copy exists for. At this database's size the whole account is pennies
    // a month over LRS, which is what a nightly dump of a few megabytes costs
    // at any redundancy tier. Not read-access (RA-GRS): nothing reads the
    // secondary day to day, and a failover is a deliberate act.
    name: 'Standard_GRS'
  }
  properties: {
    accessTier: 'Hot'
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    // No account keys, so nothing but a role assignment can write or read a
    // dump. `az storage blob` then needs `--auth-mode login` and a data-plane
    // role on the container - runbook.md says which.
    allowSharedKeyAccess: false
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      defaultAction: 'Allow'
      bypass: 'AzureServices'
    }
  }
}

resource backupBlobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = if (enableDbBackup) {
  parent: backupStorage
  name: 'default'
  properties: {
    // A deleted dump - by the lifecycle rule or by a person - can be undeleted
    // for a fortnight. Costs the space of the deleted blobs for those days.
    deleteRetentionPolicy: {
      enabled: true
      days: 14
    }
    containerDeleteRetentionPolicy: {
      enabled: true
      days: 14
    }
  }
}

resource dumpsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = if (enableDbBackup) {
  parent: backupBlobService
  name: dbBackupContainerName
  properties: {
    publicAccess: 'None'
  }
}

resource backupLifecycle 'Microsoft.Storage/storageAccounts/managementPolicies@2023-05-01' = if (enableDbBackup) {
  parent: backupStorage
  name: 'default'
  properties: {
    policy: {
      rules: [
        {
          name: 'delete-dumps-after-retention'
          enabled: true
          type: 'Lifecycle'
          definition: {
            filters: {
              blobTypes: [
                'blockBlob'
              ]
              prefixMatch: [
                '${dbBackupContainerName}/'
              ]
            }
            actions: {
              baseBlob: {
                delete: {
                  daysAfterModificationGreaterThan: dbBackupRetentionDays
                }
              }
            }
          }
        }
      ]
    }
  }
}

// Storage Blob Data Contributor - read, write and delete blobs; nothing on
// the account itself. Scoped to the one container, not the account.
var storageBlobDataContributorRoleId = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'

resource backupBlobWrite 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (enableDbBackup) {
  scope: dumpsContainer
  name: guid(backupStorage.id, dbBackupContainerName, identity.id, storageBlobDataContributorRoleId)
  properties: {
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      storageBlobDataContributorRoleId
    )
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource dbBackupJob 'Microsoft.App/jobs@2024-03-01' = if (enableDbBackup) {
  name: dbBackupJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Schedule'
      // A dump of this database took about five minutes at 800 MB
      // (2026-12-04) and the upload a few seconds more; half an hour is the
      // ceiling, after which the execution is Failed.
      replicaTimeout: 1800
      // One retry, for a transient refusal from the server or the storage
      // endpoint. Both attempts failing is a Failed execution, as it should be.
      replicaRetryLimit: 1
      scheduleTriggerConfig: {
        cronExpression: dbBackupCron
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${databaseUrlSecret.name}'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'db-backup'
          image: dbBackupImage
          // The script, and no argument. An argument is on the command line
          // of every execution's record; the script takes everything it
          // needs from the environment below.
          command: [
            '/usr/local/bin/phb-db-backup'
          ]
          // The memory does not have to grow with the database: the script
          // streams the dump to disk and from disk to the blob, and holds
          // none of it (it did, until 2026-12-04, and every execution was
          // OOM-killed). What does grow is the file itself, in the replica's
          // ephemeral storage - 2 GiB at half a CPU. A dump nearing that
          // needs more CPU here, which is what raises it (runbook.md ->
          // "The nightly backup failed").
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            // By reference, never a plain value - and the only secret the
            // job holds. The script turns it into PGHOST/PGUSER/PGPASSWORD
            // and unsets it before pg_dump runs.
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            // Everything below is configuration, not secret.
            // Built from the name and the cloud's storage suffix rather than
            // read off the account resource: the two are conditional on the
            // same parameter, but the compiler cannot see that and warns
            // (BCP318) that the account may be null.
            {
              name: 'BACKUP_BLOB_ENDPOINT'
              value: 'https://${backupStorageAccountName}.blob.${environment().suffixes.storage}/'
            }
            {
              name: 'BACKUP_CONTAINER'
              value: dbBackupContainerName
            }
            // Which identity to ask the Container Apps identity endpoint for
            // a token as. The role assignment above is what makes the answer
            // useful.
            {
              name: 'AZURE_CLIENT_ID'
              value: identity.properties.clientId
            }
            // The size floor: a dump under it is not uploaded.
            {
              name: 'BACKUP_MIN_BYTES'
              value: string(dbBackupMinBytes)
            }
          ]
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
    backupBlobWrite
  ]
}

// ---------------------------------------------------------------------------
// The BAS collector check (Phase 13 Part B)
//
// The one piece of the alerting that is a job and not a rule, because the
// thing it watches - bas_ingest_runs, written by the collector on the office
// PC - is a table, and Azure Monitor reads logs and metrics, never a table.
// Every half hour it runs infra/db-backup/collector-check.sh from the backup
// image, which holds psql: the newest successful collector run older than
// basCollectorSilenceMinutes is a non-zero exit, a Failed execution, and the
// "job failed" rule below emails. The check not running at all is the "job
// silent" rule's case. It reads one table and writes nothing; the only
// credential is DATABASE-URL by reference, the same one the backup holds,
// and the script moves it into libpq's environment so that psql runs with no
// connection argument.
// ---------------------------------------------------------------------------

resource basCollectorCheckJob 'Microsoft.App/jobs@2024-03-01' = if (enableBasCollectorCheck) {
  name: basCollectorCheckJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Schedule'
      // One query. Five minutes is generous for a connection and a SELECT;
      // past it the execution is Failed, which is the right answer for a
      // database that will not answer.
      replicaTimeout: 300
      // No retry: a failed attempt IS the signal, and a retry would only
      // delay it by the retry.
      replicaRetryLimit: 0
      scheduleTriggerConfig: {
        cronExpression: basCollectorCheckCron
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${databaseUrlSecret.name}'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'bas-collector-check'
          image: dbBackupImage
          // The script, and no argument: the threshold travels in the
          // environment, and the command line of every execution's record
          // carries nothing.
          command: [
            '/usr/local/bin/phb-bas-collector-check'
          ]
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          env: [
            // By reference, never a plain value - the only secret the job
            // holds. The script turns it into PGHOST/PGUSER/PGPASSWORD and
            // unsets it before psql runs.
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            // A number, not a secret.
            {
              name: 'BAS_COLLECTOR_SILENCE_MINUTES'
              value: string(basCollectorSilenceMinutes)
            }
          ]
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

// ---------------------------------------------------------------------------
// Phase 12 Part E - the shadow run's three jobs
// ---------------------------------------------------------------------------
//
// One image, three commands. Each command is the script in the phb-co-engine
// repository by its path in the image, with no argument: everything the
// script needs is in the environment below, and an argument would be on the
// command line of every execution's record. The feed is the only job that
// holds a secret, the Change Orders Anthropic key, by reference under the
// platform's identity - the same reference the web app carries behind
// coAnthropicApiKeyInKeyVault, which stays false because the web app never
// reads it.

var coShadowCommonEnv = [
  {
    name: 'CO_GRAPH_AUTH'
    value: 'federated'
  }
  {
    name: 'CO_GRAPH_MANAGED_IDENTITY_CLIENT_ID'
    value: identity.properties.clientId
  }
  {
    name: 'CO_GRAPH_APP_CLIENT_ID'
    value: coEngineAppClientId
  }
  {
    name: 'CO_GRAPH_TENANT_ID'
    value: coGraphTenantId
  }
  {
    name: 'CO_GRAPH_DRIVE_ID'
    value: coShadowDriveId
  }
  {
    name: 'CO_READER_GRAPH_AUTH'
    value: 'federated'
  }
  {
    name: 'CO_READER_APP_CLIENT_ID'
    value: coReaderAppClientId
  }
  {
    name: 'CO_SHADOW_ROOT'
    value: coShadowRoot
  }
  {
    name: 'CO_STAGE_DIR'
    value: '/tmp'
  }
]

resource coShadowFeedJob 'Microsoft.App/jobs@2024-03-01' = if (enableCoShadow) {
  name: coShadowFeedJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Schedule'
      // Shorter than the hour between runs, so two feeds can never overlap.
      // The Graph store takes about fifty seconds per intake CO; a pass over
      // a handful of items with its model calls is minutes.
      replicaTimeout: 2700
      replicaRetryLimit: 0
      scheduleTriggerConfig: {
        cronExpression: coShadowFeedCron
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'co-anthropic-api-key'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${coAnthropicApiKeySecretName}'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'feed'
          image: coEngineImage
          command: [
            'sh'
            '/app/infra/shadow-feed.sh'
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: concat(coShadowCommonEnv, [
            {
              name: 'CO_ANTHROPIC_API_KEY'
              secretRef: 'co-anthropic-api-key'
            }
            {
              name: 'CO_CLASSIFIER_MODEL_STEPS'
              value: coShadowClassifierSteps
            }
            {
              name: 'CO_SHADOW_BID_TRACKER_PATH'
              value: coShadowBidTrackerPath
            }
            {
              name: 'CO_SHADOW_MASTER_PATH'
              value: coShadowMasterPath
            }
            {
              name: 'CO_SHADOW_SNAPSHOT_HOURS_UTC'
              value: coShadowSnapshotHoursUtc
            }
          ])
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

resource coShadowCollectJob 'Microsoft.App/jobs@2024-03-01' = if (enableCoShadow) {
  name: coShadowCollectJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Schedule'
      // Hours apart, so overlap is impossible; the intake replays run the
      // engine through the Graph store, about a minute a CO.
      replicaTimeout: 5400
      replicaRetryLimit: 0
      scheduleTriggerConfig: {
        cronExpression: coShadowCollectCron
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'collect'
          image: coEngineImage
          command: [
            'sh'
            '/app/infra/shadow-collect.sh'
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: coShadowCommonEnv
        }
      ]
    }
  }
  dependsOn: [
    acrPull
  ]
}

// The Part D classify job, Manual, for re-running one batch by hand during
// an investigation. Its root and snapshot folder are set at start time
// (`az containerapp job start --env-vars`), which is why none is here.
resource coClassifyJob 'Microsoft.App/jobs@2024-03-01' = if (enableCoShadow) {
  name: coClassifyJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 1800
      replicaRetryLimit: 0
      manualTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'co-anthropic-api-key'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${coAnthropicApiKeySecretName}'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'classify'
          image: coEngineImage
          command: [
            'sh'
            '/app/infra/classify-job.sh'
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: concat(coShadowCommonEnv, [
            {
              name: 'CO_ANTHROPIC_API_KEY'
              secretRef: 'co-anthropic-api-key'
            }
            {
              name: 'CO_CLASSIFIER_MODEL_STEPS'
              value: coShadowClassifierSteps
            }
          ])
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

// ---------------------------------------------------------------------------
// The two production jobs (Phase 14) - the parameters' comment block above
// says when this flag may be turned on
// ---------------------------------------------------------------------------

var coLiveCommonEnv = [
  {
    name: 'CO_GRAPH_AUTH'
    value: 'federated'
  }
  {
    name: 'CO_GRAPH_MANAGED_IDENTITY_CLIENT_ID'
    value: identity.properties.clientId
  }
  {
    name: 'CO_GRAPH_APP_CLIENT_ID'
    value: coEngineAppClientId
  }
  {
    name: 'CO_GRAPH_TENANT_ID'
    value: coGraphTenantId
  }
  {
    name: 'CO_GRAPH_DRIVE_ID'
    value: coShadowDriveId
  }
  {
    name: 'CO_LIVE_ROOT'
    value: coLiveRoot
  }
  {
    name: 'CO_STAGE_DIR'
    value: '/tmp'
  }
]

resource coLiveIntakeJob 'Microsoft.App/jobs@2024-03-01' = if (enableCoLive) {
  name: coLiveIntakeJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Schedule'
      // The Graph store takes about fifty seconds per intake CO (Part C,
      // 44 to 54 s); a handful of COs is minutes, and the next run is five
      // hours away. No retry: a retry is a second run on the live tree.
      replicaTimeout: 1800
      replicaRetryLimit: 0
      scheduleTriggerConfig: {
        cronExpression: coLiveIntakeCron
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'intake'
          image: coEngineImage
          command: [
            'sh'
            '/app/infra/co-intake-job.sh'
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: coLiveCommonEnv
        }
      ]
    }
  }
  dependsOn: [
    acrPull
  ]
}

resource coLiveClassifierJob 'Microsoft.App/jobs@2024-03-01' = if (enableCoLive) {
  name: coLiveClassifierJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: managedEnvironment.id
    configuration: {
      triggerType: 'Schedule'
      // A pass is a few items and up to three model calls each; the next
      // run is five hours away. No retry, as above.
      replicaTimeout: 1800
      replicaRetryLimit: 0
      scheduleTriggerConfig: {
        cronExpression: coLiveClassifierCron
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [
        {
          name: 'co-anthropic-api-key'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${coAnthropicApiKeySecretName}'
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'classifier'
          image: coEngineImage
          command: [
            'sh'
            '/app/infra/co-classifier-job.sh'
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: concat(coLiveCommonEnv, [
            {
              name: 'CO_ANTHROPIC_API_KEY'
              secretRef: 'co-anthropic-api-key'
            }
            {
              name: 'CO_CLASSIFIER_MODEL_STEPS'
              value: coLiveClassifierSteps
            }
            {
              name: 'CO_LIVE_BID_TRACKER_PATH'
              value: coLiveBidTrackerPath
            }
            {
              name: 'CO_LIVE_MASTER_PATH'
              value: coLiveMasterPath
            }
          ])
        }
      ]
    }
  }
  dependsOn: [
    acrPull
    keyVaultRead
  ]
}

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------

resource budget 'Microsoft.Consumption/budgets@2023-05-01' = if (enableBudget) {
  name: '${baseName}-monthly'
  properties: {
    category: 'Cost'
    amount: budgetAmount
    timeGrain: 'Monthly'
    timePeriod: {
      startDate: budgetStartDate
    }
    notifications: {
      // Warn well before the limit, then again at it. A notification that only
      // fires at 100% arrives after the money is spent.
      forecasted80: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 80
        thresholdType: 'Forecasted'
        contactEmails: budgetContactEmails
      }
      actual100: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 100
        thresholdType: 'Actual'
        contactEmails: budgetContactEmails
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Alerts (Phase 13 Part B)
//
// One action group, three metric rules, and two families of log rules over
// ContainerAppSystemLogs_CL - the environment's own system log, which is the
// execution history of every job in it. What the log actually says was read
// from the live workspace before any of this was written
// (docs/phase-13-verification.md): a finished execution logs
// Reason_s 'Completed' with its ExecutionName_s set, and an execution that
// failed logs 'BackoffLimitExceeded' (retries exhausted - the two real
// cip-worker failures of 21 and 22 October) or 'DeadlineExceeded' (the
// replica timeout). A successful retry is a Completed execution and no
// alert, which is what replicaRetryLimit: 1 on the backup means.
//
// Failure rules are STATELESS (autoMitigate false) with the actions muted
// for half an hour after a fire: one email per failure, and no "Resolved"
// email fifteen minutes later for a thing nobody fixed. Silence rules are
// stateless too, muted for six hours: a reminder four times a day while the
// job stays silent. The metric rules are stateful, so "the database is back"
// and "the errors stopped" do arrive as Resolved.
//
// Every rule's name carries the job, so the email subject does; every
// rule's description names the runbook heading for that condition.
// ---------------------------------------------------------------------------

// The common alert schema, so every email - metric or log - has the same
// shape: the rule's name in the subject, its description in the body.
var alertEmailReceivers = [
  for (email, i) in alertContactEmails: {
    name: 'email-${i}'
    emailAddress: email
    useCommonAlertSchema: true
  }
]

resource alertActionGroup 'Microsoft.Insights/actionGroups@2023-01-01' = if (enableAlerts) {
  name: '${baseName}-alerts'
  location: 'Global'
  tags: tags
  properties: {
    groupShortName: take(replace(baseName, '-', ''), 12)
    enabled: true
    // A deployment with the flag on and no address fails HERE, before any
    // rule exists, rather than creating rules that email nobody.
    emailReceivers: empty(alertContactEmails)
      ? fail('enableAlerts is true but alertContactEmails is empty: the alerts would go nowhere. Give it a shared mailbox or M365 group address - never a person.')
      : alertEmailReceivers
  }
}

// --- Metric rules: the database and the web app ------------------------------

// Sev 0: the one thing in this deployment that must never stop (the note
// above the server resource). Maximum over five minutes under 1 is five
// consecutive minutes with the server reporting itself down, which rides
// through a one-minute maintenance restart and not through an outage. A
// server somebody STOPPED emits no metric at all, and a metric rule does
// not fire on no data - the collector check and the cip scaler rule are the
// two that notice that case, because both try to connect.
resource dbAliveAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = if (enableAlerts) {
  name: 'PHB database is not alive - ${postgresServerName}'
  location: 'global'
  tags: tags
  properties: {
    description: 'The database server reports itself down. runbook.md -> Alerts -> "The database is not alive".'
    severity: 0
    enabled: true
    scopes: [
      postgres.id
    ]
    evaluationFrequency: 'PT1M'
    windowSize: 'PT5M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'is_db_alive'
          metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
          metricName: 'is_db_alive'
          operator: 'LessThan'
          threshold: 1
          timeAggregation: 'Maximum'
        }
      ]
    }
    actions: [
      {
        actionGroupId: alertActionGroup.id
      }
    ]
  }
}

resource dbStorageAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = if (enableAlerts) {
  name: 'PHB database storage is filling - ${postgresServerName}'
  location: 'global'
  tags: tags
  properties: {
    description: 'Storage on the database server is past the threshold. autoGrow should be growing it; check that it is Enabled. runbook.md -> Alerts -> "The database storage is filling".'
    severity: 2
    enabled: true
    scopes: [
      postgres.id
    ]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT1H'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'storage_percent'
          metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
          metricName: 'storage_percent'
          operator: 'GreaterThan'
          threshold: alertDbStoragePercent
          timeAggregation: 'Average'
        }
      ]
    }
    actions: [
      {
        actionGroupId: alertActionGroup.id
      }
    ]
  }
}

// The web app's own failure signal: responses the ingress counted as 5xx.
// This is what a revision that cannot start looks like from outside (every
// request a 503) and what a crashing route looks like (500s), and it is
// the only signal this template has for the app being down without an
// availability test, which was declined for now because a probe every few
// minutes would keep a scale-to-zero app warm around the clock
// (docs/phase-13-verification.md, the decisions left open).
resource appServerErrorsAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = if (enableAlerts) {
  name: 'PHB web app server errors - ${containerAppName}'
  location: 'global'
  tags: tags
  properties: {
    description: 'The container app returned more than the threshold of 5xx responses in fifteen minutes. runbook.md -> Alerts -> "The web app is returning server errors".'
    severity: 2
    enabled: true
    scopes: [
      containerApp.id
    ]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'requests-5xx'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'Requests'
          dimensions: [
            {
              name: 'statusCodeCategory'
              operator: 'Include'
              values: [
                '5xx'
              ]
            }
          ]
          operator: 'GreaterThan'
          threshold: alertAppServerErrorsPer15Min
          timeAggregation: 'Total'
        }
      ]
    }
    actions: [
      {
        actionGroupId: alertActionGroup.id
      }
    ]
  }
}

// --- Log rules: every job that exists gets a failure rule ---------------------
//
// The list is built from the same flags that create the jobs, so a job that
// is not deployed has no rule asking after it, and tests/deploy-guards.test.ts
// holds every Microsoft.App/jobs resource in this file to a place in it.

var alertFailureJobs = concat(
  enableCipWorker ? [cipWorkerJobName] : [],
  enableKbWorker ? [kbWorkerJobName] : [],
  enableBasReports ? [basReportsSchedulerJobName, basReportsWorkerJobName] : [],
  enableDbBackup ? [dbBackupJobName] : [],
  enableBasCollectorCheck ? [basCollectorCheckJobName] : [],
  enableCoShadow ? [coShadowFeedJobName, coShadowCollectJobName, coClassifyJobName] : [],
  enableCoLive ? [coLiveIntakeJobName, coLiveClassifierJobName] : []
)

// The two terminal reasons an execution fails with, read from the live log.
// Other Warning reasons (OOMKilled, ErrImagePull) are causes that precede
// one of these two and are in the same log for the person who follows up.
var jobFailedQuery = '''
ContainerAppSystemLogs_CL
| where JobName_s == '__JOB__' and isnotempty(ExecutionName_s)
| where Reason_s in ('BackoffLimitExceeded', 'DeadlineExceeded')
| project TimeGenerated, JobName_s, ExecutionName_s, Reason_s, Log_s
'''

resource jobFailedAlerts 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = [
  for job in alertFailureJobs: if (enableAlerts) {
    name: 'PHB job failed - ${job}'
    location: location
    tags: tags
    kind: 'LogAlert'
    properties: {
      displayName: 'PHB job failed - ${job}'
      description: 'An execution of ${job} ended in failure (retries exhausted, or the replica timeout). The log line in the alert names which. runbook.md -> Alerts -> "A job failed".'
      severity: 1
      enabled: true
      scopes: [
        logAnalytics.id
      ]
      // Looked at every five minutes over the last thirty, so a failure
      // event that reaches the workspace a few minutes late is still seen;
      // muted for thirty after a fire, so it is emailed once.
      evaluationFrequency: 'PT5M'
      windowSize: 'PT30M'
      autoMitigate: false
      muteActionsDuration: 'PT30M'
      skipQueryValidation: false
      criteria: {
        allOf: [
          {
            query: replace(jobFailedQuery, '__JOB__', job)
            timeAggregation: 'Count'
            operator: 'GreaterThan'
            threshold: 0
            failingPeriods: {
              numberOfEvaluationPeriods: 1
              minFailingPeriodsToAlert: 1
            }
          }
        ]
      }
      actions: {
        actionGroups: [
          alertActionGroup.id
        ]
      }
    }
  }
]

// --- Log rules: every SCHEDULED job gets a silence rule -------------------------
//
// The deliverable (docs/PHASE-13.md, "Notes for the implementer"). The query
// starts from the log table, as Azure asks of an alert query, and counts the
// job's completed executions inside the lookback with a `summarize` that has
// no `by`: that returns one row, holding 0, even for a job that has logged
// nothing at all. The row is kept only when a run was missed - the check is
// live (the hour is in the band, and the start of the lookback was a weekday
// if the job runs on weekdays only) and the count is 0. So the rule fires on
// a row that says "due and absent" and never depends on how Azure reads an
// empty result, and "nothing was due" is decided inside the query. The
// lookback is counted from now, the weekday from the start of the lookback,
// so a band that wraps midnight still asks about Friday's last run on a
// Saturday morning, and on a Monday morning does not ask about a Sunday run
// that was never due. Each rule looks back two days, the most a log rule
// may; the lookback inside the query is the parameter, written into `ago()`
// as a literal because an alert query's `ago()` takes nothing else.
//
// No `let` and no `print`, though the query was first written with both
// (one row always, `missed` 1 or 0, as the rule's measure). ARM's preflight
// does not read a rule's query - a query with a syntax error validates - so
// a shape outside Azure's guidance cannot be shown to be accepted before the
// deployment that needs it. docs/phase-13-verification.md § 7.

var alertSilenceJobs = concat(
  enableBasReports
    ? [
        {
          job: basReportsSchedulerJobName
          hours: alertBasReportsSchedulerSilenceHours
          fromHour: 0
          toHour: 23
          weekdaysOnly: false
        }
      ]
    : [],
  enableDbBackup
    ? [
        {
          job: dbBackupJobName
          hours: alertDbBackupSilenceHours
          fromHour: 0
          toHour: 23
          weekdaysOnly: false
        }
      ]
    : [],
  enableBasCollectorCheck
    ? [
        {
          job: basCollectorCheckJobName
          hours: alertBasCollectorCheckSilenceHours
          fromHour: 0
          toHour: 23
          weekdaysOnly: false
        }
      ]
    : [],
  enableCoShadow
    ? [
        {
          job: coShadowFeedJobName
          hours: alertCoShadowFeedSilenceHours
          fromHour: alertCoShadowFeedCheckFromHourUtc
          toHour: alertCoShadowFeedCheckToHourUtc
          weekdaysOnly: true
        }
        {
          job: coShadowCollectJobName
          hours: alertCoShadowCollectSilenceHours
          fromHour: alertCoShadowCollectCheckFromHourUtc
          toHour: alertCoShadowCollectCheckToHourUtc
          weekdaysOnly: true
        }
      ]
    : [],
  enableCoLive
    ? [
        {
          job: coLiveIntakeJobName
          hours: alertCoLiveIntakeSilenceHours
          fromHour: alertCoLiveIntakeCheckFromHourUtc
          toHour: alertCoLiveIntakeCheckToHourUtc
          weekdaysOnly: true
        }
        {
          job: coLiveClassifierJobName
          hours: alertCoLiveClassifierSilenceHours
          fromHour: alertCoLiveClassifierCheckFromHourUtc
          toHour: alertCoLiveClassifierCheckToHourUtc
          weekdaysOnly: true
        }
      ]
    : []
)

var jobSilentQuery = '''
ContainerAppSystemLogs_CL
| where TimeGenerated > ago(__HOURS__h)
| where JobName_s == '__JOB__' and isnotempty(ExecutionName_s) and Reason_s == 'Completed'
| summarize completedRuns = count()
| extend lookbackFrom = ago(__HOURS__h), hourNow = hourofday(now())
| extend weekday = not(__WEEKDAYS__) or (dayofweek(lookbackFrom) between (1d .. 5d))
| extend inBand = iff(__FROM__ <= __TO__, hourNow >= __FROM__ and hourNow <= __TO__, hourNow >= __FROM__ or hourNow <= __TO__)
| where weekday and inBand and completedRuns == 0
| project lookbackFrom, hourNow, completedRuns
'''

resource jobSilentAlerts 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = [
  for item in alertSilenceJobs: if (enableAlerts) {
    name: 'PHB job silent - ${item.job}'
    location: location
    tags: tags
    kind: 'LogAlert'
    properties: {
      displayName: 'PHB job silent - ${item.job}'
      description: 'No execution of ${item.job} completed in the last ${item.hours} hours while one was due. The job is paused, hung, or the environment is down. runbook.md -> Alerts -> "A job is silent".'
      severity: 1
      enabled: true
      scopes: [
        logAnalytics.id
      ]
      evaluationFrequency: 'PT15M'
      windowSize: 'P2D'
      autoMitigate: false
      muteActionsDuration: 'PT6H'
      skipQueryValidation: false
      criteria: {
        allOf: [
          {
            query: replace(replace(replace(replace(replace(jobSilentQuery, '__JOB__', item.job), '__HOURS__', string(item.hours)), '__FROM__', string(item.fromHour)), '__TO__', string(item.toHour)), '__WEEKDAYS__', item.weekdaysOnly ? 'true' : 'false')
            timeAggregation: 'Count'
            operator: 'GreaterThan'
            threshold: 0
            failingPeriods: {
              numberOfEvaluationPeriods: 1
              minFailingPeriodsToAlert: 1
            }
          }
        ]
      }
      actions: {
        actionGroups: [
          alertActionGroup.id
        ]
      }
    }
  }
]

// --- Log rules: every EVENT-DRIVEN job gets a scaler rule -----------------------
//
// An event-driven job has no schedule to be silent against; its silent
// failure is the scaler that cannot reach the database, which leaves every
// queued run Queued forever and logs KEDAScalerFailed at every poll
// (runbook.md -> "Runs stay Queued in production"). Seen for real on
// 2026-10-23 at 03:50 UTC: four events in a minute while the server
// restarted, then nothing - below the default threshold. Written for the
// Cost Intelligence worker on 2026-11-02 and made one rule per worker on
// 2026-12-08, when the Knowledge Base worker and the BAS Reports worker
// existed: all three scale on a PostgreSQL query through the same
// DATABASE-URL, and tests/deploy-guards.test.ts holds every Event job in
// this file to a place in the list.

var alertScalerJobs = concat(
  enableCipWorker ? [cipWorkerJobName] : [],
  enableKbWorker ? [kbWorkerJobName] : [],
  enableBasReports ? [basReportsWorkerJobName] : []
)

var jobScalerFailedQuery = '''
ContainerAppSystemLogs_CL
| where JobName_s == '__JOB__' and Reason_s == 'KEDAScalerFailed'
| project TimeGenerated, JobName_s, Reason_s, Log_s
'''

resource jobScalerFailedAlerts 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = [
  for job in alertScalerJobs: if (enableAlerts) {
    name: 'PHB job scaler cannot reach the database - ${job}'
    location: location
    tags: tags
    kind: 'LogAlert'
    properties: {
      displayName: 'PHB job scaler cannot reach the database - ${job}'
      description: 'The scaler of ${job} failed to query the database more than the threshold of times in thirty minutes; its queued work is not starting. runbook.md -> Alerts -> "A worker cannot see its work".'
      severity: 1
      enabled: true
      scopes: [
        logAnalytics.id
      ]
      evaluationFrequency: 'PT5M'
      windowSize: 'PT30M'
      autoMitigate: false
      muteActionsDuration: 'PT1H'
      skipQueryValidation: false
      criteria: {
        allOf: [
          {
            query: replace(jobScalerFailedQuery, '__JOB__', job)
            timeAggregation: 'Count'
            operator: 'GreaterThan'
            threshold: alertScalerFailuresPer30Min
            failingPeriods: {
              numberOfEvaluationPeriods: 1
              minFailingPeriodsToAlert: 1
            }
          }
        ]
      }
      actions: {
        actionGroups: [
          alertActionGroup.id
        ]
      }
    }
  }
]

// ---------------------------------------------------------------------------
// Outputs. Consumed by CI and by the Part B checklist. No secret is output.
// ---------------------------------------------------------------------------

output containerAppName string = containerApp.name
output containerAppUrl string = 'https://${containerApp.properties.configuration.ingress.fqdn}'
output registryName string = registry.name
output registryLoginServer string = registry.properties.loginServer
output keyVaultName string = keyVault.name
output postgresServerName string = postgres.name
output postgresFqdn string = postgres.properties.fullyQualifiedDomainName
output databaseName string = database.name
output managedIdentityName string = identity.name
output managedIdentityClientId string = identity.properties.clientId
output managedIdentityPrincipalId string = identity.properties.principalId
// Set as the AZURE_CIP_WORKER_JOB repository variable so deploys update its image.
output cipWorkerJobName string = enableCipWorker ? cipWorkerJob.name : ''
output kbWorkerJobName string = enableKbWorker ? kbWorkerJob.name : ''

// The two BAS Reports jobs (Phase 3), for the deploy workflow's variables.
output basReportsSchedulerJobName string = enableBasReports ? basReportsSchedulerJob.name : ''
output basReportsWorkerJobName string = enableBasReports ? basReportsWorkerJob.name : ''
// The backup job and where its dumps land, for `az containerapp job execution
// list` and `az storage blob list` in runbook.md -> "Nightly database backup".
output dbBackupJobName string = enableDbBackup ? dbBackupJob.name : ''
output dbBackupStorageAccountName string = enableDbBackup ? backupStorage.name : ''
// The collector check job and the action group every alert emails, for
// `az containerapp job execution list` and `az monitor action-group show`
// in runbook.md -> "Alerts".
output basCollectorCheckJobName string = enableBasCollectorCheck ? basCollectorCheckJob.name : ''
output alertActionGroupName string = enableAlerts ? alertActionGroup.name : ''
// The shadow run's three jobs, for `az containerapp job execution list` and
// `job logs show` in runbook.md -> "The change-order shadow run".
output coShadowFeedJobName string = enableCoShadow ? coShadowFeedJob.name : ''
output coShadowCollectJobName string = enableCoShadow ? coShadowCollectJob.name : ''
output coClassifyJobName string = enableCoShadow ? coClassifyJob.name : ''
output coLiveIntakeJobName string = enableCoLive ? coLiveIntakeJob.name : ''
output coLiveClassifierJobName string = enableCoLive ? coLiveClassifierJob.name : ''
// The redirect URI IT has to add to the SSO app registration in Part B.
output ssoRedirectUri string = 'https://${containerApp.properties.configuration.ingress.fqdn}/api/auth/callback/microsoft-entra-id'
// The custom hostname's address and ITS redirect URI, empty when no custom
// domain is set. The second is a further redirect URI to ADD to the SSO app
// registration - the one above stays, because the app's own address keeps
// working and authUrl may still point at it.
output customDomainUrl string = hasCustomDomain ? 'https://${trim(customDomainName)}' : ''
output customDomainSsoRedirectUri string = hasCustomDomain ? 'https://${trim(customDomainName)}/api/auth/callback/microsoft-entra-id' : ''
