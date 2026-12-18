# Scholar Changelog

Chinese version: [CHANGELOG.zh-CN.md](./CHANGELOG.zh-CN.md)

## [Unreleased]

## [7.2.0] - 2026-12-18

### Changed

- Papers can enter the repository before authors are linked. Scholar profiles, publication counts, timeline references and recommendations now use confirmed institutional bylines on approved, visible papers. Removing the binding removes the attribution without deleting the paper.
- Publication lists and timeline entries highlight the current scholar in the original author order, even in collapsed lists. Timeline periods and their papers appear newest first.

### Upgrade notes

- The migration updates database views, not authorship records. Check legacy imports for missing author bindings before upgrading. Imported paper lists alone no longer establish authorship.

## [7.1.1] - 2026-12-18

### Changed

- Scholar timelines and previews now use the same paper entries as publication lists. Expand a period to see authors, publication details, DOI, citations and bookmarks without repeating the abstract.
- Timeline entries use the same verified author links as paper lists. Bookmark status is shared across tabs and fetched in batches for displayed papers.

## [7.1.0] - 2026-12-17

### Added

- Scholar timelines now link to paper details and show the year, venue and publication information. Returning restores the expanded periods and reading position.
- Scholar profile imports accept ordered `paper_ids` as an alternative to `paper_dois`. Timeline references can use `paper_id` without a DOI, title or duplicate counts.

### Changed

- Timelines, generation previews and scholar recommendations use current institutional paper links and approved records. Removing a link or archiving a paper removes it from the visible list without rewriting the historical summary.
- A database migration adds a nullable paper UUID to the scholar recommendation index. Unambiguous older DOI references are linked; unresolved rows are retained but excluded from retrieval. New index writers must supply `paper_id`.

## [7.0.2] - 2026-12-17

### Fixed

- The scholar directory now offers **Reset all** beside Search. It clears pending searches, all filters and option searches, restores the default sort and returns to page one. Removable chips distinguish keywords from initials and include identity filters.

## [7.0.1] - 2026-12-17

### Fixed

- Scholar directory cards now show the first two lines of the profile biography even when research tags are present. Empty biographies and missing research interests no longer produce placeholder text.

## [7.0.0] - 2026-12-16

### Breaking Changes

- Paper submissions and imports require a title, type, year and confirmed complete byline in publication order. Journal articles, conference papers and preprints require the appropriate venue. Update older integrations and run a new preview; see [Bulk import](./apps/docs/en/integration/bulk-import.md).

### Added

- Institution administrators can check existing catalogue quality. Interactive import previews can opt in to DOI-only Crossref lookups for missing fields. Conflicts require review.
- Scholar profiles now list all publications. Paper views share publication facts, expandable bylines and citation export. Paper details no longer display collection records.
- Browse Chinese names by pinyin initial, search by full spelling or initials, and correct exceptional pronunciations.

### Database and Deployment

- Back up and verify recovery before applying the publication and name-index migrations. The API indexes existing names on first start. Upgrading does not delete or unpublish records, contact external metadata services or enable synchronization.

## [6.10.0] - 2026-12-16

- Scholar profiles now separate the overview, publications and optional AI timeline, with a responsive layout for narrow screens.
- Display multiple affiliations with primary or joint roles when explicitly provided. Administrators can edit affiliations and review their sources. Directory filters count each scholar once.
- Bulk imports can add verified affiliations without replacing existing profile fields. Apply the included database migration before starting the new API. Display affiliations do not grant access or change appointments or publication ownership.

## [6.9.1] - 2026-12-15

- Use short, institution-independent URLs for the paper library, catalogue, member administration and review settings. Links containing the current or a configured former slug preserve filters, tabs and anchors. Permissions and data scope still follow the configured institution.
- Validate `INSTITUTION_SLUG` before deployment. Use lowercase ASCII letters and numbers separated by single hyphens. Before upgrading a nonconforming deployment, [migrate the existing slug](./docs/en/deployment.md) and update integrations together. The optional public `INSTITUTION_SLUG_ALIASES` setting only handles old page links, not authentication or API requests.
- No database migrations.

