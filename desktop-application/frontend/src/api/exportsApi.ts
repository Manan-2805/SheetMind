import type { ResultTable } from "@/types/ChatMessage";
import type { ExportFile } from "@/types/Export";
import { downloadBlob } from "@/utils/downloadBlob";
import { apiClient } from "./apiClient";

export async function listExports() {
  return (await apiClient.get<ExportFile[]>("/exports")).data;
}

export async function renameExport(id: string, title: string) {
  return (await apiClient.put<ExportFile>(`/exports/${id}`, { title })).data;
}

export async function deleteExports(ids: string[]) {
  await apiClient.post("/exports/delete", { ids });
}

export async function getExportData(id: string) {
  return (await apiClient.get<ResultTable>(`/exports/${id}/data`)).data;
}

export async function getExportBlob(id: string) {
  return (await apiClient.get<Blob>(`/exports/${id}/download`, { responseType: "blob" })).data;
}

export async function downloadExport(file: ExportFile) {
  downloadBlob(await getExportBlob(file.id), file.filename);
}
