// Short metadata read/modify/write transactions in the extension's origin. Keeping
// network calls outside the lock lets removal finish during an in-flight refresh.
let pending = Promise.resolve();
export function withSiteMetadataLock<T>(operation: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return navigator.locks.request("ptd-site-metadata", operation);
  const result = pending.then(operation);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}
