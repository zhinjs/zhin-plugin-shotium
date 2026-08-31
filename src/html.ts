/**
 * 把一段 HTML 变成引擎能打开的东西。
 *
 * shotium 只认 `http` / `https` / `file` 和本地路径——`data:` 会被直接拒绝，
 * 所以字符串形式的模板必须先落盘。落盘的另一个好处是相对路径的子资源仍然
 * 可解析（相对于临时目录），这一点在只传字符串的调用方那里用不上，但在
 * 「模板已经在磁盘上、只是被读成字符串」的场景下能少踩一次坑。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 与 `@zhin.js/html-renderer` 的 `FontConfig` 同形，便于互相替换 */
export interface FontConfig {
  name: string;
  data: ArrayBuffer | Buffer;
  weight?: 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;
  style?: 'normal' | 'italic';
}

export interface WrapOptions {
  /** 排版宽度(CSS 像素) */
  width: number;
  /** 固定高度(CSS 像素)，不给就由内容撑开 */
  height?: number;
  /** 片段底色 */
  backgroundColor: string;
  /** 片段默认字体栈 */
  fontFamily: string;
  /** 要注入的 `@font-face` 规则 */
  fontFaces?: string;
}

const TEMP_ROOT = path.join(os.tmpdir(), 'zhin-shotium');
const FONT_DIR = path.join(TEMP_ROOT, 'fonts');

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 只用在 CSS 值里，挡掉能提前闭合 `<style>` 的字符 */
function escapeCssValue(value: string): string {
  return value.replace(/[<>{};]/g, '');
}

/** 已经是一份完整文档就别再包一层，包了会多出一个嵌套的 body */
export function isFullDocument(html: string): boolean {
  return /<!doctype\s+html|<html[\s>]/i.test(html);
}

/**
 * 把 html 片段包成一份完整文档。
 *
 * 宽度写死在 `body` 上而不是靠视窗撑：截图走 `fullPage`，视窗高度只是个起点，
 * 宽度才是布局的输入。写死之后 `width: 100%` 的卡片才有一个确定的参照。
 *
 * @param html 片段或完整文档
 * @param options 排版参数
 * @returns 完整 html 文档
 */
export function wrapDocument(html: string, options: WrapOptions): string {
  const fontFaces = options.fontFaces ?? '';

  if (isFullDocument(html)) {
    if (!fontFaces) return html;
    /** 完整文档只补字体，其余一概不动 */
    const style = `<style>${fontFaces}</style>`;
    if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${style}</head>`);
    if (/<body[^>]*>/i.test(html)) {
      return html.replace(/<body[^>]*>/i, (match) => `${match}${style}`);
    }
    return `${style}${html}`;
  }

  const height = options.height
    ? `min-height:${Math.round(options.height)}px;`
    : '';

  return [
    '<!DOCTYPE html>',
    '<html><head><meta charset="utf-8">',
    '<style>',
    fontFaces,
    '*,*::before,*::after{box-sizing:border-box}',
    'html,body{margin:0;padding:0}',
    `body{width:${Math.round(options.width)}px;${height}`,
    `background:${escapeCssValue(options.backgroundColor)};`,
    `font-family:${escapeCssValue(options.fontFamily)};`,
    '-webkit-font-smoothing:antialiased}',
    '</style></head><body>',
    html,
    '</body></html>',
  ].join('');
}

/** 认字体文件的魔数，认不出来按 ttf 处理（浏览器也是照着内容认的） */
function fontExtension(data: Buffer): string {
  const tag = data.subarray(0, 4).toString('ascii');
  if (tag === 'wOFF') return 'woff';
  if (tag === 'wOF2') return 'woff2';
  if (tag === 'OTTO') return 'otf';
  if (tag === 'ttcf') return 'ttc';
  return 'ttf';
}

function toBuffer(data: ArrayBuffer | Buffer): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(new Uint8Array(data));
}

/**
 * 把注册进来的字体落到磁盘，换成一段 `@font-face`。
 *
 * 引擎里没有「注册字体」这个动作——它认的是 CSS。所以别的插件调
 * `registerFont()` 交来的字节，这里写成文件再用 `file://` 引回去，
 * 这也是 `allowFileAccess` 默认打开的原因之一。
 *
 * 同一份字节只写一次：文件名带内容哈希，第二次直接命中。
 *
 * @param fonts 字体列表
 * @returns 拼好的 `@font-face` 规则；没有字体时是空串
 */
export function buildFontFaces(fonts: readonly FontConfig[]): string {
  if (fonts.length === 0) return '';

  const rules: string[] = [];
  for (const font of fonts) {
    const data = toBuffer(font.data);
    if (data.length === 0) continue;

    const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 16);
    const file = path.join(FONT_DIR, `${hash}.${fontExtension(data)}`);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(FONT_DIR, { recursive: true });
      fs.writeFileSync(file, data);
    }

    rules.push(
      '@font-face{'
      + `font-family:"${escapeCssValue(font.name).replace(/"/g, '')}";`
      + `font-weight:${font.weight ?? 400};`
      + `font-style:${font.style === 'italic' ? 'italic' : 'normal'};`
      + 'font-display:block;'
      + `src:url("${pathToFileURL(file).href}")}`,
    );
  }
  return rules.join('');
}

/**
 * 把文档写进临时文件，交给回调，用完删掉。
 *
 * 删掉而不是留着：文档本身不走 HTTP 缓存（`file:` URL 没有缓存可言），
 * 留下来只是攒垃圾。字体是另一回事，那些留着复用。
 *
 * @param document 完整 html 文档
 * @param run 拿到文件路径之后要做的事
 * @returns `run` 的返回值
 */
export async function withDocumentFile<T>(
  document: string,
  run: (file: string) => Promise<T>,
): Promise<T> {
  fs.mkdirSync(TEMP_ROOT, { recursive: true });
  const name = `${process.pid}-${crypto.randomBytes(8).toString('hex')}.html`;
  const file = path.join(TEMP_ROOT, name);
  fs.writeFileSync(file, document, 'utf8');
  try {
    return await run(file);
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
}

/**
 * 把调用方给的目标变成引擎认的地址。
 *
 * @param target `http(s)://`、`file://` 或本地路径
 * @returns 引擎地址
 */
export function toEngineTarget(target: string): string {
  if (/^https?:\/\//i.test(target) || /^file:\/\//i.test(target)) return target;
  return pathToFileURL(path.resolve(target)).href;
}

export { escapeHtml, TEMP_ROOT as tempRoot };
