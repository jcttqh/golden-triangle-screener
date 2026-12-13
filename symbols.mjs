// Prefixes identify supported code formats. The market snapshot determines listing status.
export const isStockCode = code => typeof code === 'string' && /^(00|30|60|68)\d{4}$/.test(code)
export const isETFCode = code => typeof code === 'string' && /^(15|51|52|53|55|56|58)\d{4}$/.test(code)
export const isSecurityCode = code => isStockCode(code) || isETFCode(code)
export const exchangeOf = code => /^[56]/.test(code) ? 'sh' : 'sz'
