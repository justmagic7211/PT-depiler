import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import path from "node:path";

const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export class BridgeError extends Error {}

export function ipcAddress(id, directory, platform = process.platform) {
  if (!uuidPattern.test(id)) throw new BridgeError("扩展实例 ID 无效。");
  return platform === "win32" ? `\\\\.\\pipe\\ptd-${id}` : path.join(directory, `${id}.sock`);
}

function isListening(address) {
  return new Promise((resolve) => {
    const socket = createConnection(address);
    function finish(connected) {
      socket.destroy();
      resolve(connected);
    }
    socket.once("error", () => finish(false));
    socket.setTimeout(1000, () => finish(false));
    socket.once("connect", () => finish(true));
  });
}

export function requestHost(address, method, params, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const socket = createConnection(address);
    let received = 0;
    const chunks = [];
    const timeout = setTimeout(() => fail("浏览器扩展响应超时。"), timeoutMs);
    function finish() {
      clearTimeout(timeout);
      socket.destroy();
    }
    function fail(message) {
      finish();
      reject(new BridgeError(message));
    }
    socket.once("error", () => fail("无法连接到浏览器扩展。"));
    socket.once("end", () => fail("扩展连接已关闭。"));
    socket.once("connect", () => socket.write(JSON.stringify({ type: "request", id, method, params }) + "\n"));
    socket.on("data", (chunk) => {
      received += chunk.length;
      if (received > 8 * 1024 * 1024) return fail("扩展返回内容过大。");
      const newline = chunk.indexOf(10);
      chunks.push(newline < 0 ? chunk : chunk.subarray(0, newline));
      if (newline < 0) return;
      let response;
      try {
        response = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return fail("扩展响应格式无效。");
      }
      if (response?.type !== "response" || response.id !== id) return fail("扩展响应与当前请求不匹配。");
      if (response.error) {
        return fail(response.error.code === "METHOD_NOT_ALLOWED"
          ? "请安装配套版本的扩展和 ptd-host。"
          : "扩展未能完成此操作，请检查站点或同步配置。");
      }
      finish();
      resolve(response.result);
    });
  });
}

export function createBridge({ instanceId, directory = path.join(homedir(), ".ptd", "instances") } = {}) {
  if (instanceId && !uuidPattern.test(instanceId)) throw new Error("PTD_INSTANCE must be a full instance UUID");
  return async () => {
    let files;
    try {
      files = await readdir(directory, { withFileTypes: true });
    } catch {
      throw new BridgeError("未找到浏览器扩展，请启动浏览器并启用原生通信桥。");
    }
    const candidates = files.filter((file) => file.isFile() && file.name.endsWith(".json"));
    const active = [];
    for (const file of candidates) {
      const id = file.name.slice(0, -5);
      if (!uuidPattern.test(id) || (instanceId && id !== instanceId)) continue;
      try {
        const registry = JSON.parse(await readFile(path.join(directory, file.name), "utf8"));
        if (registry.instanceId !== id) continue;
        // Derive the address locally, never allow registry data to redirect IPC elsewhere.
        const address = ipcAddress(id, directory);
        if (await isListening(address)) active.push(address);
      } catch {
        // Daemon registration and removal can race discovery.
      }
    }
    if (active.length > 1) throw new BridgeError("发现多个浏览器实例，请用 PTD_INSTANCE 指定一个完整实例 ID。");
    if (!active.length) throw new BridgeError("浏览器扩展未连接，请检查浏览器和 ptd-host。");
    return (method, params = null) => requestHost(active[0], method, params);
  };
}
