/**
 * 自動作曲 v3 — 和音の進み方とメロディの作り直し (2026-12-08)
 *
 * v2 のメロディは 1 小節ごとに音階を上り下りするだけで、
 *   - 覚えられる形 (同じリズム・同じ動きのくり返し) が無い
 *   - 息つぎ・伸ばす音・食い (前の小節から先に入る音)・弱起が無い
 *   - 強い拍に和音に無い音が来る
 * という弱点があった。v3 は次の考え方で作る。
 *
 * 1) 和音の進み方は、よく使われる 8 小節の形の中から選ぶ (場面ごとに役割を分ける)。
 *    Aメロ = 落ち着いて回る / Bメロ = 上がって V で止まる / サビ = 一番強い形で I に帰る。
 * 2) メロディは 2 小節を 1 フレーズにし、フレーズ単位で「元の形 → 少し変える → 別の形 → 締め」を組む。
 *    リズムは決めた型をくり返し、音の高さは 1 音ずつ点数を付けて選ぶ
 *    (強い拍と長い音は和音の音・動きは順次進行が中心・跳んだら戻る・山は 1 か所)。
 * 3) サビは「印になる跳躍」「弱起」「食い」「最後は主音で長く」を持つ。
 */

import type { NoteEvent } from "../audio/recorder";
import { CHORD_INTERVALS, type ChordQuality, type HarmonicChord } from "../music/chord";
import type { Scale, ScaleKind } from "../music/scale";
import { SCALE_INTERVALS } from "../music/scale";
import type { ComposerStyle, SectionKind, SongSection } from "./autoComposer";

type Rng = () => number;

// ---------------------------------------------------------------------------
// 音階まわり
// ---------------------------------------------------------------------------

function isMinorFamily(kind: ScaleKind): boolean {
  return kind === "minor" || kind === "dorian" || kind === "pentatonicMinor";
}

/** 和音を作るための 7 音の音階 (5 音の音階は元になる 7 音に戻す)。 */
function heptatonic(kind: ScaleKind): number[] {
  if (kind === "pentatonicMajor") return SCALE_INTERVALS.major;
  if (kind === "pentatonicMinor") return SCALE_INTERVALS.minor;
  return SCALE_INTERVALS[kind];
}

function shiftScale(scale: Scale, semis: number): Scale {
  if (!semis) return scale;
  return { ...scale, rootPitchClass: (((scale.rootPitchClass + semis) % 12) + 12) % 12 };
}

function pick<T>(arr: T[], rng: Rng): T {
  return arr[Math.min(arr.length - 1, Math.floor(rng() * arr.length))];
}

// ---------------------------------------------------------------------------
// 和音の進み方
// ---------------------------------------------------------------------------
// 数字は音階の何番目の音の上の和音か。"3D" "5D" はその上の属七 (次の和音へ強く引っ張る)。
// "b7" は長調で半音下げた 7 番目 (ロックでよく使う借りてきた和音)。

type Tok = string;
type Bank = Partial<Record<SectionKind, Tok[][]>>;

const MAJOR_BANK: Bank = {
  chorus: [
    ["4", "5", "3", "6", "4", "5", "1", "1"],
    ["4", "5", "3", "6", "2", "5", "1", "1"],
    ["6", "4", "5", "1", "6", "4", "5", "1"],
    ["1", "5", "6", "3", "4", "5", "1", "1"],
    ["1", "5", "6", "4", "4", "5", "1", "1"],
    ["4", "3D", "6", "1", "4", "5", "1", "1"],
  ],
  verse: [
    ["1", "6", "4", "5", "1", "6", "4", "5"],
    ["1", "3", "4", "5", "1", "3", "4", "5"],
    ["1", "5", "6", "3", "4", "1", "2", "5"],
    ["6", "4", "1", "5", "6", "4", "1", "5"],
    ["1", "4", "6", "5", "1", "4", "2", "5"],
  ],
  preChorus: [
    ["4", "5", "3", "6", "2", "3", "4", "5"],
    ["6", "5", "4", "4", "2", "3", "4", "5"],
    ["2", "3", "4", "5", "3D", "6", "4", "5"],
    ["4", "5", "6", "5", "4", "5", "6", "5"],
  ],
  bridge: [
    ["6", "5", "4", "4", "2", "3", "4", "5"],
    ["4", "5", "6", "6", "4", "5", "5", "5"],
  ],
  intro: [["1", "5", "6", "4", "1", "5", "4", "5"]],
  outro: [["4", "5", "6", "4", "4", "5", "1", "1"]],
  break: [["1", "1", "1", "1", "1", "1", "1", "1"]],
};

const MINOR_BANK: Bank = {
  chorus: [
    ["6", "7", "5", "1", "6", "7", "1", "1"],
    ["1", "6", "3", "7", "1", "6", "7", "1"],
    ["4", "7", "3", "6", "4", "5D", "1", "1"],
    ["6", "7", "1", "3", "6", "7", "1", "1"],
  ],
  verse: [
    ["1", "7", "6", "7", "1", "7", "6", "5D"],
    ["1", "6", "7", "1", "1", "6", "7", "5D"],
    ["1", "5", "6", "7", "1", "5", "6", "7"],
    ["1", "4", "7", "3", "6", "4", "5D", "5D"],
  ],
  preChorus: [
    ["6", "7", "5", "1", "4", "4", "5D", "5D"],
    ["4", "5", "6", "7", "4", "5", "5D", "5D"],
    ["4", "7", "3", "6", "4", "4", "5D", "5D"],
  ],
  bridge: [
    ["6", "6", "7", "7", "4", "4", "5D", "5D"],
    ["3", "7", "6", "6", "4", "4", "5D", "5D"],
  ],
  intro: [["1", "6", "7", "1", "1", "6", "7", "5D"]],
  outro: [["6", "7", "1", "1", "6", "7", "1", "1"]],
  break: [["1", "1", "1", "1", "1", "1", "1", "1"]],
};

