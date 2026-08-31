# @zhin.js/plugin-shotium

给 [zhin.js](https://github.com/zhinjs/zhin) 换一个 HTML 渲染后端：把 [shotium](https://github.com/sj817/shotium) 接进来，用真正的 Blink 布局把 HTML 渲染成图片。

shotium 是一个被裁剪过的 Chromium：只留下 Blink 布局、Skia CPU 光栅化、字体与图片解码，以及 Chromium 的网络栈。V8、content 框架、GPU 进程、DevTools 协议全部拿掉了。它以 Node-API 的形式跑在 Node.js 进程里，没有浏览器进程，也没有 CDP 往返。

对 zhin 来说，这换掉的是 `@zhin.js/html-renderer` 里那套 satori + resvg。差别在于 CSS 支持面：satori 实现的是 Flexbox 的一个子集，Grid、浮动、`position: absolute`、伪元素、滤镜都不在里面；这里是 Chromium 自己的排版代码，写什么样式就是什么效果。

代价是页面里的 JavaScript 不会执行。模板必须是服务端渲染好的静态 HTML。

![CSS Grid、绝对定位、渐变与模糊滤镜、中文与彩色 emoji 的渲染结果](./docs/sample.png)

上图由 `render()` 直接产出：CSS Grid、`position: absolute`、`linear-gradient`、`filter: blur()`、中文与彩色 emoji 都来自宿主机字体，没有一次网络请求。

## 安装

```bash
pnpm add @zhin.js/plugin-shotium
```

引擎按平台以 optional dependency 形式分发，安装时只会下载当前平台的那一个。win32-x64 上 0.3.3 版本约 47 MB。

## 三种接线方式

zhin 的出站 HTML 转图有两条路，接线方式的差别就在于覆盖到哪一条。

| 方式 | 覆盖 Plugin Runtime 出站 `html` 段 | 覆盖 `@zhin.js/core` 富文本段 | 需要改的东西 |
| --- | --- | --- | --- |
| A. 当普通插件挂上 | 否 | 是 | 只改 `package.json` 与配置 |
| B. 在 Root `plugin.ts` 里接线 | 是 | 是 | Root 插件加三行 |
| C. 用 npm alias 顶替官方包 | 是 | 是 | 改一行依赖声明 |

三种可以只选一种。B 和 C 都要求项目里**没有**安装 `@zhin.js/html-renderer`：CLI 检测到那个包就会在 Root 上装它的 Host，同一个 token 再 provide 一次会抛 `Duplicate resource`。本插件遇到这种情况会跳过并打一条 debug 日志，不会拦住启动。

### A. 当普通插件挂上

在项目的 `package.json` 里挂一个实例：

```jsonc
{
  "zhin": {
    "plugins": [
      { "package": "@zhin.js/plugin-shotium", "instanceKey": "shotium" }
    ]
  }
}
```

配置写在 `zhin.config.yml` 的 `plugins.shotium` 下：

```yaml
plugins:
  shotium:
    viewport:
      width: 640
    maxImageHeight: 4000
```

这样接进来之后：

- 本插件自己的命令、以及挂在它下面的子插件，可以 `use(shotiumToken)` 拿到渲染器；
- `@zhin.js/core` 富文本段通道里的 `html` / `markdown` 转图落到 shotium 上（由 `takeOverHtmlSegments` 控制）。

Plugin Runtime 的出站规范化读的是 Root 资源，普通插件的 Scope 够不着——zhin 的资源作用域是一条父子链，兄弟插件之间互相看不见。要覆盖那一条，用 B 或 C。

### B. 在 Root `plugin.ts` 里接线

Root 插件的 `setup` 拿到的就是 Root Scope，CLI 装完 Host 之后才轮到它，所以这里 provide 的 `htmlRendererToken` 正是出站链会去查的那一个：

```ts
import { definePlugin } from 'zhin.js';
import { installShotiumRenderer } from '@zhin.js/plugin-shotium';

export default definePlugin({
  name: 'my-bot',
  setup(context) {
    installShotiumRenderer(context, { config: { viewport: { width: 640 } } });
  },
});
```

`installShotiumRenderer` 做四件事：provide `shotiumToken`、在 Root 上补 `htmlRendererToken`、种进 `@zhin.js/core` 的富文本段通道、把关闭动作登记进 `lifecycle`。

这种方式下不必再把插件挂进 `zhin.plugins`，命令也就不会注册。两者同时用会建出两个渲染器实例（共用同一台引擎，多出来的只是各自的字体缓存）。

### C. 用 npm alias 顶替官方包

CLI 是按包名 `@zhin.js/html-renderer` 动态加载渲染器的，把这个名字指过来即可：

```jsonc
{
  "dependencies": {
    "@zhin.js/html-renderer": "npm:@zhin.js/plugin-shotium@^0.1.0"
  }
}
```

本包根导出的 `createHtmlRenderer(config, logger)` 与官方那个同名同签名，CLI 读 `exports["."].import` 拿到的就是它。这种方式不需要动任何代码，代价是 `zhin doctor` 之类按包名做的诊断会把它当成官方包。

## 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `mode` | `inprocess` | `inprocess` 单张开销最小，引擎内存算在 bot 头上；`daemon` 放进独立进程，bot 重启不用重新付冷启动的钱 |
| `viewport.width` | `800` | 视窗宽度，同时是 HTML 片段的排版宽度 |
| `viewport.height` | `600` | 视窗高度。片段渲染截的是 `body` 的盒子，这个值只影响 `vh` 与媒体查询 |
| `scale` | `1` | 设备像素比，0.01-8 |
| `type` | `png` | 截图命令的默认格式。出站 `html` 段固定 png |
| `quality` | `90` | 1-100，只对 jpeg/webp 生效 |
| `timeout` | `30000` | 导航超时，单位毫秒 |
| `waitUntil` | `load` | `networkidle` 会再多等一个 500ms 的静默窗口，适合 load 之后还在继续取资源的页面 |
| `backgroundColor` | `#ffffff` | HTML 片段的底色，整页文档不受影响 |
| `fontFamily` | 系统字体栈 | HTML 片段的默认字体，用的是宿主机装的字体 |
| `maxImageHeight` | `0` | 超过这个高度就无损切成多张，`0` 表示不切，只对 png 生效 |
| `sliceCompression` | `3` | 切片重新编码的 deflate 级别 |
| `allowFileAccess` | `true` | 允许文档读取 `file:` 子资源 |
| `takeOverHtmlSegments` | `true` | 接管 `@zhin.js/core` 富文本段通道里的 HTML 转图 |
| `cacheDir` | 空 | HTTP 磁盘缓存目录。留空用引擎默认目录，填 `off` 关掉 |
| `cacheMaxBytes` | `268435456` | 缓存上限，单位字节 |
| `userAgent` | 空 | 留空用引擎内置的 |
| `idleTimeoutMs` | `300000` | `daemon` 模式的空闲退出时间，`0` 表示不退出 |
| `logStats` | `false` | 每次渲染打一行耗时统计 |

越界的值会被夹回合法区间，认不出来的枚举值退回默认值。一个写错的 `scale: 100` 会渲染出按 8 倍缩放的图，而不是让 bot 起不来。

`cacheDir` 和 `userAgent` 是建引擎时定死的，热重载改这两项不会生效，日志里会提示一次「需要重启进程」。

## 给别的代码用

`shotiumToken` 拿到的对象同时是 `HtmlRendererService` 和一个截图器：

```ts
import { shotiumToken } from '@zhin.js/plugin-shotium';
import { defineCommand } from 'zhin.js/command';

export default defineCommand({
  description: '渲染一张战绩卡',
  async execute({ use }) {
    const renderer = use(shotiumToken);
    const card = await renderer.render(html, { width: 640 });
    // card.data 是 PNG Buffer，card.width / card.height 是实际出图尺寸
  },
});
```

| 方法 | 作用 |
| --- | --- |
| `render(html, options)` | HTML 字符串转 png。片段会被包成完整文档，截 `body` 的盒子，高度由内容决定 |
| `renderImage(html, options)` | 同上，但格式听调用方的 |
| `renderJsx(element, options)` | JSX 元素转 png |
| `renderComponent(component, props, options)` | 组件转 png |
| `screenshot(target, options)` | 对 URL 或本地文件截图 |
| `slice(image, maxHeight)` | 把过高的 png 无损切成几张 |
| `registerFont(font)` / `getFonts()` / `clearFonts()` | 字体注册，与官方 renderer 同形 |
| `status()` | 引擎形态、字体数量、生效配置 |

`toImageSegments(renderer, result, options)` 把渲染结果转成 zhin 的 `image` 段，需要切分时自动切成多段：

```ts
import { toImageSegments } from '@zhin.js/plugin-shotium';
import { raw } from '@zhin.js/core/runtime';

return raw(toImageSegments(renderer, card, { fileName: 'card.png', alt: '战绩卡' }));
```

## 命令

按方式 A 挂上之后会注册一个命令，触发词带实例前缀，默认是 `shotium.shot`：

```
shotium.shot https://example.com
```

这个命令默认只有 master 能用。目标既可以是内网地址，也可以是本地路径，等于把 bot 所在机器的网络位置和文件系统借给了发命令的人。要开给其他人，在自己项目里重写这条命令的 `permit`。

## 与官方 html-renderer 的差别

| | `@zhin.js/html-renderer` | 本插件 |
| --- | --- | --- |
| 排版 | satori（Flexbox 子集） | Blink，与 Chrome 一致 |
| 输出 | svg / png | png / jpeg / webp |
| SVG | 支持 | 不支持，传 `format: 'svg'` 会拿到 png 并提示一次 |
| 字体 | 内置字体 + `registerFont` | 宿主机字体 + `registerFont`（写成 `@font-face`，依赖 `allowFileAccess`） |
| Emoji | 从 twemoji CDN 取 | 宿主机的 emoji 字体，不发网络请求 |
| 远程图片 | 依赖 satori 的取数 | Chromium 网络栈，带 HTTP 磁盘缓存 |
| URL 截图 | 不支持 | 支持 |
| 安装体积 | 纯 JavaScript 加 resvg | 单平台预编译引擎，win32-x64 约 47 MB |

## 已知边界

- 页面里的 JavaScript 不执行。模板要在插件侧先渲染好再交过来。
- 产不出 SVG。引擎做的是光栅化，没有矢量导出这条路。
- `slice` 只处理 8 位非隔行 PNG，其余格式原样返回一张。
- `takeOverHtmlSegments` 种进去的渲染器是进程级的，插件卸载后不会自动退回官方实现，换回去要重启进程。
- 支持的平台跟着 shotium 走：win32-x64、win32-arm64、linux-x64、linux-arm64、darwin-x64、darwin-arm64。

## 开发

```bash
pnpm install
pnpm run build     # src -> lib
pnpm run lint      # 连 plugin.ts、commands、tests 一起类型检查
pnpm test
```

`plugin.ts` 与 `commands/` 下的 TypeScript 在 `prepack` 时会编译成同目录的 JavaScript，`postpack` 再清掉——约定目录是按包根目录扫的，发布产物里必须是 JavaScript。

## License

MIT
