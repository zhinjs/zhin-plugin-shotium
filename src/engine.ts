/**
 * 引擎句柄：进程内的那台，或者独立进程里的那台。
 *
 * 两者的差别只在启动方式和内存算在谁头上，截图参数完全一样。
 */
import {
  daemon,
  releaseMemory,
  screenshot,
  start,
  status,
  stop,
} from '@shotkit/shotium';

import type {
  DaemonClient,
  ScreenshotOptions,
  ScreenshotResult,
  StartOptions,
} from '@shotkit/shotium';
import type { ShotiumConfig } from './config.js';

/** 只要求这几个方法，省得把 `@zhin.js/logger` 拖进渲染层 */
export interface RendererLogger {
  debug?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
}

export interface Engine {
  screenshot(options: ScreenshotOptions): Promise<ScreenshotResult>;
  /** 一批渲染做完之后，把引擎能重建的内存还给系统 */
  release(): void;
  /** 这台引擎是什么形态，用于日志 */
  describe(): string;
  close(): Promise<void>;
}

/** 把插件配置里和引擎启动有关的部分挑出来 */
export function toStartOptions(config: ShotiumConfig): StartOptions {
  const options: StartOptions = { cacheMaxBytes: config.cacheMaxBytes };

  /**
   * 留空是「用引擎默认目录」，`off` 才是「关掉」——两者不能混为一谈。
   * 默认开着：模板拉远端图片时，一次冷 https 请求的钱比整张图的渲染还贵。
   */
  const cacheDir = config.cacheDir.trim();
  if (cacheDir === 'off') {
    options.cacheDir = null;
  } else if (cacheDir) {
    options.cacheDir = cacheDir;
  }

  if (config.userAgent) options.userAgent = config.userAgent;
  return options;
}

/**
 * 进程内引擎。
 *
 * `start()` 是幂等的，但只对**同一套**参数幂等：引擎在一个进程里只建一次，
 * 拿另一套 `cacheDir` / `userAgent` 再调会抛错而不是悄悄用旧值。zhin 热重载
 * 会重跑 `setup`，所以这个错误在开发时很容易撞上——撞上了就说清楚
 * 「这个改动要重启进程」，然后继续用已经在跑的那台，而不是让 bot 起不来。
 */
function createInprocessEngine(config: ShotiumConfig, logger?: RendererLogger): Engine {
  const options = toStartOptions(config);
  let started = false;
  let mismatchWarned = false;

  const ensureStarted = (): void => {
    if (started && status().running) return;
    try {
      const result = start(options);
      logger?.debug?.(
        `[shotium] 进程内引擎已启动 cache=${result.cacheActive ? result.cacheDir : '已关闭'}`,
      );
    } catch (error) {
      if (!status().running) throw error;
      if (!mismatchWarned) {
        mismatchWarned = true;
        logger?.warn?.(
          '[shotium] 引擎已经用另一套参数启动过了，本次沿用正在跑的那台。'
          + `cacheDir / userAgent 的改动需要重启进程才生效：${
            error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    started = true;
  };

  return {
    async screenshot(shot) {
      ensureStarted();
      return screenshot(shot);
    },
    release() {
      if (status().running) releaseMemory();
    },
    describe: () => 'inprocess',
    async close() {
      /**
       * 不 `stop()`：引擎是进程级的，zhin 的热重载是「新一代先就绪、旧一代再回收」，
       * 这里把引擎停掉会连着刚建立的新一代一起停。交还内存就够了，
       * 下一次截图会把同一台引擎原样接回去。
       */
      if (status().running) releaseMemory({ releaseWorkingSet: true });
    },
  };
}

/**
 * 常驻守护进程引擎。
 *
 * 引擎在独立进程里，bot 重启不用重新付冷启动的钱。连接断了自动重连，
 * 重连之后仍然失败才把错误抛给调用方——第二次的报错是渲染本身的问题。
 */
function createDaemonEngine(config: ShotiumConfig, logger?: RendererLogger): Engine {
  const options = { ...toStartOptions(config), idleTimeoutMs: config.idleTimeoutMs };
  let client: DaemonClient | null = null;
  let pending: Promise<DaemonClient> | null = null;

  const connect = async (): Promise<DaemonClient> => {
    if (client) return client;
    if (!pending) {
      pending = daemon
        .connect(options)
        .then((connected) => {
          client = connected;
          connected.once('close', () => {
            client = null;
            logger?.warn?.('[shotium] 守护进程连接已断开，下次渲染时重连');
          });
          logger?.debug?.('[shotium] 守护进程引擎已连接');
          return connected;
        })
        .finally(() => {
          pending = null;
        });
    }
    return pending;
  };

  return {
    async screenshot(shot) {
      try {
        return await (await connect()).screenshot(shot);
      } catch {
        /** 连接层面的问题重连一次再试；渲染本身的报错会在第二次原样抛出 */
        client = null;
        return (await connect()).screenshot(shot);
      }
    },
    release() {
      /** 守护进程的内存不归本进程管，它自己有空闲退出 */
    },
    describe: () => 'daemon',
    async close() {
      client?.close();
      client = null;
    },
  };
}

/**
 * 按配置建一台引擎。
 * @param config 插件配置
 * @param logger 日志
 * @returns 引擎句柄
 */
export function createEngine(config: ShotiumConfig, logger?: RendererLogger): Engine {
  return config.mode === 'daemon'
    ? createDaemonEngine(config, logger)
    : createInprocessEngine(config, logger);
}
