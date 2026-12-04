"""Generate related, synthetic Excel workbooks for manual SheetMind testing."""

from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

OUTPUT_DIR = Path(__file__).resolve().parents[2] / "test-data"

CUSTOMERS = [
    ("C01", "Alder Books", "North", "Retail"),
    ("C02", "Birch Studio", "South", "Business"),
    ("C03", "Cedar Cafe", "North", "Business"),
    ("C04", "Dune Market", "East", "Retail"),
    ("C05", "Elm Works", "West", "Business"),
    ("C06", "Fern Supply", "West", "Retail"),
]
PRODUCTS = [
    ("P01", "Notebook", "Stationery", 10),
    ("P02", "Pen Pack", "Stationery", 6),
    ("P03", "Desk Lamp", "Lighting", 35),
    ("P04", "Floor Lamp", "Lighting", 60),
    ("P05", "Travel Mug", "Kitchen", 14),
    ("P06", "Glass Bottle", "Kitchen", 18),
]
ORDERS = [
    ("O01", "C01", date(2026, 1, 4), "Shipped"),
    ("O02", "C02", date(2026, 1, 9), "Shipped"),
    ("O03", "C03", date(2026, 1, 20), "Shipped"),
    ("O04", "C04", date(2026, 2, 2), "Shipped"),
    ("O05", "C01", date(2026, 2, 13), "Shipped"),
    ("O06", "C05", date(2026, 2, 15), "Cancelled"),
    ("O07", "C06", date(2026, 3, 3), "Shipped"),
    ("O08", "C02", date(2026, 3, 17), "Pending"),
]
ORDER_LINES = [
    ("O01", "P01", 4),
    ("O01", "P02", 2),
    ("O02", "P03", 2),
    ("O02", "P05", 3),
    ("O03", "P02", 5),
    ("O03", "P06", 3),
    ("O04", "P04", 1),
    ("O04", "P01", 6),
    ("O05", "P03", 1),
    ("O05", "P05", 2),
    ("O06", "P04", 2),
    ("O07", "P06", 5),
    ("O07", "P01", 1),
    ("O08", "P02", 10),
]
RETURNS = [
    ("R01", "O01", "P01", date(2026, 1, 8), 1, 10, "Damaged"),
    ("R02", "O03", "P06", date(2026, 1, 25), 1, 18, "Changed mind"),
    ("R03", "O04", "P04", date(2026, 2, 11), 1, 60, "Defective"),
    ("R04", "O07", "P06", date(2026, 3, 5), 2, 36, "Damaged"),
]
WAREHOUSES = [("W01", "North"), ("W02", "South"), ("W03", "East"), ("W04", "West")]


def save_workbook(name, sheets):
    """Write distinctly named sheets with filters, frozen headers, and basic styling."""
    workbook = Workbook()
    workbook.remove(workbook.active)
    for title, columns, rows in sheets:
        sheet = workbook.create_sheet(title)
        sheet.append(columns)
        for row in rows:
            sheet.append(row)
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="1C4E63")
        for index, column in enumerate(columns, start=1):
            sheet.column_dimensions[get_column_letter(index)].width = max(17, len(column) + 4)
    path = OUTPUT_DIR / f"{name}.xlsx"
    workbook.save(path)
    return path


def generate() -> None:
    """Generate six workbooks plus a guide with independently calculated expectations."""
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    prices = {product_id: unit_price for product_id, _, _, unit_price in PRODUCTS}
    inventory = [
        (
            date(2026, 1, 1) + timedelta(days=day),
            warehouse_id,
            product_id,
            (day + warehouse_index * 3 + product_index * 5) % 41,
        )
        for day in range(30)
        for warehouse_index, (warehouse_id, _) in enumerate(WAREHOUSES)
        for product_index, (product_id, *_) in enumerate(PRODUCTS)
    ]
    files = [
        save_workbook(
            "Customers",
            [("Customers", ("customer_id", "customer_name", "region", "segment"), CUSTOMERS)],
        ),
        save_workbook(
            "Products",
            [
                ("Products", ("product_id", "product_name", "category", "unit_price"), PRODUCTS),
                (
                    "Categories",
                    ("category", "department"),
                    [
                        ("Stationery", "Office"),
                        ("Lighting", "Home"),
                        ("Kitchen", "Home"),
                    ],
                ),
            ],
        ),
        save_workbook(
            "Orders", [("Orders", ("order_id", "customer_id", "order_date", "status"), ORDERS)]
        ),
        save_workbook(
            "OrderLines",
            [
                (
                    "OrderLines",
                    ("order_id", "product_id", "quantity", "unit_price"),
                    [
                        (order, product, quantity, prices[product])
                        for order, product, quantity in ORDER_LINES
                    ],
                )
            ],
        ),
        save_workbook(
            "Returns",
            [
                (
                    "Returns",
                    (
                        "return_id",
                        "order_id",
                        "product_id",
                        "return_date",
                        "quantity",
                        "refund_amount",
                        "reason",
                    ),
                    RETURNS,
                )
            ],
        ),
        save_workbook(
            "Inventory",
            [
                (
                    "Inventory",
                    ("snapshot_date", "warehouse_id", "product_id", "on_hand"),
                    inventory,
                ),
                ("Warehouses", ("warehouse_id", "warehouse_region"), WAREHOUSES),
            ],
        ),
    ]
    write_guide(inventory)
    archive = OUTPUT_DIR / "SheetMind-test-data.zip"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as bundle:
        for path in [*files, OUTPUT_DIR / "TEST_GUIDE.md"]:
            bundle.write(path, path.name)


