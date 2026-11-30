import React from "react";
import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { MathTex } from "./MathTex";
import { normalizeCitations } from "@/lib/chat/citations";
import styles from "./SimpleMarkdown.module.css";

/**
 * Markdown for model answers and study material: GFM (tables, lists,
 * strikethrough), KaTeX maths, [n] citations, and the odd <br> models put in
 * table cells. Parsing is react-markdown's; this file only prepares the text
 * (maths clean-up, citation links) and maps elements to our styles.
 */

type CitationRenderer = (index: number) => React.ReactNode;

function sanitizeLatex(tex: string): string {
  if (!tex) return "";
  let t = tex;

  // Clean unicode math characters
  t = t
    .replace(/·/g, " \\cdot ")
    .replace(/ᵀ/g, "^{\\top}")
    .replace(/[∣│]/g, " \\mid ")
    .replace(/√/g, "\\sqrt")
    .replace(/→/g, "\\to ")
    .replace(/μ/g, "\\mu ")
    .replace(/σ/g, "\\sigma ")
    .replace(/θ/g, "\\theta ")
    .replace(/λ/g, "\\lambda ")
    .replace(/α/g, "\\alpha ")
    .replace(/β/g, "\\beta ")
    .replace(/γ/g, "\\gamma ")
    .replace(/∈/g, "\\in ")
    .replace(/∑/g, "\\sum ")
    .replace(/∏/g, "\\prod ")
    .replace(/∇/g, "\\nabla ")
    .replace(/∂/g, "\\partial ")
    .replace(/≤/g, "\\le ")
    .replace(/≥/g, "\\ge ")
    .replace(/≠/g, "\\neq ")
    .replace(/≈/g, "\\approx ")
    .replace(/∞/g, "\\infty ");

  // Fix missing underscore in \sum and \prod: \sumt -> \sum_t, \sumi -> \sum_i, \sumn -> \sum_n, etc.
  t = t.replace(/\\sum([a-zA-Z])(?![a-zA-Z])/g, "\\sum_$1 ");
  t = t.replace(/\\prod([a-zA-Z])(?![a-zA-Z])/g, "\\prod_$1 ");

  // Fix missing underscore in p\theta, q\phi, p\phi, p\theta -> p_\theta
  t = t.replace(/([pqP])\\(theta|phi|psi|lambda|alpha|beta|sigma|mu)/g, "$1_\\$2");

  // Fix \mu,\sigma2 -> \mu, \sigma^2 or \sigma2 -> \sigma^2
  t = t.replace(/\\sigma\s*2\b/g, "\\sigma^2");

  // Fix \log p\theta -> \log p_\theta or \logp -> \log p
  t = t.replace(/\\log\s*([a-zA-Z])/g, "\\log $1");

  // Fix (xt \mid x<t) -> (x_t \mid x_{<t})
  t = t.replace(/\b([xXyYzZ])([tijk0-9])\b/g, "$1_$2");
  t = t.replace(/([xXyYzZ])<([tijk0-9])/g, "$1_{<$2}");

  // Fix \mathsf{T} -> {\top}
  t = t.replace(/\\mathsf\{T\}/g, "{\\top}");

  // Fix QKT or QK^T -> Q K^\top
  t = t.replace(/\bQK\^?T\b/g, "Q K^{\\top}");
  t = t.replace(/QK\^\{\\mathsf\{T\}\}/g, "Q K^{\\top}");

  // Fix 1/dk -> \frac{1}{\sqrt{d_k}} or 1/d_k
  t = t.replace(/\b1\/dk\b/g, "\\frac{1}{\\sqrt{d_k}}");

  // Fix dmodel -> d_{\text{model}}
  t = t.replace(/\bdmodel\b/g, "d_{\\text{model}}");

  // Fix WQ, WK, WV, WO
  t = t.replace(/\bW([QKVOD])\b/g, "W_$1");
  t = t.replace(/\bW([QKVOD])\((\w+)\)/g, "W_$1^{($2)}");

  // Fix Concat(head1,…,headh)
  t = t.replace(/\bhead([0-9a-z])\b/g, "\\text{head}_$1");
  t = t.replace(/\bConcat\(/g, "\\text{Concat}(");

  // Fix softmax -> \operatorname{softmax}
  t = t.replace(/\\text\{softmax\}|softmax/g, "\\operatorname{softmax}");

  return t.trim();
}

function normalizeMathText(text: string): string {
  if (!text) return text;

  // 1. Convert $$ ... $$ to \[ ... \] with sanitized content
  let out = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, math) => `\\[${sanitizeLatex(math)}\\]`);

  // 2. Normalize existing \[ ... \] with sanitized content
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_, math) => `\\[${sanitizeLatex(math)}\\]`);

  // 3. Normalize existing \( ... \) with sanitized content
  out = out.replace(/\\\(([\s\S]+?)\\\)/g, (_, math) => `\\(${sanitizeLatex(math)}\\)`);

  // 4. Convert single dollar math $...$
  out = out.replace(/(?<![\w\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?![\w$])/g, (_, math) => {
    if (/^\d+(?:\.\d+)?$/.test(math.trim())) return `$${math}$`;
    return `\\(${sanitizeLatex(math)}\\)`;
  });

  // 5. Replace unicode math characters in text
  out = out
    .replace(/ᵀ/g, "^T")
    .replace(/·/g, " \\cdot ");

  // 6. Split by existing math/code/bold/link tokens so we don't double-wrap math inside existing tokens
  const tokenRegex = /(\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  const segments = out.split(tokenRegex);

  return segments
    .map((seg) => {
      if (!seg || seg.startsWith("\\[") || seg.startsWith("\\(") || seg.startsWith("**") || seg.startsWith("`") || seg.startsWith("[")) {
        return seg;
      }

      let s = seg;

      // Wrap Q=XWQ, K=XWK, V=XWV, Qi=XWQ(i), Ki=XWK(i), Vi=XWV(i)
      s = s.replace(/\b([QKV])\s*=\s*X\s*W\s*([QKVOD])(?:\((\w+)\))?/g, (_, lhs, rhs, head) => {
        const sub = head ? `_{${rhs}}^{(${head})}` : `_${rhs}`;
        return `\\(${lhs} = X W${sub}\\)`;
      });
      s = s.replace(/\b([QKV])([0-9a-z])\s*=\s*X\s*W\s*([QKVOD])(?:\((\w+)\))?/g, (_, lhs, idx, rhs, head) => {
        const sub = head ? `_{${rhs}}^{(${head})}` : `_${rhs}`;
        return `\\(${lhs}_${idx} = X W${sub}\\)`;
      });

      // Wrap scores=QKT or scores = QK^T
      s = s.replace(/\bscores\s*=\s*QK\^?[Tᵀ]?\b/gi, `\\(\\text{scores} = Q K^{\\top}\\)`);

      // Wrap 1/dk -> \(1/\sqrt{d_k}\)
      s = s.replace(/\b1\/dk\b/g, `\\(\\frac{1}{\\sqrt{d_k}}\\)`);

      // Wrap Probability expressions: P(y∣x), P(x,y), P(x), q(z∣x), p(z), p(x \mid y)
      s = s.replace(/\b([PpQq])\(([a-zA-Z0-9,\s]+(?:[∣|│\\]+[a-zA-Z0-9,\s]+)?)\)/g, (_, fn, inside) => {
        const cleanedInside = inside.replace(/[∣│|]/g, " \\mid ");
        return `\\(${fn}(${cleanedInside})\\)`;
      });

      // Wrap distribution N(0,I) or N(0, I)
      s = s.replace(/\bN\(0\s*,\s*I\)/g, `\\(\\mathcal{N}(0, I)\\)`);

      // Wrap O(t·dmodel) or O(dmodel) or O(...)
      s = s.replace(/\bO\(([^)]*dmodel[^)]*)\)/g, (_, inside) => {
        const cleaned = inside.replace(/·/g, " \\cdot ").replace(/dmodel/g, "d_{\\text{model}}");
        return `\\(O(${cleaned})\\)`;
      });

      // Wrap Concat(head1,…,headh)
      s = s.replace(/\bConcat\(([^)]+)\)/g, (_, inside) => {
        const cleaned = inside
          .replace(/head([0-9a-z])/g, "\\text{head}_$1")
          .replace(/[…,]/g, ", \\dots, ");
        return `\\(\\text{Concat}(${cleaned})\\)`;
      });

      // Wrap WQ, WK, WV, WO in text (when standalone)
      s = s.replace(/(?<=\s|^|,)(W[QKVOD])(?=\s|[.,;:)]|$)/g, (m) => `\\(W_${m.slice(1)}\\)`);

      // Wrap μ,σ2 or μ, σ^2 or \mu,\sigma2
      s = s.replace(/(\\?mu\s*,\s*\\?sigma\s*2)/g, `\\(\\mu, \\sigma^2\\)`);

      // Auto-wrap bare subscript equations like Score_{i,j}=Q_i \cdot K_j^T or X_{1,2}
      s = s.replace(/([A-Za-z]+_\{[^{}\n]+\}(?:[=+\-*/\s]|\\cdot|[A-Za-z0-9_^{}·+\-*/^()]+)*)/g, (m) => {
        const endPunct = m.match(/[;,.]\s*$/);
        let core = m;
        let suffix = "";
        if (endPunct) {
          suffix = endPunct[0];
          core = m.slice(0, -suffix.length);
        }
        return `\\(${core.trim()}\\)${suffix}`;
      });

      return s;
    })
    .join("");
}