## [6.9.0] - 2026-12-14

- Show a consistent institution name across member lists, profiles, review assignments and notifications. Preserve administrator corrections across directory imports without changing sign-in identifiers, publication bylines or past review signatures.
- Search for and select review copy recipients. Copies are informational, not approval tasks, and do not confer review authority. External tasks are shown only when configured.
- Add optional SMTP notifications for new tasks, copies and reminders. Administrators test the connection before enabling delivery. The deployment encryption key and allowed SMTP hosts are unset by default.
- Includes two database migrations for name corrections and review email. Name corrections may omit the expiry to last until revoked; temporary admission still requires a deadline. Upgrading does not enable mail or change review permissions.

## [6.8.0] - 2026-12-14

- Assign an individual reviewer to a specific stage of a default paper or thesis workflow. Check eligibility and assignments before activation, show active stages separately from drafts, and keep these grants out of general roles.
- For institutions without a managed directory, preview and confirm a single staff record against a pending reviewer plan. This does not create a login or grant access.
- Keep each review queue focused on its own material type. Clarify full-text availability and access restrictions across paper and thesis pages.
- Includes a database migration for stage-scoped grants. Upgrading does not enable a workflow or change existing permissions. Review in-flight cases before replacing a reviewer: new reviewers do not inherit earlier tasks.

## [6.7.0] - 2026-12-14

- Show the effective default review workflow before editing. Distinguish saved configuration from the workflow used for submissions without changing routing rules.
- Prioritize in-browser reading, group bookmark, AI chat and download actions, and consolidate paper metadata. Open chat on demand on narrow screens. Use consistent bookmark states and removal confirmation throughout the library.
- Extend Git and Docker exclusions for private deployment files. Check staged files, outgoing revisions and release sources for sensitive paths and common credentials. Keep live settings, keys and backups outside the public repository.
- No database migration is required. Upgrading does not change permissions, collection status or sync schedules.

## [6.6.0] - 2026-12-13

- Distinguish import source, collection, review and catalog publication in paper and thesis management. Imported records no longer count as personal drafts. Full-text access remains separately controlled.
- Preserve the collection date when editing a thesis. Readers still see the last published version until a revision is approved.
- Add the `not_submitted` review status and private record state information to the API. Existing import endpoints and historical receipts remain available. Clients with a fixed list of review statuses must handle the new value.
- A database migration reclassifies drafts from policy-based paper imports and thesis integrations as not submitted. Upgrading does not collect, submit or publish records or change access grants.

## [6.5.0] - 2026-12-13

- Add a collection-only endpoint for degree theses. Reject new writes on a mismatched credential policy and flag replays of uncollected drafts. Collection does not publish metadata or grant full-text access.
- Preview the audience for metadata and full text before submitting or approving a thesis. Changing the audience or PDF requires confirming file access again.
- Require abstract text instead of file names, paths or links. Distinguish imported drafts from internally collected theses and show one catalog record while preserving the revision history.
- Configure the prefix of new thesis codes with INSTITUTION_CODE. No database migration, automatic renumbering, import or publication on upgrade.

## [6.4.0] - 2026-12-13

- Resolve the configured institution automatically across thesis, submission, identity and administration screens.
- Separate intake, internal collection, catalog publication and full-text access. Add source policies, an intake queue and a thesis management overview. Upgrades do not publish existing drafts.
- Add full-text usage reporting, per-account rate and concurrency controls, temporary interventions and auditing. Institution admins see summaries; owners and platform admins manage protection.

## [6.3.0] - 2026-12-12

- A dedicated institutional credential can import restricted degree-thesis drafts. Retrying the same archive reference and content with the same credential does not create another draft. Enabling the feature, issuing a credential and importing data remain separate steps.
- Imported drafts belong to the institution's integration, not the administrator who issued its credential. Content managers can inspect and submit them from thesis administration.
- Data connections can reconcile a source snapshot with Scholar’s directory and thesis receipts. The new database index deduplicates thesis batch receipts; upgrading does not import data, publish theses or enable scheduled sync.

