export function localDay(now: Date) {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
}

export function downloadFile({ content, filename }: { content: BlobPart; filename: string }, mime: string) {
  const file = new Blob([content], { type: mime + ';charset=utf-8' });
  const url = URL.createObjectURL(file);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
  } finally {
    // Allow Chrome to start reading the file before releasing the blob.
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
