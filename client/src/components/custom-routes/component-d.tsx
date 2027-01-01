/**
 * D组件 —— winc.si 风格「模拟手绘 / 协作」动效首页
 *
 * 五项核心技术：
 * 1. 自定义缓动：所有位移使用五次多项式 f(t)=t³(10-15t+6t²)（smootherstep），
 *    起步稍慢、中间迅速、结尾极稳；弃用 CSS ease/linear。
 * 2. 物理惯性指向：光标移动时用 Math.atan2 计算目标朝向，
 *    以每帧 25% 的 Lerp 逐渐对齐移动方向（笔尖为旋转轴，不瞬间转向）。
 * 3. 打字机纠错模拟：逐字录入速度随字符类型变化（标点后停顿 ×3.5、大写前 ×1.2），
 *    每字符 1/60 概率敲错邻键字符，输错 1-2 字后退格删除再重输正确内容；
 *    打字节奏预生成（种子随机），支持 seek 确定性回放，写手笔尖跟随已写文本。
 * 4. SVG 状态切换：箭头 ↔ 钢笔通过修改 <path d> 数据切换（非位图），
 *    transform-origin 固定在笔尖 (2px 1px)，位移的同时绕笔尖角度偏转。
 * 5. 性能约束：单一 requestAnimationFrame 主时钟；光标高频位移直接写
 *    transform: translate3d()（GPU 合成），React 只负责低频内容（文字/胶囊）。
 *
 * 时间轴（总 8.0s，之后驻留微漂移）：
 * | 段落                 | 时间          | 缓动/机制            | 目标                    |
 * |----------------------|---------------|----------------------|-------------------------|
 * | P0 参考线            | 0.3 – 0.9s    | 五次多项式           | scaleX/Y 拉出           |
 * | 阿琳·画导航栏        | 0.5 – 1.9s    | 五次多项式+惯性指向  | nav 矩形                |
 * | 写手·写导航文字      | 1.55 – 3.1s   | 逐字+1/60纠错        | Logo/导航/登录          |
 * | Ken·画横幅           | 1.7 – 3.0s    | 同上                 | hero 矩形               |
 * | 写手·写横幅文字      | 2.85 – 4.85s  | 逐字+纠错            | 问候/副标/按钮          |
 * | 小月·画文章列表      | 2.8 – 4.25s   | 生长+卡片交错        | feed + 3 卡容器         |
 * | 写手·写卡片文字      | 4.0 – 6.95s   | 逐字+纠错            | 标题/元信息 ×3          |
 * | 阿豪·画侧边栏        | 4.2 – 5.85s   | 同上                 | sidebar 矩形            |
 * | 写手·侧栏文字+标签   | 5.3 – 7.65s   | 逐字+chips 点亮      | 侧栏                    |
 * | 驻留微漂移           | 8.0s+         | sine 低频            | translate3d（命令式）   |
 *
 * 调试接口（控制台）：__componentD.replay() / __componentD.seek(0~1)
 *                   __componentD.updateCursors([{id:"c1",name,color}])
 * 画完的区块可直接拖拽；窄屏整体等比 scale 缩放。
 */
import { useCallback, useEffect, useRef, useState } from "react";

// ---------- 缓动与工具 ----------
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const seg = (p: number, s: number, e: number) => clamp01((p - s) / (e - s));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** 五次多项式缓动 f(t)=t³(10-15t+6t²)：起步稍慢、中间迅速、结尾极稳 */
const easeQuintic = (t: number) => {
  const x = clamp01(t);
  return x * x * x * (10 - 15 * x + 6 * x * x);
};
/** 仅用于 scale 类弹出（非位移） */
const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
/** 角度最短路径 Lerp */
const lerpAngle = (a: number, b: number, t: number) => {
  const d = ((b - a + 540) % 360) - 180;
  return a + d * t;
};

// ---------- 设计空间 ----------
const DW = 1000;
const DH = 620;
const DURATION = 8000; // ms
const SEC = DURATION / 1000; // 时间轴配置统一用"秒"

interface BoxDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  drawer: string;
  drawAt: [number, number];
  revealAt: [number, number];
}

const INITIAL_BOXES: BoxDef[] = [
  { id: "nav",  x: 40,  y: 40,  w: 920, h: 64,  drawer: "c1", drawAt: [1.0, 1.55], revealAt: [1.55, 1.75] },
  { id: "hero", x: 40,  y: 120, w: 920, h: 90,  drawer: "c2", drawAt: [2.2, 2.7],  revealAt: [2.7, 2.9] },
  { id: "feed", x: 40,  y: 226, w: 620, h: 316, drawer: "c3", drawAt: [3.3, 4.0],  revealAt: [4.0, 4.15] },
  { id: "side", x: 680, y: 226, w: 280, h: 316, drawer: "c4", drawAt: [4.6, 5.2],  revealAt: [5.2, 5.35] },
];

// ---------- 文字清单（渲染 + 写手笔尖路径共用） ----------
interface TextItem {
  box: string;
  lx: number;
  ly: number;
  fs: number;
  color: string;
  bold?: boolean;
  text: string;
  at: [number, number];
}