## [6.2.0] - 2026-12-09

- The institution workspace groups member lookup, identity verification, permission handoff and pre-provisioning by task. Migration identifiers are distinguished from school-issued IDs in identity lookup.

- Institution administrators can set or reset a member’s institution display name without changing their account, source identity, public scholar byline or permissions.
- Review managers can plan assignments by primary institutional ID before first sign-in. A roster match alone grants no access; confirmation checks the person and current appointment.
- Save workflow drafts independently for papers and degree theses. Drafts do not change live routing; enabling a workflow checks the required reviewer grants.
- One database migration adds optional member display names, pending reviewer assignments and workflow drafts. It does not grant access, enable workflows or start synchronization.

## [6.1.0] - 2026-12-08

### Added

- Institutions can configure who appears in the public directory and review or adjust display decisions in the personnel table without changing source identities or access rights.
- Optional output claims distinguish author acceptance from verification by an authorized unit. Authors can decline a proposed attribution or request a correction; actions and decisions retain their history.

### Changed

- The review workspace makes the current stage, responsible reviewer, decision and application history easier to follow in both the flow diagram and the list.

### Database and Deployment

- Three migrations add directory display settings, output claims and delegated assistance. Release installation does not enable claims, grant reviewer privileges or start synchronization. Back up and verify recovery before upgrading.

## [6.0.0] - 2026-12-02

### Added

- Institution owners can designate one official personnel source and optionally one automation credential. Other sources can preview; changing writers fences old batches without rebuilding the roster.
- Unit delegates can prepare scoped paper submissions for independent review. Governance shows the actual review mode per material type; compatible adapters can offer opt-in health checks separately from imports.

### Fixed

- The scholar directory now responds to the space left by navigation. On narrow screens, filters collapse, the alphabet becomes a selector, and cards keep readable names rather than forcing multiple narrow columns.

### Breaking Changes

- Multiple personnel sources can no longer apply concurrently. Re-stage outstanding batches under the designated writer. Once the official roster is in use, scholar-profile imports cannot create personnel or reactivate departed people.

### Database and Deployment

- Three migrations since 5.3.2 add unit submission grants, optional connector health scheduling, and writer selection. Only an unambiguous previously used writer is retained. Upgrading does not start sync jobs or grant review roles. Back up and rehearse restoration before upgrading; an image downgrade alone does not restore the previous database.

## [5.3.2] - 2026-12-01

### Changed

- Institution credentials now start with a choice of purpose. Status reporting is clearly separated from imports, with tailored name examples and explanations of credential expiry and report freshness.
- Review details, change requests and administrator handoff forms use consistent controls. Mobile layouts now fit scholar profiles, uploads, institution imports, thesis review workflows and credential dialogs; upload controls and icon buttons are more accessible by keyboard and screen reader.

### Database and Deployment

- No new database migrations since 5.3.1. Existing credentials remain valid under their original terms; upgrading does not change permissions or enable data synchronization.

## [5.3.1] - 2026-12-01

### Changed

- The administration home now links directly to governance and connection monitoring according to the institution role. The five governance views share responsive navigation, status messages and clearer workflows.
- My reviews now separates tasks and applications, provides distinct empty and error states, and links submitted corrections directly to the applications tab.

### Database and Deployment

- No new database migrations since 5.3.0. Upgrading does not register adapters, enable data imports or change permissions.

## [5.3.0] - 2026-12-01

### Added

- The new Data connections tab shows the latest per-feed adapter checks and separately identifies attributable directory import records. Institution administrators can view their own institution; dedicated reporting credentials cannot import data, and credential management remains restricted.
- Institution administrators can edit a scholar’s title, departments, research directions and biography from one entry on the scholar’s profile. Saving returns administrators to their original directory filters when they started there.
- Manual revisions are recorded per institution and field. Imports keep updating untouched fields; an administrator can restore an edited field to its source value. Concurrent edits cannot silently overwrite each other.

