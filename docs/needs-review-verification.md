# Needs Review — verification record

What was checked live for the Needs Review tab's access to SharePoint, and
what it shows. The tab, the folder and the app registration are described in
`docs/13-needs-review.md`, `WHY-ITS-BUILT-THIS-WAY.md` § 69 and `runbook.md` →
*Needs Review* and *What to ask IT for* → *Request 5*. This file is the
evidence, not the design.

Everything below was observed unless it is marked otherwise.

---

## 2026-11-30 — the folder grant and the federated credential

### What was asked for (Request 5, 2026-10-21)

The `phb-platform-co-review` registration (client id
`b9e81eed-5153-4d73-a72a-1f729e37ad21`) with Graph
`Files.SelectedOperations.Selected`, granted **Read** on
`AI Sandbox / Documents / CO Managment Process / Change Order Step 2 / _needs_review`
and nothing else, and a federated identity credential for the platform's
managed identity so production signs in without a secret.

### The folder

| | |
|---|---|
| Browser URL (the value the template carries) | `https://peckhannafordbriggs.sharepoint.com/sites/AISandbox/Shared%20Documents/CO%20Managment%20Process/Change%20Order%20Step%202/_needs_review` |
| Drive id | `b!S62_em0UB02SiyJc4kp_611KCJYko75Pux5dJ6adPUh2meyF7kbNS7bA44dg1_Yg` (the AI Sandbox Documents library) |
| Item id | `01YW7CJSWXVDKYKWFLFND2IPFGHQMI7353` |

The item id was resolved by path with a delegated token. A grant is on the
item: if the folder is ever recreated, the id changes and the grant does not
follow (`runbook.md` → *Needs Review says the platform is not permitted to
read the review folder*).

### Before the grant

Earlier on 2026-11-30, run as the app with an app-only token: the token was
issued (HTTP 200, `roles: ["Files.SelectedOperations.Selected"]`), and
`GET /drives/{drive}/items/{item}/children` answered **403 `accessDenied`**
(Graph request id `37ca04de-be1f-4ade-b054-3a8837f4f53a`). The registration
authenticated and had no grant, exactly as the request said it would until
the second step was done.

### The grant

Jeremy reported the grant call returned **201** (reported, not observed
here). Everything below was run after that report.

### As the app, after the grant

App-only token from the client-credentials flow with the developer secret
(`PHB_PLATFORM_CO_REVIEW_APP_SECRET` in `.env.local`), so this exercises the
folder grant and not production's sign-in path (next section). Token: HTTP
200, `appid` `b9e81eed-…`, `roles: ["Files.SelectedOperations.Selected"]`.

| Check | Expected | Observed |
|---|---|---|
| Read: `GET …/items/{_needs_review}/children` | 200 | **200**, 9 items (the same count a delegated read shows) |
| Read, as production resolves it: `GET /shares/u!<base64url of the browser URL>/driveItem`, encoded exactly as `shareIdFor` in `lib/modules/change-orders/review/service.ts` | 200, the folder | **200**, a folder, item id and drive id both match the table above |
| Scope: `GET …/items/{Change Order Step 2}` (the parent) | refused | **404 `itemNotFound`** - the app cannot see the parent at all; outside its grant this item answers 404 rather than 403 |
| Write: `POST …/items/{_needs_review}:/ZZTEST-co-review-write-probe-<UTC stamp>Z.txt:/createUploadSession` with `conflictBehavior: fail` | 403 | **403 `accessDenied`** (request id `c9ff6e28-89a7-4dad-a96c-f864c1e9fa98`). No session was created, so there was nothing to cancel |
| Nothing written | name absent, count unchanged | the probe name answered 404 before and after; 9 items before and after, none new |

The write probe was built so that even an accepted session could not leave a
file: an upload session that receives no bytes creates no item, the script
would have deleted the session at once, and the name matched no flow trigger
and no note pattern (`ZZTEST-…`, never `NEEDS REVIEW - …`, none of the four
prohibited filenames).

**Verdict: the grant is in place, read-only, and scoped to `_needs_review`.**

The folder's permission list, read with a delegated token, now carries an
application entry for `b9e81eed-5153-4d73-a72a-1f729e37ad21` with role
`read`. It also carries a `read` entry for `46d0e924-488e-41f1-a095-1138af78ec62`,
the Part E reader (Request 6) - a separate registration, not a second grant
to this one.

### The federated credential

Read live from Entra on 2026-11-30 (`az ad app federated-credential list`):
one credential on `phb-platform-co-review`, named `phb-platform-co-review`,
issuer `https://login.microsoftonline.com/<tenant>/v2.0`, audience
`api://AzureADTokenExchange`, subject `282bcb43-60e4-4d90-aa62-cea74fd719ae`.
That subject is the service principal of `phbplat-prod-identity`
(type `ManagedIdentity`), and it is the same subject the Change Order Mail
app's credential (`phb-platform-prod`) and the SSO app's
(`phb-platform-prod-signin`) carry. Added on 2026-11-19 by the owner's
account (reported; a federated credential carries no timestamp to read).

### The template parameters

Set in the owner's gitignored `infra/main.parameters.json` on 2026-11-30,
**not deployed**:

| Parameter | Value |
|---|---|
| `coReviewAppTenantId` | the tenant id every other `*TenantId` parameter in the file carries |
| `coReviewAppClientId` | `b9e81eed-5153-4d73-a72a-1f729e37ad21` |
| `coReviewSharePointFolder` | the browser URL above |

The next template deployment's what-if should show the web app's
`PHB_PLATFORM_CO_REVIEW_APP_TENANT_ID`, `PHB_PLATFORM_CO_REVIEW_APP_CLIENT_ID`
and `CO_REVIEW_SHAREPOINT_FOLDER` going from blank to these values. That is
expected, not drift.

### What this does not prove

- **Production's sign-in as this app.** The credential was read, not used.
  Production presents the managed identity's token as a `client_assertion`
  (`lib/azure/managed-identity-assertion.ts`); that path is proven for the
  mail and SSO apps with the same subject, and is first proven for this app
  when the deployed tab loads.
- **The tab end to end in production** - the count, a note's four sections,
  the email found in the mailbox. Checked after the deployment, below.

### After the deployment (to fill in)

| | |
|---|---|
| Deployed (date, revision) | |
| `/change-orders/review` loads with a count, no *not connected* | |
| A note opens with its email beneath | |

If it fails: *not connected* is a blank variable; `review_auth_failed` is the
credential; `review_access_denied` is the grant or the folder value
(`runbook.md` → *Needs Review*).
