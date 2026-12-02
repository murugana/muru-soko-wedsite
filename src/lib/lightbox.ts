/** Pure helpers for the home page photo lightbox (src/components/StoryPhotos.tsx). */

/** Index `i` wrapped into 0…n-1 (prev on the first photo goes to the last). */
export function wrapIndex(i: number, n: number): number {
  return n > 0 ? ((i % n) + n) % n : 0;
}

/** Minimum horizontal travel (px) for a swipe. */
export const SWIPE_MIN_PX = 50;

/**
 * A pointer gesture's direction: `1` = next (swiped left), `-1` = previous (swiped right), `0` = not a swipe
 * (too short, or more vertical than horizontal).
 */
export function swipeDirection(dx: number, dy: number, min = SWIPE_MIN_PX): -1 | 0 | 1 {
  if (Math.abs(dx) < min || Math.abs(dx) <= Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/**
 * Where an `object-fit: contain` image actually paints inside its box (relative to the box's top-left).
 * Lets a tap on the letterbox around the photo close the lightbox while a tap on the photo does not.
 */
export function containRect(
  boxWidth: number,
  boxHeight: number,
  naturalWidth: number,
  naturalHeight: number,
): { x: number; y: number; width: number; height: number } {
  if (!naturalWidth || !naturalHeight || !boxWidth || !boxHeight) return { x: 0, y: 0, width: boxWidth, height: boxHeight };
  const scale = Math.min(boxWidth / naturalWidth, boxHeight / naturalHeight);
  const width = naturalWidth * scale;
  const height = naturalHeight * scale;
  return { x: (boxWidth - width) / 2, y: (boxHeight - height) / 2, width, height };
}
