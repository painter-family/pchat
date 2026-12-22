# WorldTalk

Personal chat service built with Next.js, TypeScript, and Tailwind CSS.
The app supports Google sign-in, private two-person conversations, shareable
invitations, and persistent messages with image/video attachments. Auth.js uses
an encrypted JWT session cookie. The local app uses Cloudflare D1 for chat history
and a private R2 bucket for images/videos. An optional offline mode uses SQLite
and disk storage. Auth.js v5 is currently a prerelease; resolved dependency versions are recorded
in `package-lock.json`.

## Message IP addresses

New production messages store the public IP observed by Cloudflare when the
message was accepted. All conversation members can see it, including anyone
joining via a shared link. The address appears to the right of the timestamp. A request normally has
one public address. If Cloudflare supplies an IPv4 alias in overwrite mode,
the alias precedes the actual IPv6 address. Older messages without a recorded
IP are unchanged.

## Sending and diagnostics

Send does not wait for draft synchronization. Unconfirmed messages and attachments
stay in a per-tab memory outbox across chat switches, not across reloads or tab
closure. Retrying uses the original message key. A conflicting synced draft is
offered separately rather than replacing local edits.

D1 table `client_diagnostics` records client and server timestamps (Unix ms),
stage, HTTP status (0 if unavailable), and chat ID for conversation events.
It does not store message text, files, IP addresses or user IDs. Reports are
best effort; records older than 30 days are removed on the next insert.
The underlying Worker, database names and share links are unchanged.

## Link chats

Sign in and choose **New chat**. Enter a unique key such as `pandm` or
leave it blank for a random GUID. Share the resulting `/chat/pandm` URL using
**Copy link**. Anyone who knows or guesses the URL can join without signing in,
including access to earlier messages and attachments. Existing private chats
remain invitation-only.

The creator starts with the key as their user ID. Others get a suffix such as
`-2`. **Save ID** changes the display ID for that conversation, not its URL.
Keys and display IDs accept 1–64 ASCII letters, digits, underscores or hyphens;
uniqueness is case-insensitive. Guest identity is stored in an HTTP-only cookie;
using a different browser or clearing cookies creates a new identity. **Quit**
immediately replaces the current page with Google News in the same tab.

## Local development

Use Node.js 22.13 or later (Node.js 24 LTS recommended) and npm. Offline storage
uses the built-in `node:sqlite` module; older Node versions cannot run it.
From `D:\ppain\repos\painterfamily\pchat` in a Windows terminal:

```sh
npm ci
npm run cf:login
npm run dev
```

