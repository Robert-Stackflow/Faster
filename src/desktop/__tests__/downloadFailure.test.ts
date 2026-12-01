import { describe, expect, it } from 'vitest'
import { downloadFailureMessage } from '../downloadFailure'

const english = (value: string) => value
const chinese = (_: string, value: string) => value

describe('download failure messages', () => {
  it('recognizes a certificate name mismatch even when the Windows message is corrupt', () => {
    const error = 'schannel: SNI or certificate check failed: SEC_E_WRONG_PRINCIPAL (0x80090322) - L��'
    expect(downloadFailureMessage(error, chinese)).toContain('服务器证书与下载地址不匹配')
  })

  it('preserves readable errors and discards only the corrupt suffix', () => {
    expect(downloadFailureMessage('HTTP 404: Not Found', english)).toBe('HTTP 404: Not Found')
    expect(downloadFailureMessage('Connection failed - L��', english)).toBe('Connection failed')
    expect(downloadFailureMessage('��', english)).toContain('Check the download link')
  })
})
