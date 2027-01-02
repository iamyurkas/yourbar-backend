# YourBar Share API

Minimal Cloudflare Workers backend for sharing YourBar cocktail recipes through public import links. The Expo/React Native app posts a validated recipe payload, receives a short public URL, and other users can open that URL to import the recipe with a `yourbar://` deep link.

## What this service does

- Accepts `RecipeSharePayloadV1` JSON at `POST /api/recipes`, including optional unit, glassware, method, and tag IDs plus localized display names.
- Accepts recipe image uploads as `multipart/form-data` at `POST /api/images`, stores them in Cloudflare R2, and returns an `imageUrl` that can be attached to recipe payloads.
- Stores short-lived recipe share records in Cloudflare KV under `recipe:{id}`.
- Computes a canonical SHA-256 checksum of each recipe before saving and reuses an existing share when the same recipe is posted again.
- Returns a short public link such as `https://api.yourbar.app/r/{id}` and a canonical API URL.
- Renders a small HTML fallback page for public links that attempts to open `yourbar://import/recipe/{id}` and prefers localized unit, glassware, method, and tag display names when they are supplied.
- Serves placeholder iOS Universal Link and Android App Link well-known documents.

This service intentionally does **not** include authentication, user accounts, moderation, or analytics in the MVP.

## Local setup

```bash
npm install
npm run dev
```

The local default public base URL is `http://localhost:8787`.

Useful scripts:

```bash
npm run dev             # wrangler dev
npm run deploy          # wrangler deploy (production/default environment)
npm run deploy:staging  # wrangler deploy --env staging
npm run deploy:prod     # wrangler deploy (production/default environment)
npm run typecheck       # tsc --noEmit
npm test                # build and run Node test runner
npm run check           # typecheck + tests
```

## Cloudflare KV setup

Create production and preview KV namespaces, then copy their IDs into `wrangler.toml`:

```bash
npx wrangler kv namespace create RECIPE_SHARES
npx wrangler kv namespace create RECIPE_SHARES --preview
```

Update:

```toml
[[kv_namespaces]]
binding = "RECIPE_SHARES"
id = "<production namespace id>"
preview_id = "<preview namespace id>"
```

The Worker uses the binding name `RECIPE_SHARES`.

## Cloudflare R2 setup

Before creating buckets, make sure R2 is enabled for the Cloudflare account in the Cloudflare Dashboard under **R2 object storage**. If Wrangler returns `Please enable R2 through the Cloudflare Dashboard. [code: 10042]`, open the dashboard, enable R2 for the selected account, and then rerun the bucket creation commands.

Create production and preview R2 buckets for uploaded recipe images after R2 is enabled:

```bash
npx wrangler r2 bucket create yourbar-recipe-images
npx wrangler r2 bucket create yourbar-recipe-images-preview
```

`wrangler.toml` binds those buckets as `RECIPE_IMAGES`:

```toml
[[r2_buckets]]
binding = "RECIPE_IMAGES"
bucket_name = "yourbar-recipe-images"
preview_bucket_name = "yourbar-recipe-images-preview"
```

By default, uploaded images are served back through this Worker at `${PUBLIC_BASE_URL}/images/{key}`. If you put R2 behind a CDN or custom public domain, set `IMAGE_PUBLIC_BASE_URL` to that image base URL.

## Staging deploys

Staging is configured as a separate Wrangler environment named `staging` with Worker name `yourbar-share-api-staging`, its own `RECIPE_SHARES` KV namespace, and the `yourbar-recipe-images-staging` R2 bucket. Use it for safe validation of upcoming Community changes before touching production.

```bash
npm run deploy:staging
```

Production remains the default Wrangler environment and deploys only with the production script:

```bash
npm run deploy:prod
```

Before deploying, verify the target in the command output: staging deploys should mention `yourbar-share-api-staging`, while production deploys should mention `yourbar-share-api`. To double-check production was not touched during staging validation, inspect the Cloudflare Workers dashboard or run a read-only production health check against `https://api.yourbar.app/health` after the staging deploy.

## Configuration

Set non-secret variables in `wrangler.toml` or Cloudflare dashboard environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | `http://localhost:8787` | Base URL used to build public/API links. |
| `APP_DEEP_LINK_SCHEME` | `yourbar` | Custom app scheme for import links. |
| `DEFAULT_RECIPE_TTL_SECONDS` | `2592000` | KV expiration TTL; default is 30 days. |
| `MAX_RECIPE_PAYLOAD_BYTES` | `65536` | Maximum raw JSON request body size. |
| `MAX_IMAGE_BYTES` | `5242880` | Maximum uploaded image size; default is 5 MiB. |
| `IMAGE_PUBLIC_BASE_URL` | `${PUBLIC_BASE_URL}/images` | Optional public base URL for uploaded images, for example a CDN/custom domain. |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:8081,https://yourbar.app,https://www.yourbar.app` | Comma-separated allowed browser origins for `/api/*`. Keep this in sync with the web clients that call the API. |
| `IOS_APP_STORE_URL` | unset | Optional install link shown on landing pages. Use a placeholder until the real listing exists. |
| `ANDROID_PLAY_STORE_URL` | unset | Optional install link shown on landing pages. Use a placeholder until the real listing exists. |
| `IOS_APP_IDS` | unset | Comma-separated iOS app IDs in `TEAMID.bundle.id` format used to generate `/.well-known/apple-app-site-association`. |
| `ANDROID_PACKAGE_NAME` | unset | Android package name used to generate `/.well-known/assetlinks.json`. |
| `ANDROID_SHA256_CERT_FINGERPRINTS` | unset | Comma-separated Android signing certificate SHA-256 fingerprints used to generate `/.well-known/assetlinks.json`. |
| `APPLE_APP_SITE_ASSOCIATION_JSON` | unset | Optional raw JSON string for iOS Universal Links. Overrides generated output from `IOS_APP_IDS`. |
| `ANDROID_ASSET_LINKS_JSON` | unset | Optional raw JSON string for Android App Links. Overrides generated output from Android package/fingerprint variables. |

Do not commit secrets or real unpublished app identifiers unless they are intended to be public. If you prefer Cloudflare secrets for raw JSON values, use:

```bash
npx wrangler secret put APPLE_APP_SITE_ASSOCIATION_JSON
npx wrangler secret put ANDROID_ASSET_LINKS_JSON
```

## API examples

### Health check

```bash
curl http://localhost:8787/health
```

Response:

```json
{
  "ok": true,
  "service": "yourbar-share-api"
}
```


### Upload recipe image

