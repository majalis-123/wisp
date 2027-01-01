/** iPads report themselves as Macs, but Macs have no touch screen. */
export function isIosDevice(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent ?? "") ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}