### Security

- Updated the transitive dependencies `cross-spawn` to 7.1.0 and `effect` to 3.22.1 to address GHSA-ghv9-86vm-4v8m and GHSA-7589-6fvf-x4pw.

### Database and Deployment

- Upgrading from 5.2.2 requires database migrations for adapter status reports, profile revision history and a view for publicly displayed fields. It does not rewrite imported profiles, HR appointments, account bindings or permissions.

## [5.2.2] - 2026-11-18

### Changed

- The Paper Library now gives search results more space in both Publications and Degree Theses. Expand the filters when needed; in Publications, you can also expand the list of departments and labs to browse their work.
- The institution members page now explains what platform administrators, institution owners and institution administrators can do, and why library final review requires a separate grant.

### Database and Deployment

- No database migration is needed when upgrading from 5.2.1. Existing data, account bindings, primary employee IDs and permissions are unchanged.

## [5.2.1] - 2026-11-18

### Changed

- Made administrator appointments easier to find from the institution member roster. Existing authorization checks still apply.
- Local push checks cover the affected modules, while full main-branch verification and native release image checks remain in place.

### Security

- The API runtime ships Node without npm or its bundled dependencies. Prisma remains available for the fixed deployment migration command; it is not exposed as an HTTP endpoint.

### Database and Deployment

- No new database migrations since 5.1.0. Existing data, account bindings, primary identifiers and permissions are retained.

## [5.2.0] - 2026-11-17

### Changed

- Unified the sidebar under Paper Library, with Publications and Degree Theses sections, accessible search/filter controls, URL-restorable filters and pagination, retry/empty states and responsive layouts. Existing thesis submission, personal workspace and detail routes remain available. Historical thesis bibliography records remain in Publications; records are not automatically moved or merged.
- Single-institution administration now groups existing tools into a workspace while preserving their permission checks. Scholar discovery supports search, alphabetic browsing and institution-configured organization structures rather than assuming a fixed college/department hierarchy.
- Improved PDF reader compatibility, text selection, zoom and current-page search with regression coverage; AI citation-to-PDF positioning is not introduced in this release.
- Clarified bilingual user-facing review guidance: local permission maintenance, SSO boundaries, route configuration and publication scope, and the recommended library final-review step. Existing routes and grants are not changed automatically.
- Improved Docker release builds with parallel architecture jobs and reusable build caches, retaining complete checks, immutable release artifacts and deployment backup requirements. Authorized maintainer updates can use fast-forward main pushes; publishing still requires the exact commit's complete CI to pass.

### Fixed

- Corrected case-sensitive academic-subject filtering in the scholar directory, and updated compatible dependency patches and development tooling without a major-version upgrade.
- Prevented stale list responses from replacing a newer search and preserved applied filters during pagination.

### Database and Deployment

- No new database migrations relative to 5.1.0. Preserve existing data, account bindings, primary identifier selection and permissions. Library navigation changes do not alter review, confidentiality or file-access rules.
- Release publication does not deploy to an existing installation. A later deployment must separately back up persistent data and upgrade the matching API/Web images together.

## [5.1.0] - 2026-10-27

### Added

- Administrator authorization boundaries, transactional append-only permission audits, preview-bound departure handoff preserving personal identities, and a host-only four-hour emergency recovery account with explicit revocation. Includes concurrency, rollback, expiry and UI regression tests and bilingual maintenance runbooks.
- Unified review progress for papers, degree theses and change requests, with read-only Vue Flow/Dagre diagrams, mobile lists, task drawers, historical rounds and paginated activity. Routing simulation reuses the same view without creating tasks.
- Scoped progress APIs and immutable reviewer display-name snapshots; administrator-only live candidate lists remain distinct from assignment and actual decisions. Approval and repository application states are displayed separately.

