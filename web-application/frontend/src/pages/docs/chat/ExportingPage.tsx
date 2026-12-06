import { DocH1, DocH2, DocP } from '@/components/docs/MDXComponents';

export default function ExportingPage() {
  return (
    <div>
      <DocH1>Exporting Data</DocH1>
      <DocH2>Save query results</DocH2>
      <DocP>
        Use the export action under a result to generate an Excel workbook in Exports. The file
        contains rows up to your configured query result limit.
      </DocP>
      <DocH2>Download a chart</DocH2>
      <DocP>
        Generate a chart in the chart builder, then download it as PNG or SVG. The downloaded image
        is also saved in Exports.
      </DocP>
    </div>
  );
}
