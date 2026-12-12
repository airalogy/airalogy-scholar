# Authentication and Access

## Adapter status reports

A reporting credential cannot import data. Version 1 is unchanged. On the same report endpoint, version 2 uses `schemaVersion: 2`, keeps `adapterVersion`, `checkedAt` and `items`, and requires a top-level `policy` object (possibly empty). A readable item may include a nonnegative integer `sourceTotal`: upstream records at check time, not unique people or imported records. Omit unknown totals.

Optional declarations: `identityRule` is `verified_identifier` or `source_scoped`; `conflictRule` is `hold_for_review`; `absenceRule` is `retain_on_incremental`. The declared `checkEveryMinutes` does not schedule jobs. Report only implemented policies, never freeform notes, endpoints, personal records or scripts.

Report `policy.nextCheckAt` with a timezone only when the external scheduler is known. An adapter that polls for read-only health checks advertises `policy.managedHealthChecks: true`. An owner or platform administrator must separately enable central scheduling before requesting a check or setting a 5–10080 minute interval and the next check time. Other institution administrators can only view status. Removing support or disabling scheduling stops new dispatches, not already collected checks.

The administrator session uses `POST /v1/institutions/:slug/connectors/:credentialId/control` with action enable, disable, check, or schedule with intervalMinutes and nextCheckAt. The adapter polls `POST /v1/institutions/:slug/connectors/:clientId/due` with its own report token. Only `data.check: true` requests the built-in read-only check, followed by an ordinary report. Pending requests coalesce, manual checks keep the periodic schedule, and page refresh never triggers a check. Pickup is not completion. No script, URL or business-sync action is accepted.

Bulk import is not a public write API. Every request must prove both that the caller can import data and that the target institution matches the authorization scope.

## User accounts

When the admin console or a user JWT calls an import endpoint:

- `platform_admin` and institution `owner/admin` roles can import by default.
- A regular `member` can import only after `can_import_data` is explicitly enabled.
- A user can operate only on institutions they are authorized to access.
- Import access is independent from member administration and review permissions.

## System credentials

Only an institution `owner` or `platform_admin` can create, rotate, or revoke system credentials. Institution admins and members cannot manage credentials or retrieve an existing plaintext secret.

These system credential scopes apply to v6.3.0. See the [adapter capability checklist](/en/integration/adapter-capabilities) for minimum versions and outcomes.

| Scope | Purpose |
| --- | --- |
| `papers:import` | Import papers |
| `scholars:import` | Import scholar profiles |
| `imports:read` | Read import jobs and row-level results |
| `directory:sync` | Stage and validate personnel facts for one bound source; only the designated writer may apply |
| `integrations:report` | Dedicated; report adapter health and poll for authorized read-only checks, never import business data |
| `claims:suggest` | Dedicated; suggest output attribution candidates, never confirm or approve them |
| `theses:import` | Thesis imports only. The draft endpoint only stores restricted drafts. [Policy intake](/en/integration/adapter-capabilities#source-specific-collection-and-release) needs separate institutional authorization. No review or release rights are granted by the token. |

Directory credentials cannot combine content-import scopes, change admission policy, grant permissions or approve anything. Large deactivation requires a human owner/platform administrator.

Credentials expire after 90 days by default, and an institution can have at most 10 active credentials. The `client_secret` is shown only after creation or rotation. Store it in a secret manager and never put it in source code, logs, or support tickets.

## Exchange a short-lived token

```bash
curl -X POST 'https://scholar.example.edu/api/auth/integration-token' \
  -H 'Content-Type: application/json' \
  -d '{
    "client_id": "YOUR_CLIENT_ID",
    "client_secret": "YOUR_CLIENT_SECRET"
  }'
```

The response contains a JWT valid for one hour. Send it with import requests:

```http
Authorization: Bearer YOUR_INTEGRATION_JWT
```

Scholar checks the credential institution, scopes, expiry, revocation state, and version on every request. Rotating or revoking a credential invalidates its previously issued JWTs immediately.

::: warning Security boundary
An integration JWT can access only explicitly allowed integration endpoints. It cannot access ordinary user, member administration, review, or global scholar write endpoints. Credentials and tokens must be transmitted over HTTPS in production.
:::
