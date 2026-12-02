/**
 * Copies plain text to the system clipboard. Rejects cleanly on permission/environment failure
 * so callers always report real feedback instead of silently swallowing errors.
 */
export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to execCommand fallback for non-HTTPS loopback or restricted contexts.
    }
  }

  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    try {
      textarea.select();
      const copied = document.execCommand('copy');
      if (copied) {
        return;
      }
    } finally {
      document.body.removeChild(textarea);
    }
  }

  throw new Error('无法写入剪贴板，请手动复制链接');
}
