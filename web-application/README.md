# SheetMind web

The static preview serves product pages, documentation and the download page. From the repository root run `make web-preview`, open localhost:8000 and use `make web-preview-stop` to stop it.

The full stack adds FastAPI, Alembic, PostgreSQL and the reverse proxy. Configure the local environment and follow the root development instructions. Use `make web-setup-local web-check web-build-ui` for web checks. Installed downloads can also be staged locally. [Source setup, configuration and release commands](../README.md)
