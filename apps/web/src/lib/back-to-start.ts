/**
 * Back to where the wall starts: the top of the page, or the hall's left end (the hall walks sideways in itself).
 * Smooth unless the visitor asked for reduced motion.
 */
export function backToStart(reduced: boolean): void {
  const behavior = reduced ? 'auto' : 'smooth';
  const hall = document.querySelector('.sz-hall');
  if (hall) {
    hall.scrollTo({ left: 0, behavior });
  } else {
    window.scrollTo({ top: 0, behavior });
  }
}