const TEXTS: TextItem[] = [
  { box: "nav", lx: 20,  ly: 22, fs: 16, color: "#0D99FF", bold: true, text: "Rin",   at: [1.85, 2.0] },
  { box: "nav", lx: 72,  ly: 24, fs: 13, color: "#0D99FF", bold: true, text: "首页",  at: [2.1, 2.22] },
  { box: "nav", lx: 116, ly: 24, fs: 13, color: "#334155", text: "归档",  at: [2.3, 2.42] },
  { box: "nav", lx: 160, ly: 24, fs: 13, color: "#334155", text: "友链",  at: [2.5, 2.62] },
  { box: "nav", lx: 204, ly: 24, fs: 13, color: "#334155", text: "关于",  at: [2.7, 2.82] },
  { box: "nav", lx: 876, ly: 27, fs: 12, color: "#64748B", text: "登录",  at: [2.95, 3.1] },
  { box: "hero", lx: 20,  ly: 14, fs: 18, color: "#0F172A", bold: true, text: "你好，我是 Rin 👋", at: [3.2, 3.8] },
  { box: "hero", lx: 20,  ly: 46, fs: 12, color: "#64748B", text: "在这里记录技术与生活 · 全栈 / 动效 / 随笔", at: [3.9, 4.5] },
  { box: "hero", lx: 826, ly: 36, fs: 12, color: "#FFFFFF", text: "开始阅读 →", at: [4.6, 4.85] },
  { box: "feed", lx: 26, ly: 22,  fs: 14, color: "#0F172A", bold: true, text: "使用 Cloudflare Workers 部署全栈博客", at: [4.3, 5.05] },
  { box: "feed", lx: 26, ly: 68,  fs: 11, color: "#94A3B8", text: "2026-12-31 · 随笔", at: [5.15, 5.35] },
  { box: "feed", lx: 26, ly: 122, fs: 14, color: "#0F172A", bold: true, text: "设计协作白板动效逐帧拆解", at: [5.5, 5.85] },
  { box: "feed", lx: 26, ly: 168, fs: 11, color: "#94A3B8", text: "2026-12-28 · 动效", at: [5.95, 6.15] },
  { box: "feed", lx: 26, ly: 222, fs: 14, color: "#0F172A", bold: true, text: "从 0 到 1 重构个人主页", at: [6.3, 6.65] },
  { box: "feed", lx: 26, ly: 268, fs: 11, color: "#94A3B8", text: "2026-12-20 · 前端", at: [6.75, 6.95] },
  { box: "side", lx: 62, ly: 18,  fs: 14, color: "#0F172A", bold: true, text: "Rin", at: [5.5, 5.65] },
  { box: "side", lx: 62, ly: 38,  fs: 11, color: "#64748B", text: "全栈 / 创作者", at: [5.75, 5.95] },
  { box: "side", lx: 16, ly: 128, fs: 11, color: "#94A3B8", text: "标签", at: [6.75, 6.85] },
];

// ---------- 打字机纠错模拟（预生成节奏，支持确定性 seek） ----------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** QWERTY 邻键表（打错时替换为邻近键位字符） */
const KEY_NEIGHBORS: Record<string, string> = {
  q: "wa", w: "qes", e: "wrd", r: "etf", t: "ryg", y: "tuh", u: "yij", i: "uok",
  o: "ipl", p: "ol", a: "qsz", s: "adwx", d: "sefc", f: "drgv", g: "fthb",
  h: "gyjn", j: "hukm", k: "jil", l: "kop", z: "asx", x: "zsc", c: "xdv",
  v: "cfb", b: "vgn", n: "bhm", m: "njk", "1": "2q", "2": "31w", "3": "42e",
  "4": "53r", "5": "64t", "6": "75y", "7": "86u", "8": "97i", "9": "80o", "0": "9p",
};

const isPunct = (ch: string) => /[，。！？；：、·…—,.!?;:]/.test(ch);

interface TypeSnap { t: number; str: string; }

function buildSchedule(
  text: string,
  win: [number, number],
  seed: number,
): { snaps: TypeSnap[]; errors: number } {
  const rng = mulberry32(seed);
  const chars = Array.from(text);
  const cjkPool = chars.filter((c) => (c.codePointAt(0) ?? 0) > 0x2e7f && c !== " ");
  type Ev = { t: number; kind: "add" | "del"; ch: string };
  const evs: Ev[] = [];
  let t = 0;
  let prev = "";
  let errors = 0;
  const base = (ch: string) => {
    const code = ch.codePointAt(0) ?? 0;
    return code > 0x2e7f ? 60 + rng() * 60 : 30 + rng() * 40;
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (prev && isPunct(prev)) t += base(ch) * 3.5;   // 标点后停顿加长
    if (/[A-Z]/.test(ch)) t += base(ch) * 1.2;        // 大写字母前稍延迟
    if (i > 0 && rng() < 1 / 60) {                    // 1/60 随机错误率
      errors++;
      const nWrong = 1 + (rng() < 0.4 ? 1 : 0);       // 敲错 1-2 个字符
      for (let w = 0; w < nWrong; w++) {
        t += 30 + rng() * 40;
        const lower = ch.toLowerCase();
        const nb = KEY_NEIGHBORS[lower];
        const wrong = nb
          ? nb[Math.floor(rng() * nb.length)]
          : cjkPool.length > 0
            ? cjkPool[Math.floor(rng() * cjkPool.length)]
            : ch;
        evs.push({ t, kind: "add", ch: /[A-Z]/.test(ch) && nb ? wrong.toUpperCase() : wrong });
      }
      for (let w = 0; w < nWrong; w++) {
        t += 50 + rng() * 30;                         // 退格删除
        evs.push({ t, kind: "del", ch: "" });
      }
    }
    t += base(ch);
    evs.push({ t, kind: "add", ch });
    prev = ch;
  }
  // 时间缩放：恰好填满 [at0, at1] 窗口（相对节奏：标点/大写/纠错权重不变）
  const scale = (win[1] - win[0]) / Math.max(t, 1e-3);
  let cur = "";
  const snaps: TypeSnap[] = [{ t: win[0], str: "" }];
  for (const e of evs) {
    cur = e.kind === "add" ? cur + e.ch : cur.slice(0, -1);
    snaps.push({ t: win[0] + e.t * scale, str: cur });
  }
  return { snaps, errors };
}

