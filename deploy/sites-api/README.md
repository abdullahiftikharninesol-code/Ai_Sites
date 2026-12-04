# Existing Sites production API image

This packages `src/http/main.ts` / `createSitesVersionApi`. It does not register,
publish or deploy templates and does not compose the development playground.
Catalog/metadata/version reads and the existing gated OAuth/publishing APIs are
supported. Task 2 also registers generation, job status/events, free template
instantiation, AI edits, uploads, rollback and protected preview contracts through
the existing application services. Without a trusted `SitesApiService` composition,
source-dependent operations return 503 rather than using development adapters.
`GET /api/sites/capabilities` reports this distinction after authentication.
Task 3 must supply verified durable private storage and approved isolated execution;
customer previews additionally require an authenticated HTTPS preview adapter.
There is no environment flag that bypasses these checks. Do not describe this
image as a complete customer Sites runtime or deploy it yet.

Task 3 project-source storage uses explicit `SITES_PROJECT_STORAGE_PROVIDER=gcs`,
`SITES_PROJECT_GCS_BUCKET`, and `SITES_PROJECT_GCS_PREFIX`. The customer bucket must
be separate from template preview/source buckets, with uniform bucket-level access
and public access prevention explicitly enforced. ADC uses the operator-approved
runtime identity. The adapter checks bucket metadata and object get/create/list/delete
permissions without a write probe; it never creates public or signed source URLs.
Production source reads have no filesystem fallback. Execution/HTTPS previews still
require approved adapters; storage configuration alone does not enable AI mutations.
Rolling GCS retention is off by default and defaults to dry-run when explicitly
composed. Failed candidate cleanup is a reviewed, owner-scoped operation with a
seven-day grace period, fresh reference checks and generation-bound deletes.
No migration or cleanup of existing customer data runs automatically.

No production service/project/region/origin is assumed. The frontend must receive
the separately verified Sites HTTPS origin through NEXT_PUBLIC_SITES_API_URL at
build time. The main Express backend is not a substitute Sites gateway.

Prepare a new, isolated D: context from D:/Abdullah/Sites; never submit the working
tree, environment files, credentials, user data or template drafts as a cloud build
context. These local commands do not run npm install, contact cloud services or
change existing dist output:

```powershell
. D:\CodexTemp\tools\Use-GetChatlyStorage.ps1
$apiContext=Join-Path 'D:\CodexTemp' ('sites-api-context-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $apiContext | Out-Null
node node_modules/typescript/bin/tsc -p tsconfig.build.json --outDir (Join-Path $apiContext 'dist') --declaration false --declarationMap false --sourceMap false
if ($LASTEXITCODE -ne 0) { throw 'API compilation failed' }
Copy-Item -LiteralPath package.json,package-lock.json -Destination $apiContext
Copy-Item -LiteralPath deploy/sites-api/Dockerfile,deploy/sites-api/.dockerignore -Destination $apiContext
```

After the image build, target and D: Docker storage are approved, build only this
context with a reviewed Node >=22 base digest. No image build/pull was performed by
the preparation task:

```powershell
docker build --build-arg NODE_IMAGE=REVIEWED_NODE_IMAGE_AT_SHA256 --tag REVIEWED_API_IMAGE $apiContext
```

Deploy only after separate authorization through the operator's verified pipeline.
The container listens on 8080 as nonroot. Configure JWTKEY, DATABASE, exact
SITES_HTTP_ORIGINS, SITES_TEMPLATE_GCS_BUCKET (preview bucket), optional
SITES_TEMPLATE_SOURCE_GCS_BUCKET (private source bucket), REDIS_URL and
REDIS_CACHE_ENV through the approved secret/config mechanism, never Docker build
arguments. Production artifact operations additionally need a durable private
SITES_DATA_ROOT; no default data volume, execution trust, OAuth enablement or live
publishing flag is provisioned here. Confirm /healthz and /readyz separately;
readiness is not proof of an instantiation capability.

Source-bucket cutover requires a separately approved immutable copy of every
registered source object, SHA-256 verification and authenticated runtime read
checks before changing the source-bucket setting. Object paths and template
version provenance stay unchanged. Keep public previews/customer assets in their
existing location; do not enforce a private policy across the shared public bucket.
New GCS publication requires a distinct source bucket with uniform bucket-level
access and bucket metadata publicAccessPrevention explicitly `enforced`. Missing,
inherited or unreadable evidence fails closed; no policy is modified by the CLI.
The publisher consequently needs storage.buckets.get in addition to object
get/create permissions. Existing objects in the old public bucket remain exposed
until an operator identifies and corrects their effective ACL/IAM grant; copying
bytes alone does not revoke old public URLs. There is no public-bucket fallback
when a configured private source object is missing or forbidden.
