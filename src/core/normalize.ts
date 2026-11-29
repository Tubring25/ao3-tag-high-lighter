// Both rule patterns and AO3 tag text go through this, so a rule written one way
// still finds the common spelling variants (D021).
export function normalizeTagText(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    // Only Latin diacritics: dropping marks from kana or Cyrillic would merge distinct letters.
    .replace(/([a-z])[̀-ͯ]+/g, "$1")
    .normalize("NFC")
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[-_‐-—]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
