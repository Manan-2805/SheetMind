import { DocH1, DocH2, DocP } from '@/components/docs/MDXComponents';

export default function SettingsOverviewPage() {
  return (
    <div>
      <DocH1>Settings</DocH1>
      <DocH2>Preferences</DocH2>
      <DocP>
        Themes and toggles save as soon as you change them. Valid numeric settings save after you
        pause, leave the field, or press Enter. If a write fails, use Retry beside the save status.
      </DocP>
      <DocH2>Providers and chat instructions</DocH2>
      <DocP>
        Create, test, and save an OpenAI-compatible or Ollama connection in its provider form.
        Select a saved provider to use for new questions. Use Save instructions to apply edits to
        the instructions that accompany future questions.
      </DocP>
    </div>
  );
}