const ROCK_MAJOR_EXTRA: Bank = {
  chorus: [
    ["1", "5", "6", "4", "1", "5", "4", "1"],
    ["6", "4", "1", "5", "6", "4", "5", "1"],
  ],
  verse: [
    ["1", "4", "6", "5", "1", "4", "6", "5"],
    ["1", "b7", "4", "1", "1", "b7", "4", "5"],
  ],
};

const JAZZ_MAJOR: Bank = {
  chorus: [
    ["4", "5", "3", "6", "2", "5", "1", "1"],
    ["2", "5", "1", "6", "2", "5", "1", "1"],
  ],
  verse: [
    ["1", "6", "2", "5", "1", "6", "2", "5"],
    ["2", "5", "1", "6", "2", "5", "3", "6"],
  ],
  preChorus: [["4", "3D", "6", "6", "2", "2", "5", "5"]],
};

/** 8 小節の型を、必要な小節数に合わせる (終わりの形を保つため、足りない分は頭側に足す)。 */
function fitTemplate(t: Tok[], len: number): Tok[] {
  const T = t.length;
  if (len === T) return t.slice();
  if (len < T) {
    if (len <= 2) return t.slice(T - len);
    const head = Math.ceil(len / 2);
    return [...t.slice(0, head), ...t.slice(T - (len - head))];
  }
  return [...fitTemplate(t, len - T), ...t];
}

interface DegreeInfo {
  root: number;       // 主音からの半音数
  triad: ChordQuality;
  seventh: number;    // 音階を積んだ 7 度の半音数 (10 = 短 7 度, 11 = 長 7 度)
}

function degreeInfo(iv: number[], deg: number): DegreeInfo {
  const at = (k: number) => iv[(deg - 1 + k) % 7] + (deg - 1 + k >= 7 ? 12 : 0);
  const r = at(0);
  const third = at(2) - r;
  const fifth = at(4) - r;
  const seventh = at(6) - r;
  let triad: ChordQuality = "major";
  if (third === 3 && fifth === 7) triad = "minor";
  else if (third === 3 && fifth === 6) triad = "diminished";
  else if (third === 4 && fifth === 8) triad = "augmented";
  return { root: r % 12, triad, seventh };
}

interface Flavor {
  tonicAdd9: boolean;
  fourMaj7: boolean;
  minorSevenths: boolean;
}

function tokenToChord(
  tok: Tok,
  scale: Scale,
  style: ComposerStyle,
  kind: SectionKind,
  flavor: Flavor,
): HarmonicChord {
  const iv = heptatonic(scale.kind);
  const minorFam = isMinorFamily(scale.kind);
  const mk = (rootSemis: number, quality: ChordQuality, roman: string): HarmonicChord => ({
    rootPitchClass: (scale.rootPitchClass + rootSemis) % 12,
    quality,
    roman,
  });
  if (tok === "b7") return mk(10, "major", "♭VII");
  const deg = parseInt(tok, 10);
  const info = degreeInfo(iv, deg);
  const ROM = ["I", "II", "III", "IV", "V", "VI", "VII"];
  if (tok.endsWith("D")) {
    // 属七 (次の和音へ引っ張る)。ロックは 7 度を足さず長三和音で鳴らす
    return mk(info.root, style === "rock" ? "major" : "dom7", `${ROM[deg - 1]}7`);
  }
  let q: ChordQuality = info.triad;
  const roman = info.triad === "major" || info.triad === "augmented"
    ? ROM[deg - 1]
    : ROM[deg - 1].toLowerCase() + (info.triad === "diminished" ? "°" : "");
  if (style === "jazz") {
    if (info.triad === "major") q = info.seventh === 11 ? "maj7" : "dom7";
    else if (info.triad === "minor") q = "min7";
    else if (info.triad === "diminished") q = "m7b5";
  } else if (style !== "rock") {
    const rich = style === "ballad" || kind === "chorus" || kind === "preChorus" || kind === "bridge";
    if (info.triad === "minor" && flavor.minorSevenths && (rich || deg !== 1 || !minorFam)) {
      // 短調の主和音 (i) は三和音のまま (落ち着く場所をはっきりさせる)
      q = minorFam && deg === 1 ? "minor" : "min7";
    } else if (info.triad === "major") {
      if (!minorFam && deg === 1 && flavor.tonicAdd9 && rich) q = "add9";
      else if (info.seventh === 11 && deg !== 1 && flavor.fourMaj7 && rich) q = "maj7";
    } else if (info.triad === "diminished") {
      q = "m7b5";
    }
  }
  return mk(info.root, q, roman);
}

/**
 * 曲全体の和音の進み方を作る (1 小節 1 和音)。
 * 同じ種類の場面 (1 番と 2 番の Aメロなど) は同じ進み方にする。
 */