Upload images separately from recipe JSON. The form field name must be `image`, and the file must be JPEG, PNG, or WebP. Uploads are deduplicated by a SHA-256 checksum of the image bytes: if the same image already exists, the API returns the existing `imageUrl` instead of storing another copy. The response `imageUrl` can then be sent in `recipe.imageUrl` when creating a recipe share.

```bash
curl -i -X POST http://localhost:8787/api/images \
  -F 'image=@./daiquiri.webp;type=image/webp'
```

Response:

```json
{
  "key": "9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a.webp",
  "imageUrl": "https://api.yourbar.app/images/9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a.webp",
  "imageChecksum": "9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a",
  "duplicate": false
}
```

Uploaded image URLs are public read URLs. New uploads return `201` with `duplicate: false`; repeated uploads of the same bytes return `200` with `duplicate: true` and the original URL. Store only the returned `imageUrl` in recipe payloads rather than embedding Base64 image data.

### Create recipe share

The repository includes `recipe-share.example.json` as a ready-to-send sample payload. Copy it before editing if you want to keep the original example unchanged:

```bash
cp recipe-share.example.json recipe-share.json
```

Then post it to the local Worker:

```bash
curl -i -X POST http://localhost:8787/api/recipes \
  -H 'Content-Type: application/json' \
  --data-binary @recipe-share.json
```

For the deployed API, use the production base URL:

```bash
curl -i -X POST https://api.yourbar.app/api/recipes \
  -H 'Content-Type: application/json' \
  --data-binary @recipe-share.json
```

In PowerShell, call `curl.exe` rather than the `curl` alias. If you create `recipe-share.json` manually in Windows PowerShell, save it as UTF-8 without a BOM; a BOM at the start of the file makes the Worker return `400 Request body must be valid JSON`.

Response:

```json
{
  "id": "AbC234xYz89Q",
  "publicUrl": "https://api.yourbar.app/r/AbC234xYz89Q",
  "apiUrl": "https://api.yourbar.app/api/recipes/AbC234xYz89Q",
  "expiresAt": "2026-06-13T00:00:00.000Z",
  "recipeChecksum": "8a0f...64-hex-chars",
  "duplicate": false
}
```

If the canonicalized `recipe` object already exists, the Worker returns the existing share with `200 OK` and `"duplicate": true` rather than writing another `recipe:{id}` record. Canonicalization sorts object keys and trims string values before hashing, while preserving array order.

Recipe ingredients may include their own share-row `id`, `baseIngredientId`, `styleIngredientId`, `description`, `imageUrl`, `tags`, `unitId`, `unitName`, and `substitutes`; each substitute is another ingredient object with the same fields as a regular ingredient, including optional `amount`, `unit`, `unitId`, and `unitName`; `baseIngredientId` and `styleIngredientId` may be either legacy string IDs or arrays of detailed ingredient objects containing fields such as `id`, `name`, `description`, `imageUrl`, and `tags`; recipes may include `glasswareId`/`glasswareName`, `methodId`/`methodName`, or a localized `method` object shaped as `{ "id": "method-id", "name": "Localized name" }`; and both recipe-level and ingredient-level `tags` may be either legacy strings or localized tag objects shaped as `{ "id": "tag-id", "name": "Localized name" }`. The landing page displays recipe and ingredient metadata using localized names when present, but it intentionally does not display substitute ingredients; `GET /api/recipes/{id}` returns IDs, detailed base/style ingredient arrays, localized names, ingredient images, descriptions, tags, substitutes, and any other stored payload fields exactly as stored. Legacy `unit`, `glassware`, `method`, and string `tags` values are still accepted and displayed as before.

### Fetch recipe share

```bash
curl https://api.yourbar.app/api/recipes/AbC234xYz89Q
```

Response:

```json
{
  "id": "AbC234xYz89Q",
  "payload": {
    "schemaVersion": 1,
    "kind": "yourbar.recipeShare",
    "recipe": {
      "name": "Daiquiri",
      "ingredients": [
        {
          "id": "ingredient-white-rum",
          "name": "White rum",
          "baseIngredientId": [
            {
              "id": "base-ingredient-rum",
              "name": "Rum",
              "description": "A sugarcane spirit.",
              "imageUrl": "https://api.yourbar.app/images/rum.webp",
              "tags": [{ "id": "ingredient-tag-spirit", "name": "Spirit" }]
            }
          ],
          "styleIngredientId": [
            {
              "id": "style-ingredient-white-rum",
              "name": "White rum",
              "description": "A clean light-bodied rum style.",
              "imageUrl": "https://api.yourbar.app/images/white-rum.webp",
              "tags": ["rum"]
            }
          ],
          "amount": 60,
          "unitId": "unit-ml",
          "unitName": "ml",
          "description": "A clean light-bodied rum.",
          "imageUrl": "https://api.yourbar.app/images/white-rum.webp",
          "tags": [{ "id": "ingredient-tag-spirit", "name": "Spirit" }],
          "substitutes": [
            {
              "id": "ingredient-cachaca",
              "name": "Cachaça",
              "amount": 60,
              "unitId": "unit-ml",
              "unitName": "ml"
            }
          ]
        }
      ],
      "glasswareId": "glass-coupe",
      "glasswareName": "Coupe",
      "methodId": "method-shaken",
      "methodName": "Shaken",
      "tags": [{ "id": "tag-classic", "name": "Classic" }]
    }
  },
  "createdAt": "2026-05-14T00:00:00.000Z",
  "expiresAt": "2026-06-13T00:00:00.000Z",
  "recipeChecksum": "8a0f...64-hex-chars"
}
```

### Validation error shape

```json
{
  "error": {
    "code": "validation_failed",
    "message": "Recipe share payload is invalid",
    "details": [
      { "path": "recipe.name", "message": "Must be a string with trimmed length from 1 to 120" }
    ]
  }
}
```

## Example `RecipeSharePayloadV1`

