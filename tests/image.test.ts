import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { readImageSize, readPngInfo, splitPng } from '../src/image.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = -1;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** 一张 RGBA、每行渐变的测试图，行内容与 y 有关，方便验证切割没串行 */
function makePng(width: number, height: number): Buffer {
  const stride = width * 4;
  const rawData = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rawData[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const at = y * (stride + 1) + 1 + x * 4;
      rawData[at] = y & 0xff;
      rawData[at + 1] = x & 0xff;
      rawData[at + 2] = (x + y) & 0xff;
      rawData[at + 3] = 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rawData)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('readPngInfo / readImageSize', () => {
  it('读得出 PNG 的宽高', () => {
    const png = makePng(120, 34);
    expect(readPngInfo(png)).toMatchObject({ width: 120, height: 34, bitDepth: 8, colorType: 6 });
    expect(readImageSize(png)).toEqual({ width: 120, height: 34 });
  });

  it('不是图片就返回 null，而不是瞎猜一个尺寸', () => {
    expect(readPngInfo(Buffer.from('hello'))).toBeNull();
    expect(readImageSize(Buffer.from('hello'))).toBeNull();
  });

  it('认得出 JPEG 的 SOF', () => {
    /** SOI + APP0 + SOF0(高 7、宽 11) + EOI */
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]),
      Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x07, 0x00, 0x0b]),
      Buffer.alloc(16),
      Buffer.from([0xff, 0xd9]),
    ]);
    expect(readImageSize(jpeg)).toEqual({ width: 11, height: 7 });
  });
});

describe('splitPng', () => {
  it('高度不够就原样返回一张', () => {
    const png = makePng(10, 10);
    expect(splitPng(png, 100)).toEqual([png]);
  });

  it('按高度切开，每片都是合法 PNG 且高度加起来等于原图', () => {
    const png = makePng(16, 50);
    const parts = splitPng(png, 20);
    expect(parts).not.toBeNull();
    expect(parts).toHaveLength(3);

    const heights = parts!.map((part) => readPngInfo(part)!.height);
    expect(heights).toEqual([20, 20, 10]);
    for (const part of parts!) {
      expect(readPngInfo(part)!.width).toBe(16);
    }
  });

  it('切完的像素和原图对得上（无损）', () => {
    const png = makePng(4, 6);
    const parts = splitPng(png, 2, 9)!;
    /** 第二片的第一行来自原图第 2 行，红色通道就是 y */
    const second = parts[1]!;
    const info = readPngInfo(second)!;
    const raw = zlib.inflateSync(extractIdat(second));
    expect(info.height).toBe(2);
    expect(raw[1]).toBe(2);
  });

  it('不是 PNG 就返回 null，让调用方自己回退', () => {
    expect(splitPng(Buffer.from('not a png'), 10)).toBeNull();
  });
});

function extractIdat(png: Buffer): Buffer {
  const parts: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') parts.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  return Buffer.concat(parts);
}