export function buildProgressionV3(
  scale: Scale,
  bars: number,
  style: ComposerStyle,
  sections: SongSection[],
  rng: Rng,
): HarmonicChord[] {
  const minorFam = isMinorFamily(scale.kind);
  const base: Bank = minorFam ? MINOR_BANK : MAJOR_BANK;
  const flavor: Flavor = {
    tonicAdd9: rng() < (style === "ballad" ? 0.7 : 0.45),
    fourMaj7: rng() < (style === "ballad" ? 0.85 : 0.6),
    minorSevenths: rng() < (style === "ballad" ? 0.9 : 0.6),
  };
  const chosen = new Map<SectionKind, Tok[]>();
  const choose = (kind: SectionKind): Tok[] => {
    const hit = chosen.get(kind);
    if (hit) return hit;
    let options = base[kind] ?? base.verse!;
    if (!minorFam && style === "rock" && ROCK_MAJOR_EXTRA[kind]) {
      options = [...options, ...ROCK_MAJOR_EXTRA[kind]!];
    }
    if (!minorFam && style === "jazz" && JAZZ_MAJOR[kind]) options = JAZZ_MAJOR[kind]!;
    const t = pick(options, rng);
    chosen.set(kind, t);
    return t;
  };

  const out: HarmonicChord[] = new Array(bars);
  for (let si = 0; si < sections.length; si++) {
    const sec = sections[si];
    const len = sec.endBar - sec.startBar;
    const toks = fitTemplate(choose(sec.kind), len);
    const next = sections[si + 1];
    // イントロの最後は V (短調は属七) で次の場面へ渡す。曲の最後は必ず I。
    if (sec.kind === "intro" && len >= 2) toks[len - 1] = minorFam ? "5D" : "5";
    if (!next) toks[len - 1] = "1";
    // 転調する場面の直前の小節は、転調先の V にして新しい調へ滑らかに入る
    const local = shiftScale(scale, sec.keyOffsetSemitones);
    for (let i = 0; i < len; i++) {
      const bar = sec.startBar + i;
      if (bar >= bars) break;
      out[bar] = tokenToChord(toks[i], local, style, sec.kind, flavor);
    }
    if (next && next.keyOffsetSemitones !== sec.keyOffsetSemitones && sec.endBar - 1 < bars) {
      const target = shiftScale(scale, next.keyOffsetSemitones);
      out[sec.endBar - 1] = tokenToChord("5D", target, style, sec.kind, flavor);
    }
  }
  for (let i = 0; i < bars; i++) {
    if (!out[i]) out[i] = tokenToChord("1", scale, style, "verse", flavor);
  }
  return out;
}

// ---------------------------------------------------------------------------
// メロディのリズムの型 (2 小節 = 32 コマ。1 コマ = 16 分音符)
// "始まるコマ:長さ" を並べる。"|" の右は 2 小節目。書いていない所は休み。
// ---------------------------------------------------------------------------

interface PNote {
  on: number;   // フレーズ頭からのコマ数 (弱起は負)
  dur: number;  // コマ数
}

function parseRhythm(src: string): PNote[] {
  const out: PNote[] = [];
  src.split("|").forEach((bar, bi) => {
    for (const tok of bar.trim().split(/\s+/)) {
      if (!tok) continue;
      const [on, dur] = tok.split(":").map(Number);
      out.push({ on: bi * 16 + on, dur });
    }
  });
  return out;
}

const HOOKS_POP = [
  "0:4 4:2 6:2 8:4 12:4 | 0:3 3:3 6:6",
  "0:3 3:3 6:2 8:4 12:4 | 0:3 3:3 6:2 8:6",
  "0:2 2:2 4:4 8:2 10:2 12:4 | 0:2 2:2 4:8",
  "0:6 6:2 8:4 12:4 | 0:6 6:2 8:6",
  "2:2 4:2 6:2 8:4 12:4 | 2:2 4:2 6:2 8:6",
  "0:3 3:3 6:4 10:2 12:4 | 0:3 3:3 6:8",
  "0:4 4:4 8:3 11:3 14:2 | 0:4 4:8",
  "0:2 2:4 6:2 8:2 10:4 14:2 | 0:8 8:4",
];
const VERSES_POP = [
  "2:2 4:2 6:2 8:2 10:2 12:4 | 0:2 2:2 4:2 6:6",
  "0:2 2:2 4:2 6:4 10:2 12:4 | 0:2 2:2 4:6",
  "0:3 3:3 6:2 8:2 10:2 12:4 | 0:3 3:3 6:6",
  "2:2 4:4 8:2 10:2 12:4 | 2:2 4:2 6:2 8:6",
  "0:2 2:2 4:4 8:2 10:2 12:2 14:2 | 0:4 4:6",
  "4:2 6:2 8:2 10:2 12:4 | 0:2 2:4 6:2 8:6",
  "0:2 2:1 3:1 4:2 6:2 8:4 12:2 14:2 | 0:2 2:2 4:8",
];
const PRES = [
  "0:4 4:4 8:4 12:4 | 0:4 4:4 8:6",
  "0:2 2:2 4:4 8:2 10:2 12:4 | 0:2 2:2 4:4 8:6",
  "0:3 3:3 6:2 8:3 11:3 14:2 | 0:3 3:3 6:2 8:6",
  "0:6 6:2 8:6 14:2 | 0:6 6:2 8:6",
];
const HOOKS_BALLAD = [
  "0:6 6:2 8:4 12:4 | 0:8 8:4",
  "0:4 4:4 8:6 14:2 | 0:12",
  "0:8 8:4 12:4 | 0:6 6:2 8:6",
  "0:4 4:2 6:6 12:4 | 0:4 4:8",
];
const VERSES_BALLAD = [
  "4:4 8:4 12:4 | 0:6 6:2 8:6",
  "0:6 6:2 8:4 12:4 | 0:10",
  "2:2 4:4 8:4 12:4 | 0:4 4:8",
  "0:4 4:4 8:6 | 2:2 4:4 8:6",
];
const PRES_BALLAD = [
  "0:4 4:4 8:4 12:4 | 0:4 4:4 8:6",
  "0:6 6:2 8:6 14:2 | 0:6 6:2 8:6",
  "0:8 8:8 | 0:8 8:6",
];
const HOOKS_JAZZ = [
  "2:4 6:2 8:3 11:5 | 2:2 4:2 6:6",
  "0:3 3:5 8:3 11:5 | 0:3 3:3 6:6",
  "0:6 6:2 8:2 10:6 | 2:2 4:4 8:6",
];
const VERSES_JAZZ = [
  "0:3 3:3 6:2 8:2 10:2 12:4 | 0:3 3:3 6:6",
  "2:2 4:4 8:2 10:2 12:4 | 2:2 4:2 6:2 8:6",
  "2:4 6:4 10:2 12:4 | 0:3 3:3 6:6",
];
const BRIDGES = [
  "0:8 8:8 | 0:8 8:6",
  "0:6 6:2 8:6 14:2 | 0:12",
  "0:6 6:2 8:6 14:2 | 0:6 6:2 8:6",
];
const CLOSERS = ["0:12", "0:4 4:10", "0:3 3:11"];