const hashStr = (s: string) => {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};
const itemKey = (t: TextItem) => `${t.box}:${t.lx}:${t.ly}`;

// 种子搜索：保证整段演示至少出现两次"打错→退格→重输"
const SCHEDULES: Map<string, TypeSnap[]> = (() => {
  let best = new Map<string, TypeSnap[]>();
  for (let offset = 0; offset < 64; offset++) {
    const m = new Map<string, TypeSnap[]>();
    let errors = 0;
    for (const item of TEXTS) {
      const r = buildSchedule(item.text, item.at, (hashStr(itemKey(item)) ^ (offset * 7919)) >>> 0);
      m.set(itemKey(item), r.snaps);
      errors += r.errors;
    }
    best = m;
    if (errors >= 2) break;
  }
  return best;
})();

/** tSec 时刻的已录入文本（含错字未删状态） */
function typedAt(item: TextItem, tSec: number): { str: string; active: boolean } {
  const snaps = SCHEDULES.get(itemKey(item));
  if (!snaps || tSec <= snaps[0].t) return { str: "", active: false };
  let str = snaps[0].str;
  for (const s of snaps) {
    if (s.t <= tSec) str = s.str;
    else break;
  }
  return { str, active: tSec >= item.at[0] && tSec < item.at[1] };
}

// 逐字宽度估算（CJK/全角≈1em，emoji≈1.2em，其余≈0.56em）
const charW = (ch: string, fs: number) => {
  const code = ch.codePointAt(0) ?? 0;
  if (code > 0x10000) return fs * 1.2;
  if (code > 0x2e7f) return fs;
  return fs * 0.56;
};
const textW = (s: string, fs: number) =>
  Array.from(s).reduce((w, ch) => w + charW(ch, fs), 0);

// ---------- 区块内的非文字元素 ----------
const FEED_CARD_AT: Array<[number, number]> = [[4.0, 4.15], [4.05, 4.2], [4.1, 4.25]];
const STATS = [
  { k: "128", v: "文章", dx: 16,  popAt: [6.05, 6.25] as [number, number] },
  { k: "32",  v: "标签", dx: 92,  popAt: [6.28, 6.45] as [number, number] },
  { k: "56",  v: "友链", dx: 168, popAt: [6.48, 6.65] as [number, number] },
];
const CHIPS = [
  { label: "React",      dx: 20,  dy: 156, w: 56, popAt: [6.95, 7.15] as [number, number] },
  { label: "Cloudflare", dx: 84,  dy: 156, w: 88, popAt: [7.2, 7.4] as [number, number] },
  { label: "动效",       dx: 180, dy: 156, w: 52, popAt: [7.45, 7.65] as [number, number] },
];

type Pt = [number, number];

interface DrawerDef {
  kind: "draw";
  id: string;
  name: string;
  color: string;
  boxId: string;
  flyAt: [number, number];
  bez: [Pt, Pt, Pt, Pt];
  rest: Pt;
}

interface WriterDef {
  kind: "write";
  id: string;
  color: string;
  boxId: string;
  flyAt: [number, number];
  bez: [Pt, Pt, Pt, Pt];
  via?: { at: [number, number]; points: Pt[] };
  rest: Pt;
}

const DRAWERS: DrawerDef[] = [
  {
    kind: "draw", id: "c1", name: "阿琳", color: "#7C3AED", boxId: "nav",
    flyAt: [0.5, 1.0],
    bez: [[-60, 660], [240, 700], [300, 60], [40, 40]],
    rest: [930, 30],
  },
  {
    kind: "draw", id: "c2", name: "Ken", color: "#F59E0B", boxId: "hero",
    flyAt: [1.7, 2.2],
    bez: [[1060, -40], [860, 40], [700, 60], [40, 120]],
    rest: [930, 106],
  },
  {
    kind: "draw", id: "c3", name: "小月", color: "#10B981", boxId: "feed",
    flyAt: [2.8, 3.3],
    bez: [[1060, 660], [900, 700], [400, 560], [40, 226]],
    rest: [674, 212],
  },
  {
    kind: "draw", id: "c4", name: "阿豪", color: "#EC4899", boxId: "side",
    flyAt: [4.2, 4.6],
    bez: [[1060, 360], [940, 300], [860, 180], [680, 226]],
    rest: [930, 212],
  },
];

const WRITERS: WriterDef[] = [
  {
    kind: "write", id: "w1", color: "#A78BFA", boxId: "nav",
    flyAt: [1.55, 1.85],
    bez: [[-60, 300], [180, 340], [110, 140], [60, 62]],
    rest: [760, 30],
  },
  {
    kind: "write", id: "w2", color: "#FCD34D", boxId: "hero",
    flyAt: [2.85, 3.2],
    bez: [[1060, 80], [900, 40], [400, 80], [60, 134]],
    rest: [760, 106],
  },
  {
    kind: "write", id: "w3", color: "#6EE7B7", boxId: "feed",
    flyAt: [4.0, 4.3],
    bez: [[1060, 480], [900, 520], [300, 420], [66, 248]],
    rest: [674, 556],
  },
  {
    kind: "write", id: "w4", color: "#F9A8D4", boxId: "side",
    flyAt: [5.3, 5.5],
    bez: [[1060, 200], [980, 260], [860, 230], [742, 244]],
    via: { at: [6.95, 7.65], points: [[728, 392], [804, 392], [872, 392]] },
    rest: [930, 556],
  },
];

