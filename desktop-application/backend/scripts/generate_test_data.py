"""Generate seeded, linked retail workbooks and independent reference outcomes."""

import argparse
import csv
import json
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path
from random import Random

from openpyxl import Workbook

SIZES = {
    "small": (35, 24, 240, 8, 4, 24, 50),
    "medium": (600, 240, 8000, 45, 12, 800, 3500),
    "large": (5000, 1000, 50000, 200, 25, 5000, 50000),
}
OUTPUT = Path(__file__).resolve().parents[2] / "test-data" / "generated"
CATEGORIES = ("Lighting", "Office", "Kitchen", "Garden", "Travel")
REGIONS = ("North", "South", "East", "West", "Central")
START = date(2023, 1, 1)
END = date(2025, 12, 31)


def _cents(value: int) -> str:
    return f"{value // 100}.{value % 100:02}"


def _workbook(path: Path, sheets: dict) -> None:
    workbook = Workbook(write_only=True)
    for name, (columns, rows) in sheets.items():
        sheet = workbook.create_sheet(name)
        sheet.append(columns)
        for row in rows:
            sheet.append(row)
    workbook.save(path)


def _csv(path: Path, columns: tuple, rows: list) -> None:
    with path.open("w", encoding="utf-8", newline="") as target:
        writer = csv.writer(target)
        writer.writerow(columns)
        writer.writerows(rows)


