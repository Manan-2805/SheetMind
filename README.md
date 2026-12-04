# SheetMind

SheetMind helps you explore spreadsheets with natural-language queries, build dashboards, and edit Excel workbooks. The desktop app imports Excel and CSV files into a local DuckDB workspace. It uses a model you configure in **Settings**, such as Ollama on your machine or an OpenAI-compatible API.

- **Desktop** bundles Electron, React, and a local FastAPI service. Profiles, workbook drafts, dashboards, and query history are stored on the device.
- **Web** provides the product site, documentation, and desktop downloads. Its FastAPI service uses PostgreSQL and Alembic.

## Install the desktop app

Download a test installer from a completed [GitHub Actions packaging run](https://github.com/Manan-2805/SheetMind/actions/workflows/build-desktop.yml). Published versions and their `SHA256SUMS` appear in [GitHub Releases](https://github.com/Manan-2805/SheetMind/releases).

| Platform | Installer |
| --- | --- |
| Linux x64 | `SheetMind-<version>-linux-x86_64.AppImage` |
| Windows x64 | `SheetMind-<version>-windows-x64-setup.exe` |
| macOS Apple silicon or Intel | `SheetMind-<version>-macos-arm64.dmg` or `SheetMind-<version>-macos-x64.dmg` |

On Linux, mark the AppImage executable with `chmod +x SheetMind-*.AppImage` and launch it from your desktop or a terminal. On a host where mounting AppImages is unavailable, run it with `--appimage-extract-and-run`. The desktop installer bundles Python, the API, and the Electron runtime. It needs a supported graphical OS. macOS and Windows test builds are unsigned.

Create a local profile on first launch. In **Settings**, select Ollama or enter the API base URL, model ID, and key for a hosted provider. Use **Test connection** before activating it. Prompts and the data needed to answer them may be sent to the configured provider.

## Develop locally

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

## Verify and package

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

The [repository checks](https://github.com/Manan-2805/SheetMind/actions/workflows/desktop-checks.yml) run on pull requests and pushes to `main`. The [desktop packaging workflow](https://github.com/Manan-2805/SheetMind/actions/workflows/build-desktop.yml) produces Linux x64, Windows x64, and two macOS installers. Run it manually to download test artifacts from Actions, or tag a verified commit on `main` with `vMAJOR.MINOR.PATCH` to publish the installers and checksums as a GitHub Release. Web deployments use Compose and local images.

### Build on your Linux machine through Actions

1. On Linux x64, install Docker and GitHub CLI, and authenticate `gh` with repository administrator access. Check out the current `main` branch.
2. Run `bash desktop-application/scripts/run_linux_github_runner.sh 0.1.0` from the repository root. It builds an Ubuntu 22.04 container, dispatches a Linux-only workflow on `main`, and registers a runner for one job. Keep the terminal open until the job ends.
3. Open the packaging workflow in GitHub Actions, choose the run printed by the script, and download `sheetmind-installer-linux-x64`. Mark the extracted AppImage executable with `chmod +x`.

The runner uses a unique label and an isolated non-root container with no host mounts. GitHub removes its registration after the job. Pull request checks use GitHub-hosted runners.