function rhythmBank(style: ComposerStyle, kind: "hook" | "verse" | "pre"): string[] {
  if (style === "ballad") return kind === "hook" ? HOOKS_BALLAD : kind === "verse" ? VERSES_BALLAD : PRES_BALLAD;
  if (style === "jazz") return kind === "hook" ? HOOKS_JAZZ : kind === "verse" ? VERSES_JAZZ : PRES;
  if (kind === "hook") return style === "rock" ? HOOKS_POP.slice(0, 5) : HOOKS_POP;
  if (kind === "verse") return style === "rock" ? VERSES_POP.slice(0, 6) : VERSES_POP;
  return PRES;
}

/** 2 小節目の頭の音を 8 分音符ぶん前に出す (食い)。前の音が邪魔なら短くする。 */
function anticipate(notes: PNote[]): PNote[] {
  const out = notes.map((n) => ({ ...n }));
  const i = out.findIndex((n) => n.on === 16);
  if (i <= 0) return out;
  const prev = out[i - 1];
  if (prev.on > 12) return out; // 直前が短い音で詰まっているときはやらない
  if (prev.on + prev.dur > 14) prev.dur = 14 - prev.on;
  if (prev.dur < 2) return notes.map((n) => ({ ...n }));
  out[i].on = 14;
  out[i].dur += 2;
  return out;
}

// ---------------------------------------------------------------------------
// フレーズの組み立て
// ---------------------------------------------------------------------------

type RefMode = "none" | "same" | "vary" | "seq";
type Cadence = "open" | "close" | "half";
type Shape = "arch" | "rise" | "fall" | "peak";

interface PhrasePlan {
  rhythm: PNote[];      // 弱起を含まない本体
  pickup: number;       // 弱起の 8 分音符の数 (0〜3)
  ref: number;          // 元にするフレーズの番号 (-1 = 無し)
  refMode: RefMode;
  seqShift: number;     // "seq" のとき音階で何段上げるか
  cadence: Cadence;
  shape: Shape;
  base: number;         // 中心の高さ (音域の中での位置 0..1)
  amp: number;          // 山の高さ (音階の段数)
  leapAt: number;       // 印になる跳躍を入れる音の番号 (-1 = 無し)
  bars: number;         // このフレーズの小節数 (1 か 2)
  isPeak: boolean;
}