```json
{
  "schemaVersion": 1,
  "kind": "yourbar.recipeShare",
  "recipe": {
    "name": "Daiquiri",
    "description": "A crisp rum sour.",
    "instructions": ["Shake with ice.", "Strain into a chilled coupe."],
    "ingredients": [
      {
        "id": "ingredient-white-rum",
        "baseIngredientId": [
          {
            "id": "base-ingredient-rum",
            "name": "Rum",
            "description": "A sugarcane spirit.",
            "imageUrl": "https://api.yourbar.app/images/rum.webp",
            "tags": [{ "id": "ingredient-tag-spirit", "name": "Spirit" }]
          }
        ],
        "styleIngredientId": [
          {
            "id": "style-ingredient-white-rum",
            "name": "White rum",
            "description": "A clean light-bodied rum style.",
            "imageUrl": "https://api.yourbar.app/images/white-rum.webp",
            "tags": ["rum"]
          }
        ],
        "name": "White rum",
        "amount": 60,
        "unitId": "unit-ml",
        "unitName": "ml",
        "description": "A clean light-bodied rum.",
        "imageUrl": "https://api.yourbar.app/images/white-rum.webp",
        "tags": [{ "id": "ingredient-tag-spirit", "name": "Spirit" }]
      },
      {
        "id": "ingredient-lime-juice",
        "baseIngredientId": [
          {
            "id": "base-ingredient-lime",
            "name": "Lime",
            "description": "Fresh citrus used for acidity.",
            "imageUrl": "https://api.yourbar.app/images/lime.webp",
            "tags": [{ "id": "ingredient-tag-citrus", "name": "Citrus" }]
          }
        ],
        "styleIngredientId": [
          {
            "id": "style-ingredient-lime-juice",
            "name": "Fresh lime juice",
            "description": "Freshly squeezed lime juice.",
            "imageUrl": "https://api.yourbar.app/images/lime-juice.webp",
            "tags": [{ "id": "ingredient-tag-citrus", "name": "Citrus" }]
          }
        ],
        "name": "Fresh lime juice",
        "amount": 30,
        "unitId": "unit-ml",
        "unitName": "ml",
        "description": "Freshly squeezed lime juice.",
        "imageUrl": "https://api.yourbar.app/images/lime-juice.webp",
        "tags": [{ "id": "ingredient-tag-citrus", "name": "Citrus" }],
        "substitutes": [
          {
            "id": "ingredient-lemon-juice",
            "name": "Lemon juice",
            "amount": 25,
            "unitId": "unit-ml",
            "unitName": "ml",
            "description": "Freshly squeezed lemon juice.",
            "imageUrl": "https://api.yourbar.app/images/lemon-juice.webp",
            "tags": [{ "id": "ingredient-tag-citrus", "name": "Citrus" }]
          }
        ]
      },
      { "name": "Simple syrup", "amount": 22.5, "unitId": "unit-ml", "unitName": "ml" }
    ],
    "glasswareId": "glass-coupe",
    "glasswareName": "Coupe",
    "garnish": "Lime wheel",
    "methodId": "method-shaken",
    "methodName": "Shaken",
    "tags": [
      { "id": "tag-classic", "name": "Classic" },
      { "id": "tag-rum", "name": "Rum" },
      { "id": "tag-sour", "name": "Sour" }
    ],
    "servings": 1,
    "imageUrl": "https://example.com/daiquiri.jpg"
  },
  "source": {
    "app": "yourbar",
    "appVersion": "1.0.0",
    "platform": "ios"
  }
}
```

## Custom domain: `api.yourbar.app`

Use the `api.yourbar.app` subdomain for this Worker so the root domain (`yourbar.app`) remains available for a marketing site, web app, or other public website later.

1. Add `yourbar.app` to Cloudflare DNS and make sure the zone is active.
2. Deploy the Worker with `npm run deploy`.
3. In Cloudflare Workers custom domains, attach this Worker to `https://api.yourbar.app`. In the Cloudflare dashboard, open Workers & Pages → `yourbar-share-api` → Domains → Add Domain → select `yourbar.app` → enter `api` as the optional subdomain.
4. Set `PUBLIC_BASE_URL=https://api.yourbar.app` in the production environment.
5. Ensure the Expo app handles the custom deep link scheme `yourbar://import/recipe/{id}`.

If you later decide the public recipe links should live on the root domain, attach the Worker or a website route to `https://yourbar.app/r/*` and update `PUBLIC_BASE_URL` accordingly.

## Universal Links and App Links

### iOS Universal Links

The route `GET /.well-known/apple-app-site-association` returns the Apple association document directly from the Worker with `Content-Type: application/json`. Configure `IOS_APP_IDS` as a comma-separated list of app IDs in `TEAMID.bundle.id` format, for example:

```toml
IOS_APP_IDS = "ABCDE12345.app.yourbar.ios,ABCDE12345.app.yourbar.ios.dev"
```

The generated document matches recipe share URLs under `/r/*`:

```json
{
  "applinks": {
    "details": [
      {
        "appIDs": ["ABCDE12345.app.yourbar.ios"],
        "paths": ["/r/*"],
        "components": [{ "/": "/r/*", "comment": "Matches YourBar recipe share links" }]
      }
    ]
  }
}
```

If you need a fully custom Apple document, set `APPLE_APP_SITE_ASSOCIATION_JSON`; it overrides the generated output. Do not add a `.json` extension to the route. Add the Associated Domains capability in the iOS app with `applinks:api.yourbar.app`.

### Android App Links

The route `GET /.well-known/assetlinks.json` returns the Android association document directly from the Worker with `Content-Type: application/json`. Configure the package name and one or more signing certificate SHA-256 fingerprints, for example:

```toml
ANDROID_PACKAGE_NAME = "app.yourbar"
ANDROID_SHA256_CERT_FINGERPRINTS = "AA:BB:CC:..."
```

The generated document delegates URL handling for `https://api.yourbar.app/r/*` and shared login credentials to the configured Android app:

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
    "target": {
      "namespace": "android_app",
      "package_name": "app.yourbar",
      "sha256_cert_fingerprints": ["AA:BB:CC:..."]
    }
  }
]
```

If you need a fully custom Android document, set `ANDROID_ASSET_LINKS_JSON`; it overrides the generated output. Configure the app intent filter for `https://api.yourbar.app/r/*` and deploy with the same signing certificate fingerprint listed here.

## Security and abuse limitations of the MVP

- Public links are bearer access: anyone with the URL can fetch the payload until expiration.
- KV shares expire but are not user-owned and cannot be deleted by end users in this MVP.
- No rate limiting, bot protection, authentication, spam prevention, or moderation is included.
- Payload size and schema validation reduce abuse but do not fully prevent unwanted content.
- Avoid storing personal data or copyrighted images directly in recipe payloads; upload image files separately and store only `imageUrl`.
- CORS is allow-listed through `CORS_ALLOWED_ORIGINS`; add any future web client origins before they call `/api/*`.

## Future improvements

- Rate limiting per IP/device/app install.
- Cloudflare Turnstile on public or unauthenticated write flows.
- Authenticated and private shares.
- Moderation, reporting, and takedown workflows.
- D1 migration for queryable metadata and operational reporting.
- Image transformation and thumbnail generation for R2 uploads.
- Signed delete/update token returned at creation time.
- Privacy-preserving analytics for share creation and imports.

