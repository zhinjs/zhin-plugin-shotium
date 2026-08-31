import { createToken } from 'zhin.js';

import type { ShotiumRenderer } from './renderer.js';

/**
 * 渲染器的 Host token。
 *
 * `context.resources.use(shotiumToken)` 能拿到它的地方，是本插件自己的
 * 命令、以及挂在本插件下面的子插件——zhin 的 Scope 是一条父子链，
 * 兄弟插件看不到。想让整个项目都能用，把它 provide 到 Root 上，
 * 见 README「三种接线方式」。
 */
export const shotiumToken = createToken<ShotiumRenderer>(
  'shotium.renderer.host',
  'shotium 渲染器（HTML/URL → 图片）',
);
