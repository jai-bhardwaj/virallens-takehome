"use client";

import { Component, createElement, Fragment, useEffect, useState, type ReactNode } from "react";

/**
 * Design preview only (prototype-preview branch). Plays public/prototype/Prototype.dc.html,
 * the same file as the design canvas, so a fix there and here is one edit.
 * The template language is small: {{ path }} holes, <sc-if value>, <sc-for list as>.
 */

type Scope = Record<string, unknown>;
type Vals = Record<string, unknown>;

const EVENTS: Record<string, string> = {
  onclick: "onClick",
  onchange: "onChange",
  onkeydown: "onKeyDown",
  onsubmit: "onSubmit",
  ondragstart: "onDragStart",
  ondragend: "onDragEnd",
  ondragover: "onDragOver",
  ondragleave: "onDragLeave",
  ondrop: "onDrop",
  ontouchstart: "onTouchStart",
  ontouchend: "onTouchEnd",
  ontouchmove: "onTouchMove",
};
const RENAMED: Record<string, string> = { class: "className", for: "htmlFor", tabindex: "tabIndex", readonly: "readOnly" };
const HOLE = /\{\{\s*([\w.$]+)\s*\}\}/g;
const WHOLE = /^\{\{\s*([\w.$]+)\s*\}\}$/;

function lookup(scope: Scope, path: string): unknown {
  if (path === "true") return true;
  if (path === "false") return false;
  let cur: unknown = scope;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function resolve(scope: Scope, raw: string): unknown {
  const whole = WHOLE.exec(raw.trim());
  if (whole) return lookup(scope, whole[1]);
  return raw.replace(HOLE, (_, p: string) => {
    const v = lookup(scope, p);
    return v === undefined || v === null ? "" : String(v);
  });
}

const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

function styleObject(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    const value = decl.slice(i + 1).trim();
    if (!prop) continue;
    out[prop.startsWith("--") ? prop : camel(prop.replace(/^-webkit-/, "webkit-"))] = value;
  }
  return out;
}

function attrsOf(el: Element, scope: Scope, key: number): Record<string, unknown> {
  const props: Record<string, unknown> = { key };
  const isSvg = el.namespaceURI === "http://www.w3.org/2000/svg";
  for (const { name, value } of Array.from(el.attributes)) {
    if (name.startsWith("hint-")) continue;
    const v = resolve(scope, value);
    if (EVENTS[name]) {
      if (typeof v === "function") props[EVENTS[name]] = v;
      continue;
    }
    if (name === "style") {
      props.style = typeof v === "string" ? styleObject(v) : v;
      continue;
    }
    if (name === "ref") {
      if (typeof v === "function") props.ref = v;
      continue;
    }
    const reactName = RENAMED[name] ?? (name.startsWith("aria-") || name.startsWith("data-") ? name : isSvg ? camel(name) : name);
    props[reactName] = v;
  }
  if (el.tagName.toLowerCase() === "input" && "value" in props && !("onChange" in props)) props.readOnly = true;
  if (el.tagName.toLowerCase() === "textarea" && "value" in props) props.value = String(props.value ?? "");
  return props;
}

function renderNodes(nodes: NodeListOf<ChildNode> | ChildNode[], scope: Scope): ReactNode[] {
  return Array.from(nodes).map((n, i) => renderNode(n, scope, i));
}

function renderNode(node: ChildNode, scope: Scope, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    if (!text.includes("{{")) return text;
    const v = resolve(scope, text);
    const lead = /^\s*/.exec(text)?.[0] ? " " : "";
    const trail = /\s*$/.exec(text)?.[0] ? " " : "";
    const shown = v === undefined || v === null || typeof v === "boolean" ? "" : String(v);
    return WHOLE.test(text.trim()) ? lead + shown + trail : shown;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === "sc-if") {
    return resolve(scope, el.getAttribute("value") ?? "") ? createElement(Fragment, { key }, ...renderNodes(el.childNodes, scope)) : null;
  }
  if (tag === "sc-for") {
    const list = resolve(scope, el.getAttribute("list") ?? "");
    const as = el.getAttribute("as") ?? "item";
    if (!Array.isArray(list)) return null;
    return createElement(
      Fragment,
      { key },
      ...list.map((item: unknown, index: number) =>
        createElement(Fragment, { key: index }, ...renderNodes(el.childNodes, { ...scope, [as]: item, $index: index })),
      ),
    );
  }
  const children = tag === "textarea" ? [] : renderNodes(el.childNodes, scope);
  return createElement(tag, attrsOf(el, scope, key), ...(children.length ? children : []));
}

interface Parsed {
  helmet: string;
  body: ChildNode[];
  script: string;
}

function parse(html: string): Parsed {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const xdc = doc.querySelector("x-dc");
  const helmet = xdc?.querySelector("helmet");
  const helmetHtml = helmet?.innerHTML ?? "";
  helmet?.remove();
  const script = doc.querySelector("script[data-dc-script]")?.textContent ?? "";
  return { helmet: helmetHtml, body: xdc ? Array.from(xdc.childNodes) : [], script };
}

function buildComponent(parsed: Parsed) {
  abstract class DCLogic extends Component<Record<string, unknown>, Record<string, unknown>> {
    abstract renderVals(): Vals;
    render() {
      return createElement(Fragment, null, ...renderNodes(parsed.body, this.renderVals()));
    }
  }
  const factory = new Function("DCLogic", `${parsed.script}\nreturn Component;`) as (base: typeof DCLogic) => typeof DCLogic;
  return factory(DCLogic);
}

export default function PrototypePage() {
  const [state, setState] = useState<{ parsed: Parsed; View: ReturnType<typeof buildComponent> } | { error: string } | null>(null);

  useEffect(() => {
    fetch("/prototype/Prototype.dc.html")
      .then((r) => r.text())
      .then((html) => {
        const parsed = parse(html);
        setState({ parsed, View: buildComponent(parsed) });
      })
      .catch((err: unknown) => setState({ error: String(err) }));
  }, []);

  if (!state) return null;
  if ("error" in state) return <p style={{ padding: 24 }}>{state.error}</p>;
  const { parsed, View } = state;
  const View_ = View as unknown as new (props: Record<string, unknown>) => Component;
  return (
    <>
      <div dangerouslySetInnerHTML={{ __html: parsed.helmet }} />
      {createElement(View_ as unknown as Parameters<typeof createElement>[0], {})}
    </>
  );
}