## Community recipes (D1, moderated, feature-flagged)

Community routes are additive and reuse the complete `RecipeSharePayloadV1.recipe` payload for list, detail, save, and import responses. Personal share routes (`POST /api/recipes`, `GET /api/recipes/:id`, `/r/:id`, and `POST /api/images`) remain KV/R2-backed and are independent of Community.

### Safety and feature flags

Production defaults in `wrangler.toml` disable all Community behavior:

- `COMMUNITY_FEATURE_ENABLED=false` is the master switch; Community API routes return `404 feature_disabled`.
- `COMMUNITY_SUBMISSIONS_ENABLED=false` gates new submissions.
- `COMMUNITY_ADMIN_ENABLED=false` gates moderation.
- `COMMUNITY_PUBLIC_FEED_ENABLED=false` gates public list/detail reads.

Staging is configured with the dedicated `yourbar-community-staging` D1 binding and enables Community flags. The migration must be applied before deploying that configuration. Community data is never stored in `RECIPE_SHARES` KV.

### Create and bind D1

The staging database already exists as `yourbar-community-staging` and is bound only under `env.staging`. Use Node 22+ for Wrangler commands. Create a production database only as part of an explicitly approved production rollout:

```bash
# Production only, after explicit approval:
npx wrangler d1 create yourbar-community
```

The real staging binding is committed under `[[env.staging.d1_databases]]`. Do not add a production binding until its real database exists and production rollout is explicitly approved.

A Worker deploy is **not required before a D1 migration**. Wrangler reads the D1 binding/database name from `wrangler.toml`, so the correct first-time order is: apply the staging migration, then deploy the staging Worker. `npm run deploy:staging` runs a configuration guard and refuses enabled Community without `YOURBAR_DB`.

Apply migrations to local or staging D1 only:

```bash
npx wrangler d1 migrations apply yourbar-community-staging --local
npm run migrate:staging
```

Never run the production migration command without explicit approval.

If Wrangler 4.91.0 previously failed `0001_community.sql` with `incomplete input`, pull the corrected migration first. The original trigger-based SQL exposed a Wrangler statement-splitting issue. D1 rolls back a failed migration and does not record it as applied, so verify and retry:

```bash
npx wrangler d1 migrations list yourbar-community-staging --env staging --remote
npm run migrate:staging
```

The corrected migration contains only table/index statements. Atomic save/rating aggregates are maintained by transactional D1 `batch()` calls in the Worker instead of SQL triggers.

Community API failures include an `X-Request-Id` response header and the same value under `error.details.requestId`, allowing a mobile log entry to be matched with Worker logs. Staging and local responses also include the underlying safe error message in `error.details.cause`. Production keeps unexpected causes server-side.

If Community update code is deployed before `0002_community_recipe_updates.sql` is applied, the API returns `503 community_schema_outdated` instead of an opaque `500`. Its details identify the required migration, failing operation, D1 cause, and remediation action. Apply migrations to the same environment/database binding used by the deployed Worker:

```bash
npm run migrate:staging
```

Then retry the request. The request ID is also emitted in the structured `Unhandled request error` Worker log entry.

### Lightweight Community user identity (no JWT in staging)

Staging intentionally uses `COMMUNITY_USER_AUTH_MODE=unverified` for faster iteration. This is an identity hint, not cryptographic authentication:

- Submission uses the required `googleLogin` body field as both the author identifier and the user key; no JWT or extra header is required.
- Save/rating and optional feed personalization use `X-YourBar-Google-Login: user@gmail.com` because those requests do not otherwise contain `googleLogin`.
- `userId` and `submitter_user_id` body fields remain ignored.
- Admin moderation is **not** opened by this mode and still requires Cloudflare Access.

This mode allows impersonation if somebody knows another user's email. That trade-off is explicit and acceptable only for the lightweight Community rollout. Production remains configured with `COMMUNITY_USER_AUTH_MODE=jwt` and all Community flags disabled. If stronger identity is needed later, configure `AUTH_JWT_SECRET`, optional issuer/audience settings, and switch the environment to `COMMUNITY_USER_AUTH_MODE=jwt`.

### Cloudflare Access for administrators

Protect `/api/admin/community/*` at Cloudflare Access and configure:

- `CF_ACCESS_TEAM_DOMAIN` (for example `team.cloudflareaccess.com`)
- `CF_ACCESS_AUD` (the Access application audience tag)
- `COMMUNITY_ADMIN_EMAILS` (optional comma-separated second allow-list)

The Worker verifies the `Cf-Access-Jwt-Assertion` RS256 signature against the team JWKS and checks its audience/expiration. Google login values are never accepted for admin authorization.

### Community API

- `POST /api/community/submissions`
- `GET /api/admin/community/submissions`
- `GET|PATCH|DELETE /api/admin/community/submissions/:id`
- `DELETE /api/admin/community/recipes/:id`
- `GET /api/community/recipes`
- `GET /api/community/recipes/:id`
- `POST|DELETE /api/community/recipes/:id/save`
- `PUT|DELETE /api/community/recipes/:id/rating`

To submit an edit to an already published recipe, call `POST /api/community/submissions` with the normal `googleLogin` and `payload` fields plus:

```json
{
  "targetRecipeId": "recipe_sub_...",
  "baseRecipeChecksum": "the recipeChecksum returned by the current public recipe"
}
```

`targetRecipeId` keeps the public recipe identity stable. The API verifies that the submitting Google login owns the recipe, rejects a stale `baseRecipeChecksum`, and permits only one pending update per recipe. Until an administrator approves the submission, public list/detail endpoints continue serving the existing payload. Approval updates the existing `community_recipes` row rather than inserting a replacement, so ratings, saves, public URLs, and `publishedAt` are preserved while `updatedAt` and `source.submissionId` advance to the approved revision.

The create-submission response and admin submission DTO include `submissionType` (`create` or `update`), `targetRecipeId`, and `baseRecipeChecksum`. Admin detail responses for updates additionally include `publishedRecipe`, containing the currently public recipe and checksum, so moderation clients can display a diff. If the public recipe changes while a submission is awaiting review, approval returns `409 conflict` and the author must submit a fresh update based on the latest checksum.

Exact duplicate submissions from the same authenticated author are deduplicated by the canonical recipe checksum:

