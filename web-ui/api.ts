import { ref } from "vue";

export interface Site {
  id: string;
  name: string;
  offline: boolean;
  allowSearch: boolean;
  configuredFields: string[];
}
export interface CatalogEntry {
  id: string;
  name: string;
  hosts: string[];
  inputFields: { name: string; label: string; hint: string; required: boolean }[];
}
export interface Session {
  authenticated: boolean;
  csrf?: string;
}

export const authenticated = ref(false);
let csrf = "";
let generation = 0;

export function setSession(session: Session) {
  generation++;
  csrf = session.csrf ?? "";
  authenticated.value = session.authenticated;
}

export async function api<T>(path: string, body?: object): Promise<T> {
  const started = generation;
  let response: Response;
  try {
    response = await fetch("/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    throw new Error("无法连接 Web 服务，请检查网络连接后重试。");
  }
  const data = await response.json().catch(() => null);
  if (started !== generation) throw new Error("会话已更改，请重新操作。");
  if (!response.ok) {
    if (response.status === 401 && path !== "login") setSession({ authenticated: false });
    throw new Error(typeof data?.error === "string" ? data.error : "请求失败（HTTP " + response.status + "）");
  }
  return data;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请重试。";
}
