"""Compare imported DuckDB analysis with independent seeded reference results."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from scripts.generate_test_data import generate
from services.background_tasks import process_excel_file_sync
from services.duckdb_service import close_connection, get_connection
from services.sql_guard import run_user_query


class SeededAnalyticsTests(TestCase):
    """Check cross-format joins, duplicate handling, and net revenue in DuckDB."""

    def test_shipped_revenue_refunds_payments_and_inventory(self):
        """Compare a CTE and safe joins with the generator's integer arithmetic."""
        root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, SHEETMIND_DATA_DIR=str(root / "state")))
        self.addCleanup(close_connection, "default")
        expected = generate(root, "small", 20251206)
        with get_connection() as conn:
            for name in (
                "Sales.xlsx",
                "Inventory.xlsx",
                "Returns.csv",
                "OrderItems.csv",
                "Payments.csv",
                "Shipments.csv",
            ):
                path = root / name
                key = path.stem.lower()
                conn.execute(
                    """INSERT INTO excel_files (id, original_filename, stored_path, uploaded_at, status)
                       VALUES (?, ?, ?, now(), 'pending')""",
                    [key, name, str(path)],
                )
                process_excel_file_sync("default", key, str(path))
            allowed = {
                name for (name,) in conn.execute("SELECT table_name FROM excel_sheets").fetchall()
            }
            revenue_query = """
                WITH returned AS (
                    SELECT order_id, sum(refund) AS refund
                    FROM (
                        SELECT order_id, return_id, max(refund_amount) AS refund
                        FROM file_returns GROUP BY order_id, return_id
                    ) GROUP BY order_id
                ), lines AS (
                    SELECT order_id, sum(net_revenue) AS net FROM file_orderitems GROUP BY order_id
                ), shipped AS (
                    SELECT DISTINCT order_id FROM file_shipments
                )
                SELECT round(sum(net - coalesce(refund, 0)) * 100) AS cents
                FROM lines JOIN shipped USING (order_id) LEFT JOIN returned USING (order_id)
            """
            result = run_user_query(conn, revenue_query, 50, allowed_tables=allowed)
            self.assertEqual(
                result.rows[0]["cents"], expected["shipped_net_revenue_after_refunds_cents"]
            )
            payment_query = """
                WITH invoice AS (
                    SELECT order_id, sum(net_revenue + tax) AS expected FROM file_orderitems GROUP BY order_id
                ), payment AS (
                    SELECT order_id, sum(amount) AS actual FROM file_payments GROUP BY order_id
                )
                SELECT i.order_id FROM invoice i JOIN payment p ON i.order_id = p.order_id
                WHERE round(i.expected, 2) <> round(p.actual, 2) ORDER BY i.order_id
            """
            result = run_user_query(conn, payment_query, 50, allowed_tables=allowed)
            self.assertEqual(
                [row["order_id"] for row in result.rows], expected["payment_mismatch_orders"]
            )

            refunds = run_user_query(
                conn,
                """
                    WITH unique_returns AS (
                        SELECT return_id, max(return_date) AS returned, max(refund_amount) AS refund
                        FROM file_returns GROUP BY return_id
                    )
                    SELECT strftime(returned, '%Y-%m') AS month, round(sum(refund) * 100) AS cents
                    FROM unique_returns GROUP BY month
                """,
                50,
                allowed_tables=allowed,
            )
            self.assertEqual(
                {row["month"]: row["cents"] for row in refunds.rows},
                expected["refunds_by_return_month_cents"],
            )
            risks = run_user_query(
                conn,
                """
                    WITH latest AS (
                        SELECT warehouse_id, product_id, on_hand, reorder_point
                        FROM file_inventory_inventorysnapshots
                        QUALIFY row_number() OVER (
                            PARTITION BY warehouse_id, product_id ORDER BY snapshot_date DESC
                        ) = 1
                    )
                    SELECT warehouse_id, product_id, on_hand, reorder_point FROM latest
                    WHERE on_hand BETWEEN 0 AND reorder_point - 1 ORDER BY warehouse_id, product_id
                """,
                100,
                allowed_tables=allowed,
            )
            self.assertEqual(
                [
                    [row["warehouse_id"], row["product_id"], row["on_hand"], row["reorder_point"]]
                    for row in risks.rows
                ],
                expected["latest_stock_below_reorder"],
            )