- While the first copy is `pending`, another identical `POST /api/community/submissions` returns that existing submission with `200 OK`, `duplicate: true`, and `alreadyPublished: false`. No additional moderation queue item is created.
- After approval, submitting the identical recipe again returns the existing submission and stable `recipeId` with `200 OK`, `duplicate: true`, and `alreadyPublished: true`. No new submission or public recipe is created.
- After rejection, the author may submit the same payload again; this creates a new pending submission so a corrected moderation decision remains possible.
- Different authors are not merged solely by checksum. Ownership and attribution remain separate even if their payloads happen to be identical.
- Only one pending update can exist for a published recipe at a time. Repeating the exact same update returns the existing submission with `200 OK`, `duplicate: true`, and `alreadyPublished: false`, allowing a client that lost its local pending state to recover the pending submission ID.
- Sending different changes while another update is pending returns `409 pending_update_conflict`. `error.details` includes `targetRecipeId`, `pendingSubmissionId`, `pendingRecipeChecksum`, `submittedRecipeChecksum`, and `pendingCreatedAt`. The client should store the pending submission ID, mark the local publication as awaiting moderation, and avoid treating the unchanged public recipe as proof that no update is pending.

The feed implements cursor pagination (default 20, maximum 50), `q`, `tagIds`, `methodIds`, `savedByMe`, and `newest`, `topRated`, `mostSaved`, `alphabetical`, or deterministic seeded `random` sorting. A cursor is tied to its original query and cannot be reused with different filters. Save/rating mutations and aggregate recounts run in a single D1 `batch()` transaction, making duplicate saves and rating replacement atomic without migration-time triggers.

#### Author ratings

`PUT /api/community/recipes/:id/rating` returns HTTP 403 with `author_rating_forbidden` for an author's new or replacement vote. Only the session identity and stored publication determine ownership. The rating body supplies the score. An author may still use DELETE to remove their own historical vote. Repeated deletion is safe. The existing rating response fields and one-vote-per-user key are unchanged. If a publication changes during a PUT, refresh after HTTP 409 before deciding whether to resubmit.

The Worker matches case-sensitive user IDs, using the linked submission's submitter when a legacy author ID is missing. It also checks the normalized Google login and authenticated email. Migration 0004 and vote recounts exclude the stored owner and matching `google:` keys. They retain the votes for audit and rebuild cached counts and sums. Feed, detail, ranking and administrator averages all use those caches. The current user's own author vote is hidden. Publishing an update retains the recipe ID and saves and recounts ratings if owner information changes.

JWT mode uses the configured verified user claim and optional email. Historical votes contain only user IDs. A previously unrelated opaque subject cannot be linked retrospectively by email alone. SQLite's built-in case folding covers ASCII. Staging's unverified login header is caller-controlled. Anyone who changes it can impersonate another identity, evade self-vote prevention or manipulate that identity's vote. Do not enable this mode for production.

#### Staging rollout and recovery for migration 0004

For a later authorized rollout, run `npm ci`, `npm run check` and `npm run validate:staging`. Verify the account and staging database binding, record the current Worker version and staging variables, and take a D1 export or record a recovery bookmark. Pause rating writes and publication decisions during the transition.

1. Run `npx wrangler d1 migrations list yourbar-community-staging --env staging --remote`. Confirm only the reviewed 0004 migration is pending on the Phase 3 database. The apply command runs **all** pending migrations.
2. Run `npm run migrate:staging`. Verify counts and sums with a sample of known historical votes. Recalculating is idempotent and does not remove rows.
3. Run `npm run deploy:staging` if checked-in variables match the recorded settings. Otherwise use `npx wrangler deploy --env staging` with the same explicit variable overrides as the previous staging release, including any AI flags and image origin.
4. Before reopening writes, check feed, detail, top-rated order and admin ratings. Use dedicated test recipes and independent reader identities for any authorized write checks.

For rollback, pause writes again and restore the recorded staging Worker version and variables. The schema is unchanged. Prefer a forward fix keeping 0004 totals because the old Worker accepts self-votes and includes them in later recounts. If reverting to the previous counting policy, rebuild both caches from all retained votes in a reviewed follow-up migration. Do not remove D1 migration history. Use database recovery only for data damage after accounting for intervening writes.

Follow-up filters not yet implemented: `minAverageRating` / `ratingBuckets`.

### Community moderation UI

The Worker serves a responsive moderation workspace at `/admin` on the same origin as the API. It supports pending, approved, and rejected queues, full recipe review, moderator notes, approval, rejection with an optional reason, pagination, and responsive mobile layouts. Update submissions are marked separately and show the changed fields side by side against the currently published recipe. The page uses the protected `/api/admin/community/*` endpoints and does not contain administrator credentials or secrets.

#### Reviewing a queue

Open **Review queue** after signing in. Counts cover the entire pending queue, independent of search and pagination. Click a count to filter, or choose historical findings, new recipes or updates in the menu. Search matches part of the cocktail name or author login across the selected queue. SQLite case folding is limited to ASCII. Sort by date or put current and historical concerns first. Opening and closing details preserves the page.

| Filter | Meaning |
| --- | --- |
| Pending | Every submission awaiting a human decision |
| AI clear | Completed screening without a current or historical concern or outstanding video |
| Flagged | Current or earlier findings on this revision, even during errors or retries |
| Historical findings | Evidence retained from a previous attempt |
| Incomplete | Partial screening or an otherwise clear recipe awaiting video review |
| Not screened | No current screening result or screening disabled |
| Processing | Screening in progress, including expired attempts awaiting intervention |
| Errors | Failed attempt or unavailable moderation storage |
| Video review | Any submitted video, including unsupported and unresolved URLs |

Counts overlap. Review hidden photos explicitly. Only canonical local image paths and explicitly enabled production photos can load. Inspect video links manually. Approval publishes the entire recipe including its video. Category scores are provider signals and cannot establish safety.

**Run screening** or **Retry screening** schedules a single attempt when allowed. Keep the detail open during the roughly 30-second status check. After timeout or a waiting period, reopen the submission to check eligibility. Follow configuration or manual review guidance before continuing. Viewing, searching and refreshing do not start screening.

**Approve** on a card and **Approve selected** require confirmation. Both are limited to new pending recipes with clear text and all required photos screened, no errors, current or historical findings, video or unresolved checks. Select up to eight eligible recipes on the current page. Changing pages clears selection. Review individual failures before selecting again. Use full review for updates, exceptions, notes or rejection. Review changes against the live recipe and explicitly confirm any safety override. All decisions remain manual.

#### Reviewing a recipe update

Open **Review recipe** to see only changed fields. Each row names the change and compares **Published** with **Submitted**. **Show full recipe** loads the complete proposal on demand. The change count includes individual field edits. Ingredient matching reserves unchanged occurrences first, prefers stable IDs and then matches names when IDs do not conflict. Order changes compare the relative sequence of matched ingredients. The numbers in the order row refer to original positions. A single expanded base or style reference with the exact same catalogue ID as its compact form is treated as equivalent. Uncertain matches may appear as separate additions and removals.

