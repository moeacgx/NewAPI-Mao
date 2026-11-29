export type SanitizedDraft<T> = { value: T; containsCredential: boolean }

const credentialPatterns = [
  /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/i,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}\b/i,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}={0,2}/i,
  /\b(?:api[_ -]?key|access[_ -]?token|secret|password)\b\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{12,}/i,
]

export function isObviousSupplierCredential(value: string): boolean {
  for (const [urlText] of value.matchAll(/\b[a-z][a-z\d+.-]*:\/\/[^\s<>"`]+/gi)) {
    try {
      const url = new URL(urlText)
      if (url.username || url.password) return true
    } catch {
      const authority = urlText.match(/^[^:]+:\/\/([^/\\?#]*)/)?.[1]
      if (authority && authority.lastIndexOf('@') > 0) return true
    }
  }
  const placeholderPattern = /(?:example|placeholder|redacted|your[-_ ]|xxx|<[^>]+>|\$\{?[^} ]+\}?)/i
  return credentialPatterns.some((pattern) => {
    const match = value.match(pattern)
    return Boolean(match && !placeholderPattern.test(match[0]))
  })
}

export function sanitizeSupplierDraft<T>(input: T): SanitizedDraft<T> {
  let containsCredential = false
  const visit = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (!isObviousSupplierCredential(value)) return value
      containsCredential = true
      return ''
    }
    if (Array.isArray(value)) {
      return value.flatMap((item) => {
        if (typeof item === 'string' && isObviousSupplierCredential(item)) {
          containsCredential = true
          return []
        }
        return [visit(item)]
      })
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, visit(item)])
      )
    }
    return value
  }
  return { value: visit(input) as T, containsCredential }
}
