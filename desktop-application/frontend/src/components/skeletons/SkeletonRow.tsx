import { SkeletonText } from "./SkeletonText";

const COLUMNS = { name: "25%", type: "15%", size: "20%", status: "15%", date: "25%" };

export function SkeletonRow() {
  return (
    <tr>
      {Object.entries(COLUMNS).map(([column, width]) => (
        <td
          key={column}
          className="px-3 py-2"
          style={{ borderBottom: "1px solid var(--color-border-subtle)" }}
        >
          <SkeletonText width={width} height="13px" />
        </td>
      ))}
    </tr>
  );
}