The published photo has no independent screening verdict in this response. Choose **Reveal published photo** to load it. Submitted photos follow their own screening status and require a separate reveal when flagged or unchecked. Only trusted image paths can load. Click or tap a visible photo to enlarge it. Use the arrow keys or Previous and Next to compare already revealed photos. Escape returns focus to the preview.

The action footer stays visible while the recipe scrolls. **Reject update** keeps the published recipe. **Approve update** replaces it after a successful version check. **Destructive actions** contains the separate command for removing a publication. The safety shortcut in the header jumps to the findings. Expand **Technical details** for identifiers, screening history and category scores.

Run `python test/comparison-browser.py` after `npm run check` with Python Playwright and Chromium available. An optional existing directory argument saves seven screenshots for each viewport using the repository cocktail icon and intercepted requests. Run `python test/dashboard-browser.py` for the queue, retry and conflict checks.

For read-only staging acceptance after rollout, open a pending photo update through Access. Verify that the initial view contains only the changed photograph, that the published photo waits for reveal and that neither side displays its URL. Reveal the published side, compare both at full size, and press Escape. Expand the full recipe and technical details, scroll to the bottom and check that both update actions remain reachable. Repeat at phone width. Close without deciding, retrying or deleting. Verify the same filter, page and pending record remain. Use disposable local fixtures for decision and deletion tests.

#### Administrator API and testing

- For manual approval, fetch `GET /api/admin/community/submissions/:id` and send the returned top-level `reviewVersion` with `action: "approve"` in the PATCH request. If `aiModeration.flagged` is true, explicitly confirm the override and send that version again as `acknowledgedReviewVersion`. Active screening blocks approval. A changed review, missing acknowledgement or lost decision race returns HTTP 409. Reload the detail and decide again. Never automatically resubmit a decision.
- Add `dashboard=1` to `GET /api/admin/community/submissions` for `counts` and paginated results. Pass `q` (up to 200 characters), `sort=newest|oldest|safety`, and `filter=all|clear|flagged|historical|incomplete|pending|processing|error|video|create|update`. Here `pending` as a filter means not screened. Reuse cursors only with the same parameters.
- Send `POST /api/admin/community/submissions/bulk-approve` with `{"items":[{"id":"…","recipeChecksum":"…","approvalVersion":"…"}]}`. Use the current `aiModeration.approvalVersion` from the admin response. Each item is checked against fresh state and published in its own D1 batch. Inspect each entry in `results` for `id`, `approved` and optional `reason`.
- Run `npm ci` and `npm run check` with Node 24. For an optional offline browser check, install Python Playwright and Chromium, then run `python test/dashboard-browser.py` after the build. Pass an existing screenshot directory as the first argument to capture both layouts. Browser traffic is intercepted and the provider tests use mocks.
- For a later authorized staging deployment, verify the existing Phase 1 bindings and Access policy, run `npm run validate:staging`, and preserve the staging flags using the staging deployment command below. Phase 2 adds no migration or secret. Verify counts and read-only detail views through Access before testing publication with staging fixtures.

#### Managing reviewed submissions

Administrators can delete an approved publication from its review detail. Deletion is implemented as a soft delete: the recipe status becomes `hidden`, so it immediately disappears from public list/detail/save/rating endpoints and from the admin **Approved recipes** list, while its payload, ratings, saves, and moderation history remain available for operational recovery. Any pending update targeting the deleted publication is rejected in the same D1 batch so a later approval cannot accidentally republish it. Repeating the delete request is idempotent and returns `alreadyDeleted: true`. The Approved recipes list represents current published recipes rather than the full approval-event history, so after an update is approved it shows only the latest active revision.

Rejected submissions can be permanently deleted from their review detail. `DELETE /api/admin/community/submissions/:id` is allowed only when the submission status is `rejected`; pending or approved submissions return `409 conflict`. Permanent deletion removes both the rejected submission and its associated `admin_moderation_events` records, then removes the card from the Rejected recipes list. This operation cannot be undone.

The moderation API requires a valid Cloudflare Access JWT. If the page shows `Cloudflare Access authentication is required`, the request reached the Worker without a `Cf-Access-Jwt-Assertion` header; this normally means the API path is not covered by an Access application yet.

In Cloudflare One, create one **Self-hosted** Access application with the same allow policy and these public hostnames/paths:

- `staging-api.yourbar.app/admin` (the parent route must be listed explicitly)
- `staging-api.yourbar.app/admin/*`
- `staging-api.yourbar.app/api/admin/community/*`

Then configure the **staging Worker environment** with `CF_ACCESS_TEAM_DOMAIN` (for example `your-team.cloudflareaccess.com`) and that Access application's exact `CF_ACCESS_AUD` audience tag. Store both as Worker secrets so Wrangler preserves them across deployments:

```bash
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN --env staging
npx wrangler secret put CF_ACCESS_AUD --env staging
```

Variables configured only for the production Worker are not inherited by `yourbar-share-api-staging`. Plain-text variables added only in the Cloudflare dashboard can also be removed by a later `wrangler deploy`, because the Wrangler configuration is the default source of truth. The staging config therefore declares both Access values as required secrets: future deployments fail before publishing if either is absent. After setting them and deploying, sign out of Access or clear the `CF_Authorization` cookie, then reopen `https://staging-api.yourbar.app/admin` and sign in again.

Verify the remote staging bindings before troubleshooting the JWT itself:

```bash
npm run inspect:staging-secrets
# Equivalent command:
npx wrangler secret list --env staging --format pretty
```

The output must contain both exact, case-sensitive names:

- `CF_ACCESS_TEAM_DOMAIN`
- `CF_ACCESS_AUD`

Wrangler intentionally never prints secret values; `Secret Name: ...` is the complete and expected output. Your screenshot therefore confirms that both names exist in the staging Worker. If the API still returns `access_not_configured`, deploy the version with the more specific diagnostic and check which binding it reports as missing. Also confirm that `staging-api.yourbar.app` is attached to `yourbar-share-api-staging`, not `yourbar-share-api`, under **Workers & Pages → yourbar-share-api-staging → Settings → Domains & Routes**. In the dashboard, the bindings themselves are under **Workers & Pages → yourbar-share-api-staging → Settings → Variables and Secrets**. If both bindings reach the Worker but a later error reports an audience or issuer mismatch, overwrite the corresponding secret with the exact value from the Access application.

Cloudflare adds `Cf-Access-Jwt-Assertion` to authenticated origin requests, and the Worker validates its signature, issuer, audience, and expiration. The UI now reports the failed validation category:

