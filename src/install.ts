/**
 * 接线：把一个渲染器挂到 zhin 的资源树和出站链上。
 *
 * 插件自己的 `setup` 用它，用户项目的 Root `plugin.ts` 也用它——区别只在
 * 谁的 Scope 是 Root。Root 上 provide 的 `htmlRendererToken` 才是整个项目
 * 出站 html 段真正会去查的那一个。
 */
import { htmlRendererToken, seedHtmlRenderer } from 'zhin.js';

import { createShotiumRenderer } from './renderer.js';
import { shotiumToken } from './token.js';

import type { PluginSetupContext } from 'zhin.js';
import type { ShotiumConfig } from './config.js';
import type { RendererLogger, ShotiumRenderer } from './renderer.js';

export interface InstallOptions {
  /** 渲染器配置；不给就读 `context.config.get()` */
  config?: Partial<ShotiumConfig> | Record<string, unknown>;
  /** 日志 */
  logger?: RendererLogger;
  /**
   * 顺带接管 `@zhin.js/core` 富文本段通道里的 html/markdown 转图。
   * 缺省跟着配置里的 `takeOverHtmlSegments` 走。
   */
  takeOverHtmlSegments?: boolean;
  /** 复用一个已经建好的渲染器，而不是新建 */
  renderer?: ShotiumRenderer;
}

/**
 * @param context 插件 `setup` 拿到的上下文
 * @param options 见 {@link InstallOptions}
 * @returns 挂上去的渲染器
 */
export function installShotiumRenderer(
  context: PluginSetupContext<unknown>,
  options: InstallOptions = {},
): ShotiumRenderer {
  const raw = (options.config ?? context.config.get() ?? {}) as Record<string, unknown>;
  const renderer = options.renderer ?? createShotiumRenderer(raw, options.logger);

  context.resources.provide(shotiumToken, renderer);

  /**
   * 已经有人提供了就不抢：CLI 在 Root 上装了 `@zhin.js/html-renderer` 时
   * 重复 provide 会直接抛 `Duplicate resource`，把 bot 拦在启动前。
   * 想让 shotium 顶替官方那套，是把官方那个包卸掉，不是在这里硬挤。
   */
  if (!context.resources.has(htmlRendererToken)) {
    context.resources.provide(htmlRendererToken, renderer);
  } else {
    options.logger?.debug?.(
      '[shotium] Root 上已经有 html-renderer Host 了，本次不接管出站 html 段的渲染',
    );
  }

  const takeOver = options.takeOverHtmlSegments
    ?? (raw.takeOverHtmlSegments as boolean | undefined)
    ?? true;
  if (takeOver) {
    /**
     * `@zhin.js/core` 的富文本段通道（`Adapter.renderSendMessage` 首步）另有一套
     * 能力解析，走的是模块级缓存而不是资源树。种进去之后 markdown/html 段
     * 的转图就落在 shotium 上。
     *
     * 它是进程级的，插件卸载之后不会自动退回官方实现——真要换回去得重启。
     */
    seedHtmlRenderer(renderer);
  }

  context.lifecycle.add(() => renderer.close());
  return renderer;
}