def generate(output: Path, size: str, seed: int) -> dict:
    """Write source files and return reproducible results computed from source records."""
    output.mkdir(parents=True, exist_ok=True)
    random = Random(seed)
    (
        customer_count,
        product_count,
        order_count,
        supplier_count,
        warehouse_count,
        return_count,
        stock_count,
    ) = SIZES[size]
    customers = [
        (
            f"C{i:05}",
            f"{('Søren', '吉田', 'Renée', 'Muñoz')[i % 4]} {i}",
            REGIONS[i % len(REGIONS)],
            f"{i % 999:05}",
            "" if i % 31 == 0 else ("Wholesale" if i % 6 == 0 else "Retail"),
        )
        for i in range(customer_count)
    ]
    suppliers = [
        (f"S{i:04}", f"Supplier {i:03}", REGIONS[i % len(REGIONS)], 3 + i % 11)
        for i in range(supplier_count)
    ]
    warehouses = [
        (f"W{i:03}", f"Warehouse {i:02}", None if i % 19 == 0 else REGIONS[i % len(REGIONS)])
        for i in range(warehouse_count)
    ]
    products = []
    for i in range(product_count):
        retail_cents = random.randint(450, 85000)
        cost = retail_cents * random.randint(35, 92) // 100
        products.append(
            (
                f"P{i:05}",
                f"{i:07}",
                f"{CATEGORIES[i % 5]} model {i}",
                CATEGORIES[i % 5],
                suppliers[i % supplier_count][0],
                retail_cents,
                cost,
            )
        )

    orders = []
    items = []
    payments = []
    shipments = []
    lines_by_order = {}
    expected_invoice = {}
    months = defaultdict(int)
    gross_by_product = defaultdict(int)
    costs_by_product = defaultdict(int)
    calendar = [(START + timedelta(days=day)) for day in range((END - START).days + 1)]
    order_dates = random.choices(
        calendar, weights=[2 if day.month in (11, 12) else 1 for day in calendar], k=order_count
    )
    for i, ordered in enumerate(sorted(order_dates)):
        order_id = f"O{i:07}"
        customer = customers[int(random.betavariate(1.2, 3.2) * customer_count)]
        warehouse = warehouses[i % warehouse_count][0]
        status = "Cancelled" if i % 23 == 0 else "Pending" if i % 37 == 0 else "Shipped"
        orders.append((order_id, customer[0], ordered, status, warehouse))
        lines_by_order[order_id] = []
        invoice = 0
        for line in range(1 + i % 5):
            product = products[int(random.betavariate(1.1, 2.7) * product_count)]
            units = random.randint(1, 4) if customer[-1] != "Wholesale" else random.randint(3, 10)
            price = product[5]
            gross = price * units
            discount = gross * random.choice((0, 0, 5, 10, 15, 25)) // 100
            net = gross - discount
            tax = (net * 8 + 50) // 100
            item_id = f"I{i:07}-{line}"
            items.append(
                (
                    item_id,
                    order_id,
                    product[0],
                    units,
                    _cents(price),
                    _cents(discount),
                    _cents(tax),
                    _cents(net),
                )
            )
            lines_by_order[order_id].append((item_id, product[0], units, net))
            invoice += net + tax
            if status == "Shipped":
                months[ordered.strftime("%Y-%m")] += net
                gross_by_product[product[0]] += net
                costs_by_product[product[0]] += product[6] * units
        if status == "Shipped":
            expected_invoice[order_id] = invoice
            paid = invoice + (83 if i % 89 == 0 else 0)
            splits = [paid // 2, paid - paid // 2] if i % 13 == 0 else [paid]
            for index, amount in enumerate(splits):
                payments.append(
                    (
                        f"PY{i:07}-{index}",
                        order_id,
                        ordered,
                        ("card", "credit")[index],
                        _cents(amount),
                    )
                )
            mailed = ordered + timedelta(days=1)
            promised = mailed + timedelta(days=5)
            for index in range(2 if i % 11 == 0 and len(lines_by_order[order_id]) > 1 else 1):
                delivered = mailed + timedelta(days=12 if i % 17 == 0 else random.randint(2, 5))
                shipments.append(
                    (f"SH{i:07}-{index}", order_id, warehouse, mailed, promised, delivered)
                )

    returns = []
    refund_counts = Counter()
    shipped = [order for order in orders if order[3] == "Shipped"]
    winter = [order for order in shipped if date(2025, 11, 1) <= order[2] <= date(2025, 11, 30)]
    spike = random.sample(winter, min(len(winter), return_count // 3))
    excluded = {order[0] for order in spike}
    cohorts = spike + random.sample(
        [order for order in shipped if order[0] not in excluded], return_count - len(spike)
    )
    for index, (order_id, _, ordered, *_rest) in enumerate(cohorts):
        item, product, units, net = random.choice(lines_by_order[order_id])
        count = random.randint(1, units)
        refunded = net * count // units
        return_date = ordered + timedelta(days=random.randint(4, 23))
        values = (
            f"R{index:06}",
            item,
            order_id,
            product,
            return_date,
            count,
            _cents(refunded),
            ("Damaged, transit", "Wrong item", 'Size "as listed"', "Changed mind\nUnopened")[
                index % 4
            ],
        )
        returns.append(values)
        months[ordered.strftime("%Y-%m")] -= refunded
        refund_counts[return_date.strftime("%Y-%m")] += refunded
    returns.append(returns[0])

    vendor_deliveries = []
    inventory = []
    for i in range(stock_count):
        position = i % (warehouse_count * product_count)
        warehouse = warehouses[position % warehouse_count][0]
        product = products[(position // warehouse_count) % product_count][0]
        snapshot = date(2025, 10, 1) + timedelta(days=i // (warehouse_count * product_count) * 14)
        quantity = (i * 17 + random.randrange(29)) % 240
        if i % 101 == 0:
            quantity = -3
        reorder = 10 + i % 25
        inventory.append((f"INV{i:07}", warehouse, product, snapshot, quantity, reorder))
    for i, supplier in enumerate(suppliers):
        promised = date(2025, 7, 1) + timedelta(days=i % 25)
        vendor_deliveries.append((supplier[0], promised, promised + timedelta(days=i % 9 - 3)))
    customers_with_no_order = len({row[0] for row in customers} - {row[1] for row in orders})
    lookup_error = ("O-UNLINKED", "C-MISSING", date(2025, 12, 31), "Pending", warehouses[0][0])
    orders.append(lookup_error)

    frames = {
        "Customers": (
            ("customer_id", "customer_name", "region", "postal_code", "segment"),
            customers,
        ),
        "Products": (
            (
                "product_id",
                "sku",
                "product_name",
                "category",
                "supplier_id",
                "unit_price",
                "unit_cost",
            ),
            [(*row[:5], row[5] / 100, row[6] / 100) for row in products],
        ),
        "Orders": (("order_id", "customer_id", "order_date", "status", "warehouse_id"), orders),
        "OrderItems": (
            (
                "order_item_id",
                "order_id",
                "product_id",
                "quantity",
                "unit_price",
                "discount",
                "tax",
                "net_revenue",
            ),
            items,
        ),
        "Returns": (
            (
                "return_id",
                "order_item_id",
                "order_id",
                "product_id",
                "return_date",
                "quantity",
                "refund_amount",
                "reason",
            ),
            returns,
        ),
        "Suppliers": (("supplier_id", "supplier_name", "region", "lead_days"), suppliers),
        "SupplierDeliveries": (
            ("supplier_id", "promised_date", "delivered_date"),
            vendor_deliveries,
        ),
        "Warehouses": (("warehouse_id", "warehouse_name", "warehouse_region"), warehouses),
        "InventorySnapshots": (
            (
                "snapshot_id",
                "warehouse_id",
                "product_id",
                "snapshot_date",
                "on_hand",
                "reorder_point",
            ),
            inventory,
        ),
        "Payments": (("payment_id", "order_id", "paid_date", "method", "amount"), payments),
        "Shipments": (
            (
                "shipment_id",
                "order_id",
                "warehouse_id",
                "shipped_at",
                "promised_date",
                "delivered_date",
            ),
            shipments,
        ),
    }
    for file, names in {
        "Sales.xlsx": ("Customers", "Orders"),
        "Catalog.xlsx": ("Products", "Suppliers", "SupplierDeliveries"),
        "Inventory.xlsx": ("Warehouses", "InventorySnapshots"),
    }.items():
        _workbook(output / file, {name: frames[name] for name in names})
    for name in ("OrderItems", "Returns", "Payments", "Shipments"):
        _csv(output / f"{name}.csv", *frames[name])

    payment_totals = defaultdict(int)
    for _, order_id, _, _, amount in payments:
        payment_totals[order_id] += int(amount.replace(".", ""))
    latest_stock = {
        (warehouse, product): (on_hand, reorder)
        for _, warehouse, product, _, on_hand, reorder in inventory
    }
    stock_risk = [
        [warehouse, product, on_hand, reorder]
        for (warehouse, product), (on_hand, reorder) in sorted(latest_stock.items())
        if 0 <= on_hand < reorder
    ]
    results = {
        "tier": size,
        "seed": seed,
        "counts": {name: len(values[1]) for name, values in frames.items()},
        "shipped_orders": len(shipped),
        "shipped_net_revenue_after_refunds_cents": sum(months.values()),
        "shipped_net_revenue_by_order_month_cents": dict(sorted(months.items())),
        "refunds_by_return_month_cents": dict(sorted(refund_counts.items())),
        "duplicate_returns": len(returns) - len({row[0] for row in returns}),
        "payment_mismatch_orders": sorted(
            key for key, expected in expected_invoice.items() if payment_totals[key] != expected
        ),
        "products_by_revenue": [
            key
            for key, _ in sorted(gross_by_product.items(), key=lambda item: (-item[1], item[0]))[
                :10
            ]
        ],
        "product_profit_cents": {
            key: gross - costs_by_product[key] for key, gross in sorted(gross_by_product.items())
        },
        "customers_without_orders": customers_with_no_order,
        "orders_with_unknown_customer": [lookup_error[0]],
        "latest_stock_below_reorder": stock_risk,
        "negative_inventory_snapshots": sum(item[4] < 0 for item in inventory),
        "blank_warehouse_regions": sum(row[2] is None for row in warehouses),
    }
    (output / "expected.json").write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--size", choices=SIZES, default="small")
    parser.add_argument("--seed", type=int, default=20251206)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    destination = args.output or OUTPUT / args.size
    summary = generate(destination, args.size, args.seed)
    print(f"Generated {sum(summary['counts'].values()):,} records in {destination}")
