# Dependency changes

## Audit round 1

Removed `handsontable@17.0.1` and `@handsontable/react@16.2.0` because the desktop source had zero imports of either package. The existing Univer editor and AG Grid results grid remain in use.

The lockfile also removed these now-unreachable dependencies.

- `@handsontable/pikaday@1.0.0`
- `@types/trusted-types@2.0.7`
- `bignumber.js@9.3.1`
- `chevrotain@6.5.0`
- `dompurify@3.4.2`
- `hyperformula@3.2.0`
- `moment@2.30.1`
- `numbro@2.5.0`
- `regexp-to-ast@0.4.0`
- `tiny-emitter@2.1.0`

## Desktop release and frontend cleanup

- Upgraded `electron` from 30.5.1 to 45.6.1 to ship a supported Chromium runtime.
- Upgraded `electron-builder` from 24.13.3 to 26.18.0 for static-runtime AppImage packaging and compatibility with the supported Electron version.
- Removed `@types/handsontable@0.31.2` because the runtime library supplies types or the library itself has already been removed.
- Removed `@types/react-router-dom@5.3.3` because the runtime library supplies types or the library itself has already been removed.
- Removed `@types/html2canvas@0.5.35` because the runtime library supplies types or the library itself has already been removed.
- Removed `@types/react-grid-layout@1.3.6` because the runtime library supplies types or the library itself has already been removed.
- Removed `@types/uuid@10.0.0` because the runtime library supplies types or the library itself has already been removed.
- Removed `@react-three/drei@10.7.7` because the web frontend uses OGL and has no Three.js imports.
- Removed `@react-three/fiber@9.6.1` because the web frontend uses OGL and has no Three.js imports.
- Removed `@types/three@0.184.1` because the web frontend uses OGL and has no Three.js imports.
- Removed `three@0.184.0` because the web frontend uses OGL and has no Three.js imports.
- Added Linux build and smoke-test tools to Actions. The approved local build used patchelf 0.18.0 and Xvfb 21.1.22. Neither tool is bundled with the desktop app.
- Updated the desktop frontend to address npm advisories. `axios` 1.16.0 to 1.22.0, `react-router-dom` 7.15.0 to 7.18.7, `shadcn` 4.6.0 to 4.24.1, `@univerjs/presets` 0.23.0 to 1.6.2, `@univerjs/preset-sheets-core` 0.23.0 to 1.6.2.
- Updated the web frontend to address npm advisories. `axios` 1.16.1 to 1.22.0, `react-router-dom` 7.15.1 to 7.18.7.
- Refreshed the approved shadcn transitive dependencies for remaining advisories. `@babel/core` 7.29.0 to 7.29.17, `cross-spawn` 7.0.6 to 7.1.2, and `zod` 4.4.3 to 4.6.7.
- Enabled Nuitka's approved Dependency Walker 2.2 download on Windows Actions runners. The scanner discovers DLLs during packaging and stays on the build host.
- Added GitHub Actions Runner 2.338.2 to the isolated Ubuntu 22.04 Linux runner image. The runner and its system build prerequisites stay outside the installer.

## SheetMind workflow restructuring

- Removed `textarea-caret@3.1.0` and `@types/textarea-caret@3.0.4` with the retired source mention autocomplete.
- Removed `react-grid-layout@2.2.3` and `html2canvas@1.4.1` with the dashboard layout wizard and dashboard-wide screenshot export.
- Removed their unreachable transitive dependencies. No dependency was added or upgraded.