- Versioned personnel identities and supervisor/responsible-person relationships, observed organization and appointment history, and a backward-compatible v2 directory contract.
- Conditional, versioned review routing with published-rule simulation, conflict tasks, explicit supervisor grants and audited new-round restarts. Rules use verified material participants rather than upload operators.
- Independently approved, expiring name corrections and temporary login exceptions, source reconciliation, administrative history/correction panels, and bilingual library operating handbooks.
- Bilingual personnel integration contracts and field dictionaries, a downloadable synthetic six-record-type example, recovery and acceptance checklists, and tests checking examples and required fields against API schemas.

- Source-bound personnel synchronization with staged full/incremental snapshots, completeness and sequence checks, preview baselines, audited application, deactivation safeguards and an optional periodic standard-JSON client.
- Optional directory-only admission with restricted SSO verification requests, just-in-time ordinary accounts, live personnel checks on existing sessions and files, and manual suspension. Personnel facts never grant review permissions.
- Explicit, scoped and time-bounded reviewer grants; versioned shared paper/thesis review rounds, parallel author/unit tasks, CC-only notifications, exception reassignment, and bilingual administration and personal task pages.
- Immutable correction, attribution, full-text restriction and institutional withdrawal proposals, atomic approved-effect execution, failed-execution recovery, and a signed, ordered, retryable external-inbox outbox. External systems cannot approve content.

### Changed

- Refined personal-profile layout with read-only primary IDs, expandable lists of other bound IDs, and institution roles. Signing in through another bound ID does not change the primary ID; examples and tests use fictional identifiers.
- Standardized the new personnel, conditional review-route and upload-preflight contracts on camelCase, with explicit review response mapping and naming regression checks. Existing upload/import and token-exchange contracts remain unchanged.

- Paper upload checks institution duplicates before sending a PDF and reuses submission keys on retries. Governed intake takes precedence over legacy node routing; legacy import approval cannot bypass enabled governance.

- Institutions opting into governed workflows submit imported updates for human review without replacing published metadata early; duplicate uploads cannot hide an approved claim or replace another submitter's pending material. Departures revoke permissions; later admission or reappointment does not restore old grants.
- Added PostgreSQL governance/SSO regression and legacy-review migration verification to delivery checks. Existing institutions retain their admission policy and review configuration until administrators opt in.

### Database and Deployment

- Identifier classification is independent of primary selection and login eligibility. Existing IDs default to unclassified; the migration preserves account bindings, primary IDs, historical data and permissions.
- Apply the administrator-governance migration with the matching API image. Existing institutions are marked initialized; bootstrap can no longer restore revoked ownership or adopt existing accounts. Use the audited `scholarctl recover-admin` workflow for lockout, and verify password sign-in configuration before recovery.
- The personnel/routing migration is additive and captures observed history without inventing prior effective dates. Directory v1 full snapshots cannot retire v2 identity/relationship records. Existing policies remain opt-in; no new environment variables are required.

- Apply the additive directory/review migration before starting the matching Web/API build. It preserves old decisions as legacy rounds and retains personnel, accounts, papers and files. Back up persistent data first; application rollback does not undo schema changes.
- External inbox delivery remains off unless `REVIEW_INBOX_URL`, `REVIEW_INBOX_SECRET` and `REVIEW_PUBLIC_ORIGIN` are configured. Institution-specific directory/inbox adapters and live campus credentials remain outside this repository.

### Security

- Updated DOMPurify and the OpenAI SDK's Zod peer dependency to compatible patched versions required by the production dependency audit.

## [5.0.1] - 2026-10-08

### Fixed