- `access_token_audience_mismatch`: copy **Application Audience (AUD) Tag** from the same Access application that covers the admin API into staging `CF_ACCESS_AUD`.
- `access_token_issuer_mismatch` or `access_signing_key_mismatch`: set staging `CF_ACCESS_TEAM_DOMAIN` to the team domain shown in Zero Trust settings, without a path (for example `your-team.cloudflareaccess.com`).
- `access_signing_keys_unavailable`: copy the exact **Team domain** from **Zero Trust → Settings → Team name and domain**, then test its public key endpoint before updating the secret. It must be a `*.cloudflareaccess.com` domain, not the protected application hostname:

  ```powershell
  Invoke-RestMethod https://YOUR-TEAM.cloudflareaccess.com/cdn-cgi/access/certs | ConvertTo-Json -Depth 4
  ```

  A correct endpoint returns JSON with a non-empty `keys` array. HTTP 404, DNS failure, an HTML page, or an empty key list means the team domain is incorrect. Once the endpoint works, run `npx wrangler secret put CF_ACCESS_TEAM_DOMAIN --env staging` with only the hostname (no `https://`, path, quotes, or trailing slash), then refresh the admin page.
- `access_token_expired`: sign out, remove the site's `CF_Authorization` cookie, and sign in again.
- `access_not_configured`: one or both staging Worker variables are absent.

`CF_ACCESS_AUD` may contain a comma-separated list during an application migration, but normally it should contain exactly one audience tag. Do not set `AUTH_TEST_MODE` on a deployed Worker.

For a local-only preview without Cloudflare Access:

```bash
printf 'AUTH_TEST_MODE="true"\n' > .dev.vars.staging
npx wrangler d1 migrations apply yourbar-community-staging --env staging --local
npx wrangler dev --env staging
```

Open the local `/admin` URL printed by Wrangler. In this mode the page sends the existing test-admin headers automatically. The local D1 database starts empty, so submit a local Community recipe first if you want a populated moderation queue. `.dev.vars*` is git-ignored and must never be deployed.

Start with staging and do not expose a production admin route until the production Community rollout is explicitly approved.

### Local verification checklist

```bash
npm run check
```

- Confirm Community routes return `feature_disabled` with the master flag off.
- Use local D1 only; never point tests at production KV, R2, or D1.
- Re-run personal share/image tests to verify backward compatibility.

### Staging rollout checklist

1. Use Worker `yourbar-share-api-staging`, `https://staging-api.yourbar.app`, staging KV, `yourbar-recipe-images-staging`, and the committed staging D1 binding.
2. Run `npm run migrate:staging` before the first Community deploy; the current database screenshot shows `num_tables = 0`, so this step is still required.
3. Configure Cloudflare Access settings before testing admin moderation. Mobile JWT secrets are not required in staging unverified mode.
4. Run `npm run deploy:staging` (never `npm run deploy`); its pre-deploy guard verifies that enabled Community has a D1 binding.
5. Smoke-test `GET /health`, personal share create/read, image upload/read, authenticated Community submission, missing-`googleLogin` validation, admin approve/reject, feed list/detail, save/unsave, and rating create/update/delete.

### Production rollout checklist (manual approval required)

1. Do **not** run production migrations or create/change production bindings as part of a normal staging deployment.
2. Deploy only while every Community feature flag remains `false`.
3. Smoke-test `GET /health`, `POST /api/recipes`, `GET /api/recipes/:id`, `/r/:id`, and `POST /api/images`.
4. Create/bind production D1 and apply its migration only after explicit approval.
5. Configure production auth/Access secrets, then enable flags incrementally after manual approval.

## Advisory Community screening (Phase 1)

Only a human administrator can publish, reject or delete. Both new recipes and
updates enter the existing pending queue. The current published recipe stays
live during update review. Link sharing, global image uploads and the review UI
are unchanged.

After D1 inserts a submission, the Worker claims a row in
`community_ai_moderation` before handing the task to `waitUntil`. Calls without
an execution context await the task. A duplicate submission returns the existing
mobile response without scheduling work. One row per submission records the
server recipe checksum, policy version, provider, model, attempt, timestamps,
dry-run setting and per-item results. A random lease fences late completions.
Deleting the submission cascades to this table. No AI writes touch decisions
or audit events. Bump the policy version when changing screening rules.
Results are snapshots. They are never shared between submissions.

### Staging setup (PowerShell, for a future authorized rollout)

Use Node 22.13+ or Node 24, the existing staging D1, KV and R2 bindings, and
a Wrangler login for the correct Cloudflare account. Confirm the staging
Access policy and existing CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD secrets.
Inspect all pending migrations before applying them. Migration 0003 adds a
table and index and leaves existing rows alone. There is no bulk backfill.

