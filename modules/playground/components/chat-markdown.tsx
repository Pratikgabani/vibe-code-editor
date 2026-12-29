import React from "react";
import { cn } from "@/lib/utils";

export type InlineMarkdownToken =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "bold-italic"; children: InlineMarkdownToken[] }
  | { type: "bold"; children: InlineMarkdownToken[] }
  | { type: "italic"; children: InlineMarkdownToken[] }
  | { type: "strike"; children: InlineMarkdownToken[] }
  | { type: "link"; label: string; href: string };

export type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "unordered-list"; items: string[] }
  | { type: "ordered-list"; items: string[] }
  | { type: "blockquote"; lines: string[] }
  | { type: "hr" }
  | { type: "paragraph"; lines: string[] };

const SAFE_LINK_RE = /^(?:https?:\/\/|\/(?!\/))/i;

function isSafeHref(rawHref: string): boolean {
  const trimmed = rawHref.trim();
  return SAFE_LINK_RE.test(trimmed);
}

/**
 * Tokenizes inline markdown safely without dangerouslySetInnerHTML.
 * Handles inline code, bold/italic, strikethrough, and sanitized http(s)/relative links.
 * Unclosed delimiters mid-stream gracefully fall back to plain text.
 */
export function parseInlineMarkdown(input: string): InlineMarkdownToken[] {
  const tokens: InlineMarkdownToken[] = [];
  let cursor = 0;

  const pushText = (value: string) => {
    if (!value) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === "text") {
      prev.value += value;
    } else {
      tokens.push({ type: "text", value });
    }
  };

  while (cursor < input.length) {
    const rest = input.slice(cursor);

    // Inline code: `...`
    if (rest.startsWith("`")) {
      const endIdx = rest.indexOf("`", 1);
      if (endIdx > 1) {
        tokens.push({ type: "code", value: rest.slice(1, endIdx) });
        cursor += endIdx + 1;
        continue;
      }
      pushText("`");
      cursor += 1;
      continue;
    }

    // Markdown link: [label](href)
    if (rest.startsWith("[")) {
      const linkMatch = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)/);
      if (linkMatch) {
        const [fullMatch, label, rawHref] = linkMatch;
        if (isSafeHref(rawHref)) {
          tokens.push({ type: "link", label, href: rawHref.trim() });
        } else {
          // Reject unsafe schemes (e.g., javascript:, data:) as plain text
          pushText(label);
        }
        cursor += fullMatch.length;
        continue;
      }
    }

    // Bold + italic: ***...***
    if (rest.startsWith("***")) {
      const endIdx = rest.indexOf("***", 3);
      if (endIdx > 3) {
        tokens.push({
          type: "bold-italic",
          children: parseInlineMarkdown(rest.slice(3, endIdx)),
        });
        cursor += endIdx + 3;
        continue;
      }
    }

    // Bold: **...**
    if (rest.startsWith("**")) {
      const endIdx = rest.indexOf("**", 2);
      if (endIdx > 2) {
        tokens.push({
          type: "bold",
          children: parseInlineMarkdown(rest.slice(2, endIdx)),
        });
        cursor += endIdx + 2;
        continue;
      }
    }

    // Strikethrough: ~~...~~
    if (rest.startsWith("~~")) {
      const endIdx = rest.indexOf("~~", 2);
      if (endIdx > 2) {
        tokens.push({
          type: "strike",
          children: parseInlineMarkdown(rest.slice(2, endIdx)),
        });
        cursor += endIdx + 2;
        continue;
      }
    }

    // Italic: *...*
    if (rest.startsWith("*") && !rest.startsWith("* ")) {
      const endIdx = rest.indexOf("*", 1);
      if (endIdx > 1) {
        tokens.push({
          type: "italic",
          children: parseInlineMarkdown(rest.slice(1, endIdx)),
        });
        cursor += endIdx + 1;
        continue;
      }
    }

    // Advance to the next potential markdown token boundary
    const nextSpecial = rest.slice(1).search(/[`[*~]/);
    if (nextSpecial === -1) {
      pushText(rest);
      break;
    }
    pushText(rest.slice(0, nextSpecial + 1));
    cursor += nextSpecial + 1;
  }

  return tokens;
}

/**
 * Parses non-code markdown text into block elements (headings, lists, blockquotes, rules, paragraphs).
 */
export function parseMarkdownBlocks(input: string): MarkdownBlock[] {
  const lines = input.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // ATX Heading (# .. ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    // Unordered list (-, *, +)
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "unordered-list", items });
      continue;
    }

    // Ordered list (1. 2. ...)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ordered-list", items });
      continue;
    }

    // Paragraph (gather consecutive plain lines until a block boundary)
    const paragraphLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i].trim();
      if (
        !current ||
        /^(?:---+|___+|\*\*\*+)$/.test(current) ||
        /^#{1,6}\s+/.test(current) ||
        /^>\s?/.test(current) ||
        /^[-*+]\s+/.test(current) ||
        /^\d+\.\s+/.test(current)
      ) {
        break;
      }
      paragraphLines.push(current);
      i += 1;
    }
    blocks.push({ type: "paragraph", lines: paragraphLines });
  }

  return blocks;
}

function renderInlineTokens(
  tokens: InlineMarkdownToken[],
  keyPrefix: string
): React.ReactNode[] {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case "text":
        return <React.Fragment key={key}>{token.value}</React.Fragment>;
      case "code":
        return (
          <code
            key={key}
            className="rounded border border-border/70 bg-background/80 px-1 py-0.5 font-mono text-[11px] text-foreground"
          >
            {token.value}
          </code>
        );
      case "bold-italic":
        return (
          <strong key={key} className="font-semibold italic text-foreground">
            {renderInlineTokens(token.children, key)}
          </strong>
        );
      case "bold":
        return (
          <strong key={key} className="font-semibold text-foreground">
            {renderInlineTokens(token.children, key)}
          </strong>
        );
      case "italic":
        return (
          <em key={key} className="italic">
            {renderInlineTokens(token.children, key)}
          </em>
        );
      case "strike":
        return (
          <del key={key} className="line-through opacity-80">
            {renderInlineTokens(token.children, key)}
          </del>
        );
      case "link":
        return (
          <a
            key={key}
            href={token.href}
            target={token.href.startsWith("/") ? undefined : "_blank"}
            rel={token.href.startsWith("/") ? undefined : "noopener noreferrer"}
            className="text-primary underline underline-offset-2 hover:opacity-85"
          >
            {token.label}
          </a>
        );
    }
  });
}

const HEADING_CLASSES: Record<number, string> = {
  1: "mt-1 text-sm font-semibold tracking-tight text-foreground",
  2: "mt-1 text-[13px] font-semibold tracking-tight text-foreground",
  3: "mt-0.5 text-xs font-semibold text-foreground",
  4: "mt-0.5 text-xs font-medium text-foreground",
  5: "text-xs font-medium text-foreground/90",
  6: "text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
};

export function ChatMarkdown({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const blocks = parseMarkdownBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div className={cn("flex flex-col gap-2 break-words", className)}>
      {blocks.map((block, idx) => {
        const key = `b-${idx}`;
        switch (block.type) {
          case "hr":
            return <hr key={key} className="my-1 border-border" />;
          case "heading":
            return (
              <div
                key={key}
                role="heading"
                aria-level={Math.min(6, Math.max(1, block.level))}
                className={HEADING_CLASSES[block.level] ?? HEADING_CLASSES[3]}
              >
                {renderInlineTokens(parseInlineMarkdown(block.text), key)}
              </div>
            );
          case "unordered-list":
            return (
              <ul key={key} className="ml-4 list-disc space-y-1">
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-li-${itemIdx}`} className="pl-0.5">
                    {renderInlineTokens(parseInlineMarkdown(item), `${key}-li-${itemIdx}`)}
                  </li>
                ))}
              </ul>
            );
          case "ordered-list":
            return (
              <ol key={key} className="ml-4 list-decimal space-y-1">
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-ol-${itemIdx}`} className="pl-0.5">
                    {renderInlineTokens(parseInlineMarkdown(item), `${key}-ol-${itemIdx}`)}
                  </li>
                ))}
              </ol>
            );
          case "blockquote":
            return (
              <blockquote
                key={key}
                className="border-l-2 border-primary/50 pl-2.5 text-muted-foreground"
              >
                {block.lines.map((line, lineIdx) => (
                  <p key={`${key}-q-${lineIdx}`}>
                    {renderInlineTokens(parseInlineMarkdown(line), `${key}-q-${lineIdx}`)}
                  </p>
                ))}
              </blockquote>
            );
          case "paragraph":
            return (
              <p key={key} className="leading-relaxed">
                {block.lines.map((line, lineIdx) => (
                  <React.Fragment key={`${key}-p-${lineIdx}`}>
                    {lineIdx > 0 && <br />}
                    {renderInlineTokens(parseInlineMarkdown(line), `${key}-p-${lineIdx}`)}
                  </React.Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
