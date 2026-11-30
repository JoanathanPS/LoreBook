/**
 * Models cite in several shapes: [1], 【1】, 【1†L4-L9】, [1†source]. The app
 * understands only [n], so everything is folded to that before rendering,
 * finding cited sources, copying or reading aloud.
 */
export function normalizeCitations(text: string): string {
  return text.replace(/【\s*(\d{1,3})(?:†[^】]*)?\s*】/g, "[$1]").replace(/\[(\d{1,3})†[^\]]*\]/g, "[$1]");
}
