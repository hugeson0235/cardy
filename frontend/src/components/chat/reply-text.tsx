import { Fragment, type ReactNode } from "react"

const codeSpan = /(?<!\x60)(\x60+)(?!\x60)([\s\S]+?)(?<!\x60)\1(?!\x60)/
const inlineTokens = new RegExp(
  String.raw`\\[!-/:-@\x5b-\x60{-~]|${codeSpan.source}|\[((?:\\.|[^\]\\\n])+)\]\(|https:\/\/[^\s<>"'\x60*\[\]]+|\*+|~+`,
  "gi",
)
const tableTokens = new RegExp(String.raw`\\[\\|\x60]|${codeSpan.source}|\|`, "g")
const emphasisTags = { "*": "em", "**": "strong", "~~": "del" } as const
const maxNesting = 64

type Emphasis = keyof typeof emphasisTags
type Opener = { marker: Emphasis; index: number; key: number }

function link(href: string, label: ReactNode, key: number) {
  if (!/^https:\/\//i.test(href) || !URL.canParse(href)) return label
  return <a key={key} href={href} target="_blank" rel="noopener noreferrer"
    className="text-primary underline underline-offset-2">{label}</a>
}

function linkEnd(text: string, start: number): number | undefined {
  let depth = 0
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (/[\s<>]/.test(char)) return
    if (char === "(") depth++
    if (char === ")") {
      if (depth === 0) return i
      depth--
    }
  }
}

function bareHref(token: string) {
  const punctuation = /[.,!?;:。]+$/
  let href = token.replace(punctuation, "")
  if (href.endsWith(")")) {
    const excess = (href.match(/\)/g)?.length ?? 0) - (href.match(/\(/g)?.length ?? 0)
    for (let i = 0; i < excess && href.endsWith(")"); i++) href = href.slice(0, -1)
  }
  return href.replace(punctuation, "")
}

function inline(text: string, inTable = false, allowLinks = true): ReactNode[] {
  const nodes: ReactNode[] = []
  const openers: Opener[] = []
  const tokens = new RegExp(inlineTokens)
  let offset = 0
  let match: RegExpExecArray | null

  while ((match = tokens.exec(text))) {
    const [token, ticks, code, label] = match
    const key = match.index
    nodes.push(text.slice(offset, key))
    offset = tokens.lastIndex

    if (ticks) {
      let content = code.replace(/\n/g, " ")
      if (content.startsWith(" ") && content.endsWith(" ") && content.trim()) {
        content = content.slice(1, -1)
      }
      if (inTable) content = content.replace(/\\([\\|])/g, (escape, char) => char === "|" ? char : escape)
      nodes.push(<code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{content}</code>)
    } else if (token.startsWith("\\")) {
      nodes.push(token.slice(1))
    } else if (label) {
      const end = allowLinks ? linkEnd(text, offset) : undefined
      if (end === undefined) nodes.push(token)
      else {
        nodes.push(link(text.slice(offset, end), <Fragment key={key}>{inline(label, inTable, false)}</Fragment>, key))
        tokens.lastIndex = offset = end + 1
      }
    } else if (/^https:\/\//i.test(token)) {
      const closing = /(?<!~)~~[.,!?;:。)]*$/.exec(token)
      const url = closing && openers.some(({ marker }) => marker === "~~") ? token.slice(0, closing.index) : token
      const href = bareHref(url)
      if (allowLinks) nodes.push(link(href, href, key), url.slice(href.length))
      else nodes.push(token)
      if (allowLinks) tokens.lastIndex = offset = key + url.length
    } else if (token.startsWith("*") || token === "~~") {
      const before = text[key - 1] ?? ""
      const after = text[offset] ?? ""
      const beforeSpace = !before || /\s/.test(before)
      const afterSpace = !after || /\s/.test(after)
      const beforePunctuation = /[\p{P}\p{S}]/u.test(before)
      const afterPunctuation = /[\p{P}\p{S}]/u.test(after)
      const canOpenStrict = !afterSpace && (!afterPunctuation || beforeSpace || beforePunctuation)
      const canCloseStrict = !beforeSpace && (!beforePunctuation || afterSpace || afterPunctuation)
      const canOpenDouble = !afterSpace
      const canCloseDouble = !beforeSpace
      const insideIdentifier = /\w/.test(before) && /\w/.test(after)
      let remaining = token
      while (remaining) {
        let openerIndex = openers.length - 1
        for (; openerIndex >= 0; openerIndex--) {
          const { marker } = openers[openerIndex]
          const closable = marker.length === 2 ? canCloseDouble : (canCloseStrict && !insideIdentifier)
          if (closable && remaining.startsWith(marker)) break
        }
        if (openerIndex < 0) break
        const { marker, index, key: openerKey } = openers[openerIndex]
        const Tag = emphasisTags[marker]
        const children = nodes.splice(index + 1)
        nodes[index] = <Tag key={openerKey}>{children}</Tag>
        openers.length = openerIndex
        remaining = remaining.slice(marker.length)
      }

      const openable = remaining.length >= 2 ? canOpenDouble : canOpenStrict
      if (!openable) nodes.push(remaining)
      else {
        // An odd run opens italic before its bold delimiters, so *** can close both.
        let start = 0
        while (start < remaining.length && openers.length < maxNesting) {
          const marker = remaining === "~~" ? "~~" : (remaining.length - start) % 2 ? "*" : "**"
          const markerOpenable = marker.length === 2 ? canOpenDouble : (canOpenStrict && !insideIdentifier)
          if (markerOpenable) {
            const markerKey = offset - remaining.length + start
            openers.push({ marker, index: nodes.length, key: markerKey })
          }
          nodes.push(marker)
          start += marker.length
        }
        nodes.push(remaining.slice(start))
      }
    } else nodes.push(token)
  }
  nodes.push(text.slice(offset))
  return nodes
}

