/**
 * 渲染结果 → zhin 出站段。
 *
 * 走 canonical 形态（`data.media` 是一个 `MediaRef`）而不是旧的
 * `{ url | file | base64 }` wire 字段：core 两边都收，但新写的东西没理由
 * 从旧形状开始。
 */
import type { ShotiumRenderResult, ShotiumRenderer } from './renderer.js';

export interface ImageSegment {
  type: 'image';
  data: {
    media: {
      kind: 'base64';
      value: string;
      mime_type: string;
      file_name?: string;
    };
    alt?: string;
  };
}

export interface ToImageSegmentsOptions {
  /** 文件名，平台侧多半会拿它当下载名 */
  fileName?: string;
  /** 无法投递图片的端点会降级成这段文字 */
  alt?: string;
  /** 单张最大高度(设备像素)，`0` 或不给表示用配置里的值 */
  maxHeight?: number;
}

/**
 * 把一次渲染的结果变成可以直接回给 zhin 的 image 段。
 *
 * 过高的 png 会被切成多段——切割是对同一次渲染做无损切割，不重新布局，
 * 所以分片之间的样式一定是接得上的。
 *
 * @param renderer 渲染器（切割要用它身上的配置）
 * @param result 渲染结果
 * @param options 附加信息
 * @returns 一个或多个 image 段
 */
export function toImageSegments(
  renderer: ShotiumRenderer,
  result: ShotiumRenderResult,
  options: ToImageSegmentsOptions = {},
): ImageSegment[] {
  const parts = result.format === 'png'
    ? renderer.slice(result.data, options.maxHeight)
    : [result.data];

  const base = options.fileName ?? `shot.${result.format}`;
  const stem = base.replace(/\.[^.]+$/, '');
  const extension = base.slice(stem.length) || `.${result.format}`;

  return parts.map((part, index) => ({
    type: 'image',
    data: {
      media: {
        kind: 'base64',
        value: part.toString('base64'),
        mime_type: result.mimeType,
        file_name: parts.length > 1 ? `${stem}-${index + 1}${extension}` : base,
      },
      ...(options.alt ? { alt: options.alt } : {}),
    },
  }));
}