function planPhrases(kind: SectionKind, lenBars: number, style: ComposerStyle, rng: Rng): PhrasePlan[] {
  const n = Math.ceil(lenBars / 2);
  const antiProb = style === "ballad" ? 0.2 : style === "jazz" ? 0.5 : style === "rock" ? 0.3 : 0.45;
  const mk = (src: string, anti = rng() < antiProb): PNote[] => {
    const r = parseRhythm(src);
    return anti ? anticipate(r) : r;
  };
  const plans: PhrasePlan[] = [];
  const add = (p: Partial<PhrasePlan> & { rhythm: PNote[] }) => {
    plans.push({
      pickup: 0, ref: -1, refMode: "none", seqShift: 0, cadence: "open", shape: "arch",
      base: 0.45, amp: 3, leapAt: -1, bars: 2, isPeak: false, ...p,
    });
  };

  if (kind === "chorus") {
    const hookSrc = pick(rhythmBank(style, "hook"), rng);
    const hook = mk(hookSrc);
    const pickup = rng() < 0.6 ? (rng() < 0.6 ? 2 : rng() < 0.5 ? 1 : 3) : 0;
    const leapAt = 1 + Math.floor(rng() * Math.min(3, Math.max(1, hook.length - 2)));
    // 締めのフレーズ: 1 小節目はフックと同じリズム、2 小節目は長い音
    const bar1 = hookSrc.split("|")[0].trim();
    const closer = parseRhythm(`${bar1} | ${pick(CLOSERS, rng)}`);
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const pos = i % 4;
      if (last && n >= 2) {
        add({ rhythm: closer, pickup, ref: 0, refMode: "vary", cadence: "close", shape: "peak", base: 0.6, amp: 4, isPeak: true });
      } else if (pos === 0) {
        add({ rhythm: hook, pickup, ref: i === 0 ? -1 : 0, refMode: i === 0 ? "none" : "same", cadence: "open", shape: "arch", base: 0.5, amp: 3, leapAt: i === 0 ? leapAt : -1 });
      } else if (pos === 1) {
        add({ rhythm: hook, pickup, ref: i - 1, refMode: "vary", cadence: "open", shape: "arch", base: 0.5, amp: 3 });
      } else {
        add({ rhythm: hook, pickup, ref: 0, refMode: "same", cadence: "open", shape: "arch", base: 0.5, amp: 3 });
      }
    }
  } else if (kind === "verse") {
    const bank = rhythmBank(style, "verse");
    const aSrc = pick(bank, rng);
    let bSrc = pick(bank, rng);
    if (bSrc === aSrc) bSrc = bank[(bank.indexOf(aSrc) + 1) % bank.length];
    const a = mk(aSrc);
    const b = mk(bSrc);
    const pickup = rng() < 0.3 ? 1 : 0;
    const formAABB = rng() < 0.55;
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const pos = i % 4;
      const useA = formAABB ? pos < 2 : pos % 2 === 0;
      const first = formAABB ? (useA ? i - pos : i - pos + 2) : i - pos + (useA ? 0 : 1);
      const isFirst = i === first || first < 0 || first >= i;
      add({
        rhythm: useA ? a : b,
        pickup: useA ? pickup : 0,
        ref: isFirst ? (i >= 4 ? i - 4 : -1) : first,
        refMode: isFirst ? (i >= 4 ? "same" : "none") : "vary",
        cadence: last ? "half" : "open",
        shape: useA ? "arch" : "fall",
        base: useA ? 0.35 : 0.55,
        amp: 2,
      });
    }
  } else if (kind === "preChorus") {
    const bank = rhythmBank(style, "pre");
    const a = mk(pick(bank, rng), false);
    const b = mk(pick(bank, rng), false);
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const pos = i % 4;
      let rhythm = pos < 2 ? a : b;
      if (last) {
        // サビの直前は伸ばして止める (2 小節目は長い音 1 つ。後ろは弱起とキメのために空ける)
        rhythm = [...rhythm.filter((x) => x.on < 16).map((x) => ({ ...x })), { on: 16, dur: 8 }];
      }
      const seq = pos % 2 === 1;
      add({
        rhythm,
        ref: seq ? i - 1 : (i >= 4 ? i - 4 : -1),
        refMode: seq ? "seq" : (i >= 4 ? "same" : "none"),
        seqShift: 1 + (rng() < 0.4 ? 1 : 0),
        cadence: last ? "half" : "open",
        shape: "rise",
        base: 0.3 + 0.12 * Math.min(i, 3),
        amp: 3,
      });
    }
  } else if (kind === "bridge") {
    const a = mk(pick(style === "ballad" ? PRES_BALLAD : BRIDGES, rng), false);
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      add({
        rhythm: last ? [...a.filter((x) => x.on < 16).map((x) => ({ ...x })), { on: 16, dur: 10 }] : a,
        ref: i > 0 ? i - 1 : -1,
        refMode: i > 0 ? (i % 2 === 1 ? "seq" : "vary") : "none",
        seqShift: 1,
        cadence: last ? "half" : "open",
        shape: last ? "rise" : "arch",
        base: 0.4 + 0.1 * Math.min(i, 3),
        amp: 3,
      });
    }
  }
  // 小節数が奇数なら、最後のフレーズは 1 小節ぶんだけ使う
  if (plans.length > 0 && lenBars % 2 === 1) {
    const p = plans[plans.length - 1];
    p.bars = 1;
    p.rhythm = p.rhythm.filter((x) => x.on < 16).map((x) => ({ ...x, dur: Math.min(x.dur, 16 - x.on) }));
  }
  return plans;
}

// ---------------------------------------------------------------------------
// 音の高さ選び
// ---------------------------------------------------------------------------

function rangeFor(kind: SectionKind): { lo: number; hi: number; vel: number } {
  switch (kind) {
    case "verse": return { lo: 59, hi: 72, vel: 0.66 };
    case "preChorus": return { lo: 62, hi: 75, vel: 0.76 };
    case "chorus": return { lo: 65, hi: 81, vel: 0.92 };
    case "bridge": return { lo: 62, hi: 77, vel: 0.72 };
    case "outro": return { lo: 60, hi: 76, vel: 0.56 };
    default: return { lo: 60, hi: 74, vel: 0.55 };
  }
}

interface ChordCtx {
  core: Set<number>;   // 和音の中心の音 (根音・3 度・5 度) の音名
  color: Set<number>;  // 7 度や 9 度など色を足す音
  avoid: Set<number>;  // 中心の音の半音上 (長く鳴らすと濁る音)
  root: number;
}

function chordCtx(ch: HarmonicChord): ChordCtx {
  const iv = CHORD_INTERVALS[ch.quality] ?? [0, 4, 7];
  const core = new Set<number>();
  const color = new Set<number>();
  iv.forEach((x, i) => (i < 3 ? core : color).add((ch.rootPitchClass + x) % 12));
  const avoid = new Set<number>();
  for (const c of core) {
    const up = (c + 1) % 12;
    if (!core.has(up) && !color.has(up)) avoid.add(up);
  }
  return { core, color, avoid, root: ch.rootPitchClass };
}

