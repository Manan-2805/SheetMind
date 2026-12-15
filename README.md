# SheetMind

SheetMind helps you explore spreadsheets with natural-language queries, build dashboards, and edit Excel workbooks. The desktop app imports Excel and CSV files into a local DuckDB workspace. It uses a model you configure in **Settings**, such as Ollama on your machine or an OpenAI-compatible API.

- **Desktop** bundles Electron, React, and a local FastAPI service. Profiles, workbook drafts, dashboards, and query history are stored on the device.
- **Web** provides the product site, documentation, and desktop downloads. Its FastAPI service uses PostgreSQL and Alembic.

## Architecture & Tech Stack

The Electron renderer sends requests to FastAPI on loopback. DuckDB stores each local profile’s data. The separate web service uses PostgreSQL and exposes a health endpoint behind Nginx. [Desktop development and packaging](desktop-application/README.md) · [Web stack and previews](web-application/README.md)

## Quick Start / Try the Demo

Open [GitHub Releases](https://github.com/Manan-2805/SheetMind/releases) for published installers and `SHA256SUMS`. Choose the matching platform from the assets. If none is listed, use the source or Docker preview below. Windows SmartScreen may warn about the unsigned installer. macOS availability depends on a separately qualified build.

| Platform | Installer |
| --- | --- |
| Linux x64 | `SheetMind-<version>-linux-x86_64.AppImage` |
| Windows x64 | `SheetMind-<version>-windows-x64-setup.exe` |
| macOS Apple silicon or Intel | `SheetMind-<version>-macos-arm64.dmg` or `SheetMind-<version>-macos-x64.dmg` |

On Linux, mark the AppImage executable with `chmod +x SheetMind-*.AppImage` and launch it from your desktop or a terminal. On a host where mounting AppImages is unavailable, run it with `--appimage-extract-and-run`. The desktop installer bundles Python, the API, and the Electron runtime. It needs a supported graphical OS. macOS and Windows test builds are unsigned.

Create a local profile on first launch. In **Settings**, select Ollama or enter the API base URL, model ID, and key for a hosted provider. Use **Test connection** before activating it. Prompts and the data needed to answer them may be sent to the configured provider.

## Development

Use GNU Make, Node.js 22.12 or later, and uv. Use Python 3.11 for the desktop backend and Python 3.12 for the web backend. Run Make from Git Bash or another POSIX shell on Windows.

```sh
make desktop-setup
make desktop
```

Use `make desktop-api` and `make desktop-ui` to run the desktop API and browser renderer separately. `make desktop-preview` starts a Docker preview on port 4173. `make desktop-test-data` generates sample workbooks and manual test instructions.

For the web stack, install Docker with the Compose plugin, copy `web-application/.env.example` to `web-application/.env`, and fill in local configuration. Then run:

```sh
make web-setup
make web
```

Open `http://localhost:8000`. Run `make web-preview` for the website demo with no environment file. `make web-build` and `make web-prod` build and start the production stack. The backend runs migrations before serving requests. Set `WEB_HOST_PORT` to change the production port, and use `make web-restart` or `make web-prod-restart` to reload configuration.

To serve local Linux and Windows installers on the website, run `make web-stage-downloads VERSION=0.1.0` after building them. The production deployment can mount the directory through `WEB_DOWNLOADS_DIR`.

## Testing & Verification

```sh
make web-setup-local
make check
```

The checks run the desktop backend test suite, Ruff, Biome, and TypeScript. The web backend currently has no test suite. For desktop startup failures, see `~/.sheetmind/logs/app.log` on Linux/macOS or `%USERPROFILE%\.sheetmind\logs\app.log` on Windows. `SHEETMIND_DATA_DIR` overrides the data directory and log location.

Run one of these commands on its matching OS. The output goes to `desktop-application/electron/dist`. `make desktop-package VERSION=0.1.0` picks the current OS.

| Host | Command | Build prerequisites |
| --- | --- | --- |
| Linux | `make desktop-build-linux VERSION=0.1.0` | GCC, patchelf, and a glibc-based distribution compatible with your target |
| macOS | `make desktop-build-macos VERSION=0.1.0` | Xcode Command Line Tools on the target CPU architecture |
| Windows | `make desktop-build-windows VERSION=0.1.0` | PowerShell, a Nuitka-supported C compiler, and Windows Developer Mode for packaging symlinks |

The [repository checks](https://github.com/Manan-2805/SheetMind/actions/workflows/desktop-checks.yml) run on pull requests and pushes to `main`.

## Build & Release

1. Open the [desktop packaging workflow](https://github.com/Manan-2805/SheetMind/actions/workflows/build-desktop.yml), select **Run workflow**, and choose `main`.
2. Enter the version, such as `0.1.0`. Choose `desktop` for Windows x64, Linux x64, and both Docker previews, or `all` to include both macOS installers. Individual platforms are available for test builds.
3. Leave **Publish** off to download the test artifacts from Actions within one day. Enable it to publish the verified bundle and its `SHA256SUMS` as a GitHub Release. Earlier versions remain available.

### Run the downloaded Docker previews

For a Linux x64 Docker engine, replace `0.1.0` with the downloaded version:

```sh
docker image load -i SheetMind-0.1.0-web-preview-linux-amd64.tar.gz
docker image load -i SheetMind-0.1.0-desktop-preview-linux-amd64.tar.gz
docker run --rm -p 127.0.0.1:8000:80 sheetmind-web-preview:0.1.0
```

In another terminal, start the desktop preview:

```sh
docker run --rm -p 127.0.0.1:4173:4173 sheetmind-desktop-preview:0.1.0
```

Open `http://localhost:8000` for the product site and docs, or `http://localhost:4173` for the desktop workspace. The web preview serves static pages. Use the Compose stack for the web API and PostgreSQL.


## Configuration & Security

Electron starts the local API and DuckDB workspace. The browser preview runs the workspace in a browser. Hosted models receive the prompt and selected data according to the configured provider. Use synthetic spreadsheets for demonstrations. Stop a foreground preview with Ctrl-C. Keep named volumes when stopping Compose.

## Limitations & Deployment Scope

Version 0.1.0 includes Windows and Linux x64 installers and both Linux AMD64 preview archives. Use the GitHub Release archives for container demos. The GHCR publication step reported a registry permission error for this release. The web API is available from source with PostgreSQL. macOS needs a separate build and smoke check.

[Release assets and checksums](https://github.com/Manan-2805/SheetMind/releases/tag/v0.1.0) · [Desktop guide](desktop-application/README.md) · [Web guide](web-application/README.md)
