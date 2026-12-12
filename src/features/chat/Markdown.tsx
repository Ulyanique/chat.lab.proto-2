"use client";

import { Children, isValidElement, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";

const KEYWORDS = new Set(
  "const let var function return if else for while class import export from default new async await try catch throw def lambda yield in of true false null undefined None True False self this public private static void int string bool struct fn impl use pub match type interface extends enum switch case break continue SELECT FROM WHERE INSERT UPDATE DELETE JOIN".split(" "),
);

/** Small dependency-free highlighter: comments, strings, numbers, keywords. */
function highlight(code: string): ReactNode[] {
  const re = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)/g;
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(code))) {
    if (m.index > last) out.push(code.slice(last, m.index));
    const [txt, comment, str, num, word] = m;
    if (comment) out.push(<span key={k++} className="text-muted/80 italic">{txt}</span>);
    else if (str) out.push(<span key={k++} className="text-ok">{txt}</span>);
    else if (num) out.push(<span key={k++} className="text-warn">{txt}</span>);
    else if (word && KEYWORDS.has(word)) out.push(<span key={k++} className="text-accent">{txt}</span>);
    else out.push(txt);
    last = m.index + txt.length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : ""))
    .join("");
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-hidden rounded-md border border-line bg-bg">
      <div className="flex items-center justify-between border-b border-line bg-surface px-3 py-1 text-[11px] text-muted">
        <span>{lang || "code"}</span>
        <button
          className="inline-flex items-center gap-1 hover:text-fg"
          onClick={() => {
            void navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-5">
        <code>{highlight(code)}</code>
      </pre>
    </div>
  );
}

export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-chat">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre({ children: ch }) {
            const child = Children.toArray(ch)[0];
            if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
              const lang = /language-(\w+)/.exec(child.props.className ?? "")?.[1] ?? "";
              return <CodeBlock lang={lang} code={textOf(child.props.children).replace(/\n$/, "")} />;
            }
            return <pre>{ch}</pre>;
          },
          a: ({ href, children: ch }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {ch}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
