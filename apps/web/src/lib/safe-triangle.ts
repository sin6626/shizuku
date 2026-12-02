export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface SubmenuBounds {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export const SUBMENU_OPEN_DELAY_MS = 120;
export const SUBMENU_CLOSE_DELAY_MS = 220;

function crossSign(p1: Point2D, p2: Point2D, p3: Point2D): number {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

/**
 * Standard barycentric / half-plane point-in-triangle test (inclusive of edges).
 */
export function isPointInTriangle(
  point: Point2D,
  v1: Point2D,
  v2: Point2D,
  v3: Point2D,
): boolean {
  const d1 = crossSign(point, v1, v2);
  const d2 = crossSign(point, v2, v3);
  const d3 = crossSign(point, v3, v1);

  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

/**
 * Safe Triangle guard for desktop cascading menus (DESIGN.md Module 4):
 * Forms a triangle from the pointer anchor where the submenu opened to the submenu's
 * near-edge top & bottom corners (with a forgiving vertical margin). While the cursor
 * travels inside this triangle toward the submenu, sibling parent items must not steal hover.
 */
export function isPointerInSafeTriangle(
  pointer: Point2D,
  anchor: Point2D,
  submenu: SubmenuBounds,
  side: 'left' | 'right',
  marginPx = 12,
): boolean {
  const nearX = side === 'left' ? submenu.right : submenu.left;
  const topCorner: Point2D = { x: nearX, y: submenu.top - marginPx };
  const bottomCorner: Point2D = { x: nearX, y: submenu.bottom + marginPx };

  if (
    pointer.x >= submenu.left - 4 &&
    pointer.x <= submenu.right + 4 &&
    pointer.y >= submenu.top - marginPx &&
    pointer.y <= submenu.bottom + marginPx
  ) {
    return true;
  }

  return isPointInTriangle(pointer, anchor, topCorner, bottomCorner);
}