// SVG 状态切换：箭头 ↔ 钢笔，均为 path 数据切换；笔尖统一在 (2,1)
const ARROW_D = "M2 1 L2 15 L6.2 11.6 L9 17 L11.8 15.6 L9 10.4 L14.5 10.2 Z";
const PEN_D = "M2 1 L4.8 3.8 L14 13 L16 16 L13 14 L3.8 4.8 Z";
const TIP_BASE_ANGLE = -135; // 笔尖初始朝向（指向左上）

function cubic(t: number, p0: Pt, p1: Pt, p2: Pt, p3: Pt): Pt {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
  ];
}

const TIMELINE = [
  { phase: "P0 底稿·参考线", range: "0.3 – 0.9s", ease: "五次多项式", target: "scaleX/Y 拉出" },
  { phase: "阿琳·画导航栏", range: "0.5 – 1.9s", ease: "五次多项式+惯性指向", target: "nav" },
  { phase: "写手·写导航文字", range: "1.55 – 3.1s", ease: "逐字+1/60纠错", target: "Logo/导航/登录" },
  { phase: "Ken·画横幅", range: "1.7 – 3.0s", ease: "五次多项式", target: "hero" },
  { phase: "写手·写横幅文字", range: "2.85 – 4.85s", ease: "逐字+纠错", target: "问候/副标/按钮" },
  { phase: "小月·画文章列表", range: "2.8 – 4.25s", ease: "生长+卡片交错", target: "feed" },
  { phase: "写手·写卡片文字", range: "4.0 – 6.95s", ease: "逐字+纠错", target: "标题/元信息 ×3" },
  { phase: "阿豪·画侧边栏", range: "4.2 – 5.85s", ease: "五次多项式", target: "sidebar" },
  { phase: "写手·侧栏文字+标签", range: "5.3 – 7.65s", ease: "逐字+chips 点亮", target: "侧栏" },
  { phase: "驻留微漂移", range: "8.0s+", ease: "sine 低频", target: "translate3d" },
];

// ---------- 光标逐帧状态（纯函数：rAF 与 React 渲染共用） ----------
interface CursorFrame {
  pos: Pt;
  visible: number;
  drawing: boolean;
  live?: { w: number; h: number };
}

type AnyCursor = (DrawerDef | WriterDef) & { name?: string };

const findBox = (bxs: BoxDef[], id: string) =>
  bxs.find((b) => b.id === id) ?? INITIAL_BOXES[0];

function drawerFrame(c: DrawerDef, tSec: number, bxs: BoxDef[]): CursorFrame {
  const flyPos = cubic(easeQuintic(seg(tSec, c.flyAt[0], c.flyAt[1])), c.bez[0], c.bez[1], c.bez[2], c.bez[3]);
  const visible = seg(tSec, c.flyAt[0] - 0.12, c.flyAt[0] + 0.08);
  if (tSec < c.flyAt[1]) return { pos: flyPos, visible, drawing: false };
  const b = findBox(bxs, c.boxId);
  if (tSec < b.drawAt[1]) {
    const d = easeQuintic(seg(tSec, b.drawAt[0], b.drawAt[1]));
    return {
      pos: [b.x + b.w * d, b.y + b.h * d],
      visible,
      drawing: d < 1,
      live: d < 1 ? { w: Math.round(b.w * d), h: Math.round(b.h * d) } : undefined,
    };
  }
  const settle = easeQuintic(seg(tSec, b.drawAt[1], b.drawAt[1] + 0.35));
  return {
    pos: [lerp(b.x + b.w, c.rest[0], settle), lerp(b.y + b.h, c.rest[1], settle)],
    visible, drawing: false,
  };
}

