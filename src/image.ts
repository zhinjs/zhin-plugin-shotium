/**
 * 图片的两件小事：读出尺寸，以及把一张过高的 PNG 无损切开。
 *
 * 不引任何图像库。切割在 zlib 层面做，读尺寸只解析文件头。
 */
import zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** colorType -> 通道数 */
const CHANNELS: Record<number, number> = {
  0: 1, // 灰度
  2: 3, // RGB
  4: 2, // 灰度 + alpha
  6: 4, // RGBA
};

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

interface PngChunk {
  type: string;
  data: Buffer;
}

function readChunks(buf: Buffer): PngChunk[] | null {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;

  const chunks: PngChunk[] = [];
  let offset = 8;

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > buf.length) return null;
    chunks.push({ type, data: buf.subarray(start, end) });
    offset = end + 4;
    if (type === 'IEND') break;
  }

  return chunks;
}

function writeChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

export interface PngInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
}

/**
 * 读 PNG 的 IHDR。
 * @param buf 图片数据
 * @returns 基本信息；不是合法 PNG 时返回 `null`
 */
export function readPngInfo(buf: Buffer): PngInfo | null {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;

  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24]!,
    colorType: buf[25]!,
    interlace: buf[28]!,
  };
}

/** 扫描 JPEG 的 SOF 段拿宽高 */
function readJpegSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buf[offset + 1]!;
    /** 填充字节与无载荷的独立标记 */
    if (marker === 0xff) {
      offset++;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) {
      offset += 2;
      continue;
    }
    const length = buf.readUInt16BE(offset + 2);
    /** SOF0-SOF15，跳过 DHT(c4)、JPG(c8)、DAC(cc) 这三个不是帧头的 */
    const isFrameHeader = marker >= 0xc0 && marker <= 0xcf
      && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrameHeader) {
      return {
        height: buf.readUInt16BE(offset + 5),
        width: buf.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

/** 三种 WebP 头（有损 VP8 / 无损 VP8L / 扩展 VP8X）各有各的写法 */
function readWebpSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return {
      width: (buf.readUIntLE(24, 3) & 0xffffff) + 1,
      height: (buf.readUIntLE(27, 3) & 0xffffff) + 1,
    };
  }
  if (chunk === 'VP8 ') {
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  return null;
}

/**
 * 读出一张图的宽高。
 *
 * 之所以要这个：`HtmlRendererHost.render` 的返回值里有 `width` / `height`，
 * 而引擎给的是编码后的字节。与其报一个「请求的宽度」糊弄过去，不如把
 * 实际出图的尺寸解析出来——布局撑宽的时候两者并不相等。
 *
 * @param buf 图片数据
 * @returns 宽高；认不出来的格式返回 `null`
 */
export function readImageSize(buf: Buffer): { width: number; height: number } | null {
  const png = readPngInfo(buf);
  if (png) return { width: png.width, height: png.height };
  return readJpegSize(buf) ?? readWebpSize(buf);
}

/** Paeth 预测器 */
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** 还原被过滤的扫描线，去掉每行开头的过滤器标记 */
function unfilter(filtered: Buffer, width: number, height: number, bpp: number): Buffer {
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);

  for (let y = 0; y < height; y++) {
    const filterType = filtered[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    const up = dst - stride;

    for (let x = 0; x < stride; x++) {
      const rawByte = filtered[src + x]!;
      const a = x >= bpp ? out[dst + x - bpp]! : 0;
      const b = y > 0 ? out[up + x]! : 0;
      const c = x >= bpp && y > 0 ? out[up + x - bpp]! : 0;

      let value: number;
      switch (filterType) {
        case 0: value = rawByte; break;
        case 1: value = rawByte + a; break;
        case 2: value = rawByte + b; break;
        case 3: value = rawByte + ((a + b) >> 1); break;
        case 4: value = rawByte + paeth(a, b, c); break;
        default: value = rawByte;
      }
      out[dst + x] = value & 0xff;
    }
  }

  return out;
}

/**
 * 把一张 PNG 按高度切成若干张 PNG。
 *
 * 与「改视窗高度重新截图」相比，这里是对同一次渲染结果做无损切割：
 * 不重新布局，也就不会出现分片之间样式对不上的情况。
 *
 * @param buf 原始 PNG
 * @param sliceHeight 每片高度(设备像素)
 * @param level deflate 级别 0-9，越低越快、体积越大
 * @returns 切好的 PNG 列表；处理不了时返回 `null`，由调用方回退整张
 */
export function splitPng(buf: Buffer, sliceHeight: number, level = 3): Buffer[] | null {
  const info = readPngInfo(buf);
  if (!info) return null;
  /** 隔行扫描、非 8 位深都不处理，交给调用方回退 */
  if (info.interlace !== 0 || info.bitDepth !== 8) return null;

  const channels = CHANNELS[info.colorType];
  if (!channels) return null;

  const height = Math.max(1, Math.floor(sliceHeight));
  if (height >= info.height) return [buf];

  const chunks = readChunks(buf);
  if (!chunks) return null;

  const idat = chunks.filter((item) => item.type === 'IDAT').map((item) => item.data);
  if (idat.length === 0) return null;

  let inflated: Buffer;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }

  const stride = info.width * channels;
  if (inflated.length < (stride + 1) * info.height) return null;

  const pixels = unfilter(inflated, info.width, info.height, channels);

  /** 要一并带到每张分片里的辅助分块 */
  const extras = chunks.filter((item) =>
    ['PLTE', 'tRNS', 'gAMA', 'sRGB', 'cHRM', 'iCCP', 'pHYs'].includes(item.type));

  const list: Buffer[] = [];
  for (let top = 0; top < info.height; top += height) {
    const sliceRows = Math.min(height, info.height - top);

    /** 重新加上过滤器标记，统一用 0(None)，压缩交给 deflate */
    const body = Buffer.alloc((stride + 1) * sliceRows);
    for (let y = 0; y < sliceRows; y++) {
      body[y * (stride + 1)] = 0;
      pixels.copy(body, y * (stride + 1) + 1, (top + y) * stride, (top + y + 1) * stride);
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(info.width, 0);
    ihdr.writeUInt32BE(sliceRows, 4);
    ihdr[8] = info.bitDepth;
    ihdr[9] = info.colorType;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    list.push(Buffer.concat([
      PNG_SIGNATURE,
      writeChunk('IHDR', ihdr),
      ...extras.map((item) => writeChunk(item.type, item.data)),
      writeChunk('IDAT', zlib.deflateSync(body, { level })),
      writeChunk('IEND', Buffer.alloc(0)),
    ]));
  }

  return list;
}
