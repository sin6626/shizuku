/**
 * Every picture from the public bucket loads as a CORS request without credentials.
 *
 * The bucket answers with `Vary: Origin`, so a plain `<img>` (no Origin header) and the CORS `fetch` that copies a
 * picture (lib/clipboard.ts) are two different cached copies: copying used to download the picture on show a second
 * time. Loaded the same way everywhere, copying finds it in the browser cache. It has to be everywhere a public
 * picture loads, or one address ends up cached twice. The bucket's CORS rules are already required for copying
 * (docs/deployment.md). The private library loads from the private bucket and other image hosts, which need not
 * allow it, and copies originals that are never on screen, so it stays as it was.
 */
export const PUBLIC_IMAGE_CORS = 'anonymous' as const;
