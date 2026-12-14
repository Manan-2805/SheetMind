# SheetMind desktop

From the repository root, run `make desktop-setup` and `make desktop` on a supported graphical host. Electron starts the local FastAPI service and hosts the React renderer. Use `make desktop-test-data` for synthetic workbooks and `make desktop-check` for backend, lint and type checks.

Use `make desktop-preview` to exercise the workspace in a browser, and `make desktop-preview-stop` to stop it. Use a native installer to demonstrate Electron startup. Select your model in Settings before running natural-language queries. [Installers, platform requirements and privacy](../README.md)
