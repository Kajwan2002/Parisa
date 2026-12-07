/**
 * Hand a generated file to the user. On iOS this opens the share sheet, which
 * is the only way to get a file into Files, Mail or a chat from a web app;
 * everywhere else it downloads.
 */
export async function shareOrDownload(
  filename: string,
  mime: string,
  text: string,
  title: string,
): Promise<'shared' | 'downloaded'> {
  const file = new File([text], filename, { type: mime })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }

  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title })
      return 'shared'
    } catch (err) {
      // the user backing out is not a failure to report as one
      if ((err as Error).name === 'AbortError') throw err
      // anything else: fall through and download instead
    }
  }

  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return 'downloaded'
}
