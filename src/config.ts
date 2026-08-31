/**
 * 插件配置。
 *
 * 字段与 `schema.json` 一一对应；`schema.json` 是 zhin 读默认值的地方，
 * 这里的 {@link defaultConfig} 是同一份默认值在 TypeScript 侧的副本，
 * 供不经过 zhin 直接 `createShotiumRenderer()` 的调用方使用。两处改动要一起改。
 */

/** 引擎跑在哪里 */
export type EngineMode = 'inprocess' | 'daemon';

/** 输出格式 */
export type ImageType = 'png' | 'jpeg' | 'webp';

/** 导航等待策略 */
export type WaitUntil = 'load' | 'networkidle';

export interface ShotiumViewport {
  width: number;
  height: number;
}

export interface ShotiumConfig {
  /**
   * `inprocess` 把引擎跑在 bot 进程里，单张开销最小，代价是引擎的内存算在 bot 头上；
   * `daemon` 把引擎放进独立进程，bot 重启不用重新付冷启动的钱。
   */
  mode: EngineMode;
  /** 默认视窗（CSS 像素）。宽度同时是 html 片段的排版宽度 */
  viewport: ShotiumViewport;
  /** 设备像素比 0.01-8 */
  scale: number;
  /** 默认输出格式 */
  type: ImageType;
  /** 压缩质量 1-100，只对 jpeg/webp 生效 */
  quality: number;
  /** 导航超时(ms) */
  timeout: number;
  /** 导航等待策略 */
  waitUntil: WaitUntil;
  /** html 片段的底色，整页文档不受影响 */
  backgroundColor: string;
  /** html 片段的默认字体栈 */
  fontFamily: string;
  /**
   * 单张图片的最大高度(设备像素)，超过就切成多张。`0` 表示不切。
   *
   * 切割是对同一次渲染结果做无损切割，不是「改视窗高度重截几次」，
   * 因此不会出现分片之间样式对不上的情况。只对 png 生效。
   */
  maxImageHeight: number;
  /**
   * 分片重新编码时的 deflate 级别 0-9。
   *
   * 切片要把整张 PNG 拆开重压一遍，这一步在大图上并不便宜：同一份像素
   * level 9 要 1.3s、level 6 要 0.5s、level 3 只要 0.19s，而体积差别只有
   * 个位数百分比。发到聊天里的图不值得为这点体积多等半秒。
   */
  sliceCompression: number;
  /** 让文档读取 `file:` 子资源。本地模板里的图片、字体要靠它 */
  allowFileAccess: boolean;
  /** 是否接管出站 html/markdown 段的转图（见 README「三种接线方式」） */
  takeOverHtmlSegments: boolean;
  /** HTTP 磁盘缓存目录，留空用引擎默认目录，填 `off` 关掉缓存 */
  cacheDir: string;
  /** HTTP 磁盘缓存上限(字节) */
  cacheMaxBytes: number;
  /** 自定义 UA，留空用引擎内置的 */
  userAgent: string;
  /** daemon 模式下的空闲退出时间(ms)，`0` 表示不退出 */
  idleTimeoutMs: number;
  /** 每次渲染打一行耗时统计 */
  logStats: boolean;
}

export const defaultConfig: ShotiumConfig = {
  mode: 'inprocess',
  viewport: { width: 800, height: 600 },
  scale: 1,
  type: 'png',
  quality: 90,
  timeout: 30_000,
  waitUntil: 'load',
  backgroundColor: '#ffffff',
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif',
  maxImageHeight: 0,
  sliceCompression: 3,
  allowFileAccess: true,
  takeOverHtmlSegments: true,
  cacheDir: '',
  cacheMaxBytes: 256 * 1024 * 1024,
  userAgent: '',
  idleTimeoutMs: 300_000,
  logStats: false,
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const pickNumber = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number => (typeof value === 'number' && Number.isFinite(value)
  ? clamp(value, min, max)
  : fallback);

const pickString = <T extends string>(
  value: unknown,
  fallback: T,
  allowed?: readonly T[],
): T => {
  if (typeof value !== 'string') return fallback;
  if (allowed && !allowed.includes(value as T)) return fallback;
  return value as T;
};

const pickBoolean = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

/**
 * 把 zhin 交来的配置对象补齐成完整配置。
 *
 * 越界的值静默夹到合法区间而不是报错：一个写错的 `scale: 100` 不该让 bot 起不来，
 * 它该渲染出一张按 8 倍缩放的图，然后让人看出来自己写错了。
 *
 * @param raw `context.config.get()` 拿到的原始对象
 * @returns 完整配置
 */
export function resolveConfig(raw: unknown): ShotiumConfig {
  const input = (raw ?? {}) as Partial<ShotiumConfig> & Record<string, unknown>;
  const viewport = (input.viewport ?? {}) as Partial<ShotiumViewport>;

  return {
    mode: pickString(input.mode, defaultConfig.mode, ['inprocess', 'daemon']),
    viewport: {
      width: pickNumber(viewport.width, defaultConfig.viewport.width, 1, 30_000),
      height: pickNumber(viewport.height, defaultConfig.viewport.height, 1, 30_000),
    },
    scale: pickNumber(input.scale, defaultConfig.scale, 0.01, 8),
    type: pickString(input.type, defaultConfig.type, ['png', 'jpeg', 'webp']),
    quality: pickNumber(input.quality, defaultConfig.quality, 1, 100),
    timeout: pickNumber(input.timeout, defaultConfig.timeout, 1, 600_000),
    waitUntil: pickString(input.waitUntil, defaultConfig.waitUntil, ['load', 'networkidle']),
    backgroundColor: pickString(input.backgroundColor, defaultConfig.backgroundColor),
    fontFamily: pickString(input.fontFamily, defaultConfig.fontFamily),
    maxImageHeight: pickNumber(input.maxImageHeight, defaultConfig.maxImageHeight, 0, 100_000),
    sliceCompression: pickNumber(input.sliceCompression, defaultConfig.sliceCompression, 0, 9),
    allowFileAccess: pickBoolean(input.allowFileAccess, defaultConfig.allowFileAccess),
    takeOverHtmlSegments: pickBoolean(
      input.takeOverHtmlSegments,
      defaultConfig.takeOverHtmlSegments,
    ),
    cacheDir: pickString(input.cacheDir, defaultConfig.cacheDir),
    cacheMaxBytes: pickNumber(
      input.cacheMaxBytes,
      defaultConfig.cacheMaxBytes,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    userAgent: pickString(input.userAgent, defaultConfig.userAgent),
    idleTimeoutMs: pickNumber(input.idleTimeoutMs, defaultConfig.idleTimeoutMs, 0, 86_400_000),
    logStats: pickBoolean(input.logStats, defaultConfig.logStats),
  };
}
