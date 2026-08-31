import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { resolveConfig, defaultConfig } from '../src/config.js';
import { buildFontFaces, isFullDocument, toEngineTarget, wrapDocument } from '../src/html.js';
import { serializeJsxToHtml } from '../src/jsx.js';
import { toImageSegments } from '../src/segments.js';

import type { ShotiumRenderResult, ShotiumRenderer } from '../src/renderer.js';

describe('resolveConfig', () => {
  it('空配置补齐成默认值', () => {
    expect(resolveConfig(undefined)).toEqual(defaultConfig);
    expect(resolveConfig({})).toEqual(defaultConfig);
  });

  it('越界的值夹回合法区间，而不是让 bot 起不来', () => {
    expect(resolveConfig({ scale: 100 }).scale).toBe(8);
    expect(resolveConfig({ scale: 0 }).scale).toBe(0.01);
    expect(resolveConfig({ quality: -5 }).quality).toBe(1);
    expect(resolveConfig({ sliceCompression: 42 }).sliceCompression).toBe(9);
  });

  it('认不出来的枚举值退回默认值', () => {
    expect(resolveConfig({ mode: 'cluster' }).mode).toBe('inprocess');
    expect(resolveConfig({ type: 'avif' }).type).toBe('png');
    expect(resolveConfig({ waitUntil: 'domcontentloaded' }).waitUntil).toBe('load');
  });

  it('viewport 只写一半时另一半保留默认值', () => {
    expect(resolveConfig({ viewport: { width: 540 } }).viewport)
      .toEqual({ width: 540, height: defaultConfig.viewport.height });
  });
});

describe('wrapDocument', () => {
  it('片段包成完整文档，宽度写死在 body 上', () => {
    const html = wrapDocument('<div>hi</div>', {
      width: 540,
      backgroundColor: '#fff',
      fontFamily: 'sans-serif',
    });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('width:540px');
    expect(html).toContain('<div>hi</div>');
  });

  it('已经是完整文档就原样放行', () => {
    const source = '<!DOCTYPE html><html><body>x</body></html>';
    expect(isFullDocument(source)).toBe(true);
    expect(wrapDocument(source, {
      width: 540,
      backgroundColor: '#fff',
      fontFamily: 'sans-serif',
    })).toBe(source);
  });

  it('完整文档也要能拿到注册进来的字体', () => {
    const html = wrapDocument('<html><head><title>t</title></head><body>x</body></html>', {
      width: 540,
      backgroundColor: '#fff',
      fontFamily: 'sans-serif',
      fontFaces: '@font-face{font-family:"X"}',
    });
    expect(html).toContain('@font-face{font-family:"X"}');
    expect(html.indexOf('@font-face')).toBeLessThan(html.indexOf('</head>'));
  });

  it('底色不能提前闭合 style 标签', () => {
    const html = wrapDocument('<i>x</i>', {
      width: 100,
      backgroundColor: '#fff}</style><script>alert(1)</script><style>{',
      fontFamily: 'sans-serif',
    });
    expect(html).not.toContain('<script>');
  });
});

describe('buildFontFaces', () => {
  it('没有字体时不写任何东西', () => {
    expect(buildFontFaces([])).toBe('');
  });

  it('字体落盘之后用 file:// 引回去', () => {
    const rules = buildFontFaces([
      { name: 'Test Sans', data: Buffer.from('wOFFfake-font-bytes'), weight: 700 },
    ]);
    expect(rules).toContain('font-family:"Test Sans"');
    expect(rules).toContain('font-weight:700');

    const url = /url\("(file:[^"]+)"\)/.exec(rules)?.[1];
    expect(url).toBeTruthy();
    expect(url).toMatch(/\.woff$/);
    expect(fs.existsSync(new URL(url!))).toBe(true);
  });
});

describe('toEngineTarget', () => {
  it('http/https 原样交给引擎', () => {
    expect(toEngineTarget('https://example.com/a')).toBe('https://example.com/a');
  });

  it('本地路径转成 file:// 绝对地址', () => {
    expect(toEngineTarget('./a.html')).toMatch(/^file:\/\/\/.*a\.html$/);
  });
});

describe('serializeJsxToHtml', () => {
  it('属性、style 与子节点', () => {
    expect(serializeJsxToHtml({
      type: 'div',
      props: { class: 'card', style: { fontSize: '12px' }, children: 'hi' },
    })).toBe('<div class="card" style="font-size: 12px">hi</div>');
  });

  it('文本被转义，裸 HTML 只走 dangerouslySetInnerHTML', () => {
    expect(serializeJsxToHtml('<script>')).toBe('&lt;script&gt;');
    expect(serializeJsxToHtml({
      type: 'div',
      props: { dangerouslySetInnerHTML: { __html: '<b>x</b>' } },
    })).toBe('<div><b>x</b></div>');
  });

  it('自闭合标签不带结束标签', () => {
    expect(serializeJsxToHtml({ type: 'img', props: { src: 'a.png' } }))
      .toBe('<img src="a.png" />');
  });
});

describe('toImageSegments', () => {
  const result: ShotiumRenderResult = {
    data: Buffer.from('one'),
    format: 'png',
    width: 10,
    height: 10,
    mimeType: 'image/png',
    stats: {} as ShotiumRenderResult['stats'],
  };

  it('单张时文件名不加序号', () => {
    const renderer = { slice: (image: Buffer) => [image] } as unknown as ShotiumRenderer;
    const segments = toImageSegments(renderer, result, { fileName: 'card.png' });
    expect(segments).toHaveLength(1);
    expect(segments[0]!.data.media).toMatchObject({
      kind: 'base64',
      value: Buffer.from('one').toString('base64'),
      mime_type: 'image/png',
      file_name: 'card.png',
    });
  });

  it('切成多张时按序号命名', () => {
    const renderer = {
      slice: () => [Buffer.from('a'), Buffer.from('b')],
    } as unknown as ShotiumRenderer;
    const segments = toImageSegments(renderer, result, { fileName: 'card.png' });
    expect(segments.map((item) => item.data.media.file_name))
      .toEqual(['card-1.png', 'card-2.png']);
  });

  it('非 png 不进切割器', () => {
    const renderer = {
      slice: () => {
        throw new Error('不该被调用');
      },
    } as unknown as ShotiumRenderer;
    const segments = toImageSegments(renderer, { ...result, format: 'jpeg', mimeType: 'image/jpeg' });
    expect(segments).toHaveLength(1);
    expect(segments[0]!.data.media.file_name).toBe('shot.jpeg');
  });
});
