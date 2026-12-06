import type { ReactNode } from "react"

function link(href: string, label: string, key: number) {
  if (!URL.canParse(href)) return label
  return <a key={key} href={href} target="_blank" rel="noopener noreferrer"
    className="text-primary underline underline-offset-2">{label}</a>
}

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const tokens = /\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https:\/\/[^\s()<>]+)\)|https:\/\/[^\s<>"'\x60*\[\]]+/g
  let offset = 0
  for (const match of text.matchAll(tokens)) {
    const [token, code, bold, label, url] = match
    const key = match.index
    nodes.push(text.slice(offset, key))
    if (code) nodes.push(<code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{code}</code>)
    else if (bold) nodes.push(<strong key={key}>{inline(bold)}</strong>)
    else if (url) nodes.push(link(url, label, key))
    else {
      const href = token.replace(/[.,!?;:。)]+$/, "")
      nodes.push(link(href, href, key), token.slice(href.length))
    }
    offset = key + token.length
  }
  nodes.push(text.slice(offset))
  return nodes
}

type Block = { type: "p" | "ul" | "ol"; lines: string[]; start?: number }

export function ReplyText({ text }: { text: string }) {
  const blocks: Block[] = []
  let block: Block | undefined
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) { block = undefined; continue }
    const marker = /^\s*(?:[-*+]\s+|(\d+)[.)]\s+)(.+)$/.exec(line)
    const type = marker ? (marker[1] ? "ol" : "ul") : "p"
    if (block?.type !== type) {
      block = { type, lines: [], start: marker?.[1] ? Number(marker[1]) : undefined }
      blocks.push(block)
    }
    block.lines.push(marker?.[2] ?? line)
  }

  return <div className="space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
    {blocks.map(({ type, lines, start }, i) => {
      if (type === "p") return <p key={i} className="whitespace-pre-wrap">{inline(lines.join("\n"))}</p>
      const items = lines.map((line, j) => <li key={j}>{inline(line)}</li>)
      return type === "ol" ? <ol key={i} start={start} className="list-decimal pl-5">{items}</ol>
        : <ul key={i} className="list-disc pl-5">{items}</ul>
    })}
  </div>
}

