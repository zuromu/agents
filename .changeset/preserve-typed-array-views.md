---
"@cloudflare/codemode": patch
---

Preserve the concrete type of typed arrays and `DataView` across the codec instead of decoding them as `Uint8Array`.
