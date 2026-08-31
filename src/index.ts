/**
 * `@zhin.js/plugin-shotium`
 *
 * 包的公开面。`createHtmlRenderer` 放在最前面是有意的：它是
 * `@zhin.js/html-renderer` 的同名工厂，本包可以整个顶替那个包。
 */
export {
  createHtmlRenderer,
  createShotiumRenderer,
  type ShotiumRenderOptions,
  type ShotiumHtmlRenderResult,
  type ShotiumRenderResult,
  type ShotiumRenderer,
  type ShotiumStatus,
  type FontConfig,
  type RendererLogger,
} from './renderer.js';

export {
  defaultConfig,
  resolveConfig,
  type EngineMode,
  type ImageType,
  type ShotiumConfig,
  type ShotiumViewport,
  type WaitUntil,
} from './config.js';

export { shotiumToken } from './token.js';
export { installShotiumRenderer, type InstallOptions } from './install.js';
export { toImageSegments, type ImageSegment, type ToImageSegmentsOptions } from './segments.js';

export { readImageSize, readPngInfo, splitPng, type PngInfo } from './image.js';
export { isFullDocument, wrapDocument, buildFontFaces, toEngineTarget } from './html.js';
export { serializeJsxToHtml, type HtmlComponentLike } from './jsx.js';

/** 动态 import 时用的包名 */
export const SHOTIUM_PLUGIN_PACKAGE = '@zhin.js/plugin-shotium';