interface Placed {
  on: number;     // 場面の頭からのコマ数
  dur: number;
  midi: number;
  vel: number;
}

interface GenCtx {
  tones: number[];                 // 使える音 (音階の音) を低い順に
  lo: number;
  hi: number;
  chordAt: (step: number) => HarmonicChord;
  tonicPc: number;
  kind: SectionKind;
  rng: Rng;
}

function softPick(cands: number[], scores: number[], temp: number, rng: Rng): number {
  if (temp <= 0) {
    let bi = 0;
    for (let i = 1; i < cands.length; i++) if (scores[i] > scores[bi]) bi = i;
    return cands[bi];
  }
  const mx = Math.max(...scores);
  const w = scores.map((s) => Math.exp((s - mx) / temp));
  const total = w.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < cands.length; i++) {
    r -= w[i];
    if (r <= 0) return cands[i];
  }
  return cands[cands.length - 1];
}

/** 1 フレーズぶんの音の高さを決める。返すのは音階の中の番号 (tones の添字)。 */
function fillPhrase(
  plan: PhrasePlan,
  phraseStart: number,            // 場面の頭からのコマ数
  refIdx: number[] | null,        // 元にするフレーズの音 (tones の添字)
  prevIdx: number | null,
  g: GenCtx,
  peakCap: number,                // この添字より上は使わない (山を 1 か所にするため)
): number[] {
  const { tones, rng } = g;
  const loI = tones.findIndex((m) => m >= g.lo);
  let hiI = tones.length - 1;
  while (hiI > 0 && tones[hiI] > g.hi) hiI--;
  hiI = Math.min(hiI, peakCap);
  const span = Math.max(1, hiI - loI);
  const out: number[] = [];
  const N = plan.rhythm.length;
  let prev = prevIdx;
  let lastMove = 0;
  let repeats = 0;

  for (let i = 0; i < N; i++) {
    const pn = plan.rhythm[i];
    const step = phraseStart + pn.on;
    const inBar = ((pn.on % 16) + 16) % 16;
    const crosses = inBar + pn.dur > 16 && inBar >= 12; // 小節をまたぐ音 (食い) は次の和音で考える
    const ch = chordCtx(g.chordAt(crosses ? step + (16 - inBar) : step));
    let w = inBar % 8 === 0 ? 1 : inBar % 4 === 0 ? 0.7 : inBar % 2 === 0 ? 0.35 : 0.15;
    if (pn.dur >= 6) w = Math.max(w, 0.9);
    else if (pn.dur >= 4) w = Math.max(w, 0.6);
    if (crosses) w = 1;
    const isLast = i === N - 1;
    const pos = N > 1 ? i / (N - 1) : 0;
    // 目標の高さ (フレーズの形)
    let curve: number;
    if (plan.shape === "rise") curve = pos;
    else if (plan.shape === "fall") curve = 1 - pos;
    else if (plan.shape === "peak") curve = Math.sin(Math.PI * Math.min(1, pos / 0.55) * 0.5) * (pos > 0.55 ? 1 - (pos - 0.55) * 0.8 : 1);
    else curve = Math.sin(Math.PI * Math.pow(pos, 0.8));
    const target = loI + plan.base * span + plan.amp * curve;

    const cands: number[] = [];
    const scores: number[] = [];
    const ref = refIdx && i < refIdx.length ? refIdx[i] + (plan.refMode === "seq" ? plan.seqShift : 0) : null;
    const refPrev = refIdx && i > 0 && i < refIdx.length ? refIdx[i] - refIdx[i - 1] : null;
    const followRef =
      ref !== null && (plan.refMode === "same" || plan.refMode === "seq" || (plan.refMode === "vary" && pos < 0.6));

    for (let c = loI; c <= hiI; c++) {
      const pc = tones[c] % 12;
      let s = 0;
      // 和音との相性 (強い拍・長い音ほど重く見る)
      if (ch.core.has(pc)) s += 2.6 * w;
      else if (ch.color.has(pc)) s += 1.2 * w;
      else if (ch.avoid.has(pc)) s -= 3.2 * w;
      else s -= 1.3 * w;
      // 長い音が鳴っている途中で和音が変わるなら、変わった先の和音とも濁らないこと
      if (pn.dur >= 6 && !crosses) {
        const later = g.chordAt(step + pn.dur - 1);
        if (later !== g.chordAt(step)) {
          const lc = chordCtx(later);
          if (lc.avoid.has(pc)) s -= 3.0;
          else if (!lc.core.has(pc) && !lc.color.has(pc)) s -= 1.2;
          else if (lc.core.has(pc)) s += 0.6;
        }
      }
      // 動き方
      if (prev !== null) {
        const d = c - prev;
        const ad = Math.abs(d);
        if (ad === 0) s += g.kind === "verse" ? 0.0 : -0.4;
        else if (ad === 1) s += 1.0;
        else if (ad === 2) s += 0.5;
        else if (ad === 3) s += 0.1;
        else if (ad === 4) s -= 0.2;
        else if (ad === 7) s -= g.kind === "chorus" ? 0.8 : 2.2;
        else s -= 1.8;
        if (ad === 0 && repeats >= 1) s -= 0.9;
        if (ad === 0 && repeats >= 2) s -= 2.5;
        // 跳んだ後は反対向きに順次で戻す
        if (Math.abs(lastMove) >= 3) {
          if (Math.sign(d) === -Math.sign(lastMove) && ad <= 2 && ad > 0) s += 1.0;
          if (Math.sign(d) === Math.sign(lastMove) && ad >= 2) s -= 1.6;
        }
        const semis = Math.abs(tones[c] - tones[prev]);
        if (semis === 6 || semis === 10 || semis === 11) s -= 1.5; // 歌いにくい跳躍
        // 印になる跳躍
        if (plan.leapAt === i && d >= 2 && d <= 4) s += 2.4;
        if (refPrev !== null && followRef && d === refPrev) s += 0.9;
      } else {
        // 場面の最初の音は和音の 3 度か 5 度から始めると表情が出る
        if (ch.core.has(pc) && pc !== ch.root) s += 0.6;
      }
      // フレーズの形
      s -= 0.28 * Math.abs(c - target);
      // 元のフレーズに合わせる (覚えられる形にする)
      if (followRef && ref !== null && c === ref) s += plan.refMode === "same" ? 3.2 : 2.2;
      // 終わりの音
      if (isLast) {
        if (!ch.core.has(pc)) s -= 6;
        if (plan.cadence === "close") {
          if (pc === g.tonicPc) s += 3.5;
          else if (pc === ch.root) s += 1.2;
        } else if (plan.cadence === "open") {
          if (pc === g.tonicPc) s -= 1.4;
        } else if (prev !== null && c >= prev) {
          s += 0.8; // サビ前は上で止めて期待を作る
        }
      }
      // 山のフレーズでは高い音に点を足す
      if (plan.isPeak && pos > 0.25 && pos < 0.7) s += 0.3 * (c - loI);
      cands.push(c);
      scores.push(s);
    }
    const temp = followRef ? 0 : isLast ? 0.25 : 0.55;
    const chosen = softPick(cands, scores, temp, rng);
    if (prev !== null) {
      lastMove = chosen - prev;
      repeats = lastMove === 0 ? repeats + 1 : 0;
    }
    out.push(chosen);
    prev = chosen;
  }
  return out;
}