const headingTags = ["h1", "h2", "h3", "h4", "h5", "h6"] as const
const headingStyles = [
  "text-base font-semibold tracking-tight text-foreground mt-3 first:mt-0",
  "text-[15px] font-semibold tracking-tight text-foreground mt-3 first:mt-0",
]
const defaultHeadingStyle = "text-sm font-semibold text-foreground mt-2.5 first:mt-0"
const quoteMarker = /^ {0,3}>[ \t]?/
const horizontalRule = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const cellStyle = "px-3 py-2 align-top border-border/60 tabular-nums"

type Alignment = "text-left" | "text-center" | "text-right"

function tableCells(line: string): string[] | undefined {
  const row = line.trim()
  const cells: string[] = []
  let start = 0
  for (const match of row.matchAll(tableTokens)) {
    if (match[0] !== "|") continue
    if (match.index !== 0) cells.push(row.slice(start, match.index).trim())
    start = match.index + 1
  }
  if (!start) return
  if (start < row.length) cells.push(row.slice(start).trim())
  return cells
}

function tableStart(line: string, next: string | undefined) {
  if (next === undefined || !line.includes("|")) return
  const header = tableCells(line)
  if (!header?.length) return
  const delimiters = tableCells(next) ?? [next.trim()]
  if (delimiters.length !== header.length || !delimiters.every(cell => /^:?-+:?$/.test(cell))) return
  const alignments: Alignment[] = delimiters.map(cell => {
    if (cell.endsWith(":")) return cell.startsWith(":") ? "text-center" : "text-right"
    return "text-left"
  })
  return { header, alignments }
}

function listMarker(line: string) {
  const match = /^([ \t]*)(?:[-*+]|(\d{1,9})[.)])(?:[ \t]+|$)(.*)$/.exec(line)
  if (!match) return
  const [, indent, start, content] = match
  return {
    indent: indent.length,
    contentIndent: match[0].length - content.length,
    start: start === undefined ? undefined : Number(start),
    content,
  }
}