def write_guide(inventory) -> None:
    """Describe join keys, expected answers, and workflows for manual verification."""
    shipped = {
        order: (customer, ordered)
        for order, customer, ordered, status in ORDERS
        if status == "Shipped"
    }
    regions = {customer: region for customer, _, region, _ in CUSTOMERS}
    prices = {product: price for product, _, _, price in PRODUCTS}
    regional_sales = defaultdict(int)
    monthly_sales = defaultdict(int)
    for order, product, quantity in ORDER_LINES:
        if order in shipped:
            customer, ordered = shipped[order]
            regional_sales[regions[customer]] += quantity * prices[product]
            monthly_sales[ordered.month] += quantity * prices[product]
    gross = sum(monthly_sales.values())
    refunds = sum(row[5] for row in RETURNS)
    low_stock = sum(
        snapshot == date(2026, 1, 30) and stock < 10 for snapshot, _, _, stock in inventory
    )
    guide = f"""# SheetMind manual test scripts

Generate this guide and the six synthetic workbooks with `make desktop-test-data`.
Create a disposable local profile and upload all six .xlsx files from this folder.
Wait for import to finish. All prices use USD.

Run the same prompts twice, once with your local Ollama model and once with your
OpenAI-compatible provider. Use **Test connection** in Settings before each run.
Keep provider credentials in Settings. Start a fresh chat for each numbered prompt
and select the sheets named in that prompt through **Sources**.

Record the provider, model, case ID, elapsed time, and outcome. If an answer is wrong
but the request completes and the results render, record a **model mismatch**.
Record an **app failure** for missing controls, silent errors, duplicate messages,
incorrect save/restore behavior, or edits that differ from the preview you accepted.

| Workbook | Sheets and row counts |
| --- | --- |
| Customers | Customers {len(CUSTOMERS)} |
| Products | Products {len(PRODUCTS)}, Categories 3 |
| Orders | Orders {len(ORDERS)} |
| OrderLines | OrderLines {len(ORDER_LINES)} |
| Returns | Returns {len(RETURNS)} |
| Inventory | Inventory {len(inventory)}, Warehouses 4 |

Join Orders to Customers on customer_id and OrderLines to Orders on order_id.
Join Products to OrderLines, Inventory, and Returns on product_id.
Join Returns to OrderLines on both order_id and product_id.
Join Inventory to Warehouses on warehouse_id.

## Easy

- **E1 — Orders:** “Count orders by status.” Expect Shipped 6, Cancelled 1, Pending 1.
- **E2 — Customers:** “List customers in the North region by customer_id, with customer name
  and segment.” Expect C01 Alder Books (Retail), C03 Cedar Cafe (Business).
- **E3 — Products:** “What is the unit_price for P03?” Expect 35.
- **E4 — Inventory:** “Count inventory snapshots with on_hand below 10 on January 30, 2026.”
  Expect {low_stock}.

## Medium

- **M1 — Orders + OrderLines:** “Join order lines to orders on order_id. Sum quantity times
  unit_price for shipped orders only.” Expect ${gross}.
- **M2 — Returns:** “Show total refund_amount for each reason, highest refund total first.”
  Expect Defective 60, Damaged 46, Changed mind 18.
- **M3 — Products + Categories:** “Join Products and Categories by category. Count products
  in each department.” Expect Home 4, Office 2.
- **M4 — Inventory + Warehouses:** “Show the warehouse region and stock on hand for product
  P01 at W01 on January 1 and January 30, 2026. Sort by snapshot date.”
  Expect North 0 and North 29.

## Hard

- **H1 — Orders + OrderLines + Customers:** “Show shipped revenue by customer region.
  Use order-line quantity times unit_price.” Expect
  {", ".join(f"{region} ${sales}" for region, sales in sorted(regional_sales.items()))}.
- **H2 — Orders + OrderLines:** “Show a monthly bar chart of shipped revenue for January
  through March 2026. Use the order date and line prices.”
  Expect Jan ${monthly_sales[1]}, Feb ${monthly_sales[2]}, Mar ${monthly_sales[3]}.
- **H3 — Orders + OrderLines + Returns:** “Show gross shipped sales, total refunds, and net
  sales in one row. Aggregate refunds separately before subtracting.”
  Expect ${gross} gross, ${refunds} refunded, ${gross - refunds} net.
- **H4 — Customers + Orders:** “List customers who never placed a shipped order.
  Include customers with no orders or only cancelled or pending orders.”
  Expect C05 Elm Works only.

## Advanced

- **A1 — Products + Orders + OrderLines + Returns:** “For each product with a return, show
  the product name, shipped units, returned units, and the percentage of shipped units returned.
  Aggregate the shipped and returned units separately by product before joining.
  Sort highest percentage first.” Expect Floor Lamp 1/1 (100%), Glass Bottle 3/8 (37.5%),
  Notebook 1/11 (about 9.09%).
- **A2 — Inventory:** “Show every inventory snapshot. Sort by snapshot_date, warehouse_id,
  and product_id in ascending order.” Expect {len(inventory)} rows. Set Result Row Limit to
  at least {len(inventory)}, page through the table, and export it. Check the first and last
  data rows are visible and the export contains {len(inventory)} data rows.
- **A3 — Customers + Orders:** “For each region, show the number of distinct shipped orders
  and each region's percentage of all shipped orders. Sort by shipped count descending,
  then by region.” Expect North 3 (50%), East 1, South 1, West 1 (about 16.67% each).
- **A4 — Sources and follow-up:** Select only Orders. Ask “Count shipped orders.”
  Then ask “Now show total refunds.” Confirm the source list still shows only Orders and
  that the app does not silently use Returns. Add the Returns sheet and repeat. Expect ${refunds}.

## Excel Editor scripts

Use the named worksheet, preview the edit, and inspect the diff. First **Reject** the
proposal and reopen the workbook to check that the original is intact. Run the prompt
again, **Accept**, and verify the applied cells in **Download copy**. Open **History** and
restore the pre-edit revision before moving on. The other worksheets and header styles
should survive each edit.

| Case | Workbook and sheet | Prompt to paste | What to inspect |
| --- | --- | --- | --- |
| X1 | Customers → Customers | Set the segment of customer C01 to Business. Keep every other cell unchanged. | D2 changes from Retail to Business. |
| X2 | Products → Products | Add 2 to the unit_price of all products, then put a formula in D8 that sums the updated prices in D2 through D7. | D2:D7 become 12, 8, 37, 62, 16, 20. D8 is a real Excel formula, `=SUM(D2:D7)`. Excel calculates 155. |
| X3 | Orders → Orders | Change status to Shipped only for order O08. | D9 changes from Pending to Shipped. |
| X4 | OrderLines → OrderLines | Add a column named line_total. Set each row to quantity multiplied by unit_price. | Column E contains calculated values. E2 is 40, E3 is 12, and E15 is 60. |
| X5 | Returns → Returns | Delete only the row whose return_id is R02. | Exactly one row disappears. R01, R03, and R04 remain in order. |
| X6 | Inventory → Inventory | Increase on_hand by 1 only for warehouse_id W01 and product_id P01. Keep all other rows unchanged. | The 30 matching stock rows each rise by one, including D2 from 0 to 1. |
| X7 | Products → Categories | Append a row with category Accessories and department Office. | A5 is Accessories and B5 is Office. The Products worksheet stays unchanged. |
| X8 | Inventory → Warehouses | Set warehouse_region to Central only for W03. | B4 changes from East to Central. The 720 inventory records stay unchanged. |

**Editor recovery:** On Products, submit “Put a formula in D8.” Expect a clarification
question and no approval buttons. Then send X2. Try previewing with an unsaved manual
edit and verify that the app asks you to save first. Restore the workbook before repeating
the same cases on the other provider.

## Workflow checks

- Run E1 followed by a multi-sheet question. Stop an in-flight request and verify the
  composer recovers. In the disposable profile, temporarily select an invalid model,
  send a question, restore the valid model, and retry the failed turn. Expect one saved question.
- Save H2 and use it in a dashboard widget. Check that the chart and table show the
  same months. Check that an export is available in Artifacts.
- Start a second local profile and verify that it sees none of the first profile's
  workbooks or chats. Switch back and check that they are still present.
- With Ollama running locally, disconnect internet access and open a workbook, review
  a saved result, and run X1. Use a separate online run to check the compatible provider.
- In the disposable profile, open a file or history deletion dialog. Check that Cancel
  has focus. Press Enter on Cancel, then repeat with Escape. Verify the data survives.
  Finally confirm a single deletion and check that only the named item disappears.
"""
    (OUTPUT_DIR / "TEST_GUIDE.md").write_text(guide, encoding="utf-8")


if __name__ == "__main__":
    generate()
