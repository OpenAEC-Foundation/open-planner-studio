# Self-hosting Open Planner Studio

Open Planner Studio runs entirely in the browser. You can serve the web app from your own server with
one Docker image. That server only hands out static files: the planning work, saving and crash
recovery all happen in each user's browser.

## Run it

```bash
docker run -d --name open-planner-studio -p 8080:8080 --restart unless-stopped \
  ghcr.io/openaec-foundation/open-planner-studio:latest
```

Open `http://<your-server>:8080/`.

With Docker Compose:

```yaml
services:
  open-planner-studio:
    image: ghcr.io/openaec-foundation/open-planner-studio:latest
    ports:
      - "8080:8080"
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
```

## The image

| | |
|---|---|
| Name | `ghcr.io/openaec-foundation/open-planner-studio` |
| Tags | the release version (for example `2026.50.0`) and `latest` |
| Platforms | `linux/amd64`, `linux/arm64` |
| Contents | the production web build, served by unprivileged nginx (`nginxinc/nginx-unprivileged`, alpine-slim) |
| User | uid 101, not root |
| Port | `8080` inside the container |
| Health check | built in: the container is `healthy` when the app's start page answers |
| Writes | only `/tmp`, so it runs with a read-only root file system (`--read-only --tmpfs /tmp`) |

A new image is published with every release, built from the release tag. Pin a version tag in
production and move it when you want to update; `latest` always points at the newest release.

Caching: the hashed files under `assets/` are cached for a year (`immutable`); everything else,
including `index.html`, the help articles and the examples, is revalidated on every load (`no-cache`).
After an update, users get the new version the next time they reload the page.

## HTTPS and a reverse proxy

Serve the app over HTTPS, for example behind the reverse proxy you already run. Browsers only allow
some features on a secure page (HTTPS, or `localhost`):

- **Saving straight into a file.** In Chromium-based browsers (Chrome, Edge) the app opens and saves
  files on the user's disk directly. On a plain `http://` address from another machine the browser
  hides that feature, and saving becomes a download, as in Firefox and Safari.
- **Installing an extension from the catalog** whose entry carries a checksum: the app verifies
  the download with the browser's cryptography API, which plain HTTP does not offer, so the install
  fails with an error.
- **Copying to the clipboard** from a few panels.

The image itself speaks plain HTTP on port 8080; let the proxy terminate TLS. A minimal nginx proxy:

```nginx
server {
    listen 443 ssl;
    server_name planner.example.com;
    # ssl_certificate … ;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
    }
}
```

Any host name works: the app uses no absolute address of its own.

## Under a sub-path

The published image serves the app at the root (`/`). To serve it under a path such as
`https://intranet.example.com/planner/`, build the image yourself with that path:

```bash
git clone https://github.com/OpenAEC-Foundation/open-planner-studio.git
cd open-planner-studio
git checkout v2026.50.0
docker build -f deploy/web/Dockerfile --build-arg BASE_PATH=/planner/ -t open-planner-studio:planner .
docker run -d -p 8080:8080 open-planner-studio:planner
```

The app is then at `http://<your-server>:8080/planner/`. `BASE_PATH` must start and end with `/`.
Forward the path unchanged from the proxy (`location /planner/ { proxy_pass http://127.0.0.1:8080; }`,
without a path after the port).

## What is stored where

**On the server: no planning data.** The container serves files and keeps no plans, no accounts
and no uploads. The only thing it produces is a log: nginx writes one line per request (client
address, time, path, status, browser) to the container's standard output, as any web server does.
Docker keeps that output on the host with the default `json-file` log driver, without a size limit,
until the container is removed. Choose what you keep:

```bash
docker run -d -p 8080:8080 --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  ghcr.io/openaec-foundation/open-planner-studio:latest

docker run -d -p 8080:8080 --log-driver none \
  ghcr.io/openaec-foundation/open-planner-studio:latest
```

The first keeps at most 30 MB of recent lines; the second keeps no log at all (also no errors).
In Compose:

```yaml
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
```

**In each user's browser**, never on the server:

- the plan files themselves stay on the user's machine: opened from and saved to their disk, or
  downloaded;
- crash recovery: copies of open documents in the browser's IndexedDB, so unsaved work survives a
  closed tab;
- settings (language, theme, preferences) in the browser's `localStorage`, under keys starting with
  `ops-`.

Because all of this lives in the browser, two users on the same server do not see each other's
work, and one user does not see their own work on another computer or in another browser.

## Network traffic to other sites

At startup the app loads nothing from other sites: no fonts, scripts or analytics from outside the
image. The smoke test of the image checks this in Chromium.

Only these actions, started by the user, contact an outside service:

| action | contacts |
|---|---|
| Backstage → Extensions → browse, or installing an extension | `raw.githubusercontent.com` (extension catalog) |
| Feedback button in the title bar | the OpenAEC feedback service; a GitHub issue link as fallback |
| Settings → Advanced: download statistics, *What's new* | GitHub (`api.github.com`, `raw.githubusercontent.com`) |

The AI assistant connection (MCP) works only in the desktop app, not in any browser version.

## Building and testing the image

The Dockerfile builds the app from source (`npm ci`, then `npm run build`) and copies the result
into the nginx image. Building from a checkout needs only Docker:

```bash
docker build -f deploy/web/Dockerfile -t open-planner-studio .
```

Files:

- `deploy/web/Dockerfile`: the two stages (Node build, nginx runtime) and the `BASE_PATH` build
  argument. Both base images are pinned by digest; to update one, look up the new digest of the
  same tag and replace it.
- `deploy/web/Dockerfile.dockerignore`: what the build context leaves out.
- `deploy/web/nginx.conf`: the server block: port, MIME types (`.wasm`, `.mjs`, `.ttf`,
  `.webmanifest`, `.md`, `.ifc`, `.ifcx`), cache headers, gzip and `X-Content-Type-Options`.
- `deploy/web/smoke.mjs`: the smoke test. `node deploy/web/smoke.mjs http://127.0.0.1:8080/` checks
  `index.html` and every hashed asset it reaches (status, MIME type, cache header), the help and
  example files, 404s and gzip; `--browser` also starts the app in Chromium (needs `npm ci` and
  `npx playwright install chromium`) and checks there are no errors, no requests to other sites and
  no requests outside the base path.

The workflow `.github/workflows/web-image.yml` runs that test on every pull request that changes
these files, the workflow, `package.json`, `package-lock.json`, `vite.config.ts` or `index.html`,
for the root and for `/planner/`, with a read-only container without capabilities. After each
release (`workflow_run` on *Build and Release*, or a manually published release) it builds the image
from the release tag, runs the HTTP smoke test, and pushes `linux/amd64` and `linux/arm64` to
GHCR with the version tag. A separate job, one at a time across releases, then looks up the
release GitHub marks as latest, whichever release started the run, and points `latest` at it only
when that release's image is already in GHCR; otherwise it leaves `latest` for that release's own
run. So an older run finishing late cannot move `latest` back. If the registry lookup fails for any
other reason, the job fails so it can be re-run. A failure there leaves the release itself untouched.

**Once, after the first push:** GHCR creates a new package as private, so `docker pull` without a
login fails until an organization owner opens the package on GitHub (*Packages* →
`open-planner-studio` → *Package settings* → *Change visibility*) and makes it public. The
workflow's last step tries an anonymous pull and puts a warning in the run summary while that has
not happened. To publish the image for an existing release again, run the workflow by
hand with that tag (*Run workflow* on the Actions page); only tags from the first release that
contains `deploy/web/` can be built.
