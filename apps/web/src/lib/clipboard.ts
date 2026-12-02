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

async function convertBlobToPngBlob(sourceBlob: Blob): Promise<Blob> {
  if (sourceBlob.type === 'image/png') {
    return sourceBlob;
  }

  if (typeof document === 'undefined') {
    throw new Error('当前环境不支持图片格式转换');
  }

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(sourceBlob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('无法初始化画布上下文');
      }
      ctx.drawImage(bitmap, 0, 0);
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('PNG 编码失败'));
          }
        }, 'image/png');
      });
    } finally {
      bitmap.close();
    }
  }

  const objectUrl = URL.createObjectURL(sourceBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = objectUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法初始化画布上下文');
    }
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('PNG 编码失败'));
        }
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function fetchImageAsPngBlob(imageUrl: string): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(imageUrl, {
      mode: 'cors',
      credentials: 'omit',
    });
  } catch {
    throw new Error('跨域获取图片失败，请检查存储桶 CORS 配置或网络连接');
  }

  if (!response.ok) {
    throw new Error(`图片获取失败（HTTP ${response.status}）`);
  }

  const rawBlob = await response.blob();
  if (rawBlob.size === 0) {
    throw new Error('图片内容为空，无法复制');
  }

  return convertBlobToPngBlob(rawBlob);
}

/**
 * Fetches a display image via CORS, converts to PNG Blob, and writes to system clipboard via ClipboardItem.
 * Never silently swallows fetch/CORS/clipboard permission errors.
 */
export async function copyImageUrlToClipboard(imageUrl: string): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error('当前浏览器不支持直接复制图片到剪贴板');
  }

  let fetchFailure: Error | null = null;
  const pngPromise = fetchImageAsPngBlob(imageUrl).catch((err: unknown) => {
    fetchFailure = err instanceof Error ? err : new Error('获取图片失败，无法复制');
    throw fetchFailure;
  });

  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'image/png': pngPromise,
      }),
    ]);
    return;
  } catch (initialErr: unknown) {
    if (fetchFailure) {
      throw fetchFailure;
    }
    // Fallback for environments where ClipboardItem rejects Promise<Blob> directly
    let resolvedBlob: Blob;
    try {
      resolvedBlob = await pngPromise;
    } catch {
      throw fetchFailure ?? new Error('获取图片失败，无法复制');
    }

    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'image/png': resolvedBlob,
        }),
      ]);
      return;
    } catch (fallbackErr: unknown) {
      const err = fallbackErr ?? initialErr;
      if (err instanceof Error && err.message.trim().length > 0) {
        throw new Error(`剪贴板写入失败：${err.message}`);
      }
      throw new Error('剪贴板权限受限，无法写入图片');
    }
  }
}