interface SectionMelody {
  lenBars: number;
  notes: Placed[];
}

function composeSection(
  sec: SongSection,
  scale: Scale,
  chords: HarmonicChord[],
  halfBar: (HarmonicChord | null)[],
  style: ComposerStyle,
  rng: Rng,
): SectionMelody {
  const lenBars = sec.endBar - sec.startBar;
  const local = shiftScale(scale, sec.keyOffsetSemitones);
  const { lo, hi, vel } = rangeFor(sec.kind);
  const pcs = new Set(SCALE_INTERVALS[local.kind].map((x) => (local.rootPitchClass + x) % 12));
  const tones: number[] = [];
  for (let m = 48; m <= 93; m++) if (pcs.has(m % 12)) tones.push(m);
  const chordAt = (step: number): HarmonicChord => {
    const bar = Math.max(0, Math.min(chords.length - 1, sec.startBar + Math.floor(step / 16)));
    const inBar = ((step % 16) + 16) % 16;
    return (inBar >= 8 && halfBar[bar]) || chords[bar];
  };
  const g: GenCtx = { tones, lo, hi, chordAt, tonicPc: local.rootPitchClass, kind: sec.kind, rng };
  const plans = planPhrases(sec.kind, lenBars, style, rng);
  const placed: Placed[] = [];
  const idxByPhrase: number[][] = [];
  let hiI = tones.length - 1;
  while (hiI > 0 && tones[hiI] > hi) hiI--;
  let prev: number | null = null;

  plans.forEach((plan, pi) => {
    const start = pi * 32;
    const ref = plan.ref >= 0 && idxByPhrase[plan.ref] ? idxByPhrase[plan.ref] : null;
    // 山は 1 か所: 山のフレーズ以外は一番上の 2 段を使わない
    const cap = plan.isPeak || !plans.some((p) => p.isPeak) ? hiI : hiI - 2;
    const idx = fillPhrase(plan, start, ref, prev, g, cap);
    idxByPhrase.push(idx);
    // 弱起: 最初の音へ下から順に上がって入る
    if (plan.pickup > 0 && idx.length > 0 && start + plan.rhythm[0].on - plan.pickup * 2 >= -8) {
      const firstOn = start + plan.rhythm[0].on;
      const from = firstOn - plan.pickup * 2;
      // 前の音が弱起にかぶるなら短くする (短くしすぎるなら弱起をやめる)
      let ok = true;
      for (const p of placed) {
        if (p.on + p.dur > from) {
          if (from - p.on >= 3) p.dur = from - p.on - 1;
          else ok = false;
        }
      }
      if (ok) {
        // 上から入ると前の音から大きく跳ぶことがあるので、必ず下から上がって入る
        const below = true;
        for (let k = plan.pickup; k >= 1; k--) {
          const ti = Math.max(0, Math.min(tones.length - 1, idx[0] + (below ? -k : k)));
          placed.push({ on: firstOn - k * 2, dur: 2, midi: tones[ti], vel: vel - 0.08 });
        }
      }
    }
    const peakI = plan.isPeak ? idx.indexOf(Math.max(...idx)) : -1;
    plan.rhythm.forEach((pn, i) => {
      const on = start + pn.on;
      if (on >= lenBars * 16) return;
      const inBar = ((pn.on % 16) + 16) % 16;
      let v = vel + (inBar % 8 === 0 ? 0.05 : inBar % 4 === 0 ? 0.03 : 0);
      if (i === peakI) v += 0.06;
      if (i === plan.rhythm.length - 1 && pn.dur >= 6) v -= 0.02;
      placed.push({ on, dur: pn.dur, midi: tones[idx[i]], vel: Math.max(0.2, Math.min(1, v)) });
    });
    prev = idx.length > 0 ? idx[idx.length - 1] : prev;
  });
  placed.sort((a, b) => a.on - b.on);
  // 重なりを無くす
  for (let i = 0; i < placed.length - 1; i++) {
    if (placed[i].on + placed[i].dur > placed[i + 1].on) placed[i].dur = Math.max(1, placed[i + 1].on - placed[i].on);
  }
  return { lenBars, notes: placed };
}