const CITE = /^#(?:user-content-)?cite-(\d+)$/;

/** Turns model text into what remark understands: $/$$ maths, [n] as links. */
function prepare(text: string): string {
  return (
    normalizeMathText(normalizeCitations(text))
      // remark-math reads $…$ and $$…$$; the clean-up above emits \( \) and \[ \].
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `\n$$\n${m.trim()}\n$$\n`)
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => `$${m.trim()}$`)
      // [3] → a link the citation renderer picks up. Not [3](url) or [^3].
      .replace(/\[(\d{1,3})\](?!\()/g, (_, n: string) => `[${n}](#cite-${n})`)
  );
}

// Raw HTML from a model is untrusted: allow only what markdown itself makes,
// plus <br>. Maths classes have to survive for the code renderer below.
const schema = {
  ...defaultSchema,
  // No images from model text: they would load from any outside server.
  tagNames: (defaultSchema.tagNames ?? []).filter((t) => t !== "img"),
  attributes: {
    ...defaultSchema.attributes,
    code: [["className", /^language-/, /^math-/]],
  },
};

function mathOf(className: string | undefined): "inline" | "display" | null {
  if (!className) return null;
  if (className.includes("math-display")) return "display";
  if (className.includes("math-inline")) return "inline";
  return null;
}

