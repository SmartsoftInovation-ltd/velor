import axiosSecure from "../../hooks/useAxiosSecure";
import type { PathaoSettingsView, PathaoStore, PathaoTestResult } from "./types";

const SETTINGS = "/courier/settings/pathao";

// The backend wraps every success as { statusCode, message, data }.
const unwrap = <T>(res: { data: { data: T } }): T => res.data.data;

export const pathaoApi = {
  settings: async () => unwrap<PathaoSettingsView>(await axiosSecure.get(SETTINGS)),
  saveSettings: async (patch: Record<string, unknown>) => unwrap<PathaoSettingsView>(await axiosSecure.patch(SETTINGS, patch)),
  // A failed test is still HTTP 200 with ok:false, so it is returned, not thrown
  test: async () => unwrap<PathaoTestResult>(await axiosSecure.post(`${SETTINGS}/test`)),
  // cachedAt: when the list was fetched from Pathao (the server caches it)
  stores: async () => unwrap<{ stores: PathaoStore[]; cachedAt: string }>(await axiosSecure.get(`${SETTINGS}/stores`)),
};