/**
 * 曲全体のメロディを作る。
 * 同じ種類の場面は最初に作ったものをくり返す (転調している場面は半音数ぶん移す)。
 * イントロは空で返す (呼び出し側がサビの頭を写す)。間奏 (break) は休み。
 */
export function generateMelodyV3(
  scale: Scale,
  chords: HarmonicChord[],
  halfBarChords: (HarmonicChord | null)[],
  sections: SongSection[],
  bpm: number,
  style: ComposerStyle,
  rng: Rng,
): NoteEvent[] {
  const stepSec = 60 / bpm / 4;
  const out: NoteEvent[] = [];
  const memo = new Map<SectionKind, { sec: SongSection; mel: SectionMelody }>();

  const emit = (sec: SongSection, notes: Placed[], semis: number, velMul: number) => {
    const secStart = sec.startBar * 16;
    const secLen = (sec.endBar - sec.startBar) * 16;
    for (const n of notes) {
      if (n.on >= secLen) continue;
      const on = secStart + n.on;
      if (on < 0) continue;
      const dur = Math.min(n.dur, secLen - n.on + 8);
      out.push({
        midi: n.midi + semis,
        startSec: on * stepSec,
        // 長い音はたっぷり、短い音は少し切って歯切れよく
        durationSec: Math.max(0.05, dur * stepSec * (dur >= 4 ? 0.96 : 0.9)),
        velocity: Math.max(0.15, Math.min(1, n.vel * velMul)),
      });
    }
  };

  for (const sec of sections) {
    if (sec.kind === "intro" || sec.kind === "break") continue;
    if (sec.kind === "outro") {
      // 終わり: サビの最初のフレーズを静かに思い出して、主音で長く終わる
      const cm = memo.get("chorus");
      const lenBars = sec.endBar - sec.startBar;
      const { vel } = rangeFor("outro");
      const local = shiftScale(scale, sec.keyOffsetSemitones);
      if (cm && lenBars >= 4) {
        const echo = cm.mel.notes.filter((n) => n.on >= 0 && n.on < 32).map((n) => ({ ...n, vel: vel }));
        // 1 オクターブ下げて静かに。低くなりすぎるなら下げない
        const lowest = Math.min(...echo.map((n) => n.midi));
        const semis = sec.keyOffsetSemitones - cm.sec.keyOffsetSemitones - (lowest - 12 >= 59 ? 12 : 0);
        // 写した音が今の和音に合わないと濁るので、強い拍の音だけ和音の音へ寄せる
        for (const n of echo) {
          const bar = Math.min(chords.length - 1, sec.startBar + Math.floor(n.on / 16));
          const ctx = chordCtx(chords[bar]);
          const strong = n.on % 8 === 0 || n.dur >= 4;
          if (!strong) continue;
          let m = n.midi + semis;
          for (let d = 0; d <= 4 && !ctx.core.has((((m % 12) + 12) % 12)); d++) {
            if (ctx.core.has((((n.midi + semis + d) % 12) + 12) % 12)) m = n.midi + semis + d;
            else if (ctx.core.has((((n.midi + semis - d) % 12) + 12) % 12)) m = n.midi + semis - d;
          }
          n.midi = m - semis;
        }
        emit(sec, echo, semis, 1);
      }
      // 最後の小節に主音の長い音 (呼び出し側が曲の終わりまで伸ばす)
      let tonic = 60 + local.rootPitchClass;
      if (tonic > 69) tonic -= 12;
      emit(sec, [{ on: (lenBars - 1) * 16, dur: 16, midi: tonic, vel }], 0, 1);
      continue;
    }
    const prior = memo.get(sec.kind);
    const lenBars = sec.endBar - sec.startBar;
    if (prior && prior.mel.lenBars === lenBars) {
      emit(sec, prior.mel.notes, sec.keyOffsetSemitones - prior.sec.keyOffsetSemitones, 1);
      continue;
    }
    const mel = composeSection(sec, scale, chords, halfBarChords, style, rng);
    if (!prior) memo.set(sec.kind, { sec, mel });
    emit(sec, mel.notes, 0, 1);
  }
  out.sort((a, b) => a.startSec - b.startSec);
  // 弱起が前の場面の音にかぶったら、前の音を短くする
  for (let i = 0; i < out.length - 1; i++) {
    const gap = out[i + 1].startSec - out[i].startSec;
    if (out[i].durationSec > gap) out[i].durationSec = Math.max(0.05, gap * 0.95);
  }
  return out;
}
