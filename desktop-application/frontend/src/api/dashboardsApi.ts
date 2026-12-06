import { isAxiosError } from "axios";
import type { Dashboard, PinRequest } from "@/types/dashboard";
import { apiClient } from "./apiClient";

export function dashboardError(error: unknown): string {
  return isAxiosError(error) && typeof error.response?.data?.detail === "string"
    ? error.response.data.detail
    : "The dashboard request could not be completed.";
}

const root = "/dashboards";

export const dashboardsApi = {
  list: async () => (await apiClient.get<Dashboard[]>(root)).data,
  get: async (id: string) => (await apiClient.get<Dashboard>(`${root}/${id}`)).data,
  create: async (title: string) => (await apiClient.post<Dashboard>(root, { title })).data,
  rename: async (id: string, title: string) =>
    (await apiClient.put<Dashboard>(`${root}/${id}`, { title })).data,
  delete: async (id: string) => apiClient.delete(`${root}/${id}`),
  pin: async (id: string, body: PinRequest) =>
    (await apiClient.post<Dashboard>(id ? `${root}/${id}/pin` : `${root}/pin`, body)).data,
  order: async (id: string, ids: string[]) =>
    (await apiClient.put<Dashboard>(`${root}/${id}/order`, { ids })).data,
  refresh: async (id: string, widget?: string) =>
    (await apiClient.post<Dashboard>(`${root}/${id}${widget ? `/widgets/${widget}` : ""}/refresh`))
      .data,
  renameWidget: async (id: string, widget: string, title: string) =>
    (await apiClient.put<Dashboard>(`${root}/${id}/widgets/${widget}`, { title })).data,
  removeWidget: async (id: string, widget: string) =>
    (await apiClient.delete<Dashboard>(`${root}/${id}/widgets/${widget}`)).data,
  exportWidget: async (id: string, widget: string) =>
    apiClient.post(`${root}/${id}/widgets/${widget}/export`),
};
