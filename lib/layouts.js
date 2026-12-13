// Clip Editor layout modes. Each maps to render options /api/rerender already accepts.
// fill  = crop to fill the frame (default, keeps the speaker centered)
// fit   = whole frame over a blurred copy of itself (nothing cut off)
// fit_black = whole frame with black bars
// split = left half of a wide video on top, right half below (two people side by side -> stacked)
// Manual crop / "remove the other speaker" uses the crop box (userCrop) on top of any layout.

export const LAYOUTS = [
  { id: 'fill', name: 'Fill', hint: 'Zooms in so the video fills the whole screen. The AI keeps the speaker in frame.', bg: '' },
  { id: 'fit', name: 'Fit', hint: 'Shows the whole video with a soft blurred background, so nothing gets cut off.', bg: 'blur' },
  { id: 'fit_black', name: 'Fit (black)', hint: 'Shows the whole video with black bars above and below.', bg: 'black' },
  { id: 'split', name: 'Split', hint: 'For two people side by side: puts the left person on top and the right person on the bottom.', bg: 'split' },
];

export const RENDER_BGS = ['blur', 'black', 'split'];

export function layoutById(id) { return LAYOUTS.find(l => l.id === id) || LAYOUTS[0]; }

// The bg value to send for a layout; layouts only change vertical (9:16) clips.
export function layoutBg(id, vertical = true) {
  if (!vertical) return '';
  return layoutById(id).bg;
}

// Map a saved bg back to a layout id (for clips edited before).
export function layoutFromBg(bg) {
  return (LAYOUTS.find(l => l.bg && l.bg === bg) || LAYOUTS[0]).id;
}
