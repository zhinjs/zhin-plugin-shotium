/**
 * JSX 元素 → HTML 字符串。
 *
 * 只是为了让本包能整个顶替 `@zhin.js/html-renderer`：那个包的
 * `HtmlRendererService` 里有 `renderJsx` / `renderComponent`，行为要对得上。
 * 序列化规则照抄它的实现——包括 `dangerouslySetInnerHTML` 是唯一的裸 HTML 通道
 * 这一条，别在这里放宽。
 */

const SELF_CLOSING = new Set(['img', 'br', 'hr', 'input', 'meta', 'link']);

function escape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * @param element JSX 元素、字符串、数组或 `null`
 * @returns HTML 字符串
 */
export function serializeJsxToHtml(element: unknown): string {
  if (typeof element === 'string') return escape(element);
  if (typeof element === 'number') return String(element);
  /** boolean / null / undefined 一律渲染为空串 */
  if (element == null || typeof element === 'boolean') return '';
  if (Array.isArray(element)) return element.map(serializeJsxToHtml).join('');

  if (typeof element === 'object' && 'type' in element) {
    const { type, props = {} } = element as { type: string; props?: Record<string, unknown> };
    const { children, style, dangerouslySetInnerHTML, ...rest } = props as {
      children?: unknown;
      style?: Record<string, unknown>;
      dangerouslySetInnerHTML?: { __html?: string };
    };

    let styleText = '';
    if (style && typeof style === 'object') {
      styleText = Object.entries(style)
        .map(([key, value]) => `${key.replace(/([A-Z])/g, '-$1').toLowerCase()}: ${value}`)
        .join('; ');
    }

    const attrs = Object.entries(rest)
      .filter(([key, value]) => key !== 'dangerouslySetInnerHTML' && value != null && value !== false)
      .map(([key, value]) => `${key}="${escape(String(value))}"`)
      .join(' ');

    const styleAttr = styleText ? ` style="${escape(styleText)}"` : '';
    const attrText = attrs ? ` ${attrs}` : '';

    if (dangerouslySetInnerHTML?.__html) {
      return `<${type}${attrText}${styleAttr}>${dangerouslySetInnerHTML.__html}</${type}>`;
    }

    const inner = serializeJsxToHtml(children);
    if (SELF_CLOSING.has(type) && !inner) return `<${type}${attrText}${styleAttr} />`;
    return `<${type}${attrText}${styleAttr}>${inner}</${type}>`;
  }

  return '';
}

/** 组件是个返回元素树的函数；满足 `@zhin.js/satori` 的 `HtmlComponent` 形态 */
export type HtmlComponentLike<P> = (props: P) => unknown;

/**
 * @param component 组件
 * @param props 属性
 * @returns HTML 字符串
 */
export function serializeComponentToHtml<P>(
  component: HtmlComponentLike<P>,
  props: P,
): string {
  if (typeof component !== 'function') {
    throw new TypeError('renderComponent 需要一个函数组件');
  }
  return serializeJsxToHtml(component(props));
}
