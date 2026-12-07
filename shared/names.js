// Gesture ids and readable labels. No browser code, so Node tests can import it.

/** Make a gesture id from a name: "Figure 8!" -> "figure_8". */
export function gestureId(name) {
  return String(name ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^(\d)/, "g_$1")
    .slice(0, 32);
}

/** Make a readable label from a gesture id: "figure_eight" -> "Figure eight". */
export function labelFromId(id) {
  const s = String(id ?? "").replace(/_/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}
