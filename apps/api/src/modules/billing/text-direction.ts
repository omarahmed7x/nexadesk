import bidiFactory from 'bidi-js';

const bidi = bidiFactory();

export interface VisualRun {
  /** The run's characters in logical order: the shaper needs them that way. */
  text: string;
  rtl: boolean;
}

/**
 * Orders a mixed Arabic/Latin string the way it has to be drawn left to right.
 *
 * The PDF shaper (fontkit, behind pdfkit) joins Arabic letters correctly but lays the
 * string out in logical order, so "فاتورة رقم INV-2026-0001" would print the number on the
 * wrong side of the words. This runs the Unicode bidirectional algorithm over the string
 * and returns the runs in visual order, each run still in logical order so its letters
 * keep joining. Drawing the runs one after another gives a correct line.
 */
/** Brackets and similar characters take their mirrored form when they sit in right-to-left text. */
function mirror(text: string): string {
  return Array.from(text)
    .map((character) => bidi.getMirroredCharacter(character) ?? character)
    .join('');
}

const STRONG_RTL = /[\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;

export function visualRuns(text: string, base: 'rtl' | 'ltr' = 'rtl'): VisualRun[] {
  if (!text) return [];
  // A line with no Arabic in it is laid out left to right whatever the document language
  // is: an invoice number or an amount must not come back word by word in reverse.
  const direction = STRONG_RTL.test(text) ? base : 'ltr';
  const levels = bidi.getEmbeddingLevels(text, direction);
  const order = Array.from({ length: text.length }, (_, index) => index);
  for (const segment of bidi.getReorderSegments(text, levels)) {
    const start = segment[0] as number;
    const end = segment[1] as number;
    for (let left = start, right = end; left < right; left += 1, right -= 1) {
      const swap = order[left] as number;
      order[left] = order[right] as number;
      order[right] = swap;
    }
  }

  const runs: VisualRun[] = [];
  let index = 0;
  while (index < order.length) {
    const level = levels.levels[order[index] as number] as number;
    const direction = ((order[index + 1] as number) ?? (order[index] as number)) - (order[index] as number);
    let end = index + 1;
    while (
      end < order.length &&
      (levels.levels[order[end] as number] as number) === level &&
      Math.abs((order[end] as number) - (order[end - 1] as number)) === 1 &&
      Math.sign((order[end] as number) - (order[end - 1] as number)) === Math.sign(direction)
    ) {
      end += 1;
    }
    const positions = order.slice(index, end);
    const from = Math.min(...(positions as number[]));
    const to = Math.max(...(positions as number[]));
    const slice = text.slice(from, to + 1);
    const rtl = level % 2 === 1;
    runs.push({ text: rtl ? mirror(slice) : slice, rtl });
    index = end;
  }
  return runs;
}
