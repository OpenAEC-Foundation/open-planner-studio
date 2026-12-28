# Installation & downloads

Open Planner Studio runs on Windows, macOS and Linux as a desktop application, and directly in your
browser — no installation required.

## Browser version

Open **<https://open-planner-studio.open-aec.com>** in any modern browser. The web version is a full
build: it opens and saves IFC files (via the File System Access API on Chromium-based browsers, with a
download fallback elsewhere) and keeps an auto-save recovery copy. The in-app updater and the optional
AI-assistant server (`planner-cli`) are desktop-only.

## Hosting the browser version yourself

Every release also publishes the web app as a Docker image for `linux/amd64` and `linux/arm64`:
`ghcr.io/openaec-foundation/open-planner-studio`, tagged with the release version and `latest`. The
server only hands out static files; planning, saving and crash recovery stay in each user's browser.
See [Self-hosting Open Planner Studio](https://github.com/OpenAEC-Foundation/open-planner-studio/blob/main/docs/self-hosting.md)
for running it, HTTPS and a sub-path.

## Desktop downloads

Download the latest installer for your platform from the
**[Releases page](https://github.com/OpenAEC-Foundation/open-planner-studio/releases)**:

- **Windows** — the signed `.exe` installer.
- **macOS** — the universal `.dmg` (Apple Silicon and Intel).
- **Linux** — an AppImage, a `.deb`, an `.rpm`, or a `.snap` package. AppImage launches add a menu entry and icon for your user.

For **v2026.47.0**, the `.snap` file is available from the [GitHub release assets](https://github.com/OpenAEC-Foundation/open-planner-studio/releases/tag/v2026.47.0). This version is **not yet available in the Snap Store**; store publication is waiting for renewed publishing credentials.

The installers put `planner-cli` on your PATH. It is the MCP server for AI assistants:
`planner-cli connect claude` (or `codex`, `gemini`, `cursor`, `claude-desktop`) connects one, and
**MCP → Connect** in the app shows the command or the config for other stdio clients. See
[Connecting an MCP client](docs://howto-ai-assistent-koppelen).

## Automatic updates

The desktop app checks for updates on startup and can install them in place. Snap
installations use snapd; the in-app updater steps aside. AppImage
and `.deb` installations use the in-app updater.

## Build from source

Prefer to build it yourself? See **[Contributing](Contributing)** for prerequisites and commands.
