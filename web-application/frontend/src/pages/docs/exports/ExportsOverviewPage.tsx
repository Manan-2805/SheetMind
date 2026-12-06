import { DocH1, DocH2, DocP } from '@/components/docs/MDXComponents';

export default function ExportsOverviewPage() {
  return (
    <div>
      <DocH1>Exports</DocH1>
      <DocP>
        Exports stores generated files from Chat, Saved Queries, and Dashboards. You can return to
        an Excel result or a chart image and see the file type, size, creation date, and origin when
        available.
      </DocP>
      <DocH2>Find and manage files</DocH2>
      <DocP>
        Search by name or filter by format. Preview, download, or rename a file, or select several
        files to delete together. A missing file is marked unavailable. Go to Data Sources for
        original uploads or current workbook copies.
      </DocP>
    </div>
  );
}
