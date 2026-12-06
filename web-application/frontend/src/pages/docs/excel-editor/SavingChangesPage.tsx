import { DocH1, DocH2, DocP } from '@/components/docs/MDXComponents';

export default function SavingChangesPage() {
  return (
    <div>
      <DocH1>Saving Changes</DocH1>
      <DocP>
        Manual changes and accepted AI edits stay in your draft. Select{' '}
        <strong>Save to file</strong> to publish the workbook and refresh the data available to Chat
        and Dashboards.
      </DocP>
      <DocH2>Version history</DocH2>
      <DocP>
        An upload starts at Version 1. Each successful save with changed content creates the next
        version. Open Version history to preview or download a revision, or restore it into the
        draft. Publish the restored draft to create a new version and retain earlier versions.
      </DocP>
    </div>
  );
}
