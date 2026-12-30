// Use the same page classes in the inventory and read reports.
// Check for errors, vector pages (no embedded image) and missing images
// first. An image narrower than 600 px counts as small.
//
// For a rendered page, pure white must be the most common level and cover
// at least 60% of the image. Label other images as scans. Only a fully
// white page is blank. The old cutoff at 128 missed 16 lines of #808080
// text on page 3 of EFTA00758293.
export const classOf = p => p.error ? 'error' : p.vector ? 'vector' : !p.img ? 'error' : p.img[0] < 600 ? 'small'
  : p.bg === 255 && p.white >= 0.6 ? (p.levels > 1 ? 'rendered' : 'blank') : 'scan';