- Fixed streamed uploads when metadata follows the file; shared file uploads now use a dedicated timeout, and paper submission supports cancellation and validates PDF size and DOI before transfer.
- Accept PDF filenames when browsers omit MIME metadata while retaining server-side content checks; rejecting a replacement file clears the previous selection to prevent unintended uploads.
- PDF previews refresh temporary links and send the login session to protected file endpoints without forwarding it to external storage. Reader errors no longer expose signed URLs; retry and cancellation clean up pending loads and rendering tasks.
- Invalid or expired file-access tokens now return an authentication error instead of an internal server error.
- Local pre-push, CI and release validation now share the same repository checks, including production dependency licenses, with regression guards against omitted checks.
- Added a read-only GitHub run monitor with bounded network retries and distinct results for workflow failure versus an unavailable status query.
- Clarified bilingual identity-verification prompts: institution authentication has succeeded, account ownership still needs review, and other accounts’ identifiers remain private.

### Database and Deployment

- No database schema changes. Upgrade Web and API together; retain the database, uploaded files and institution configuration, and back them up before deployment.

### Security

- Updated compatible Vue, multipart-parser, brace-expansion and source-map patches to address high-severity dependency advisories detected by release preflight.

## [5.0.0] - 2026-09-11

### Breaking Changes

- Paper DOI values can now be `null` in paper, scholar and related API responses. Clients must handle papers without a DOI and use the Scholar UUID or a verified external identifier for identity; no placeholder DOI is generated.
- Apply the structured-bibliography database migration before starting the 5.0 API. Deploy the matching Web/API release together and back up the database, uploaded files and deployment configuration before upgrading; rolling back the application alone does not reverse the migration.

### Changed

- Added v2 paper import previews, explicit confirmation, row-level managed review and audit history; the bilingual admin console supports standard JSON and explicitly configured CSV mappings.
- Institution custom fields have typed values, independent constraints and public/member/admin visibility. Paper details now show structured titles, authorship, affiliations, funding and permitted custom fields without exposing private import provenance to visitors.
- Journal and metric-edition administration preserves published history. Readers select an explicit published edition for journal rankings and paper indicators, with missing values kept distinct from false.
- Legacy submissions, edits and local source synchronization use the same transactional bibliography writer. Managed metadata reviews preserve existing content-review decisions and attachments, and failed promotions roll back the review decision.
- Added required PostgreSQL bibliography checks to CI and release verification, with an opt-in isolated database check before local pushes. Bilingual import examples are checked against API schemas.
- Added an anonymous-access About page linked from the sidebar footer, showing the built web version and live API version, with version-mismatch and unavailable-server states.
- Clarified identity-verification privacy: applicants provide their own previous ID; other accounts' student or staff IDs are not disclosed. Added a regression test for duplicate conflict headings and descriptions.
- Self-hosted paper metadata imports preserve existing claim scopes, attached files, author-person bindings and review decisions. Only a newly created institution claim is automatically approved.
- Added a transactional bibliographic writer and structured storage for multilingual titles, external identifiers, authorship, affiliations, funding, journal editions and institution-specific fields, with lossless legacy title/DOI/author backfill and isolated PostgreSQL tests.
- Imported metadata now queues durable search-index jobs with leases, retry limits and revision checks so interrupted work can resume without completing a newer update accidentally.

## [4.1.0] - 2026-09-11

### Added

- Institution owners and platform administrators can verify additional student or employee IDs for the same person, with revocation, restoration and an audit trail. Canonical IDs, accounts, profiles and paper bindings are preserved.
- A successfully authenticated institution SSO conflict now offers a private identity-verification request, with prior-ID declaration, status tracking, supplementary information, administrator approval or rejection, and bilingual interfaces.

### Security

- Names and email addresses never automatically merge accounts. Short-lived, hashed applicant proofs cannot access user accounts; identity operations reject integration credentials, cross-institution access and unauthorized or self-verification.
- Revoking an ID invalidates new SSO sessions bound to its version. Pre-upgrade and password sessions keep their existing expiry. Reserved IDs cannot be reassigned, and imports cannot replace an account-linked canonical ID to bypass verification.
- Updated development/build dependencies to patched Vitest, SVGO and js-yaml versions identified during release security review.

### Fixed