function writerFrame(c: WriterDef, tSec: number, bxs: BoxDef[]): CursorFrame {
  const flyPos = cubic(easeQuintic(seg(tSec, c.flyAt[0], c.flyAt[1])), c.bez[0], c.bez[1], c.bez[2], c.bez[3]);
  const visible = seg(tSec, c.flyAt[0] - 0.12, c.flyAt[0] + 0.08);
  if (tSec < c.flyAt[1]) return { pos: flyPos, visible, drawing: false };
  const b = findBox(bxs, c.boxId);
  const items = TEXTS.filter((x) => x.box === c.boxId);
  const inWrite = items.length > 0 && tSec >= items[0].at[0] && tSec <= items[items.length - 1].at[1];

  let pos: Pt = c.bez[3];
  let prevEnd: Pt = c.bez[3];
  let gapStart = c.flyAt[1];
  let lastEnd = c.flyAt[1];

  for (const it of items) {
    const anchor: Pt = [b.x + it.lx, b.y + it.ly];
    if (tSec < it.at[1]) {
      if (tSec >= it.at[0]) {
        // 正在写：笔尖跟随已录入文本（含错字未删状态，退格时笔尖回移）
        const typed = typedAt(it, tSec);
        const w = textW(typed.str, it.fs) + (typed.active ? 2 : 0);
        return { pos: [anchor[0] + w, anchor[1] + it.fs * 0.6], visible, drawing: true };
      }
      const mv = easeQuintic(seg(tSec, gapStart, it.at[0]));
      return { pos: [lerp(prevEnd[0], anchor[0], mv), lerp(prevEnd[1], anchor[1], mv)], visible, drawing: inWrite };
    }
    const done = typedAt(it, tSec);
    gapStart = it.at[1];
    prevEnd = [anchor[0] + textW(done.str, it.fs), anchor[1] + it.fs * 0.6];
    pos = prevEnd;
    lastEnd = it.at[1];
  }

  if (c.via) {
    if (tSec < c.via.at[1]) {
      const t = easeQuintic(seg(tSec, Math.max(c.via.at[0], lastEnd + 0.05), c.via.at[1]));
      const n = c.via.points.length;
      const fi = t * (n - 1);
      const i = Math.min(n - 2, Math.floor(fi));
      const ft = fi - i;
      return {
        pos: [lerp(c.via.points[i][0], c.via.points[i + 1][0], ft), lerp(c.via.points[i][1], c.via.points[i + 1][1], ft)],
        visible, drawing: true,
      };
    }
    pos = c.via.points[c.via.points.length - 1];
    lastEnd = c.via.at[1];
  }

  const settle = easeQuintic(seg(tSec, lastEnd + 0.05, lastEnd + 0.4));
  return { pos: [lerp(pos[0], c.rest[0], settle), lerp(pos[1], c.rest[1], settle)], visible, drawing: false };
}

function computeFrame(c: AnyCursor, tSec: number, bxs: BoxDef[]): CursorFrame {
  return c.kind === "draw" ? drawerFrame(c, tSec, bxs) : writerFrame(c, tSec, bxs);
}

