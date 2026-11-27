/**
 * Client-side image compression utility.
 * Converts images to WebP at specified quality and max dimensions.
 */

export interface CompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number; // 0 to 1
  format?: 'image/webp' | 'image/jpeg';
}

const DEFAULT_OPTIONS: CompressionOptions = {
  maxWidth: 1600,
  maxHeight: 1600,
  quality: 1.0, // As requested by user (100% Quality)
  format: 'image/webp'
};

/**
 * Compresses an image file or blob and returns a new Blob.
 */
export async function compressImage(
  file: File | Blob, 
  options: CompressionOptions = {}
): Promise<Blob> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  
  // Only compress images
  if (file instanceof File && !file.type.startsWith('image/')) {
    return file;
  }
  if (!(file instanceof File) && !file.type.startsWith('image/')) {
    return file;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (blob: Blob) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(blob);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      reject(err);
    };

    const timeoutId = setTimeout(() => {
      finishReject(new Error('Image compression timed out'));
    }, 8000);

    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;

          // Resize logic
          if (opts.maxWidth && width > opts.maxWidth) {
            height = (opts.maxWidth / width) * height;
            width = opts.maxWidth;
          }
          if (opts.maxHeight && height > opts.maxHeight) {
            width = (opts.maxHeight / height) * width;
            height = opts.maxHeight;
          }

          canvas.width = Math.max(1, Math.round(width));
          canvas.height = Math.max(1, Math.round(height));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finishReject(new Error('Could not get canvas context'));
            return;
          }

          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          canvas.toBlob(
            (blob) => {
              if (blob) {
                finishResolve(blob);
              } else if (opts.format !== 'image/jpeg') {
                // Fallback to JPEG when WebP encoding is unsupported in older mobile WebViews
                canvas.toBlob(
                  (jpegBlob) => {
                    if (jpegBlob) finishResolve(jpegBlob);
                    else finishReject(new Error('Canvas toBlob failed'));
                  },
                  'image/jpeg',
                  opts.quality
                );
              } else {
                finishReject(new Error('Canvas toBlob failed'));
              }
            },
            opts.format,
            opts.quality
          );
        } catch (err) {
          finishReject(err instanceof Error ? err : new Error('Image processing failed'));
        }
      };
      img.onerror = () => finishReject(new Error('Image load failed'));
      img.onabort = () => finishReject(new Error('Image load aborted'));
      img.src = e.target?.result as string;
    };
    reader.onerror = () => finishReject(new Error('File read failed'));
    reader.onabort = () => finishReject(new Error('File read aborted'));
    reader.readAsDataURL(file);
  });
}
