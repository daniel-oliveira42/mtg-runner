/** Small layout spill is not worth shrinking the viewport to add controls.
 * availableWidth includes the space temporarily reserved for the arrows. */
export function scrollLimits(width: number, contentWidth: number, left: number, availableWidth = width) {
  const max = Math.max(0, contentWidth - width);
  const overflow = width > 0 && contentWidth - availableWidth > 8;
  return { overflow, previous: overflow && left > 1, next: overflow && max - left > 1 };
}

/** offset metrics describe layout, unlike scrollWidth, which also includes
 * transformed descendants (e.g. a card flying in from another zone). */
export function layoutContentWidth(viewport: HTMLElement): number {
  const layoutLeft = (el: HTMLElement) => {
    let left = 0;
    for (let node: HTMLElement | null = el; node; node = node.offsetParent as HTMLElement | null) left += node.offsetLeft;
    return left;
  };
  const origin = layoutLeft(viewport) + viewport.clientLeft;
  const paddingEnd = parseFloat(getComputedStyle(viewport).paddingRight) || 0;
  let right = viewport.clientWidth;
  const visit = (parent: Element) => {
    for (const child of parent.children) {
      if (!(child instanceof HTMLElement)) continue;
      const style = getComputedStyle(child);
      if (style.display === 'contents') { visit(child); continue; }
      if (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed') continue;
      right = Math.max(right, layoutLeft(child) - origin + child.offsetWidth + paddingEnd);
    }
  };
  visit(viewport);
  return right;
}

export function scrollDestination(width: number, contentWidth: number, left: number, direction: -1 | 1) {
  return Math.max(0, Math.min(Math.max(0, contentWidth - width), left + direction * width * 0.8));
}