- PostgreSQL advisory-lock queries now return a driver-compatible type, avoiding mutation failures when the Prisma adapter cannot deserialize `void`.
- Person updates, membership/provision changes, organization imports and deployment tools acquire the identity lock before person rows, preventing a deadlock with concurrent SSO sign-in.

### Database and Deployment

- Added canonical/alias identifiers, expiring verification challenges, requests and audit events. The additive migration preserves all existing people and authorship without inferring real-person associations. Apply database migrations before starting the new API.

### Quality Assurance

- Added PostgreSQL integration and bilingual UI tests for approval, permissions, replay, concurrent mutations, revocation, imports, proof expiry, draft retention and cancellation. Identity and lossless-upgrade checks run in CI and release validation.

## [4.0.1] - 2026-09-11

### Changed

- Moved feedback from a floating chat-style button to a quieter sidebar entry beside documentation, with automatically centered icon-and-label layouts, a writing icon and an accessible feedback dialog.

### Fixed

- Patch-release validation now permits omitted changelog categories while still rejecting mismatched English and Chinese sections or item counts.

### Quality Assurance

- Added feedback regression tests covering keyboard focus, draft retention, validation, duplicate submissions, mobile navigation and language switching.

### Database and Deployment

- No database migrations, authentication changes or new deployment settings. Upgrade API, Web and bundled documentation together to 4.0.1; the database schema remains compatible with 4.0.0.

## [4.0.0] - 2026-09-10

### Added

- Institution people now use one canonical, case-insensitive internal ID that can exist before a user account, link independently to user and scholar records, and retain prebound paper authorship after first verified login.

### Changed

- Restored full-text hybrid paper retrieval: approved PDF text, deterministic BM25 scoring, and vector search share one index and feed relevant evidence to the paper reading assistant.
- Scholar now has an explicit single-institution product boundary: every self-hosted deployment or Airalogy Managed tenant serves one configured institution, and runtime routes no longer expose institution switching.
- Institution SSO now resolves the canonical internal-ID claim, creates or links accounts transactionally, grants only the default member role, and rejects email-only or conflicting identity claims.
- Managed tenants and self-hosted instances share one codebase while applying managed-review and direct-apply import policies respectively.
- Public paper, scholar, laboratory, and published degree-thesis pages can now be browsed without signing in; account actions request authentication only when invoked.
- Repository engineering and operations documentation now has complete English and Chinese trees under `docs/en` and `docs/zh`, with automated language-pair, local-link, and product-documentation boundary checks.
- The versioned product documentation now uses the full Airalogy Scholar name consistently in visible titles and landing pages.

### Security

- Updated Fastify and the affected `urllib`, `mysql2`, `fast-uri`, and `qs` dependency chains to patched releases. Release builds now run the same production dependency audit as pull requests and pre-push checks.
- Sending approved PDF excerpts to the configured model or embedding service requires explicit `ALLOW_APPROVED_PDF_MODEL_PROCESSING=true`; unapproved and cross-institution files remain excluded.
- All content, review, file, import, timeline, and integration-credential routes are constrained to the configured institution, including platform-administrator queues and historical records.
- Public scholar and paper APIs do not expose institution internal IDs; integration JWTs remain excluded from user and timeline endpoints.
- Anonymous API access is limited to approved or published public records, excludes protected file links and private author metadata, and continues to reject integration credentials on user-facing endpoints.
- Production dependency auditing now runs before every repository push, and the vulnerable Prisma configuration dependency is overridden with the patched `deepmerge-ts` 8 release line.

### Database and Deployment

- Release source exports now retain every published migration byte-for-byte and include incremental migrations in their checksum manifest, so fresh installations and existing databases use the same migration history.
- Added BM25 index metadata without removing existing embeddings. Existing papers can be reindexed with the shared paper-index command after upgrade.
- Added a loss-preserving migration from legacy organization people and scholar mappings to `institution_people`, structured identity-link audit events, and person-based paper-author bindings.
- Replaced legacy deployment variables with `MANAGEMENT_MODE`, `INSTITUTION_SLUG`, `CONTENT_ACCESS_MODE`, and `INSTITUTION_SSO_INTERNAL_ID_FIELD`; the deployment and product documentation now describe the single-institution model consistently.
- Institution deployments can explicitly configure the Scholar Docker IPv4 subnet and optional gateway; preflight rejects overlap with declared reserved ranges, host routes, and existing Docker networks.

