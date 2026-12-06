# Testing SheetMind

The desktop app handles analytics, workbook editing, and local DuckDB data. The website provides product information, downloads, and documentation. Its API and PostgreSQL stack are separate from the desktop workspace.

## Prerequisites and startup

Use the repository's documented Node and Python versions, `uv`, and Docker with the Compose plugin. From the repository root:

```sh
make desktop-setup
make desktop
make desktop-preview
make web-preview
```

The default preview addresses are http://127.0.0.1:4173 for desktop and http://127.0.0.1:8000 for the website. Use `make web-setup` and `make web` with the project's private local configuration to start the full web development stack.

For clean previews without deleting existing files, use unique Compose project names and ports:

```sh
make desktop-preview PREVIEW_PORT=4184 'PREVIEW=docker compose -p sheetmind-qa-desktop -f compose.preview.yml'
make web-preview WEB_PREVIEW_PORT=8002 'PREVIEW=docker compose -p sheetmind-qa-web -f compose.preview.yml'
```

This revision uses a fresh desktop schema. Start a new native workspace with an isolated data directory when testing against earlier builds.

```sh
SHEETMIND_DATA_DIR="$(mktemp -d /tmp/sheetmind-qa-XXXXXX)" make desktop
```

Stop temporary previews with the matching Make targets and project overrides. For targeted cleanup in the active test profile, use **Settings → Delete All Files** and **Clear Chat History**. Start another profile or preview project for an empty database.

## Seeded data

```sh
make desktop-test-data DATASET_SIZE=small
make desktop-test-data DATASET_SIZE=medium
make desktop-test-data DATASET_SIZE=large DATASET_SEED=20251206
```

Files are written to `desktop-application/test-data/generated/<tier>/` with `expected.json`. The seed reproduces data values and relationships. XLSX archive timestamps can differ. Generated data stays out of Git.

| Tier | Orders before the deliberate orphan | Products | Customers | Inventory snapshots |
| --- | ---: | ---: | ---: | ---: |
| Small | 240 | 24 | 35 | 50 |
| Medium | 8,000 | 240 | 600 | 3,500 |
| Large | 50,000 | 1,000 | 5,000 | 50,000 |

- `Sales.xlsx` contains Customers and Orders, joined by `customer_id`.
- `Catalog.xlsx` contains Products, Suppliers and SupplierDeliveries, linked by `supplier_id`.
- `Inventory.xlsx` contains Warehouses and InventorySnapshots. Snapshots reference Warehouses and Products.
- `OrderItems.csv` references Orders and Products and has one row per `order_item_id`.
- `Returns.csv` references OrderItems. A repeated `return_id` tests deduplication. Late 2025 contains a refund cohort.
- `Payments.csv` and `Shipments.csv` join Orders on `order_id`. Some orders use split payments or shipments. Aggregate payments or deduplicate shipments before joining.
- The seed includes missing values, an unmatched customer, negative stock, overpayments, Unicode names, and leading-zero codes.

## Automated checks

```sh
make check
make desktop-test
make desktop-build
make web-build-ui
make desktop-doctor
```

The deterministic desktop suite uses an in-process fake provider for integration tests and requires no AI credentials or network model. The seeded regression uses real DuckDB imports and compares SQL results to independent integer-cent calculations. The web service has no backend test suite in this checkout.

The optional browser suites use an existing Playwright installation with Chromium. The optical audit also uses Firefox and supports a separate WebKit run. Build both frontends before running them.

```sh
SHEETMIND_PLAYWRIGHT=/absolute/path/to/node_modules/playwright node scripts/verify-liquid-glass.cjs
SHEETMIND_PLAYWRIGHT=/absolute/path/to/node_modules/playwright node scripts/verify-workflows.cjs
```

## Demonstration

1. Start the desktop app. Generate and upload the three workbooks and four CSVs. Open a workbook and verify Version 1. Check CSV conversion guidance in Data Sources.
2. Open Chat and select the exact sheets each question needs. Start with a single source, then select the sheets for a multi-source analysis.
3. Ask for monthly refund totals deduplicated by `return_id`. Investigate the refund cohort and compare `refunds_by_return_month_cents`.
4. Ask for shipped revenue after discounts and refunds. Sum `OrderItems.net_revenue`, subtract deduplicated refunds, and include each shipped order once even when it has several shipments. Exclude tax. Compare `shipped_net_revenue_after_refunds_cents`.
5. Identify warehouse and product pairs below reorder point in their latest snapshot. Compare `latest_stock_below_reorder` and flag negative stock as an inconsistency.
6. Pin a table or chart to a dashboard. Check the widget title and last successful refresh.
7. Convert `OrderItems.csv` to Excel. Verify the new workbook starts at Version 1 and the original CSV remains available.
8. Edit and publish a workbook that the widget references. Verify Version 2, refresh the widget, and look for the new value. To use the converted copy, pin a new analysis that selects that workbook before editing.
9. Export the refreshed result. Open Exports, preview the generated file, and download it.
10. From Data Sources, download the original and a sheet-specific CSV or JSON. Compare the selected sheet and original bytes.
11. Restore Version 1 into a draft and publish it. Verify Version 3 and continued access to Version 2. Refresh the widget again to see the restored value.
12. Reopen Chat and Settings after restarting. Confirm the context percentage and saved preferences.

### Additional analytical questions

| Question | Sources and reference |
| --- | --- |
| Which products have high revenue and low profit? | Join Products to shipped OrderItems. Compare `products_by_revenue` and `product_profit_cents`. |
| Which products have unusually high return rates? | Deduplicate Returns and divide returned units by shipped units per product. |
| Which customers reduced their year-over-year spending? | Join Customers, Orders, and OrderItems. Compare matched yearly periods with conditional aggregation. |
| Which warehouses carry excess slow-moving stock? | Compare recent shipped units with the latest on-hand count by warehouse and product. |
| Which orders have mismatched payments? | Compare total payments per order to net amount plus tax. Check `payment_mismatch_orders`. |
| How do supplier delays and product returns compare? | Aggregate SupplierDeliveries and product-level returns independently before joining to Suppliers. |
| What are the largest stock changes over time? | Use `LAG` by warehouse and product on the medium or large tier. |
| Which orders reference a missing customer? | Use a left join from Orders and compare `orders_with_unknown_customer`. |

## Performance and AI evaluation

Generate and import the large tier into a fresh workspace. Record import time, initial and repeated query timings, dashboard refresh timings, and UI responsiveness. Include one multi-source CTE and record the tier, seed, sources, query, and machine used.

For model-quality evaluation, configure Ollama or a hosted provider in Settings and run the example questions. Independently verify metrics, filters, joins, and handling of duplicates and missing data before scoring each answer. Keep hosted credentials out of reports and fixtures. The deterministic suite verifies application behavior independently of model quality.

## Troubleshooting

- Only completed imports appear in Sources. An unsuccessful conversion or import has an error state in Data Sources.
- A widget with a missing source retains its last successful result and identifies that result as stale. Remove the widget or pin a replacement query with an available source.
- Conversion preserves leading zeros, long identifiers, and formula-looking text. Unambiguous numbers and ISO dates become Excel values.
- The context indicator describes the last completed response. An empty conversation begins without a reported value.
- Result previews and generated exports follow the configured query row limit. Original and current workbook downloads retain all sheets.
- Use the native desktop application to test Electron and operating-system behavior beyond the browser preview.
