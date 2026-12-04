// remark pre processes markdown, rehype changes generated html
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkDirective from "remark-directive";

import { useMemo } from "react";
import type { ComponentType, ReactNode } from "react";

import type { ReviewBlockProperties } from "@/lib/rehypeReviewBlocks";
import { rehypeReviewBlocks } from "@/lib/rehypeReviewBlocks";
import { remarkCallout } from "@/lib/remarkCallout";
import { remarkIndentedCodeAsParagraph } from "@/lib/remarkIndentedCodeAsParagraph";
import { CodeBlock } from "@/components/CodeBlock";
import { Callout } from "@/components/Callout";
import { rehypeHeadingIds } from "@/components/blue_markdown/utils";

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    img: [...(defaultSchema.attributes?.img ?? []), "width", "height"],
    callout: ["type"],
  },
  tagNames: [...(defaultSchema.tagNames ?? []), "callout", "u"],
};

export type GuideBlockProps = ReviewBlockProperties & { children?: ReactNode };

type GuideMarkdownProps = {
  markdown: string;
  // Comment bodies render inside the guide page, so their headings must not
  // take the ids that the table of contents links to.
  anchorHeadings?: boolean;
  // Wraps each top-level body block. The review page hangs passage comments
  // under the block they quote.
  BlockWrapper?: ComponentType<GuideBlockProps>;
};

type BlueMarkdownProps = Omit<GuideMarkdownProps, "markdown"> & {
  body: string;
  className?: string;
};

const components = {
  pre({ children }: { children?: ReactNode }) {
    const child = Array.isArray(children) ? children[0] : children;

    if (!child || typeof child !== "object" || !("props" in child)) {
      return <pre>{children}</pre>;
    }

    const code = String(child.props.children ?? "").replace(/\n$/, "");
    const language = child.props.className?.replace("language-", "");

    return <CodeBlock code={code} language={language} />;
  },

  code({ children, className }: { children?: ReactNode; className?: string }) {
    if (className) {
      return <code className={className}>{children}</code>;
    }

    return (
      <code className="rounded bg-muted px-1 py-0.5 font-mono">{children}</code>
    );
  },

  callout({ children, ...props }: any) {
    return <Callout type={props.type}>{children}</Callout>;
  },
};

// The sanitizing renderer for guide bodies and review comments, without the
// article wrapper.
export function GuideMarkdown({
  markdown,
  anchorHeadings = true,
  BlockWrapper,
}: GuideMarkdownProps) {
  // Keep the wrapper component stable across renders, so blocks stay mounted.
  const blockComponents = useMemo(
    () =>
      BlockWrapper
        ? {
            ...components,
            "review-block": ({
              node,
              children,
            }: {
              node?: { properties: ReviewBlockProperties };
              children?: ReactNode;
            }) => (
              <BlockWrapper
                index={node!.properties.index}
                start={node!.properties.start}
                end={node!.properties.end}
              >
                {children}
              </BlockWrapper>
            ),
          }
        : components,
    [BlockWrapper]
  );

  return (
    <ReactMarkdown
      remarkPlugins={[
        remarkGfm,
        remarkMath,
        remarkDirective,
        remarkCallout,
        remarkIndentedCodeAsParagraph,
      ]}
      rehypePlugins={[
        rehypeRaw,
        [rehypeSanitize, sanitizeSchema],
        rehypeKatex,
        ...(anchorHeadings ? [rehypeHeadingIds] : []),
        ...(BlockWrapper ? [rehypeReviewBlocks] : []),
      ]}
      components={blockComponents}
    >
      {markdown}
    </ReactMarkdown>
  );
}

export function BlueMarkdown({ body, className, ...props }: BlueMarkdownProps) {
  return (
    <article className={className ? `markdown ${className}` : "markdown"}>
      <GuideMarkdown markdown={body} {...props} />
    </article>
  );
}