### Quality Assurance

- Version endpoint and deployment metadata tests now read the shared product version, with regression coverage rejecting mismatched release tags.
- Added a transactional PostgreSQL upgrade fixture for existing identities, same-name members, pending invitations, appointments, paper authorship, and search index retention, and run it in CI and release verification.
- Container CI now reads the product version from `VERSION` instead of a hard-coded release number.

### Breaking Changes

- Existing deployments must migrate their configuration before starting the single-institution version; see the [upgrade instructions](docs/en/deployment.md#upgrading-from-300-to-the-single-institution-version). Legacy multi-institution instances require an explicit data separation plan.
- Institution join-request endpoints were removed and the public configuration response now exposes `tenancyMode`, `managementMode`, `contentAccess`, and `institution` instead of `deploymentMode`.
- The identity migration changes author-binding and institution-person tables. Older API images cannot run against the migrated schema; rollback requires the pre-upgrade database backup and matching application configuration.

## [3.0.0] - 2026-08-14

### Added

- Added an institution-neutral scholarly information platform for scholars, laboratories, papers, degree theses, research timelines, bookmarks, discussion, and search.
- Added configurable institution branding, local account controls, generic institution SSO, member roles, scoped permissions, and laboratory administration.
- Added a bilingual hierarchical academic-subject catalog with stable codes, institution-local mappings, database-backed facets, and structured scholar profiles.
- Added unified, version-bound, multi-stage content review for papers and degree theses, including change requests, resubmission, publication controls, and immutable audit actions.
- Added institution-scoped bulk import APIs, short-lived integration credentials, idempotency protection, browser-side CSV import, and import-history interfaces.
- Added optional OpenAI-compatible chat, Scholar recommendation, PostgreSQL/pgvector retrieval, protected document reading, and administrator-controlled research-timeline generation.
- Added version-matched Chinese and English product documentation, OpenAPI documentation, and fictional demonstration data.
- Added a server-authorized administration console with separate platform, institution, review, import, and lab capability views plus explicit restricted-access handling.

### Security

- Enforced institution, laboratory, submitter, reviewer, and platform-administrator boundaries across data access and write operations.
- Added protected file policies, signature checks, quotas, short-lived access links, sensitive-log redaction, request rate limits, and safe Markdown and URL rendering.
- Added secret-shaped value scanning, dependency vulnerability auditing, third-party license review, and publication checks for institution-specific markers.
- Restricted integration credentials to explicit scopes and institutions, with rotation, revocation, expiry, and one-time plaintext secret display.
- Added commit-pinned GitHub Actions, job-scoped release permissions, software bills of materials, and build-provenance attestations for published container images.

### Database and Deployment

- Established a clean PostgreSQL 17 and pgvector database baseline represented by one Scholar 3.0.0 initial Prisma migration.
- Added deployment-owned persistent database, upload, and backup storage with bundled or externally managed PostgreSQL options.
- Added versioned, digest-pinned API and Web images, release manifests, migration jobs, health checks, backup-aware upgrades, and offline image delivery.
- Added configurable local storage, institution-controlled object storage, reverse-proxy integration, and registry mirrors for private or disconnected environments.

### Quality Assurance

- Added formatting, lint, type, unit, integration, migration, deployment, production-build, and built-artifact smoke checks.
- Added release identity validation that binds the product version, Git commit, database migration, documentation, and exact component image digests.
- Added database integrity audits and regression coverage for authorization, review workflows, imports, search indexing, file isolation, and AI-generated output safety.
- Added from-scratch release-source verification, including dependency installation, generated clients, tests, builds, and an empty-schema migration.
