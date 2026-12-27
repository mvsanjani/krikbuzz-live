const abusiveWords = [
  "bc", "mc", "bhosd", "madarchod", "bhenchod", "behenchod",
  "chutiya", "harami", "randi", "fuck", "shit", "bitch", "bastard"
];

export function normalizeForModeration(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replace(/[@4]/g, "a")
    .replace(/[!1|]/g, "i")
    .replace(/[3]/g, "e")
    .replace(/[5]/g, "s")
    .replace(/[7]/g, "t")
    .replace(/[0]/g, "o");
}

export function isLocallyAbusive(text: string): boolean {
  const normalized = normalizeForModeration(text);
  return abusiveWords.some((word) => normalized.includes(normalizeForModeration(word)));
}
