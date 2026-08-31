import { defineCommand } from 'zhin.js/command';
import { raw } from '@zhin.js/core/runtime';

import { toImageSegments } from '../../src/segments.js';
import { shotiumToken } from '../../src/token.js';

/**
 * `shot <url 或本地 html 路径>`
 *
 * 默认只有 master 能用，这是刻意的：目标既可以是 `http://内网地址`，
 * 也可以是本地路径，等于把 bot 所在机器的网络位置和文件系统借给了发命令的人。
 * 想开给别人，在自己项目里改 `permit`，别在这里放开默认值。
 */
export default defineCommand({
  description: '给网页或本地 HTML 文件截图',
  permit: ['role(master)'],
  params: {
    target: { type: 'string', description: 'http(s) 地址或本地 html 文件路径' },
  },
  async execute({ params, use }) {
    const target = String(params.target ?? '').trim();
    if (!target) return '用法：shot <url 或本地 html 路径>';

    const renderer = use(shotiumToken);
    try {
      const result = await renderer.screenshot(target, { fullPage: true });
      return raw(toImageSegments(renderer, result, { alt: target }));
    } catch (error) {
      return `截图失败：${error instanceof Error ? error.message : String(error)}`;
    }
  },
});