Open [Local app](http://localhost:3000). In WSL, use a Linux Node installation or run
these npm commands with the Windows Node tooling available on your PATH.

Keep Google OAuth credentials and `AUTH_URL=http://localhost:3000` in the ignored
`.env.local`. Set `PCHAT_STORAGE=cloudflare` (the default). Wrangler's login stays
outside the repository; the app uses its binding proxy to access **pchat-dev**
and **pchat-dev-media** from `wrangler.d1.json`. No D1 password or R2 S3 key is
needed. Production resources are not selected by this local server. The first
authenticated request may take a few seconds to establish the remote connection.
If the Cloudflare login expires, stop the server, run `npm run cf:login`, and
restart `npm run dev`. Internet access is required for cloud storage.

For offline development, set `PCHAT_STORAGE=local` in `.env.local` and restart.
That mode uses the original SQLite database and disk uploads. The two modes have
separate histories; changing modes does not migrate existing chats or media.

Stop the dev server with Ctrl+C before running `npm ci` again. It replaces
`node_modules`, and Windows cannot remove native modules such as Lightning CSS
while a running Node process has them loaded. If Ctrl+C leaves a worker running,
stop that project's remaining Node processes before retrying the install.

## Checks

```sh
npm test
npm run lint
npm run typecheck
npm run build
```

Use `npm run test:watch` to rerun component tests as files change.
Use `npm start` after a successful build to run the production server.
Stop the development server before building in the same checkout.

## Project structure

- `src/app/page.tsx`: landing page.
- `src/app/layout.tsx`: root layout and page metadata.
- `src/app/globals.css`: global styles and Tailwind theme.
- `src/auth.ts`: Google provider and session configuration.
- `src/app/api/auth/[...nextauth]/route.ts`: OAuth callback and session endpoints.
- `src/components/account-panel.tsx`: reads the account from the server session.
- `src/components/account-card.tsx`: sign-in, account details, and sign-out.
- `src/app/auth/actions.ts`: server actions for sign-in and sign-out.
- `src/app/auth/error/page.tsx`: sign-in failure page.
- `.env.example`: credential template.
- `src/**/*.test.tsx` and `src/**/*.test.ts`: component and configuration tests.
- `vitest.config.mts`: component test configuration.

## Google sign-in and access token setup

### What you need

Create a Google **OAuth client ID** and **client secret**, then put them in
`.env.local`. An access token is temporary and is issued by Google when a user
signs in; it is not the client secret and is not a configuration value you create
once. The ID token identifies the user; an access token authorizes Google API
calls. Auth.js performs the authorization-code exchange and establishes the
pchat session. See [Google's OpenID Connect guide](https://developers.google.com/identity/openid-connect/openid-connect).

This app requests basic identity scopes (`openid email profile`). It does not
request Gmail, Drive, or offline access, persist Google access/refresh tokens,
or expose them through the browser session. Calling Google APIs later requires
additional scopes and server-side token storage/renewal. See
[Google's OAuth web server guide](https://developers.google.com/identity/protocols/oauth2/web-server).

### 1. Configure a Google Cloud project

1. Sign in to [Google Cloud Console](https://console.cloud.google.com/) with the
   Google account that will own the application. Create or select a project
   for pchat.
2. Open **Google Auth platform**. Complete **Get started** if shown. In
   **Branding**, set the app name to `pchat`, select a support email, and provide
   the requested developer contact email.
3. In **Audience**, choose **External** to allow personal Google accounts.
   **Internal** is for accounts within a Google Workspace organization.
   For development, keep the app in Testing and add your Google email under
   **Test users**. Add other developers' accounts as needed. Basic-identity-only
   apps have exceptions to Google's testing restrictions; adding your test
   accounts explicitly keeps the configuration ready if more scopes are added.
4. In **Data Access**, use only `openid`,
   `https://www.googleapis.com/auth/userinfo.email`, and
   `https://www.googleapis.com/auth/userinfo.profile` for this login flow.

Google documents these settings in
[OAuth consent configuration](https://developers.google.com/workspace/guides/configure-oauth-consent)
and [audience settings](https://support.google.com/cloud/answer/15549945?hl=en).

### 2. Create the OAuth client

1. Open **Google Auth platform → Clients → Create client**.
2. Choose **Web application**, and name it `pchat local`.
3. Under **Authorized JavaScript origins**, add `http://localhost:3000`.
   The server redirect flow primarily uses the redirect URI below.
4. Under **Authorized redirect URIs**, add exactly:

   ```text
   http://localhost:3000/api/auth/callback/google
   ```

5. Create the client and save its **Client ID** and **Client secret** privately.
   If offered a credentials download, store it outside the repository.

Use the URL above without a trailing slash. If the port or hostname changes,
register the matching URI and update `AUTH_URL`. `localhost` and `127.0.0.1` are
different OAuth hosts. See [Google's client creation guide](https://developers.google.com/workspace/guides/create-credentials)
and [Auth.js Google configuration](https://authjs.dev/getting-started/providers/google).

### 3. Configure pchat locally

The initial setup created an ignored `.env.local` with a random `AUTH_SECRET`
and blank Google credentials. Preserve that secret and fill in the Google values.
On a fresh checkout, copy `.env.example` to `.env.local` first:

```sh
# Git Bash / WSL
cp .env.example .env.local
```

Or in PowerShell:

```powershell
Copy-Item .env.example .env.local
```

If you copied the template, generate a session secret locally:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Paste that output into `AUTH_SECRET`. The completed file should contain:

```dotenv
AUTH_SECRET=<your-generated-random-secret>
AUTH_GOOGLE_ID=<your-client-id>.apps.googleusercontent.com
AUTH_GOOGLE_SECRET=<your-client-secret>
AUTH_URL=http://localhost:3000
```

Replace every placeholder. `AUTH_SECRET` belongs to pchat and is separate from
Google's client secret. Keep these variables server-side; do not prefix them
with `NEXT_PUBLIC_`. `.env.local` is ignored by Git. Never paste credentials
or access tokens into chat, source code, or screenshots. The checked-in
`.env.example` intentionally has empty credentials.

Restart `npm run dev` after editing environment variables. Before all three
credentials are set, the app disables Google sign-in and auth endpoints return
HTTP 503. These environment names follow the
[Auth.js setup guide](https://authjs.dev/getting-started/installation?framework=Next.js).

### 4. Verify login

1. Open [Local app](http://localhost:3000) in a normal browser.
2. Click **Sign in with Google**, choose your account, and complete Google's
   consent flow if prompted.
3. On returning to pchat, check that your name/email and **Sign out** appear.
4. Refresh to confirm the session persists, then sign out and confirm the
   sign-in button returns. Signing out of pchat does not sign you out of Google.

The Google Cloud project/client cannot be created from this repository: those
steps require the project owner's Google Console access. Unit tests check UI
states and actions; completing a real OAuth login requires valid credentials
and browser interaction.

### Troubleshooting and deployment

- **`redirect_uri_mismatch`**: compare Google's registered redirect URI with
  `AUTH_URL` plus `/api/auth/callback/google`; scheme, host, port, path, and
  trailing slash must match. Restart after changing `.env.local`.
- **`invalid_client`**: check that the ID and secret belong to the same Web
  application client, and that neither contains a placeholder.
- **Access denied**: check Audience/test accounts and any Google Workspace
  administrator restrictions. Cancelled sign-in can be retried from the home
  page.
- **Sign-in disabled**: confirm `AUTH_SECRET`, `AUTH_GOOGLE_ID`, and
  `AUTH_GOOGLE_SECRET` are non-empty in `.env.local`, then restart.
- **Production**: create a separate production OAuth client, register
  `https://YOUR_DOMAIN/api/auth/callback/google`, set `AUTH_URL` to the HTTPS
  origin, and configure all three secrets in the hosting environment. Review
  Google's audience, publishing, and branding requirements before opening
  access to users. Auth.js may require `AUTH_TRUST_HOST=true` behind a trusted
  reverse proxy; use it only when that proxy controls forwarded host headers.

The chat pages and every chat/media API authenticate the session on the server
and check membership before returning history, accepting messages, or serving
attachments. Google account IDs identify users; changing a display name or email
does not change chat ownership.

## Using private chats

1. Sign in with Google and click **New chat**. Your chats appear in the left
   sidebar; select any conversation there to continue it.
2. In the new conversation, click **Get invitation link**, then **Copy link**.
   Send that URL to one friend. The chat has one shared invitation key across all
   your connections. The link expires after seven days; requesting it again
   renews that same key.
3. Your friend opens the URL, signs in with Google, and clicks **Join chat**.
   Google login returns them to the same invitation. Joining is an explicit
   action so previewing a link does not accidentally claim the second seat.
4. Both people can send messages and attach JPEG, PNG, GIF, WebP images or MP4,
   WebM videos, up to **25 MB per file** and one attachment per message. Browser
   playback depends on the video codec; MP4 with H.264 is widely supported.
5. Messages and the sidebar update live on all connected devices.
   Reopen a chat to see its saved history. The most recent 100 messages load
   first; **Load older messages** retrieves earlier history.

A chat allows exactly two Google accounts. The first other account to use the
invitation claims the second seat, so share the URL privately. Existing members
can reopen a used invitation; another person cannot join or read the chat.
Sign-out does not delete any chats or media.

**Sharing outside your computer:** a `localhost` URL only works on the computer
that opens it. To chat with someone remotely, run pchat on a reachable HTTPS
host, configure `AUTH_URL` for that host, and register its Google OAuth callback
as described above. The invitation uses the origin of the browser page. Both
people must access the same deployed instance, with matching OAuth settings.

## Persistent storage and deployment

- Default (`PCHAT_STORAGE=cloudflare`): messages, users, invitations, memberships,
  and attachment metadata are in the remote development D1 database `pchat-dev`.
  Image/video contents are in the private R2 bucket `pchat-dev-media`.
- D1 writes use transactional batches. Invitation claims check the remaining
  seat inside the insert; message retries keep the original message/attachment.
- R2 objects use generated filenames. File signatures are validated before
  uploading; misleading filenames or browser MIME labels are rejected.
- No database or media files are created under `data/` in cloud mode. Wrangler
  may maintain its proxy's local state under the ignored `.wrangler/` directory.

For offline mode (`PCHAT_STORAGE=local`):

- Default directory: `data/` under the project root, ignored by Git.
- Database: `data/pchat.sqlite` (users, memberships, invitation hashes, messages,
  attachment metadata). SQLite may also create `-wal` and `-shm` files.
- Uploads: `data/uploads/`, with generated storage filenames. Originals are
  displayed in the conversation, while file contents are checked to reject
  unsupported formats even when the filename/MIME label says otherwise.
- Optional `PCHAT_DATA_DIR`: an absolute path to a private, writable directory.
  Restart the server after changing it. Changing the directory selects a
  different database; migrate the existing directory if you want its history.
- Keep this directory on persistent storage and preserve it across updates.
  Stop the server before copying the entire directory for a backup. Protect
  backups as private user data. Chat content and media are not encrypted at rest.

The local Node server uses Wrangler's development binding proxy. The production
Worker uses OpenNext and accesses its D1/R2 bindings directly, with
`PCHAT_RUNTIME=worker`. SQLite and the Wrangler SDK are loaded only by the local
Node runtime.
Offline mode requires a persistent disk and does not share history between
independent server replicas.

Media is served through `/api/media/[id]` only after session and chat-membership
checks, with private/no-store caching and HTTP byte-range support for videos.
Uploads are never put in `public/`. Chat mutation routes reject cross-origin
requests. Polling stops on unmount; failed messages retain their text/file for
retry and retries use a message identifier to avoid duplicates.

Additional source files:

- `src/lib/chat-store.ts`: SQLite schema, two-person invitations, memberships,
  message history, and the storage-backend selector.
- `src/lib/d1-chat-store.ts`: asynchronous D1 queries and atomic chat writes.
- `src/lib/cloudflare-storage.ts`: local Wrangler proxy for remote development bindings.
- `src/lib/chat-api.ts`: authenticated requests and mutation origin checks.
- `src/lib/chat-media.ts`: bounded uploads, format detection, storage, byte ranges.
- `src/components/chat-workspace.tsx`: sidebar, invitation link, conversation,
  live refresh, shared drafts/reading position, history pagination and media previews.
- `src/app/chat/[id]/page.tsx`: member-only conversation page.
- `src/app/invite/[token]/page.tsx`: Google login and invitation confirmation.
- `src/app/api/chats/`: chat creation/listing, invitations and message APIs.
- `src/app/api/media/[id]/route.ts`: authenticated media streaming.

Tests cover two-person membership, outsider rejection, invitation expiration,
message retries, history pagination, database reopening, private image uploads,
media byte ranges, invalid files, oversized requests, and anonymous/cross-origin
access. Real Google OAuth still requires configured credentials and browser
interaction with two Google accounts.

After `npm run build`, use `npm run test:http` for an HTTP integration check.
It starts a temporary server on port 3107 with isolated test sessions and a
temporary data directory, exercises invitations and both message directions,
checks private uploads/ranges, then stops the server and removes its test data.
It does not use your Google credentials or add chats to your normal database.
The video fixture tests container storage/streaming, not browser codec playback.

For an HTTP check against the real development D1 database and R2 bucket, stop
the running dev server, authenticate Wrangler, and run:

```bash
npm run test:cloudflare
```

This starts a local development server on port 3107 with signed test sessions,
tests chat invitations, both message directions, private photo/video uploads,
byte ranges, history, and sidebar pages, then removes its uniquely identified
probe users, chats, and objects from development storage. It does not contact
Google or touch production storage. The unit tests use isolated local D1/R2
simulations and do not need Cloudflare login. Do not run two development servers
or a development server and build in the same checkout.

## Cloudflare D1 development and production databases

D1 provisioning is separate from application deployment. The local app now
connects to the development D1 database through Wrangler. Offline mode can
still use `node:sqlite`. The deployed Worker uses the OpenNext adapter and
the production bindings below.

[`wrangler.d1.json`](wrangler.d1.json) contains the database environments:

| Environment | Database | Worker binding | Local binding behavior |
| --- | --- | --- | --- |
| `development` | `pchat-dev` | `DB` | Remote development database |
| `production` | `pchat-prod` | `DB` | Local simulation unless explicitly accessed remotely |

There is no default database binding: choose an environment explicitly. This
file manages D1/R2 assets and the production Worker deployment configuration.
The database/account IDs are identifiers, not credentials, and may be committed.
The initial migration in `migrations/0001_initial.sql` creates `users`, `chats`,
`members`, `messages`, and `attachments`, plus the app's two indexes. It creates
no test users or messages and does not copy your local `data/pchat.sqlite`.

### Create the assets

Wrangler is pinned as a development dependency. From the project directory:

```bash
npm run cf:login
npm run cf:whoami
```

Complete browser authorization. If your login belongs to multiple Cloudflare
accounts, select the intended account before provisioning by setting its ID:

```powershell
# Windows PowerShell; copy the account ID shown by cf:whoami.
$env:CLOUDFLARE_ACCOUNT_ID = "YOUR_ACCOUNT_ID"
```

```bash
# Bash / WSL
export CLOUDFLARE_ACCOUNT_ID="YOUR_ACCOUNT_ID"
```

Create or reuse the two named databases, then apply and verify their schemas:

```bash
npm run d1:setup
npm run d1:migrate:dev
npm run d1:verify:dev
npm run d1:migrate:prod
npm run d1:verify:prod
```

`d1:setup` records the actual database IDs in `wrangler.d1.json`, replacing the
initial placeholders. It does not delete databases or overwrite their contents.
Migration commands target the explicit database name and environment, with
`--remote`; Wrangler records applied migrations in `d1_migrations`. Review later
schema changes before applying them to production. Verification should list the
five application tables. You can also find both databases in the Cloudflare
dashboard under **Storage & databases → D1 SQL database**.

### Local schema testing

```bash
npm run d1:migrate:local
```

This explicitly uses local simulation even though the development binding has
`remote: true`. Local D1 state is saved under the ignored `.wrangler/` directory
and is separate from the existing application's `data/` directory. Run it after
`d1:setup` to use the final binding ID. Changing a database ID changes the local
simulation's identity, so an earlier simulation may need its migration reapplied.

### Credentials

Wrangler browser-login credentials stay in Wrangler's user configuration outside
this repository. Do not commit a Cloudflare API token. For automation, provide
`CLOUDFLARE_API_TOKEN` through your CI secret store, scoped to the intended account
and D1 permissions. D1 Worker bindings do not require a database password.

Keep local Google credentials in the ignored `.env.local`; Wrangler local secrets
may use ignored `.dev.vars*` files. Production `AUTH_GOOGLE_SECRET` and
`AUTH_SECRET` belong in Cloudflare Worker secrets when the Worker is configured.
Development and production should have separate session secrets and OAuth
settings matching their respective callback URLs.

### Production authentication secrets

Use encrypted **Worker secrets** on the Worker named `pchat-production` in this
account. They fit Auth.js's environment variables directly. Cloudflare's separate
account-level **Secrets Store** is useful for credentials shared among services;
it uses bindings whose values must be fetched asynchronously and is not required
for this app. Do not put secret values in Wrangler `vars` or `NEXT_PUBLIC_*`.

| Name | Purpose |
| --- | --- |
| `AUTH_SECRET` | Random production session encryption key, separate from the local key |
| `AUTH_GOOGLE_ID` | Google Web application OAuth client ID (public identifier, stored alongside the credentials) |
| `AUTH_GOOGLE_SECRET` | Matching Google OAuth client secret |

The initial setup reuses the existing Google client and generates a new production
session key. Google's user access tokens are obtained during sign-in; do not put
an individual user's access token in Worker configuration. The current app uses
Google for login and does not persist Google API access or refresh tokens.

For a fresh setup, prepare an ignored local file:

```bash
npm run secrets:prepare:prod
```

Fill `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` in `.env.production.local` using
the Google client you want for production. To copy the existing local Google
client during preparation instead, use
`npm run secrets:prepare:prod -- --reuse-google`. Preparation refuses to overwrite
an existing file. Never paste the file or its values into chat, Git, or terminal
command arguments.

Upload and verify:

```bash
npm run secrets:upload:prod
npm run secrets:list:prod
```

The upload command validates the three names, rejects reuse of the local session
key, and sends only those three values through stdin to Wrangler. It creates a
placeholder Worker if `pchat-production` does not exist. It does not deploy the
Next.js application or attach a domain. The list command shows names and types,
not values. Future deployments must target this same Worker name and account.
Keep a private backup: Cloudflare does not let you read the secret values back.

To rotate a credential, edit the ignored production file and rerun the upload
command. Replacing `AUTH_SECRET` signs existing production users out. If the app
is deployed, updating secrets with this command takes effect immediately.

The production hostname is `painter-family.info`. The production environment
in `wrangler.d1.json` declares these ordinary runtime variables:

```text
AUTH_URL=https://painter-family.info
AUTH_TRUST_HOST=true
PCHAT_STORAGE=cloudflare
```

These are configuration, not secrets. Register
`https://painter-family.info/api/auth/callback/google` as an authorized redirect URI
in the same Google OAuth client. When reusing the local client, retain its
`http://localhost:3000/api/auth/callback/google` redirect URI. Register the
production HTTPS origin `https://painter-family.info` if you use authorized
JavaScript origins, and complete Google's consent-screen audience/publishing
settings for the intended users. In Google Cloud Console, open Google Auth
Platform → Clients (or APIs & Services → Credentials), select the existing Web
application client matching `AUTH_GOOGLE_ID`, add the production redirect URI,
and save. The localhost URI should remain for local testing.

Deployment uses the OpenNext Cloudflare adapter and runtime storage bindings. In production, bind `DB` to `pchat-prod` and `MEDIA` to
`pchat-prod-media`; these bindings require no database password or R2 API token.
The deployed runtime uses direct Worker bindings; the local Node development
server continues to use its Wrangler development proxy. With Node.js compatibility enabled, Worker secrets can
be available through `process.env` for Auth.js. Attach the app hostname to the
Worker as a Custom Domain; keep the media bucket private. The production config
prepares `painter-family.info` as that Custom Domain and disables workers.dev
and preview URLs so the production login origin stays consistent. These settings
take effect when the actual application is deployed; preparing this config does
not change DNS or attach the placeholder Worker to your domain.

A `CLOUDFLARE_API_TOKEN`, if used for automated deployment, belongs in your CI
secret store. It is a deployment credential, not a token the running chat app
needs. Interactive deployment can continue to use Wrangler browser login.

References: [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/),
[Secrets Store](https://developers.cloudflare.com/secrets-store/),
[Next.js adapter](https://opennext.js.org/cloudflare/get-started),
[Worker custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

References: [D1 setup](https://developers.cloudflare.com/d1/get-started/),
[D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/),
[Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/).

## Cloudflare R2 development and production media buckets

The same [`wrangler.d1.json`](wrangler.d1.json) configures separate R2 buckets:

| Environment | Bucket | Worker binding | Local binding behavior |
| --- | --- | --- | --- |
| `development` | `pchat-dev-media` | `MEDIA` | Remote development bucket |
| `production` | `pchat-prod-media` | `MEDIA` | Local simulation unless explicitly accessed remotely |

These buckets hold image/video contents; D1 holds attachment metadata and chat
membership. Both buckets must remain private: keep the public `r2.dev` URL
disabled and do not attach a public custom domain. The application will serve
media through its authenticated API after verifying chat membership.

With the Cloudflare account authenticated as described above, create missing
buckets and check their access configuration:

```bash
npm run r2:create:dev
npm run r2:create:prod
npm run r2:list
npm run r2:verify:dev
npm run r2:verify:prod
```

Creation commands act on Cloudflare, not local simulations. Run them only for
missing buckets; an existing bucket does not need recreating. Verification
checks that the public development URL is disabled and lists any custom domains
(there should be none for these private buckets). In the Cloudflare dashboard,
select **Storage & databases → R2 object storage** to inspect each bucket.

The local app's Wrangler proxy exposes `MEDIA` from the development environment.
Worker bindings do not require S3 access keys. Use development for testing against real cloud
storage; its `remote: true` binding targets `pchat-dev-media`. Keep production
data separate. No CORS configuration is needed for server-mediated uploads and
downloads through the same-origin chat API.

Cloud mode uploads media to `pchat-dev-media`; offline mode saves media under
`data/uploads/`. Existing local files are not automatically migrated to R2.

References: [R2 bucket creation](https://developers.cloudflare.com/r2/buckets/create-buckets/),
[R2 public access](https://developers.cloudflare.com/r2/buckets/public-buckets/),
[R2 Worker bindings](https://developers.cloudflare.com/r2/api/workers/workers-api-usage/).

## Codex conversation transcripts

This project's Codex conversations are saved in
[`docs/codex/index.md`](docs/codex/index.md).
Each session has a readable Markdown transcript and a JSON copy containing
user messages, assistant replies, and visible progress updates. Internal
instructions, reasoning, and tool traces are excluded.

Windows and WSL user-level Codex settings on this computer invoke
`scripts/save_codex_transcript.py` after completed turns. The exporter only
writes sessions whose working directory is this repository or a subdirectory.
The existing Windows notification command is chained after the export.
Restart/reopen Codex to load the new notification settings. A temporary watcher
keeps project conversations updated until six hours of inactivity.
`AGENTS.md` also instructs future Codex sessions to refresh all available project
transcripts at the beginning and end of each turn. Transcript files are stored
directly in `docs/codex/`.

To refresh all available conversations for this repository manually:

```bash
# WSL
python3 scripts/save_codex_transcript.py --all
```

```powershell
# Windows
python scripts/save_codex_transcript.py --all
```

Use `--session-id <id>` for one conversation, `--sessions-dir <directory>`
to search an additional Codex sessions directory, or `--watch` to keep exporting
while a session is active. Source records remain in the local Codex sessions
directory; deleting those records prevents later re-export. These repository
files contain the conversation text and can be reviewed and committed with
the project. Git ignores the entire `data/` directory, including chat databases
and uploads. Transcript storage uses `docs/codex/`, independently of
`PCHAT_DATA_DIR`.

The automatic notification is configured in each user's `.codex/config.toml`,
with backups named `config.toml.before-pchat-transcripts`. These machine settings
are outside the repository. A different computer needs its own `notify` command
pointing to this script and its local Python executable; see the
[Codex advanced configuration guide](https://learn.chatgpt.com/docs/config-file/config-advanced).

## Deploy the application to Cloudflare Workers

The production Worker is `pchat-production`, serving
`https://painter-family.info`, with the production D1 database and private R2
media bucket. The adapter is pinned to `@opennextjs/cloudflare` 1.20.10. A tracked
`patch-package` compatibility patch includes Next.js 16.4's `preview-props.json`
in the adapter's inlined manifest set; without it the Worker fails at startup.
`npm install` and `npm ci` apply it through `postinstall`. Recheck the patch when
upgrading the adapter. Worker builds disable staged Cache Components and partial
prefetching because their request-bound timers fail in workerd; the app uses
ordinary dynamic rendering there. The local Next.js development configuration
keeps those options enabled.

Before deployment, confirm the existing Google Web OAuth client has the redirect
URI `https://painter-family.info/api/auth/callback/google`. Keep its localhost
callback for development. The three authentication secrets must exist on
`pchat-production` as described above; the production session key is different
from the local key. No Cloudflare API token is needed by the running app.

Stop `npm run dev` before building: Next.js development and production builds
share `.next`. With Node 22.13 or newer and dependencies installed:

```bash
npm run cf:whoami
npm run secrets:list:prod
npm run lint
npm run typecheck
npm test
npm run build:worker
npm run test:worker
npm run deploy:worker
```

`deploy:worker` builds again, applies pending migrations to remote `pchat-prod`,
checks the output for credentials, and deploys to the explicitly selected
production environment. The Custom Domain configuration makes Cloudflare manage
DNS and HTTPS for `painter-family.info`; no manual A record is required. It does
not attach `www.painter-family.info`. The production Worker disables workers.dev
and preview URLs. The local development DB and media bucket are independent.

`build:worker` runs the Next.js/OpenNext build, removes OpenNext's copied `.env`
values and files from the Worker output, and fails if any configured local
credential value remains. Production values come from Worker secrets/variables.
Use this command instead of invoking the adapter build directly. `.open-next`
and all real secret files are ignored by Git. Run `npm run check:worker` to
repeat the artifact check before a manual deployment.

`test:worker` runs the packaged application in Wrangler's local Workers runtime
on port 3107, using temporary simulated D1/R2 resources and generated test session
cookies. It checks invitations, both message directions, private image/video
uploads, video byte ranges, history, and navigation. It uses no Google
credentials and writes no development or production cloud data.

For manual local Worker preview:

```bash
npm run preview:migrate
npm run preview:worker
```

This uses `wrangler.preview.json` with local simulations, not production storage.
Supply local preview authentication values in ignored `.dev.vars` if you want
Google browser sign-in; set `AUTH_URL=http://localhost:3107` there and register
`http://localhost:3107/api/auth/callback/google` in the OAuth client. The usual
`npm run dev` still uses port 3000 and remote development D1/R2.

After deployment, run `npm run verify:production` to check HTTPS, static assets,
private routes, and the server-generated Google authorization redirect. If the
ignored production secret file is present, it also checks an authenticated D1
read using a unique temporary session identity; it writes no chat data.

Visit `https://painter-family.info`, sign in with Google, create
an invitation, and have a second account join to verify the full browser OAuth
flow. `npm run secrets:list:prod` verifies names only, not OAuth registration or
Google consent-screen audience settings. Worker logs are available with:

```bash
npx wrangler tail --config wrangler.d1.json --env production
```

Future redeployments keep the encrypted secrets. Rotate them by editing the
ignored production file and running `npm run secrets:upload:prod`. A rotation of
`AUTH_SECRET` invalidates existing sessions. Schema updates go in new ordered
migration files; the deploy command applies them before uploading code.


## Multiple browsers and devices

You can sign in with the same verified Google account in multiple browsers or on
an iPad at the same time. Each browser keeps its own encrypted login cookie;
signing out on one device does not sign the others out. Google's stable account
subject maps to one persistent app user instead of a new user per login.

After signing in, the app opens your saved selected conversation. Selecting a
conversation on any device updates the selection on your other connections.
Chat lists, history, images and videos are shared. Text drafts and the reading
position are saved per user and chat; the other participant cannot read your
unsent text. Reading position uses a message anchor and a fraction within that
message so it works with different screen sizes, rather than copying pixel
coordinates between a desktop and an iPad.

Text edits and scrolling save after a short pause (350 ms). Changing chats or
sending flushes the text draft first. Suspended connections refresh on resume
and reconnect, with a 15-second polling fallback. Conflicting stale edits are
rejected and the latest saved view is restored with a message. Unsent local file
selections stay on that device; once sent, attachments appear everywhere.

The production Worker uses a SQLite-backed `UserConnections` Durable Object per
user, with hibernating WebSockets. Connections receive invalidation signals;
protected HTTP endpoints still authenticate every read and write. Short-lived,
signed connection tickets travel in the WebSocket protocol header rather than
in URLs. The connection expires after 30 minutes and reconnects through an
authenticated ticket request. Node development uses authenticated server-sent
events for the same fanout behavior. Durable Objects hold no chat history or
drafts; D1 remains authoritative.

Migration `0002_shared_sessions.sql` adds Google account mappings, legacy login
aliases, selected conversations, and per-chat draft/reading state. On a verified
Google sign-in, unclaimed legacy users matching Google's verified email are
merged without removing chats, messages, or attachment metadata. Accounts
already linked to a different Google subject are never claimed. Existing signed
cookies resolve through aliases so open browsers can continue to use their
history. Sign in again once to establish the persistent Google mapping for
older accounts.

Invitation keys are derived from the chat ID and the server session secret;
getting a link on another device does not invalidate the first device's link.
Older random invitation keys remain valid until their existing expiry or until
an owner first renews them into the new stable format. Rotating `AUTH_SECRET`
changes derived invitation keys on their next renewal as well as ending login
sessions. The two-person membership limit still applies to accounts, regardless
of how many connections each participant has.

`npm run test:worker` verifies simultaneous connections, shared draft/reading
state and selection, stale-write rejection, notification isolation, independent
disconnects, and reconnect catch-up, alongside the existing chat/media checks.
Production deployment also applies the Durable Object class migration from the
Wrangler configuration. After deployment, refresh existing browser tabs once
and sign in with the same Google account on the second device.

## Spanish and English messages

Open the three-dot options button on a conversation card in the left sidebar
and choose **Writing language → Español** to write Spanish in that chat.
The composer displays the current writing language. This choice belongs to your
account and conversation; your other browsers and devices receive the update.
The other participant has their own writing setting.

**Reading language** below the conversation list defaults to **English**, and
can be changed to **Español**. Incoming messages written in the other language
are translated to this preference, including the latest-message preview in the
sidebar. Your own sent messages remain in their original language. Select
**Show original** on a translated message to inspect its original text.
Images and videos are unchanged; accompanying message text is translated.
Download and delete entries are disabled placeholders for future features.

Messages retain their original text and source language permanently in D1.
Translations are stored separately by message and target language. Authorized
viewers request translations through a same-origin POST endpoint, with a
persisted lease preventing duplicate inference across devices. An interrupted
request can resume after two minutes when the conversation is viewed again.
Failures show the original and **Retry translation**; they never prevent the
original message from being saved or sent. The existing live connections notify
other devices when a translation finishes. Translation is requested on viewing,
so no always-running queue or background server is required.

Migration `0003_languages.sql` adds these settings and translation records.
Older messages default to an English source language. Apply it before running
this version against an existing development database:

```bash
npm run d1:migrate:dev
npm run dev
```

Production deployment uses the existing command, which builds the Worker,
applies all production migrations, checks the artifact, and deploys:

```bash
npm run deploy:worker
```

Translation uses Cloudflare Workers AI's
[`@cf/meta/m2m100-1.2b` model](https://developers.cloudflare.com/workers-ai/models/m2m100-1.2b/).
An `AI` binding is configured in development, production, and interactive Worker
preview. There is no translation token to put in a browser or an environment
file: the server accesses the service through the binding. Local development
uses real remote Workers AI inference with the logged-in Wrangler account and
is subject to Cloudflare usage limits and billing. Cached translations avoid
repeated inference. Offline `PCHAT_STORAGE=local` preserves messaging and language
settings, but translation is unavailable until Cloudflare storage is used.
The isolated automated Worker smoke check omits the remote AI binding.
Machine translations may contain errors; the original is always available.
