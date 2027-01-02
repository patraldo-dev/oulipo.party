// Brings a page's first element under a selector into view when it does not
// stand whole in it — the least way that shows it — and moves nothing when it
// does. For whatever a touch just brought to light under the hand (Ruleta's
// hint, 2027-01-02): on a telephone its block may begin a few pixels under the
// fold, when the day's phrase takes the tiles a line further down. Whoever asks
// for no movement of the page is taken at their word.
/** @param {string} selector */
export async function intoView(selector) {
    const block = document.querySelector(selector);
    if (!(block instanceof HTMLElement)) return false;
    const box = block.getBoundingClientRect();
    if (box.top >= 0 && box.bottom <= window.innerHeight) return false;
    block.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return true;
}