function textOf(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

function components(renderCitation: CitationRenderer | undefined): Components {
  return {
    p: ({ children }) => <p className={styles.paragraph}>{children}</p>,
    a: ({ href = "", children }) => {
      const cite = CITE.exec(href);
      if (cite) {
        const idx = Number(cite[1]);
        return renderCitation ? (
          <span className={styles.citationWrap}>{renderCitation(idx)}</span>
        ) : (
          <sup className={styles.defaultCitation}>[{idx}]</sup>
        );
      }
      const external = /^https?:/.test(href);
      return (
        <Link
          href={href}
          className={styles.link}
          target={external ? "_blank" : undefined}
          rel={external ? "noopener noreferrer" : undefined}
        >
          {children}
        </Link>
      );
    },
    ul: ({ children }) => <ul className={styles.list}>{children}</ul>,
    ol: ({ children, start }) => (
      <ol className={styles.list} start={start}>
        {children}
      </ol>
    ),
    blockquote: ({ children }) => <blockquote className={styles.blockquote}>{children}</blockquote>,
    hr: () => <hr className={styles.rule} />,
    table: ({ children }) => (
      <div className={styles.tableWrapper}>
        <table className={styles.table}>{children}</table>
      </div>
    ),
    pre: ({ children }) => {
      // Display maths arrives as <pre><code class="math-display">; code blocks get a header.
      const child = React.Children.toArray(children)[0] as
        | React.ReactElement<{ className?: string; children?: React.ReactNode }>
        | undefined;
      const cls = child?.props?.className;
      if (mathOf(cls) === "display") {
        return (
          <div className={styles.mathBlock}>
            <MathTex tex={sanitizeLatex(textOf(child?.props?.children))} display />
          </div>
        );
      }
      const lang = /language-(\w+)/.exec(cls ?? "")?.[1];
      return (
        <div className={styles.codeBlockWrap}>
          {lang && <div className={styles.codeHeader}>{lang}</div>}
          <pre className={styles.codeBlock}>
            <code>{textOf(child?.props?.children)}</code>
          </pre>
        </div>
      );
    },
    code: ({ className, children }) => {
      const math = mathOf(className);
      if (math) return <MathTex tex={sanitizeLatex(textOf(children))} display={math === "display"} />;
      return <code className={styles.inlineCode}>{children}</code>;
    },
  };
}

const remarkPlugins = [remarkGfm, [remarkMath, { singleDollarTextMath: true }]];
const rehypePlugins = [rehypeRaw, [rehypeSanitize, schema]];

/** Block markdown: answers, summaries, explanations. */
export function SimpleMarkdown({ text, renderCitation }: { text: string; renderCitation?: CitationRenderer }) {
  if (!text) return null;
  return (
    <div className={styles.wrap}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins as never}
        rehypePlugins={rehypePlugins as never}
        components={components(renderCitation)}
      >
        {prepare(text)}
      </ReactMarkdown>
    </div>
  );
}

/** One line of markdown (quiz options, card faces): no paragraph wrapper. */
export function InlineMath({ text, renderCitation }: { text: string; renderCitation?: CitationRenderer }) {
  if (!text) return null;
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins as never}
      rehypePlugins={rehypePlugins as never}
      components={{ ...components(renderCitation), p: ({ children }) => <>{children}</> }}
    >
      {prepare(text)}
    </ReactMarkdown>
  );
}
