"use client";

import { isToolUIPart, type UIMessage } from "ai";
import React from "react";

const TOOL_LABELS: Record<string, { label: string; icon: string }> = {
  search_restaurants: { label: "Searched restaurants", icon: "🔍" },
  get_menu: { label: "Checked menu", icon: "📋" },
  add_to_cart: { label: "Added to cart", icon: "🛒" },
  update_cart_item: { label: "Updated cart", icon: "✏️" },
  view_cart: { label: "Checked cart", icon: "🧺" },
  preview_order: { label: "Previewed order", icon: "🧾" },
  place_order: { label: "Placed order", icon: "✅" },
  track_order: { label: "Tracked order", icon: "🛵" },
  cancel_order: { label: "Cancelled order", icon: "✖️" },
};

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={key++} className="inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function FormattedMarkdown({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; items: string[] } | null = null;
  let key = 0;

  const flushList = () => {
    if (!listItems) return;
    const Tag = listItems.ordered ? "ol" : "ul";
    blocks.push(
      <Tag key={key++} className="md-list">
        {listItems.items.map((item, idx) => (
          <li key={idx}>{renderInline(item)}</li>
        ))}
      </Tag>
    );
    listItems = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      flushList();
      continue;
    }

    const ulMatch = /^[-*•]\s+(.*)$/.exec(trimmed);
    if (ulMatch) {
      if (listItems && listItems.ordered) flushList();
      if (!listItems) listItems = { ordered: false, items: [] };
      listItems.items.push(ulMatch[1]!);
      continue;
    }

    const olMatch = /^\d+\.\s+(.*)$/.exec(trimmed);
    if (olMatch) {
      if (listItems && !listItems.ordered) flushList();
      if (!listItems) listItems = { ordered: true, items: [] };
      listItems.items.push(olMatch[1]!);
      continue;
    }

    flushList();

    const hMatch = /^#{1,3}\s+(.*)$/.exec(trimmed);
    if (hMatch) {
      blocks.push(
        <div key={key++} className="md-heading">
          {renderInline(hMatch[1]!)}
        </div>
      );
      continue;
    }

    blocks.push(
      <p key={key++} className="md-para">
        {renderInline(trimmed)}
      </p>
    );
  }

  flushList();
  return <div className="md-content">{blocks}</div>;
}

export function ChatMessage({ message }: { message: UIMessage }) {
  const isUser = message.role === "user";
  const toolParts = message.parts.filter(isToolUIPart);
  const textParts = message.parts.filter(
    (p): p is { type: "text"; text: string } => p.type === "text" && p.text.trim().length > 0
  );

  return (
    <div className={`msg-row ${isUser ? "msg-row-user" : "msg-row-assistant"}`}>
      {!isUser && (
        <div className="avatar avatar-genie" aria-hidden="true">
          G
        </div>
      )}

      <div className={`msg-bubble ${isUser ? "msg-user" : "msg-assistant"}`}>
        {toolParts.length > 0 && (
          <div className="tool-stack">
            {toolParts.map((part, idx) => {
              const toolName =
                "toolName" in part && typeof part.toolName === "string"
                  ? part.toolName
                  : part.type.replace(/^tool-/, "");
              const meta = TOOL_LABELS[toolName] ?? { label: toolName, icon: "⚙️" };
              const isErr =
                part.state === "output-error" ||
                (part.state === "output-available" &&
                  part.output &&
                  typeof part.output === "object" &&
                  "ok" in part.output &&
                  (part.output as { ok?: unknown }).ok === false);
              const isRunning =
                part.state === "input-streaming" || part.state === "input-available";

              return (
                <details key={idx} className={`tool-trace ${isErr ? "tool-trace-err" : ""}`}>
                  <summary>
                    <span className="tool-icon" aria-hidden="true">
                      {meta.icon}
                    </span>
                    <span className="tool-label">{meta.label}</span>
                    <span
                      className={`tool-status ${
                        isErr ? "status-err" : isRunning ? "status-running" : "status-ok"
                      }`}
                    >
                      {isErr ? "Blocked / Error" : isRunning ? "Running…" : "Done"}
                    </span>
                  </summary>
                  <pre>
                    {JSON.stringify(
                      {
                        tool: toolName,
                        input: part.input,
                        output: "output" in part ? part.output : undefined,
                        error: "errorText" in part ? part.errorText : undefined,
                      },
                      null,
                      2
                    )}
                  </pre>
                </details>
              );
            })}
          </div>
        )}

        {textParts.map((part, idx) =>
          isUser ? (
            <div key={idx} className="msg-user-text">
              {part.text}
            </div>
          ) : (
            <FormattedMarkdown key={idx} text={part.text} />
          )
        )}
      </div>
    </div>
  );
}