Create a dedicated project key in the [OpenAI dashboard](https://platform.openai.com/api-keys)
with write access limited to Moderations where supported. Verify free endpoint
availability and project limits before use. Paste the key only into the
interactive secret prompt. Secret updates may deploy a Worker version.

```powershell
npm ci
npm run check
npx wrangler whoami
npm run inspect:staging-secrets
npx wrangler d1 migrations list yourbar-community-staging --env staging --remote
npm run migrate:staging
npx wrangler secret put OPENAI_API_KEY --env staging
npm run deploy:staging
```

The first deployment leaves screening off. To enable it for a staging test
without changing the checked-in defaults, run the following from PowerShell.

```powershell
npm run validate:staging
npx wrangler deploy --env staging --var "COMMUNITY_AI_MODERATION_ENABLED:true" --var "COMMUNITY_AI_MODERATION_DRY_RUN:true"
```

Both environments default to `COMMUNITY_AI_MODERATION_ENABLED="false"`
and `COMMUNITY_AI_MODERATION_DRY_RUN="true"`. Disabled Workers skip provider calls and need no key. Manual review still checks
for stored findings and active attempts when the AI table exists. Dry run stores and exposes
results to admins. Setting dry run to false only changes the recorded mode.

Development clients testing staging moderation should upload photos to
`https://staging-api.yourbar.app/api/images` and submit recipes to the same
staging origin. By default staging reads its own R2 bucket. For mobile photos hosted on the
production API, **only after authorizing public production reads**, append
`--var "COMMUNITY_AI_IMAGE_ORIGIN:https://api.yourbar.app"` to the staging
enable command. This allows only public HTTPS GETs for canonical
`/images/<64 lowercase hex digits>.<jpg|png|webp>` paths. No cookies,
credentials, redirects, alternate ports or query strings are accepted.
The existing public GET handler refreshes retention and may clean up expired
objects. Leave this option unset for isolated staging tests. Never bind the
production bucket to staging.

**Production** has no active Community D1 binding in this configuration.
Do not use the unqualified deploy commands for staging. A future production
rollout requires separate approval, its own verified D1 binding, migrations,
storage, Access configuration and secret. No production commands are needed here.

### Verification and recovery

In a signed-in Cloudflare Access admin browser on the staging API origin,
inspect the list and detail JSON. Run these commands in the browser console,
substituting a pending submission ID from the list.

```js
const queue = "/api/admin/community/submissions";
await (await fetch(queue + "?status=pending")).json();
const detail = queue + "/" + encodeURIComponent("SUBMISSION_ID");
(await (await fetch(detail)).json()).aiModeration;
```

### Reading administrator results

The list and detail expose independent text, image and video states. Detail
also includes current checks, category scores, the attempt number and a video
ID when available. Image indexes follow unique URL order, cocktail first,
then ingredients and nested details. Check `textScreened` and
`allImagesScreened` for coverage. A partial result can still raise a warning.

`attemptStatus` tracks the current provider job. `currentFlagged` and
`categories` describe only that attempt. An unknown verdict is null.
`status` and `flagged` also account for unresolved previous warnings.
A clean retry cannot remove a warning. For example, these selected fields
show a failed retry after a positive text result.

```json
{
  "status": "error", "attemptStatus": "error", "flagged": true,
  "currentFlagged": null, "errorCode": "timeout", "retryAction": "retry",
  "historicalFindings": [
    { "item": "text", "category": "violence", "attempt": 1, "score": 0.98 }
  ]
}
```

Migration 0003 includes `findings_json` on the single job row. A guarded
completion merges the first positive observation per item and category.
The maximum is four items times 15 buckets (13 known categories, other and
unspecified). No retry log grows with attempts. A claim clears only current
checks for the same checksum. A changed checksum starts fresh, and deleting
a submission cascades to its findings. If you applied an earlier draft of
0003 locally, use a fresh disposable local database for these tests.
Pending with screening_required means there is no applicable job result.
Disabled hides stored results without deleting them.

The validator checks the [OpenAI moderation schema](https://github.com/openai/openai-node/blob/master/src/resources/moderations.ts)
including the category flags, scores and applied input types. Only six
categories apply to images. A malformed response cannot clear an item.
Positive signals from a partial response still appear for human review.

### Video review

A missing video is `not_applicable`. Every submitted video is
`pending_review`, including unsupported links and unresolved short links.
For example, a submission with a YouTube URL and screened photos can show
these fields.

```json
{
  "status": "incomplete", "attemptStatus": "clear", "textStatus": "clear",
  "imageStatus": "clear", "videoStatus": "pending_review",
  "videoPlatform": "youtube", "requiresManualReview": true,
  "reviewReasons": ["video_requires_manual_review"], "canRetry": false
}
```

`src/video.ts` identifies HTTPS links locally and strips tracking parameters
from its internal descriptor. The original URL and checksum are preserved.
No video URL is sent for screening or fetched. Future YouTube Data API,
TikTok oEmbed or Instagram official adapters can use the platform and ID
to obtain metadata for separate checks. Short links need future resolution.
No independent video decision is stored yet. Human approval still publishes
the entire recipe including its link, so inspect links before approval.

### Retry guidance

`retryAction` recommends retry, wait, configure, manual_review or none.
`canRetry` indicates a recommended immediate retry. Video-only review never
reopens a completed provider job. Every publication still needs a human.

For a pending human review, fix the cause first. Check the secret for
missing_key or provider_auth, apply the migration for storage_unavailable,
and check image availability, expiry, format, origin and limits for image
errors. After rate limiting or provider HTTP errors, wait until retryAfter
(at least 30 seconds, respecting a longer Retry-After). Retry manually with
the same authenticated admin session.

```js
await fetch(detail + "/ai-moderation/retry", { method: "POST" });
```

HTTP 202 claims one attempt. Refresh detail to see results. HTTP 409 means
disabled, already reviewed, completed, busy or cooling down. A processing
lease becomes stale after 90 seconds, including when a Worker stops or
D1 fails during completion. Retry can also start an unscreened submission.
Each retry repeats the full screen. There are no automatic retries, queues
or paid fallbacks. Manual review remains available throughout.

For rollback, run `npm run deploy:staging` with the checked-in disabled
defaults and no overrides. Verify disabled on a new submission. In-flight
work may finish. Leave migration 0003 in place. The previous Worker can
also run with this additive schema. Revoke an unused or compromised key.

### Acceptance checks and limitations

- Submit multilingual text and a staging photo plus a custom ingredient
  photo. Verify counts, category detail and pending human status. Repeat the
  submission and verify the attempt count stays unchanged.
- Submit an update, verify the original remains visible, reject the update
  and verify the original is unchanged. Approve another submission manually.
- Try a missing photo and a disallowed URL. Expect incomplete. Use mocked
  tests for flags, throttling and outages. Check unsigned detail and retry
  requests are denied and mobile/feed responses contain no screening fields.
- Run `npm run check` locally. Screening tests use in-memory SQLite with
  existing Community data and mocked fetch. They require Node with node:sqlite.

Only the free OpenAI **omni-moderation-latest** endpoint receives the
deduplicated recipe text and eligible image bytes as data URLs. Authentication
metadata, IDs, source metadata and image URLs are excluded. Free text and
photos may themselves contain personal information or EXIF metadata. Review
user notice, consent, retention and [provider data controls](https://platform.openai.com/docs/guides/your-data)
before enabling. D1 stores verdicts and sanitized codes, without image copies
or provider response bodies. The existing staging unverified login can be
spoofed and makes submission abuse possible. Keep Access protection on admin
routes and monitor quotas before expanding access.

One text request plus up to three image requests, and optionally up to three
public image GETs, run sequentially. Identical image hashes share a verdict.
There is a 5 MiB aggregate image budget capped by MAX_IMAGE_BYTES, a five-second
limit per operation and a 22-second screening deadline. Large photos can still
exhaust Free Worker CPU before completion. Check Worker metrics and D1, KV,
R2 and provider quotas during staging tests. Disable screening on sustained
limits. No additional service is provisioned.

No client catalogue claim is trusted. Unknown hosts, legacy UUID image keys,
excess photos and unsupported formats require manual inspection. Checks use
file signatures, MIME and SHA-256, with final decoding by the provider.
Video links are excluded. Screening cannot establish culinary safety,
quality, cocktail relevance or what a photograph represents. Model behavior
and language coverage may change. Review all submissions manually.
