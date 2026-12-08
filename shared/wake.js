// Keep the screen on with the Screen Wake Lock API.
//
// The browser releases the lock when the page is hidden, so this asks again
// each time the page becomes visible. Does nothing where it is not supported.

/**
 * @param {(state: boolean|null) => void} [onChange]  true = on, false = not on, null = not supported
 * @returns {{ release(): void }}
 */
export function keepScreenAwake(onChange) {
  let lock = null;
  let wanted = true;
  async function request() {
    if (!("wakeLock" in navigator) || !wanted || document.visibilityState !== "visible") return;
    if (lock && !lock.released) return;
    try {
      lock = await navigator.wakeLock.request("screen");
      onChange?.(true);
      lock.addEventListener("release", () => onChange?.(false));
    } catch {
      onChange?.(false);
    }
  }
  const onVisible = () => {
    if (document.visibilityState === "visible") request();
  };
  document.addEventListener("visibilitychange", onVisible);
  request();
  if (!("wakeLock" in navigator)) onChange?.(null);
  return {
    release() {
      wanted = false;
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release().catch(() => {});
      lock = null;
    },
  };
}