export function DynamicComponentD() {
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef(0);
  const cursorRefs = useRef<Array<HTMLDivElement | null>>([]);
  const svgRefs = useRef<Array<SVGSVGElement | null>>([]);
  const rotRefs = useRef<number[]>(Array(DRAWERS.length + WRITERS.length).fill(0));
  const lastPosRefs = useRef<Array<Pt | null>>(Array(DRAWERS.length + WRITERS.length).fill(null));
  const playingRef = useRef(false);

  const [scale, setScale] = useState(1);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [boxes, setBoxes] = useState<BoxDef[]>(INITIAL_BOXES);
  const [measured, setMeasured] = useState<Record<string, { w: number; h: number }>>({});
  const [cursorOverrides, setCursorOverrides] = useState<Record<string, Partial<{ name: string; color: string }>>>({});
  const dragRef = useRef<{ id: string; px: number; py: number; nx: number; ny: number } | null>(null);

  const cursorList: AnyCursor[] = [...DRAWERS, ...WRITERS].map(
    (c) => ({ ...c, ...(cursorOverrides[c.id] ?? {}) }),
  );
  // rAF 循环读取的镜像（避免闭包过期）
  const boxesRef = useRef(boxes);
  boxesRef.current = boxes;
  const cursorsRef = useRef(cursorList);
  cursorsRef.current = cursorList;

  // 画布等比缩放（窄屏降级策略）
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? DW;
      setScale(Math.min(1, w / DW));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 尺寸胶囊由 ResizeObserver 驱动（contentRect 不受 transform 影响 = 设计空间像素）
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-box-content]"));
    if (els.length === 0) return;
    const ro = new ResizeObserver((entries) => {
      entries.forEach((e) => {
        const id = (e.target as HTMLElement).dataset.boxContent;
        if (!id) return;
        setMeasured((m) => ({
          ...m,
          [id]: { w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) },
        }));
      });
    });
    els.forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [boxes]);

  useEffect(() => { playingRef.current = playing; }, [playing]);

  // 单一 rAF 主时钟：进度推进 + 光标高频位移/惯性旋转直接写 transform（GPU 合成）
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      if (playingRef.current) {
        const tMs = Math.min(DURATION, progressRef.current * DURATION + dt);
        progressRef.current = tMs / DURATION;
        setProgress(progressRef.current); // 驱动区块生长/文字/锚点的 React 渲染
        if (tMs >= DURATION) setPlaying(false);
      }
      const tSec = progressRef.current * SEC;
      const amp = progressRef.current >= 1 ? 1 : 0;
      const bxs = boxesRef.current;
      cursorsRef.current.forEach((c, i) => {
        const st = computeFrame(c, tSec, bxs);
        const wrap = cursorRefs.current[i];
        const svg = svgRefs.current[i];
        if (!wrap || !svg) return;
        // 物理惯性指向：Math.atan2 目标角 + 每帧 25% Lerp（不瞬间转向）
        const prev = lastPosRefs.current[i];
        if (prev) {
          const dx = st.pos[0] - prev[0];
          const dy = st.pos[1] - prev[1];
          if (dx * dx + dy * dy > 0.02) {
            const target = (Math.atan2(dy, dx) * 180) / Math.PI - TIP_BASE_ANGLE;
            rotRefs.current[i] = lerpAngle(rotRefs.current[i], target, 0.25);
          }
        }
        lastPosRefs.current[i] = st.pos;
        // 驻留微漂移（时间驱动，叠加在位点上）
        const seed = i * 1.7;
        const ddx = amp * Math.sin(now / 1400 + seed) * 6;
        const ddy = amp * Math.cos(now / 1100 + seed) * 4;
        wrap.style.transform = `translate3d(${(st.pos[0] + ddx).toFixed(2)}px, ${(st.pos[1] + ddy).toFixed(2)}px, 0)`;
        // 绕笔尖旋转 + 状态缩放（transform-origin 固定在笔尖 2px 1px）
        svg.style.transform = `rotate(${rotRefs.current[i].toFixed(2)}deg) scale(${st.drawing ? 0.88 : 1})`;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const replay = useCallback(() => {
    progressRef.current = 0;
    setProgress(0);
    setPlaying(true);
  }, []);

  const seek = useCallback((p: number) => {
    const v = clamp01(p);
    setPlaying(false);
    progressRef.current = v;
    setProgress(v);
  }, []);

  // 协作者层：updateCursors(list) —— 后续可接 WebSocket / 插值队列
  const updateCursors = useCallback((list: Array<{ id: string; name?: string; color?: string }>) => {
    setCursorOverrides(() => {
      const next: Record<string, Partial<{ name: string; color: string }>> = {};
      list.forEach((c) => {
        if (DRAWERS.some((d) => d.id === c.id) || WRITERS.some((w) => w.id === c.id)) {
          next[c.id] = { name: c.name, color: c.color };
        }
      });
      return next;
    });
  }, []);

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__componentD = { replay, seek, updateCursors };
    return () => { delete (window as unknown as Record<string, unknown>).__componentD; };
  }, [replay, seek, updateCursors]);

  // 首屏自动播放 / 滚动进入视口触发（IntersectionObserver，只触发一次）
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      progressRef.current = 0;
      setProgress(0);
      setPlaying(true);
    };
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => { if (e.isIntersecting) start(); }),
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // ---------- 拖拽（Pointer Events + setPointerCapture） ----------
  const onBoxPointerDown = (id: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const b = boxes.find((m) => m.id === id);
    if (!b) return;
    dragRef.current = { id, px: e.clientX, py: e.clientY, nx: b.x, ny: b.y };
  };
  const onBoxPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = (e.clientX - d.px) / scale;
    const dy = (e.clientY - d.py) / scale;
    setBoxes((bs) =>
      bs.map((b) =>
        b.id === d.id
          ? {
              ...b,
              x: Math.min(DW - b.w - 8, Math.max(8, d.nx + dx)),
              y: Math.min(DH - b.h - 8, Math.max(8, d.ny + dy)),
            }
          : b,
      ),
    );
  };
  const onBoxPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };

  const tSec = progress * SEC;
  const vGuide = easeQuintic(seg(tSec, 0.3, 0.9));
  const hGuide = easeQuintic(seg(tSec, 0.3, 0.9));

  // 逐字文本渲染（含错字/退格/竖线光标）
  const renderTyped = (t: TextItem, idx: number) => {
    const typed = typedAt(t, tSec);
    return (
      <div
        key={`${t.box}-${idx}`}
        style={{
          position: "absolute", left: t.lx, top: t.ly,
          fontSize: t.fs, lineHeight: `${t.fs * 1.3}px`,
          color: t.color, fontWeight: t.bold ? 700 : 400,
          whiteSpace: "nowrap",
        }}
      >
        {typed.str}
        {typed.active && (
          <span
            style={{
              display: "inline-block", width: 1.5, height: t.fs * 0.95,
              background: t.color, marginLeft: 1, verticalAlign: "-2px",
            }}
          />
        )}
      </div>
    );
  };

  return (
    <div ref={rootRef} style={{ maxWidth: 1080, margin: "0 auto", padding: 24 }}>
      {/* 标题区：真实 DOM 文本 */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 22, fontWeight: 700, color: "#0F172A" }}>
          首页 · 协作现场绘制（五次多项式缓动 · 惯性指向 · 打字机纠错）
        </div>
        <div style={{ fontSize: 13, color: "#64748B", marginTop: 4 }}>
          画手画框、匿名写手逐字录入（会打错字再退格重输），光标按 Math.atan2+25% Lerp 惯性转向 —— 区块可拖拽，右上角可重播 / seek。
        </div>
      </div>

      <div ref={wrapRef} style={{ position: "relative", height: DH * scale + 36 }}>
        {/* 工具条（不参与缩放） */}
        <div style={{ position: "absolute", right: 0, top: -34, zIndex: 6, display: "flex", alignItems: "center", gap: 10 }}>
          <button
            onClick={replay}
            style={{
              border: "1px solid #0D99FF", color: "#0D99FF", background: "#fff",
              borderRadius: 6, padding: "4px 12px", fontSize: 12, cursor: "pointer",
            }}
          >
            重播
          </button>
          <input
            type="range" min={0} max={1000} value={Math.round(progress * 1000)}
            onChange={(e) => seek(Number(e.target.value) / 1000)}
            style={{ width: 140, accentColor: "#0D99FF" }}
            aria-label="动画进度"
          />
          <span style={{ fontSize: 11, color: "#94A3B8", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {(progress * SEC).toFixed(1)}s
          </span>
        </div>

        {/* 出血区：斜线纹理 */}
        <div
          style={{
            position: "absolute", left: 0, top: 0, width: "100%", height: DH * scale,
            padding: 18, boxSizing: "border-box",
            background: "repeating-linear-gradient(-45deg, #EEF2F7 0 8px, #F8FAFC 8px 16px)",
          }}
        >
          {/* 画布（设计空间，等比 scale） */}
          <div
            style={{
              position: "relative", width: DW, height: DH - 36,
              background: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: 8,
              overflow: "hidden",
              transform: `scale(${scale})`, transformOrigin: "top left",
            }}
          >
            {/* Phase 0：红色对齐参考线，从边缘拉出 */}
            <div
              style={{
                position: "absolute", left: 660, top: 0, width: 1, height: "100%",
                background: "#F24822", opacity: 0.75,
                transform: `scaleY(${vGuide})`, transformOrigin: "top",
              }}
            />
            <div
              style={{
                position: "absolute", left: 0, top: 210, width: "100%", height: 1,
                background: "#F24822", opacity: 0.75,
                transform: `scaleX(${hGuide})`, transformOrigin: "left",
              }}
            />

            {/* 首页区块：一人一元素（画手画框，文字由写手逐字录入） */}
            {boxes.map((b) => {
              const d = easeQuintic(seg(tSec, b.drawAt[0], b.drawAt[1]));
              const bw = b.w * d;
              const bh = b.h * d;
              const size = measured[b.id] ?? { w: b.w, h: b.h };
              const contentRise = easeQuintic(seg(tSec, b.revealAt[0], b.revealAt[1]));
              const pillIn = easeQuintic(seg(tSec, b.revealAt[0], b.revealAt[1] + 0.3));
              const isLast = b.id === "side";
              const fade = isLast ? 0 : seg(tSec, b.revealAt[1] + 0.8, b.revealAt[1] + 1.2);
              const selOpacity = clamp01(1 - fade);
              return (
                <div
                  key={b.id}
                  onPointerDown={onBoxPointerDown(b.id)}
                  onPointerMove={onBoxPointerMove}
                  onPointerUp={onBoxPointerUp}
                  style={{
                    position: "absolute", left: b.x, top: b.y, width: b.w, height: b.h,
                    touchAction: "none",
                    cursor: dragRef.current?.id === b.id ? "grabbing" : "grab",
                    userSelect: "none",
                    pointerEvents: d > 0 ? "auto" : "none",
                  }}
                >
                  {/* 生长裁切层：矩形随手标从左上角长出（五次多项式位移） */}
                  <div style={{ width: bw, height: bh, overflow: "hidden", borderRadius: 8, opacity: clamp01(d * 4) }}>
                    <div
                      data-box-content={b.id}
                      style={{
                        width: b.w, height: b.h, background: "#fff", borderRadius: 8,
                        border: "1px solid #E2E8F0", boxShadow: "0 2px 10px rgba(15,23,42,0.06)",
                        boxSizing: "border-box", overflow: "hidden", position: "relative",
                        transform: `translateY(${(1 - contentRise) * 10}px)`,
                        opacity: 0.35 + 0.65 * contentRise,
                      }}
                    >
                      {TEXTS.filter((t) => t.box === b.id).map(renderTyped)}

                      {b.id === "nav" && (
                        <div
                          style={{
                            position: "absolute", left: 844, top: 20, width: 24, height: 24,
                            borderRadius: 99, background: "linear-gradient(135deg,#0D99FF,#7C3AED)",
                          }}
                        />
                      )}
                      {b.id === "hero" && (() => {
                        const pop = easeOutBack(seg(tSec, 4.5, 4.6));
                        return (
                          <div
                            style={{
                              position: "absolute", left: 812, top: 27, width: 96, height: 32,
                              background: "#0D99FF", borderRadius: 6,
                              opacity: pop, transform: `scale(${pop})`,
                            }}
                          />
                        );
                      })()}
                      {b.id === "feed" &&
                        FEED_CARD_AT.map((at, i) => {
                          const pop = easeQuintic(seg(tSec, at[0], at[1]));
                          const cy = 12 + i * 100;
                          return (
                            <div
                              key={i}
                              style={{
                                position: "absolute", left: 12, top: cy, width: b.w - 24, height: 90,
                                border: "1px solid #F1F5F9", borderRadius: 8,
                                opacity: pop, transform: `translateY(${(1 - pop) * 8}px)`,
                              }}
                            >
                              <div style={{ position: "absolute", left: 14, top: 36, width: "60%", height: 6, borderRadius: 3, background: "#E2E8F0" }} />
                            </div>
                          );
                        })}
                      {b.id === "side" && (
                        <>
                          <div
                            style={{
                              position: "absolute", left: 16, top: 16, width: 36, height: 36,
                              borderRadius: 99, background: "linear-gradient(135deg,#0D99FF,#7C3AED)",
                              color: "#fff", fontSize: 15, fontWeight: 700,
                              display: "flex", alignItems: "center", justifyContent: "center",
                            }}
                          >
                            R
                          </div>
                          {STATS.map((s) => {
                            const pop = easeOutBack(seg(tSec, s.popAt[0], s.popAt[1]));
                            return (
                              <div
                                key={s.v}
                                style={{
                                  position: "absolute", left: s.dx, top: 72, width: 68, height: 36,
                                  background: "#F1F5F9", borderRadius: 6, textAlign: "center",
                                  opacity: pop, transform: `scale(${pop})`,
                                }}
                              >
                                <div style={{ fontSize: 13, fontWeight: 700, color: "#0F172A", fontVariantNumeric: "tabular-nums" }}>{s.k}</div>
                                <div style={{ fontSize: 10, color: "#64748B" }}>{s.v}</div>
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  </div>

                  {/* 侧边栏标签 chips：写手顺路逐个点亮 */}
                  {b.id === "side" &&
                    CHIPS.map((ch) => {
                      const pop = easeOutBack(seg(tSec, ch.popAt[0], ch.popAt[1]));
                      return (
                        <div
                          key={ch.label}
                          style={{
                            position: "absolute", left: ch.dx, top: ch.dy, width: ch.w,
                            textAlign: "center", padding: "4px 0",
                            background: "#EFF6FF", color: "#0D99FF", borderRadius: 6, fontSize: 11,
                            opacity: pop, transform: `scale(${pop})`,
                            pointerEvents: "none",
                          }}
                        >
                          {ch.label}
                        </div>
                      );
                    })}

                  {/* 选区描边：跟随生长中的矩形（Figma 选中态） */}
                  <svg
                    width={b.w} height={b.h}
                    style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none", overflow: "visible", opacity: selOpacity }}
                  >
                    {d > 0 && (
                      <rect
                        x={0.75} y={0.75} width={Math.max(1, bw - 1.5)} height={Math.max(1, bh - 1.5)} rx={8}
                        fill="none" stroke="#0D99FF" strokeWidth={1.5}
                      />
                    )}
                  </svg>

                  {/* 四角锚点（画完弹出，60ms 交错；过场后淡出，仅最后区块保留） */}
                  {[
                    { x: -4, y: -4 }, { x: b.w - 4, y: -4 },
                    { x: -4, y: b.h - 4 }, { x: b.w - 4, y: b.h - 4 },
                  ].map((pos, i) => {
                    const pop = easeOutBack(seg(tSec, b.drawAt[1] + i * 0.06, b.drawAt[1] + 0.18 + i * 0.06));
                    return (
                      <div
                        key={i}
                        style={{
                          position: "absolute", left: pos.x, top: pos.y, width: 8, height: 8,
                          background: "#fff", border: "1.5px solid #0D99FF", borderRadius: 2,
                          opacity: pop * selOpacity, transform: `scale(${pop})`,
                          pointerEvents: "none",
                        }}
                      />
                    );
                  })}

                  {/* 尺寸胶囊（画完落到区块下方；绘制中由光标旁的实时胶囊负责） */}
                  <div
                    style={{
                      position: "absolute", left: "50%", top: b.h + 6,
                      transform: `translate(-50%, ${(1 - pillIn) * 6}px)`,
                      opacity: pillIn * selOpacity,
                      background: "#0D99FF", color: "#fff", borderRadius: 4,
                      padding: "2px 8px", fontSize: 11, lineHeight: "16px",
                      fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap",
                      pointerEvents: "none",
                    }}
                  >
                    {size.w} × {size.h}
                  </div>
                </div>
              );
            })}

            {/* 协作者光标：位移/旋转由 rAF 直接写 transform（此处只渲染内容） */}
            {cursorList.map((c, i) => {
              const st = computeFrame(c, tSec, boxes);
              return (
                <div
                  key={c.id}
                  ref={(el) => { cursorRefs.current[i] = el; }}
                  style={{
                    position: "absolute", left: 0, top: 0,
                    opacity: st.visible, pointerEvents: "none", zIndex: 5,
                    willChange: "transform",
                  }}
                >
                  {/* SVG 状态切换：修改 path 数据（箭头↔钢笔），transform-origin 固定笔尖 */}
                  <svg
                    ref={(el) => { svgRefs.current[i] = el; }}
                    width={18} height={18} viewBox="0 0 18 18"
                    style={{
                      display: "block",
                      transformOrigin: "2px 1px",
                      willChange: "transform",
                      filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.25))",
                    }}
                  >
                    <path d={st.drawing ? PEN_D : ARROW_D} fill={c.color} stroke="#fff" strokeWidth={1.2} />
                  </svg>
                  {/* 写手匿名：只有画手显示名字标签 */}
                  {c.name && (
                    <div
                      style={{
                        marginLeft: 10, marginTop: -2, background: c.color, color: "#fff",
                        borderRadius: 4, padding: "2px 8px", fontSize: 11, whiteSpace: "nowrap",
                        boxShadow: "0 1px 4px rgba(0,0,0,0.2)",
                      }}
                    >
                      {c.name}
                    </div>
                  )}
                  {/* 画手绘制中：光标旁实时回显 W × H */}
                  {st.live && (
                    <div
                      style={{
                        marginLeft: 12, marginTop: 4, display: "inline-block",
                        background: "#0D99FF", color: "#fff", borderRadius: 4,
                        padding: "2px 8px", fontSize: 11, lineHeight: "16px",
                        fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap",
                        boxShadow: "0 1px 4px rgba(0,0,0,0.2)",
                      }}
                    >
                      {st.live.w} × {st.live.h}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 动画时间轴配置表 */}
      <div style={{ marginTop: 18, display: "flex", flexWrap: "wrap", gap: 8 }}>
        {TIMELINE.map((t, i) => (
          <div
            key={t.phase}
            style={{
              display: "flex", alignItems: "center", gap: 6,
              background: "#fff", border: "1px solid #E2E8F0", borderRadius: 999,
              padding: "4px 10px", fontSize: 11, color: "#475569",
            }}
          >
            <span
              style={{
                width: 8, height: 8, borderRadius: 99,
                background: ["#94A3B8", "#7C3AED", "#A78BFA", "#F59E0B", "#FCD34D", "#10B981", "#6EE7B7", "#EC4899", "#F9A8D4", "#94A3B8"][i],
              }}
            />
            <span style={{ fontWeight: 600, color: "#0F172A" }}>{t.phase}</span>
            <span style={{ fontVariantNumeric: "tabular-nums" }}>{t.range}</span>
            <span>· {t.ease} · {t.target}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
