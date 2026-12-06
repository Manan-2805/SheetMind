import axios, { type AxiosResponse } from "axios";

import type { DataSource, DataSourcePreview } from "@/types/DataSource";
import { downloadBlob } from "@/utils/downloadBlob";

import { apiClient as client } from "./apiClient";

interface ApiError {
  status: number;
  message: string;
}

function handleError(error: unknown): never {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status ?? 0;
    const message =
      error.response?.data?.detail ??
      error.response?.data?.message ??
      error.message ??
      "An unexpected error occurred";
    throw { status, message } satisfies ApiError;
  }
  throw { status: 0, message: "Network error" } satisfies ApiError;
}

export async function getDataSources(): Promise<DataSource[]> {
  try {
    const res: AxiosResponse<DataSource[]> = await client.get("/data-sources");
    return res.data;
  } catch (error) {
    handleError(error);
  }
}

export async function uploadFile(file: File): Promise<DataSource> {
  try {
    const form = new FormData();
    form.append("file", file);
    const res: AxiosResponse<DataSource> = await client.post("/data-sources/upload", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return res.data;
  } catch (error) {
    handleError(error);
  }
}

export async function deleteDataSource(id: string): Promise<void> {
  try {
    await client.delete(`/data-sources/${id}`);
  } catch (error) {
    handleError(error);
  }
}

export async function getDataSourcePreview(id: string, sheet?: string): Promise<DataSourcePreview> {
  try {
    const params = sheet ? `?sheet=${encodeURIComponent(sheet)}` : "";
    const res: AxiosResponse<DataSourcePreview> = await client.get(
      `/data-sources/${id}/preview${params}`
    );
    return res.data;
  } catch (error) {
    handleError(error);
  }
}

export async function uploadFromUrl(url: string): Promise<DataSource> {
  try {
    const res: AxiosResponse<DataSource> = await client.post("/data-sources/upload-from-url", {
      url,
    });
    return res.data;
  } catch (error) {
    handleError(error);
  }
}

export type SourceFormat = "original" | "current" | "xlsx" | "csv" | "json";

export async function downloadSource(source: DataSource, format: SourceFormat, sheetId?: string) {
  try {
    const response = await client.get<Blob>(`/data-sources/${source.id}/download`, {
      params: { format, sheet_id: sheetId },
      responseType: "blob",
    });
    const filename = source.original_filename;
    const sheet = source.sheets.find(({ id }) => id === sheetId);
    const name =
      format === "original" || format === "current"
        ? filename
        : `${filename.replace(/\.[^.]+$/, "")}${sheet ? ` - ${sheet.sheet_name}` : ""}.${format}`;
    downloadBlob(response.data, name);
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
      const body = await error.response.data.text();
      let description: string;
      try {
        description = JSON.parse(body).detail;
      } catch {
        description = body;
      }
      throw new Error(description || "The download could not be prepared.");
    }
    handleError(error);
  }
}

export async function convertSource(id: string): Promise<DataSource> {
  try {
    return (await client.post<DataSource>(`/data-sources/${id}/convert`)).data;
  } catch (error) {
    handleError(error);
  }
}
