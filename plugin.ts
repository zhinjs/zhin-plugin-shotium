import { definePlugin } from 'zhin.js';
import { getLogger } from '@zhin.js/logger';

import { installShotiumRenderer } from './src/install.js';

import type { ShotiumConfig } from './src/config.js';

export default definePlugin<Partial<ShotiumConfig>>({
  name: 'shotium',
  metadata: {
    displayName: 'Shotium 渲染',
    icon: 'Image',
  },
  setup(context) {
    const logger = getLogger('shotium');
    const renderer = installShotiumRenderer(context, { logger });
    /**
     * 引擎在这里还没起来——`start()` 推迟到第一次渲染。冷启动的钱要付，
     * 但不该由 bot 的启动路径来付：装了插件不等于这次运行会用到它。
     */
    logger.info(`shotium 渲染器已装配（${renderer.status().mode}），首次渲染时启动引擎`);
  },
});
