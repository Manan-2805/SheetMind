"""Verify local starters against different spreadsheet schemas and observed values."""

from unittest import TestCase

from services.chat_suggestions import _fallback


def sheet(name, *columns):
    """Describe the lightweight profile of a short imported sheet."""
    return {
        "id": name,
        "file": f"{name}.xlsx",
        "sheet": name,
        "row_count": len(columns[0][2]) if columns else 0,
        "columns": [(column, data_type, "") for column, data_type, _ in columns],
        "profile": {
            column: {
                "populated": sum(value is not None for value in values),
                "missing": sum(value is None for value in values),
                "distinct": len({value for value in values if value is not None}),
                "keys": [str(value) for value in values if value is not None],
            }
            for column, _, values in columns
        },
    }


class SuggestionProfileTests(TestCase):
    """Check relevance, diversity, and scope without invoking a provider."""

    def test_retail_inventory_finance_and_generic_questions(self):
        """Identify relevant fields and use missing-data questions only when observed."""
        labels = ("Office", "Kitchen", "Office", "Travel")
        amounts = (40, 27, 30, 19)
        cases = (
            (
                sheet(
                    "Retail",
                    ("category", "VARCHAR", labels),
                    ("net_revenue", "DOUBLE", amounts),
                    ("total_cost", "DOUBLE", (6, 8, 21, 9)),
                ),
                "profit margin",
                False,
            ),
            (
                sheet(
                    "Inventory",
                    ("on_hand", "BIGINT", amounts),
                    ("reorder_point", "BIGINT", (50, 14, 21, 40)),
                ),
                "on_hand below reorder_point",
                False,
            ),
            (
                sheet(
                    "Finance",
                    ("month", "DATE", ("Jan", "Feb", "Mar", "Apr")),
                    ("net_amount", "DOUBLE", amounts),
                    ("group", "VARCHAR", labels),
                ),
                "month to month",
                False,
            ),
            (sheet("Generic", ("label", "VARCHAR", ("a", "b", None, "a"))), "missing values", True),
            (sheet("Single", ("measurement", "DOUBLE", amounts)), "interquartile", False),
        )
        for fixture, expected, missing in cases:
            with self.subTest(source=fixture["id"]):
                suggestions = _fallback([fixture])
                prompts = [item.text for item in suggestions]
                self.assertEqual(len(set(prompts)), 3)
                self.assertIn(expected, " ".join(prompts))
                self.assertEqual(any("missing values" in text for text in prompts), missing)
                self.assertTrue(all(item.sheet_ids == [fixture["id"]] for item in suggestions))
                self.assertFalse(any("How many records" in text for text in prompts))
        self.assertEqual(_fallback([]), [])

    def test_joins_require_matching_observed_keys_and_unique_dimension(self):
        """Suggest a related sheet comparison and reject an unrelated lookalike."""
        stock = sheet(
            "Stock",
            ("warehouse_id", "VARCHAR", ("W1", "W2", "W1")),
            ("on_hand", "BIGINT", (1, 5, 7)),
        )
        known = sheet(
            "Warehouses",
            ("warehouse_id", "VARCHAR", ("W1", "W2")),
            ("region", "VARCHAR", ("E", "W")),
        )
        unrelated = sheet(
            "Other", ("warehouse_id", "VARCHAR", ("W9", "W8")), ("region", "VARCHAR", ("E", "W"))
        )
        self.assertTrue(
            any(
                set(item.sheet_ids) == {"Stock", "Warehouses"} for item in _fallback([stock, known])
            )
        )
        self.assertTrue(all(len(item.sheet_ids) == 1 for item in _fallback([stock, unrelated])))
