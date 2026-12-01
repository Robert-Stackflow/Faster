export function downloadFailureMessage(
  message: string | undefined,
  text: (english: string, chinese: string) => string,
) {
  if (/SEC_E_WRONG_PRINCIPAL|0x80090322/i.test(message ?? '')) {
    return text(
      'The server certificate does not match the download address. Check the link before retrying.',
      '服务器证书与下载地址不匹配。请确认链接后重试。',
    )
  }

  const lines = message?.trim().split(/\r?\n/) ?? []
  const readable = lines
    .map((line) => {
      const broken = line.indexOf('\uFFFD')
      if (broken === -1) return line
      const separator = line.lastIndexOf(' - ', broken)
      return separator === -1 ? '' : line.slice(0, separator).trimEnd()
    })
    .filter(Boolean)
    .join('\n')

  return (
    readable || text('Check the download link and your connection, then try again.', '请检查下载链接和网络连接后重试。')
  )
}
