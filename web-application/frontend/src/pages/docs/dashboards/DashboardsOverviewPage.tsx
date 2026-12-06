import { DocH1, DocH2, DocP } from '@/components/docs/MDXComponents';

export default function DashboardsOverviewPage() {
  return (
    <div>
      <DocH1>Dashboards</DocH1>
      <DocP>Save an analysis you use regularly and refresh it when your source data changes.</DocP>
      <DocH2>Pin an analysis</DocH2>
      <DocP>
        Select <strong>Pin to dashboard</strong> on a chat result or saved query. Choose a dashboard
        or enter a name to create one. A widget can display a table, a single numeric result, or a
        chart with selected axes.
      </DocP>
      <DocH2>Refresh and export</DocH2>
      <DocP>
        Save your source edits, then refresh one widget or the whole dashboard. Refresh uses the
        stored query and source selection without making an AI request. Widgets retain their last
        successful refresh time and mark unavailable sources or stale results. Use
        <strong> Export result</strong> to save a spreadsheet copy in Exports.
      </DocP>
    </div>
  );
}
