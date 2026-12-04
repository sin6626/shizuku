/**
 * Lies under an open menu, over everything else. The click that closes the menu ends here,
 * so it cannot also open the picture that happens to be under the pointer.
 */
export function ClickAway({ onClick }: { readonly onClick: () => void }) {
  return <div data-testid="click-away" className="fixed inset-0 z-30" onClick={onClick} />;
}
