export interface ExportFile {
  id: string;
  filename: string;
  format: "xlsx" | "png" | "svg";
  file_size_bytes: number;
  created_at: string;
  source_session_id: string | null;
  source_session_name: string | null;
  source_query_id: string | null;
  source_query_name: string | null;
  title: string;
  available: boolean;
}
