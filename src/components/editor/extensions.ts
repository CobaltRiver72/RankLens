// The editor's schema: what TipTap (ProseMirror) can hold, and how each piece reads from and writes to the HTML the sanitizer allows
// (src/lib/html/sanitize.ts). Every node here renders to markup inside that allow-list, so a save never loses anything the editor made.
//
//   text       headings 2-3, paragraphs, bold, italic, strike, lists, quote, rule, hard break
//   link       href, rel (nofollow / sponsored / ugc), new tab, anchor type
//   rlImage    a figure: picture from the file store + alt, caption, credit, licence, size, alignment, featured
//   rlEmbed    an iframe (Google Maps listing or directions, YouTube) in a div
//   rlBlock    a business block: NAP, About, media contact, call to action, FAQ (a container the text inside can still be edited)
//   pull quote a blockquote flagged rl-pullquote, with an attribution line
//   table      rows, header cells, cells
import { Node, mergeAttributes } from "@tiptap/core";
import Blockquote from "@tiptap/extension-blockquote";
import Link from "@tiptap/extension-link";
import Table from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import StarterKit from "@tiptap/starter-kit";

const str = (v: unknown) => (typeof v === "string" ? v : "");

export const RlLink = Link.extend({
  addAttributes() {
    return {
      href: { default: null },
      rel: { default: null, parseHTML: (el) => el.getAttribute("rel"), renderHTML: (a) => (a.rel ? { rel: a.rel } : {}) },
      target: { default: null, parseHTML: (el) => el.getAttribute("target"), renderHTML: (a) => (a.target ? { target: a.target } : {}) },
      anchorType: { default: null, parseHTML: (el) => el.getAttribute("data-anchor-type"), renderHTML: (a) => (a.anchorType ? { "data-anchor-type": a.anchorType } : {}) },
      class: { default: null, parseHTML: (el) => (el.classList.contains("rl-button") ? "rl-button" : null), renderHTML: (a) => (a.class ? { class: a.class } : {}) },
    };
  },
  // The defaults add target="_blank" rel="noopener noreferrer nofollow" to every link: the rel and new tab are the writer's choice here.
}).configure({ openOnClick: false, autolink: false, linkOnPaste: true, HTMLAttributes: { target: null, rel: null, class: null }, protocols: ["mailto", "tel"] });

/** A blockquote that can be flagged as a pull quote (class rl-pullquote). */
export const RlBlockquote = Blockquote.extend({
  addAttributes() {
    return {
      pull: {
        default: false,
        parseHTML: (el) => el.classList.contains("rl-pullquote"),
        renderHTML: (a) => (a.pull ? { class: "rl-pullquote", "data-block": "pullquote" } : {}),
      },
    };
  },
});

/** The "— Name, Title" line under a pull quote. */
export const RlAttribution = Node.create({
  name: "rlAttribution",
  group: "block",
  content: "inline*",
  parseHTML: () => [{ tag: "footer" }],
  renderHTML: () => ["footer", { class: "rl-attrib" }, 0],
});

