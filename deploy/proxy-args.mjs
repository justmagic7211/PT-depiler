import { pathToFileURL } from "node:url";

// Return browser arguments only. The Node service connects directly to its configured downloaders.
export function proxyArgs(server = "", bypass = "") {
  if (!server) return [];
  const invalid = () => new Error("PTD_PROXY_SERVER must be an HTTP or SOCKS5 proxy address without credentials");
  if (server.length > 300 || !/^(?:http|socks5):\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?\/?$/i.test(server)) throw invalid();
  let endpoint;
  try { endpoint = new URL(server); } catch { throw invalid(); }
  if (!endpoint.hostname || endpoint.port === "0") throw invalid();
  const rules = bypass.split(/[,;]/).map(part => part.trim()).filter(Boolean);
  if (bypass.length > 2048 || rules.some(rule => !/^(?:<local>|[A-Za-z0-9*.:[\]/_-]+)$/.test(rule))) {
    throw new Error("PTD_PROXY_BYPASS must contain hostnames, IP ranges or <local>, separated by commas or semicolons");
  }
  return [`--proxy-server=${endpoint.protocol}//${endpoint.host}`, ...(rules.length ? ["--proxy-bypass-list=" + rules.join(";")] : [])];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    for (const arg of proxyArgs(process.env.PTD_PROXY_SERVER, process.env.PTD_PROXY_BYPASS)) console.log(arg);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
