// Does a line fit its text box? Wraps the text with the character widths Unity measured with the game's own fonts
// (unity-report.json "layout", from the Content Check): close to TextMeshPro for Chinese and Japanese, an estimate for
// spaced languages (no kerning).

// can't start a line / can't end a line (TextMeshPro's default line-breaking rules, roughly)
const NO_START = new Set("!%),.:;?]}¢°·’\"†‡›℃∶、。〃〆〕〗〞﹚﹜！＂％＇），．：；？！］｝～」』】〉》〙〛ー‐…—–・ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ”");
const NO_END = new Set("$(£¥·‘\"〈《「『【〔〖〝﹙﹛＄（．［｛￡￥“");
const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;

const plain = (t) => (t ?? "").replace(/\[[^\]]*\]/g, "").replace(/<[^>]*>/g, "");

// → number of lines the text needs in the box
export function countLines(text, box) {
  const adv = (c) => box.advances[c] ?? box.defaultAdvance;
  let lines = 0;
  for (const paragraph of plain(text).split("\n")) {
    lines++;
    // tokens: a word of spaced text, or one CJK character with the punctuation that may not be split from it
    const tokens = [];
    let word = "";
    const flush = () => { if (word) tokens.push(word); word = ""; };
    for (const c of paragraph) {
      if (c === " " || c === "\u3000") {
        flush();
        tokens.push(c);
      } else if (CJK.test(c)) {
        if (NO_START.has(c)) {
          word += c;
          continue;
        }
        if (!(word && NO_END.has(word.at(-1)))) flush();
        word += c;
      } else {
        if (word && CJK.test(word.at(-1)) && !NO_END.has(word.at(-1)) && !NO_START.has(c)) flush();
        word += c;
      }
    }
    flush();
    let x = 0;
    for (const t of tokens) {
      if (t === " " || t === "\u3000") {
        if (x > 0) x += t === " " ? box.space : adv(t);
        continue;
      }
      let w = 0;
      for (const c of t) w += adv(c);
      if (x > 0 && x + w > box.width + 0.5) {
        lines++;
        x = 0;
      }
      // a token wider than the box breaks anywhere
      if (w > box.width) {
        for (const c of t) {
          if (x + adv(c) > box.width + 0.5 && x > 0) { lines++; x = 0; }
          x += adv(c);
        }
      } else x += w;
    }
  }
  return lines;
}

export function fits(text, box) {
  const room = Math.max(1, Math.floor((box.height + 0.5) / Math.max(1, box.lineHeight)));
  const needed = countLines(text, box);
  return { needed, room, ok: needed <= room };
}
