export const issuerAssets = {
  "0301": { file: "kb-kookmin-card-wordmark.png" },
  "0303": { file: "samsung-card-wordmark.png" },
  "0304": { file: "nh-nonghyup-card-logo.png" },
  "0305": { file: "bc-card-wordmark-ko.png" },
  "0306": { file: "shinhan-card-wordmark.gif" },
  "0309": { file: "woori-card-signature-ko.png" },
  "0315": { label: "JB카드" },
}

export const productAssets = [
  {
    issuer: "0304",
    name: "문화누리카드",
    aliases: ["문화누리카드", "NH농협카드문화누리카드", "NH농협문화누리카드", "NH채움문화누리카드"],
    file: "nh-culture-nuri-2017.gif",
    caption: "2017년 카드 디자인",
    credit: "한국문화예술위원회",
  },
]

const normalize = (name = "") => name.normalize("NFKC").toLowerCase().replace(/[\p{Z}\p{P}\p{S}]/gu, "")

/**
 * Match a licensed card product artwork only for exact issuer and normalized alias matches.
 */
export function productAsset(card) {
  const name = normalize(card?.label)
  return productAssets.find((product) => product.issuer === card?.issuer && product.aliases.some((alias) => normalize(alias) === name))
}

/**
 * Build a relative brand asset URL compatible with both Vite BASE_URL and Node tests.
 */
export function assetUrl(file, baseUrl = import.meta.env?.BASE_URL ?? "./") {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`
  return `${normalizedBase}static/brand/${file}`
}