function blockStart(lines: string[], index: number, allowTable = true) {
  const line = lines[index]
  if (line === undefined || !line.trim()) return { type: "blank" } as const
  const heading = /^ {0,3}(#{1,6})(?:[ \t]+|$)(.*)$/.exec(line)
  if (heading) return { type: "heading", level: heading[1].length - 1, content: heading[2] } as const
  const fence = /^( {0,3})(\x60{3,}|~{3,})(.*)$/.exec(line)
  if (fence && !(fence[2][0] === "`" && fence[3].includes("`"))) {
    return { type: "code", indent: fence[1].length, fence: fence[2] } as const
  }
  if (quoteMarker.test(line)) return { type: "quote" } as const
  if (horizontalRule.test(line)) return { type: "rule" } as const
  const list = listMarker(line)
  if (list) return { type: "list", ...list } as const
  const table = allowTable ? tableStart(line, lines[index + 1]) : undefined
  if (table) return { type: "table", ...table } as const
  return { type: "paragraph" } as const
}

function renderTable(header: string[], alignments: Alignment[], rows: string[][], key: number) {
  return <div key={key} className="my-2 w-full max-w-full overflow-x-auto rounded-lg border border-border">
    <table className="min-w-full whitespace-normal text-sm [overflow-wrap:normal]">
      <thead className="bg-muted/60 text-xs font-medium text-muted-foreground">
        <tr>{header.map((cell, col) => <th key={col} scope="col"
          className={`${cellStyle} font-medium ${alignments[col]}${rows.length ? " border-b" : ""}`}>
          {inline(cell, true)}
        </th>)}</tr>
      </thead>
      {rows.length > 0 && <tbody>
        {rows.map((row, i) => <tr key={i} className="hover:bg-muted/30">
          {header.map((_, col) => <td key={col}
            className={`${cellStyle} ${alignments[col]}${i < rows.length - 1 ? " border-b" : ""}`}>
            {inline(row[col] ?? "", true)}
          </td>)}
        </tr>)}
      </tbody>}
    </table>
  </div>
}

function renderBlocks(lines: string[], depth = 0, inList = false): ReactNode[] {
  if (depth >= maxNesting) return [<p key={0} className="whitespace-pre-wrap">{lines.join("\n")}</p>]
  const blocks: ReactNode[] = []
  let index = 0
  while (index < lines.length) {
    const key = index
    const block = blockStart(lines, index++)
    switch (block.type) {
      case "blank":
        break
      case "heading": {
        const Heading = headingTags[block.level]
        const content = block.content.replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim()
        blocks.push(<Heading key={key} className={headingStyles[block.level] ?? defaultHeadingStyle}>
          {inline(content)}
        </Heading>)
        break
      }
      case "code": {
        const closingFence = new RegExp(`^ {0,3}${block.fence[0]}{${block.fence.length},}[ \t]*$`)
        const indent = new RegExp(`^ {0,${block.indent}}`)
        const code: string[] = []
        while (index < lines.length && !closingFence.test(lines[index])) {
          code.push(lines[index++].replace(indent, ""))
        }
        if (index < lines.length) index++
        blocks.push(<pre key={key} className="my-2 max-w-full overflow-x-auto rounded-lg border border-border bg-muted/60 p-3 font-mono text-xs leading-relaxed"><code>{code.join("\n")}</code></pre>)
        break
      }
      case "quote": {
        const quoted = [lines[key].replace(quoteMarker, "")]
        while (index < lines.length && quoteMarker.test(lines[index])) {
          quoted.push(lines[index++].replace(quoteMarker, ""))
        }
        blocks.push(<blockquote key={key} className="my-2 border-l-2 border-primary/50 pl-3 text-muted-foreground space-y-1">
          {renderBlocks(quoted, depth + 1)}
        </blockquote>)
        break
      }
      case "rule":
        blocks.push(<hr key={key} className="my-3 border-border" />)
        break
      case "table": {
        index++ // Skip the delimiter row.
        const rows: string[][] = []
        while (blockStart(lines, index, false).type === "paragraph") {
          const line = lines[index++]
          rows.push(tableCells(line) ?? [line.trim()])
        }
        blocks.push(renderTable(block.header, block.alignments, rows, key))
        break
      }
      case "list": {
        const ordered = block.start !== undefined
        const List = ordered ? "ol" : "ul"
        const items: ReactNode[] = []
        let item = block
        let itemKey = key
        while (true) {
          const content = [item.content]
          while (index < lines.length) {
            let next = index
            while (next < lines.length && !lines[next].trim()) next++
            if (next === lines.length) break
            const indentation = lines[next].length - lines[next].trimStart().length
            const nested = blockStart(lines, next, false)
            const requiredIndent = nested.type === "list" ? item.indent + 1 : item.contentIndent
            if (indentation < requiredIndent) break
            while (index < next) {
              content.push("")
              index++
            }
            content.push(lines[index++].slice(Math.min(item.contentIndent, indentation)))
          }
          items.push(<li key={itemKey} className="whitespace-pre-wrap">{renderBlocks(content, depth + 1, true)}</li>)
          const next = blockStart(lines, index)
          if (next.type !== "list" || next.indent !== item.indent || (next.start !== undefined) !== ordered) break
          item = next
          itemKey = index++
        }
        blocks.push(<List key={key} start={block.start}
          className={`mt-2 space-y-1 pl-5 first:mt-0 ${ordered ? "list-decimal" : "list-disc"}`}>{items}</List>)
        break
      }
      case "paragraph": {
        const content = [lines[key]]
        while (blockStart(lines, index).type === "paragraph") content.push(lines[index++])
        const children = inline(content.join("\n"))
        blocks.push(inList && key === 0 ? <Fragment key={key}>{children}</Fragment>
          : <p key={key} className="mt-2 whitespace-pre-wrap first:mt-0">{children}</p>)
        break
      }
    }
  }
  return blocks
}

export function ReplyText({ text }: { text: string }) {
  return <div className="min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere]">
    {renderBlocks(text.split(/\r\n?|\n/))}
  </div>
}
