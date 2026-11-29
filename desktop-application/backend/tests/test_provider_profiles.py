"""Exercise provider profile storage without sending provider requests."""

import os
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient

from main import app
from models.settings_models import get_settings
from services.duckdb_service import close_connection


class ProviderProfileTests(IsolatedAsyncioTestCase):
    """Verify profile edits, activation, and credential isolation."""

    async def asyncSetUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(
            patch.dict(os.environ, SHEETMIND_DATA_DIR=directory, SHEETMIND_API_TOKEN="")
        )
        self.addCleanup(close_connection, "default")
        self.client = await self.enterAsyncContext(
            AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:49152")
        )

    async def test_multiple_profiles_activate_and_preserve_credentials(self):
        """Keep distinct credentials for two compatible providers."""
        for name in ("first", "second"):
            response = await self.client.post(
                "/api/settings/providers",
                json={
                    "name": name,
                    "provider": "openai",
                    "url": f"https://{name}.example/v1",
                    "model": name,
                    "api_key": f"fake-{name}-key",
                    "max_input_tokens": 3000,
                },
            )
            self.assertEqual(response.status_code, 200)
            self.assertNotIn(f"fake-{name}-key", response.text)
        data = response.json()
        first = next(p for p in data["provider_profiles"] if p["name"] == "first")
        second = next(p for p in data["provider_profiles"] if p["name"] == "second")
        for profile in (second, first):
            response = await self.client.post(f"/api/settings/providers/{profile['id']}/activate")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(get_settings().openai.api_key, f"fake-{profile['name']}-key")
        self.assertNotIn("fake-first-key", (await self.client.get("/api/settings/export")).text)

        response = await self.client.put(
            f"/api/settings/providers/{first['id']}",
            json={
                "name": "first renamed",
                "provider": "openai",
                "url": first["url"],
                "model": "updated",
                "max_input_tokens": 4000,
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(get_settings().openai.api_key, "fake-first-key")
        self.assertEqual(get_settings().openai.model, "updated")

        response = await self.client.put(
            f"/api/settings/providers/{first['id']}",
            json={
                "name": "first moved",
                "provider": "openai",
                "url": "https://other.example/v1",
                "model": "updated",
                "max_input_tokens": 4000,
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(get_settings().openai.api_key, "")

    async def test_legacy_provider_is_listed(self):
        """Present the configured provider for an existing user."""
        result = await self.client.put(
            "/api/settings", json={"openai": {"api_key": "fake-old-key"}}
        )
        self.assertEqual(result.status_code, 200)
        data = (await self.client.get("/api/settings")).json()
        self.assertEqual(len(data["provider_profiles"]), 1)
        self.assertTrue(data["provider_profiles"][0]["api_key_set"])