export const RlImage = Node.create({
  name: "rlImage",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      sha256: { default: "" },
      alt: { default: "" },
      caption: { default: "" },
      source: { default: "" },
      license: { default: "" },
      size: { default: "full" },
      align: { default: "center" },
      featured: { default: false },
    };
  },
  parseHTML() {
    return [
      {
        tag: "figure",
        getAttrs: (el) => {
          const fig = el as HTMLElement;
          const img = fig.querySelector("img");
          const sha = img?.getAttribute("data-file") || /\/api\/files\/([0-9a-f]{64})/.exec(img?.getAttribute("src") ?? "")?.[1] || "";
          if (!img || !sha) return false;
          const cap = fig.querySelector("figcaption")?.cloneNode(true) as HTMLElement | undefined;
          cap?.querySelectorAll(".rl-credit").forEach((n) => n.remove());
          return {
            sha256: sha,
            alt: img.getAttribute("alt") ?? "",
            caption: (cap?.textContent ?? "").trim(),
            source: img.getAttribute("data-source") ?? "",
            license: img.getAttribute("data-license") ?? "",
            size: fig.getAttribute("data-size") === "half" ? "half" : "full",
            align: ["left", "right", "center"].includes(fig.getAttribute("data-align") ?? "") ? fig.getAttribute("data-align") : "center",
            featured: fig.getAttribute("data-featured") === "true",
          };
        },
      },
      {
        tag: "img[src]",
        getAttrs: (el) => {
          const sha = (el as HTMLElement).getAttribute("data-file") || /\/api\/files\/([0-9a-f]{64})/.exec((el as HTMLElement).getAttribute("src") ?? "")?.[1] || "";
          return sha ? { sha256: sha, alt: (el as HTMLElement).getAttribute("alt") ?? "" } : false;
        },
      },
    ];
  },
  renderHTML({ node }) {
    const a = node.attrs;
    const credit = [a.source ? `Photo: ${a.source}` : "", a.license ? `Licence: ${a.license}` : ""].filter(Boolean).join(" · ");
    const img = ["img", { src: `/api/files/${a.sha256}`, alt: a.alt, "data-file": a.sha256, ...(a.source ? { "data-source": a.source } : {}), ...(a.license ? { "data-license": a.license } : {}) }];
    const caption = a.caption || credit ? ["figcaption", ...(a.caption ? [str(a.caption)] : []), ...(credit ? [["span", { class: "rl-credit" }, credit]] : [])] : null;
    return ["figure", { class: "rl-img", "data-size": a.size, "data-align": a.align, ...(a.featured ? { "data-featured": "true" } : {}) }, img, ...(caption ? [caption] : [])] as never;
  },
});

export const RlEmbed = Node.create({
  name: "rlEmbed",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return { src: { default: "" }, title: { default: "" }, kind: { default: "gbp" }, height: { default: "360" } };
  },
  parseHTML() {
    return [
      {
        tag: "div.rl-embed",
        getAttrs: (el) => {
          const f = (el as HTMLElement).querySelector("iframe");
          if (!f?.getAttribute("src")) return false;
          return { src: f.getAttribute("src"), title: f.getAttribute("title") ?? "", kind: (el as HTMLElement).getAttribute("data-kind") ?? "gbp", height: f.getAttribute("height") ?? "360" };
        },
      },
    ];
  },
  renderHTML({ node }) {
    const a = node.attrs;
    return [
      "div",
      { class: "rl-embed", "data-kind": a.kind },
      ["iframe", { src: a.src, title: a.title, width: "600", height: a.height, loading: "lazy", referrerpolicy: "no-referrer-when-downgrade", ...(a.kind === "youtube" ? { allowfullscreen: "" } : {}) }],
    ] as never;
  },
});

/** A business block: NAP, About, media contact, call to action, FAQ. Its content is ordinary text that can still be edited. */
export const RlBlock = Node.create({
  name: "rlBlock",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return { kind: { default: "nap", rendered: false } };
  },
  parseHTML() {
    return [
      {
        tag: "div[data-block]",
        getAttrs: (el) => {
          const k = (el as HTMLElement).getAttribute("data-block") ?? "";
          return ["nap", "about", "contact", "cta", "faq"].includes(k) ? { kind: k } : false;
        },
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { class: `rl-block rl-${node.attrs.kind}`, "data-block": node.attrs.kind }), 0];
  },
});

/** The whole set. Headings 2 and 3 only; no code, no inline code (a press release has neither). */
export const EDITOR_EXTENSIONS = [
  StarterKit.configure({ heading: { levels: [2, 3] }, code: false, codeBlock: false, blockquote: false }),
  RlBlockquote,
  RlAttribution,
  RlLink,
  RlImage,
  RlEmbed,
  RlBlock,
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
];
