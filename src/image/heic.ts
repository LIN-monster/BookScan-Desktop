// Read only the primary HEIF still and its referenced HEVC tiles.
// Each box and field is bounded by its parent. Never resolve external references.
function check(
  value: unknown,
  message = "文件结构损坏或不支持",
): asserts value {
  if (!value) throw Error("HEIC · " + message);
}
class Reader {
  pos = 0;
  constructor(readonly data: Uint8Array) {}
  get left() {
    return this.data.length - this.pos;
  }
  take(n: number) {
    check(n >= 0 && n <= this.left);
    const start = this.pos;
    this.pos += n;
    return this.data.subarray(start, this.pos);
  }
  num(n: number) {
    check(n <= 8);
    let v = 0;
    for (const b of this.take(n)) v = v * 256 + b;
    check(Number.isSafeInteger(v));
    return v;
  }
  full() {
    const v = this.num(1);
    this.take(3);
    return v;
  }
  boxes() {
    const list: { name: string; data: Uint8Array }[] = [];
    while (this.left) {
      const size = this.num(4),
        name = String.fromCharCode(...this.take(4));
      const length =
        size === 1 ? this.num(8) - 16 : size === 0 ? this.left : size - 8;
      check(list.length < 8192);
      list.push({ name, data: this.take(length) });
    }
    return list;
  }
}
type Boxes = ReturnType<Reader["boxes"]>;
function box(list: Boxes, name: string) {
  const data = list.find((b) => b.name === name)?.data;
  check(data);
  return new Reader(data);
}
function properties(meta: Boxes) {
  const iprp = box(meta, "iprp").boxes(),
    props = box(iprp, "ipco").boxes();
  const result = new Map<number, Boxes>();
  for (const entry of iprp.filter((b) => b.name === "ipma")) {
    const r = new Reader(entry.data),
      wide = r.num(1) > 0,
      n = r.num(3) & 1 ? 2 : 1;
    const count = r.num(4);
    check(count <= 8192);
    for (let i = 0; i < count; i++) {
      const id = r.num(wide ? 4 : 2),
        items = result.get(id) ?? [];
      for (let j = r.num(1); j; j--) {
        const index = r.num(n) & (n === 1 ? 127 : 32767);
        if (index) {
          check(index <= props.length);
          items.push(props[index - 1]);
        }
      }
      result.set(id, items);
    }
  }
  return result;
}
function locations(meta: Boxes, file: Uint8Array) {
  const r = box(meta, "iloc"),
    version = r.full(),
    a = r.num(1),
    b = r.num(1);
  check(version <= 2);
  const count = r.num(version === 2 ? 4 : 2);
  check(count <= 8192);
  const items = new Map<number, Uint8Array>();
  for (let i = 0; i < count; i++) {
    const id = r.num(version === 2 ? 4 : 2),
      method = version ? r.num(2) & 15 : 0;
    const ref = r.num(2),
      base = r.num(b >> 4),
      extents = r.num(2);
    check(extents <= 1024);
    for (let j = 0; j < extents; j++) {
      if (version) r.num(b & 15);
      const start = base + r.num(a >> 4),
        length = r.num(a & 15);
      if (ref || method > 1 || extents !== 1) continue;
      const area = method ? box(meta, "idat").data : file;
      check(start + length <= area.length);
      items.set(id, area.subarray(start, start + length));
    }
  }
  return (id: number) => {
    const data = items.get(id);
    check(data?.length, "主图数据缺失或使用了不支持的分段");
    return data;
  };
}
function dimensions(props: Boxes) {
  const r = box(props, "ispe");
  r.full();
  const w = r.num(4),
    h = r.num(4);
  check(
    w && h && w <= 32768 && h <= 32768 && w * h <= 60e6,
    "图像尺寸无效或超过 6000 万像素",
  );
  return { w, h };
}
function grid(
  meta: Boxes,
  id: number,
  primary: Uint8Array,
  w: number,
  h: number,
) {
  const iref = box(meta, "iref"),
    size = iref.full() ? 4 : 2;
  for (const ref of iref.boxes()) {
    if (ref.name !== "dimg") continue;
    const r = new Reader(ref.data);
    if (r.num(size) !== id) continue;
    const g = new Reader(primary);
    check(g.num(1) === 0);
    const n = g.num(1) & 1 ? 4 : 2,
      rows = g.num(1) + 1,
      cols = g.num(1) + 1;
    check(
      g.num(n) === w &&
        g.num(n) === h &&
        rows * cols === r.num(2) &&
        rows * cols <= 1024,
      "分块数量或尺寸不匹配",
    );
    return {
      rows,
      cols,
      ids: Array.from({ length: rows * cols }, () => r.num(size)),
    };
  }
  throw Error("HEIC · 主图没有可用的图块");
}
// HEIF transformative properties apply in association order, before book crops.
function surface(props: Boxes, w: number, h: number) {
  const steps: ((g: OffscreenCanvasRenderingContext2D) => void)[] = [];
  for (const { name, data } of props) {
    const r = new Reader(data);
    if (name === "clap") {
      const ratio = (signed = false) => {
        const num = r.num(4),
          den = r.num(4);
        check(den);
        return (signed ? num | 0 : num) / den;
      };
      const width = Math.round(ratio()),
        height = Math.round(ratio());
      const x = Math.round((w - width) / 2 + ratio(true)),
        y = Math.round((h - height) / 2 + ratio(true));
      check(
        width > 0 &&
          height > 0 &&
          x >= 0 &&
          y >= 0 &&
          x + width <= w &&
          y + height <= h,
        "裁切参数无效",
      );
      steps.push((g) => g.translate(-x, -y));
      w = width;
      h = height;
    } else if (name === "irot" || name === "imir") {
      const a = r.num(1),
        u = w,
        v = h;
      if (name === "imir") {
        steps.push((g) => {
          if (a & 1) {
            g.translate(0, v);
            g.scale(1, -1);
          } else {
            g.translate(u, 0);
            g.scale(-1, 1);
          }
        });
      } else {
        const turn = a & 3;
        steps.push((g) => {
          if (turn === 1) g.transform(0, -1, 1, 0, 0, u);
          if (turn === 2) g.transform(-1, 0, 0, -1, u, v);
          if (turn === 3) g.transform(0, 1, -1, 0, v, 0);
        });
        if (turn % 2) [w, h] = [h, w];
      }
    }
  }
  const canvas = new OffscreenCanvas(w, h),
    ctx = canvas.getContext("2d", { alpha: false });
  check(ctx, "无法分配图像画布");
  for (const step of steps.reverse()) step(ctx);
  return { canvas, ctx };
}
export async function decodeHeic(buffer: ArrayBuffer) {
  check(
    typeof VideoDecoder !== "undefined",
    "当前浏览器缺少 HEVC 解码器，请尝试 Safari",
  );
  const file = new Uint8Array(buffer),
    metaBox = box(new Reader(file).boxes(), "meta");
  metaBox.full();
  const meta = metaBox.boxes(),
    pitm = box(meta, "pitm"),
    id = pitm.num(pitm.full() ? 4 : 2);
  const props = properties(meta),
    get = locations(meta, file),
    primary = props.get(id);
  check(primary);
  const { w, h } = dimensions(primary);
  const { rows, cols, ids } = primary.some((p) => p.name === "hvcC")
    ? { rows: 1, cols: 1, ids: [id] }
    : grid(meta, id, get(id), w, h);
  const first = props.get(ids[0]);
  check(first);
  const { w: tw, h: th } = dimensions(first);
  check(
    (cols - 1) * tw < w &&
      cols * tw >= w &&
      (rows - 1) * th < h &&
      rows * th >= h,
    "分块不能覆盖主图",
  );
  const description = box(first, "hvcC").data;
  check(description.length >= 23 && description[0] === 1);
  const codec =
    (description[17] & 7) > 0 ? "hvc1.2.4.L153.B0" : "hvc1.1.6.L153.B0";
  const config = {
    codec,
    codedWidth: tw,
    codedHeight: th,
    description: new Uint8Array(description),
  };
  check(
    (await VideoDecoder.isConfigSupported(config)).supported,
    "本机不支持此 HEVC 编码，请尝试 Safari",
  );
  const { canvas, ctx } = surface(primary, w, h);
  let failure: unknown;
  const seen = new Set<number>();
  const decoder = new VideoDecoder({
    error: (e) => {
      failure = e;
    },
    output: (frame) => {
      try {
        const i = frame.timestamp;
        check(
          i >= 0 &&
            i < ids.length &&
            !seen.has(i) &&
            frame.displayWidth === tw &&
            frame.displayHeight === th,
          "图块尺寸或顺序异常",
        );
        ctx.drawImage(frame, (i % cols) * tw, Math.floor(i / cols) * th);
        seen.add(i);
      } catch (e) {
        failure = e;
      } finally {
        frame.close();
      }
    },
  });
  try {
    decoder.configure(config);
    for (let i = 0; i < ids.length; i++) {
      const p = props.get(ids[i]);
      check(p);
      const d = dimensions(p),
        cfg = box(p, "hvcC").data;
      check(
        d.w === tw &&
          d.h === th &&
          (cfg === description ||
            (cfg.length === description.length &&
              cfg.every((b, j) => b === description[j]))),
        "不支持不同编码的混合图块",
      );
      decoder.decode(
        new EncodedVideoChunk({
          type: "key",
          timestamp: i,
          data: new Uint8Array(get(ids[i])),
        }),
      );
      if ((i + 1) % 4 === 0 || i + 1 === ids.length) await decoder.flush();
      if (failure) throw failure;
    }
    check(seen.size === ids.length, "部分图块未解码");
    return canvas.transferToImageBitmap();
  } finally {
    if (decoder.state !== "closed") decoder.close();
    canvas.width = canvas.height = 1;
  }
}
