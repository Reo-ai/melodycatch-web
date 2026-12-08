/**
 * 生ドラム (アコースティック寄り) サウンドエンジン。
 *
 * `drums.ts` の電子ドラム版より「生っぽさ」と「音量」を強化した別キット。
 *  - Kick : 深い胴鳴り (低めピッチ + 長めサスティン) + ビーターアタック
 *  - Snare: 2 層のシェル胴 + バンドパスノイズで長めのテイル
 *  - Toms : ピッチ追従の MembraneSynth + 倍音
 *  - Hat 閉: MetalSynth で金属的に
 *  - Hat 開: MetalSynth + ノイズシマー
 *  - Crash: MetalSynth + 長尺ホワイトノイズ
 *  - Ride : MetalSynth (ベル) + 細かいスティック粒
 *  - Rim  : 硬めの木質パーカッション
 *  - Clap : ユーザーリクエスト通り `drums.ts` 側 (電子) を流用
 *
 * `triggerDrumHitAcoustic(midi, time?, velocity)` を呼ぶ。
 * LiveDrumKit / 録音再生 (drumAcoustic レイヤー) から共有。
 */

import * as Tone from "tone";
import { getReverbInput } from "./mixer";
import { studioLayerFor, studioVelocityGain } from "./studioDynamics";
import { studioVelocityGain as legacyVelocityGain } from "./studioLegacyDynamics";
import {
  DRUM_CLAP_MIDI,
  DRUM_CRASH_MIDI,
  DRUM_HIHAT_MIDI,
  DRUM_HIHAT_OPEN_MIDI,
  DRUM_KICK_MIDI,
  DRUM_RIDE_MIDI,
  DRUM_RIM_MIDI,
  DRUM_SNARE_MIDI,
  DRUM_TOM_HI_MIDI,
  DRUM_TOM_LO_MIDI,
  DRUM_TOM_MID_MIDI,
} from "./drums";

// ---------------------------------------------------------------------------
// Master chain (生ドラム専用バス)
//
// kit bus → EQ3 → compressor → mixer channel → destination / room send
// Studio samples retain sequenced timing and velocity; recording-level differences
// are compensated separately from velocity. Room send follows the mixer fader.
// ---------------------------------------------------------------------------
let aBus: Tone.Channel | null = null;
let aComp: Tone.Compressor | null = null;
let aEq: Tone.EQ3 | null = null;

// ---- Kick ----
let aKickSub: Tone.MembraneSynth | null = null;
let aKickBody: Tone.MembraneSynth | null = null;
let aKickBeater: Tone.NoiseSynth | null = null;
let aKickBeaterHPF: Tone.Filter | null = null;

// ---- Snare ----
let aSnareShellHi: Tone.MembraneSynth | null = null;
let aSnareShellLo: Tone.MembraneSynth | null = null;
let aSnareNoise: Tone.NoiseSynth | null = null;
let aSnareBP: Tone.Filter | null = null;
let aSnareTailHPF: Tone.Filter | null = null;
let aSnareTail: Tone.NoiseSynth | null = null;
// 「スナップ」層: 5kHz 付近の鋭いノイズトランジェント (= スネアワイヤが弾ける瞬間)
let aSnareSnap: Tone.NoiseSynth | null = null;
let aSnareSnapBP: Tone.Filter | null = null;

// ---- Rim ----
let aRimNoise: Tone.NoiseSynth | null = null;
let aRimBP: Tone.Filter | null = null;
let aRimClick: Tone.MembraneSynth | null = null;

// ---- Hi-hat closed ----
let aHatMetal: Tone.MetalSynth | null = null;
let aHatHPF: Tone.Filter | null = null;
// 生ハットの「チッ」感を出すための広帯域ノイズ層 (MetalSynth だけだと電子っぽい)
let aHatNoise: Tone.NoiseSynth | null = null;
let aHatNoiseBP: Tone.Filter | null = null;

// ---- Hi-hat open ----
let aHatOpenMetal: Tone.MetalSynth | null = null;
let aHatOpenNoise: Tone.NoiseSynth | null = null;
let aHatOpenHPF: Tone.Filter | null = null;

// ---- Crash ----
let aCrashMetal: Tone.MetalSynth | null = null;
let aCrashNoise: Tone.NoiseSynth | null = null;
let aCrashHPF: Tone.Filter | null = null;

// ---- Ride ----
let aRideBell: Tone.MetalSynth | null = null;
let aRideStick: Tone.NoiseSynth | null = null;
let aRideStickBP: Tone.Filter | null = null;

// ---- Toms ----
let aTomLo: Tone.MembraneSynth | null = null;
let aTomMid: Tone.MembraneSynth | null = null;
let aTomHi: Tone.MembraneSynth | null = null;

// ---- Clap (生ドラム専用) ----
let aClapNoise: Tone.NoiseSynth | null = null;
let aClapBP: Tone.Filter | null = null;

// ---------------------------------------------------------------------------
// Sample-based path (Tone.Sampler / Tone.Player)
//
// /public/drums/*.wav に CC0 等の本物の生ドラムサンプルを置くと
// シンセより本物の音で鳴らせる。各楽器のサンプルが読み込めたかどうかを
// `aSamplesReady[midi]` で管理し、true のヒットはサンプル側だけが鳴り、
// false のヒットは既存のシンセ側にフォールバックする。
// ---------------------------------------------------------------------------
const aSamplers: Partial<Record<number, Tone.Player>> = {};
const aSamplesReady: Partial<Record<number, boolean>> = {};
/** サンプルが 1 つでも読み込まれているか (= 生ドラム差し替え動作中か) */
let aSampleMode = false;
/** 現在ロード中のキットのベース URL (例: "/drums/kit1/")。未ロード時は null */
let aCurrentKitBase: string | null = null;
let aKitLoadFailed = false;

/**
 * 利用可能なキット ID。
 *   - "root"  : /drums/*.wav (後方互換 / 既定キット)
 *   - "kit1..4": /drums/kit1..4/*.wav
 */
export type AcousticDrumKitId = "studio" | "studioV2" | "root" | "kit1" | "kit2" | "kit3" | "kit4";

export const ACOUSTIC_DRUM_KIT_LABEL_JA: Record<AcousticDrumKitId, string> = {
  studio: "Studio Original: 元の生ドラム",
  studioV2: "Studio V2: 新しい生ドラムセット",
  root: "標準 (既定)",
  kit1: "Kit1: Sixties Rock (Ludwig)",
  kit2: "Kit2: Sixties Basic (汎用ロック)",
  kit3: "Kit3: Jazz (Premier/Gretsch)",
  kit4: "Kit4: Electro (Cheetah 80s)",
};

/**
 * /public/drums/ 配下の WAV/MP3 ファイルからサンプルを読み込んで
 * 各 MIDI ノートに紐付ける。ファイルが無いものはエラーを握りつぶし、
 * シンセフォールバックのままにする。アプリ起動時に一度呼べばよい。
 * 同じ baseUrl の二重ロードを防ぐ。失敗後の再選択では再試行する。
 */
export function loadAcousticDrumSamples(baseUrl = "/drums/") {
  ensureAcousticDrums();
  if (aCurrentKitBase === baseUrl && !aKitLoadFailed) return;
  aKitLoadFailed = false;
  const generation = ++studioLoadGeneration;
  // Studio キットから別のキットへ切り替えるときは強弱対応モードを止める
  aStudioMode = false;
  // 既存のプレイヤーを破棄してリセット
  for (const k of Object.keys(aSamplers)) {
    const m = Number(k);
    const p = aSamplers[m];
    try { p?.stop(); } catch { /* ignore */ }
    try { p?.dispose(); } catch { /* ignore */ }
    delete aSamplers[m];
    aSamplesReady[m] = false;
  }
  aSampleMode = false;
  aCurrentKitBase = baseUrl;
  const files: Array<{ midi: number; file: string }> = [
    { midi: DRUM_KICK_MIDI,       file: "kick.wav" },
    { midi: DRUM_SNARE_MIDI,      file: "snare.wav" },
    { midi: DRUM_RIM_MIDI,        file: "rim.wav" },
    { midi: DRUM_HIHAT_MIDI,      file: "hihat_closed.wav" },
    { midi: DRUM_HIHAT_OPEN_MIDI, file: "hihat_open.wav" },
    { midi: DRUM_CRASH_MIDI,      file: "crash.wav" },
    { midi: DRUM_RIDE_MIDI,       file: "ride.wav" },
    { midi: DRUM_TOM_LO_MIDI,     file: "tom_lo.wav" },
    { midi: DRUM_TOM_MID_MIDI,    file: "tom_mid.wav" },
    { midi: DRUM_TOM_HI_MIDI,     file: "tom_hi.wav" },
    { midi: DRUM_CLAP_MIDI,       file: "clap.wav" },
  ];
  for (const { midi, file } of files) {
    const url = baseUrl + file;
    const player = new Tone.Player({
      url,
      autostart: false,
      onload: () => {
        if (generation !== studioLoadGeneration || aCurrentKitBase !== baseUrl) return;
        aSamplesReady[midi] = true;
        aSampleMode = true;
      },
      onerror: () => {
        if (generation !== studioLoadGeneration || aCurrentKitBase !== baseUrl) return;
        // ファイルが無い (404) などは静かに無視 (シンセ側で鳴らす)
        aSamplesReady[midi] = false;
        aKitLoadFailed = true;
      },
    });
    if (aBus) player.connect(aBus);
    aSamplers[midi] = player;
  }
}

/**
 * 指定のキット ID へ切り替える。/drums/kit1/ のようなサブフォルダから再ロード。
 * "root" の場合は /drums/ (後方互換 = 既存ファイルを直接使用)。
 */
export function setAcousticDrumKit(kitId: AcousticDrumKitId) {
  if (kitId === "studio" || kitId === "studioV2") {
    loadStudioKit(kitId);
    return;
  }
  const base = kitId === "root" ? "/drums/" : `/drums/${kitId}/`;
  loadAcousticDrumSamples(base);
}

// ---------------------------------------------------------------------------
// Studio キット (強弱対応のリアルな生ドラム)
//
// 音源: Versilian Studios & Karoryfer "Virtuosity Drums" (CC0)。
// v2は楽器群ごとに専用マイクを選び原FLACから変換。
// public/drums/studio-v2/ のprovenance.jsonに全原音と計測値を保存。
//
// 本物のドラマーの音に近づけるために:
//   1) 強さで録音を切り替える (弱く叩いた録音 / 強く叩いた録音)。
//      音量を下げるだけの電子ドラムと違い、弱い音は音色そのものが柔らかい。
//   2) 複数録音を交互に使う。スネア/リム/タムは近接する強弱録音を補正して使用。
//   3) クローズドハイハットを叩いたら、鳴っているオープンハイハットを止める (実機と同じ)。
//   4) 同じ楽器を連打しても前の音の余韻を切らない (シンバルが自然に重なる)。
// 番号の並びは「強さ (弱→強) × テイク」。file = 強さ段 × テイク数 + テイク番号。
// ---------------------------------------------------------------------------
interface StudioInstrument {
  dir: string;
  /** 強さの段数 (弱 → 強)。 */
  layers: number;
  /** 同じ強さのテイク数。 */
  takes: number;
  /** 再生速度 (音程)。ミッドタムはロータムを少し高くして作る。 */
  rate?: number;
  /**
   * 音量補正 (dB)。他の楽器とのバランスを実測で合わせた値
   * (キック・スネアのピークが電子ドラムのキックと同程度の約 -10dB、ハットはそれより控えめ)。
   */
  gainDb: number;
}
const STUDIO_KIT: Partial<Record<number, StudioInstrument>> = {
  [DRUM_KICK_MIDI]: { dir: "kick", layers: 4, takes: 2, gainDb: -11 },
  [DRUM_SNARE_MIDI]: { dir: "snare", layers: 8, takes: 2, gainDb: -11 },
  [DRUM_RIM_MIDI]: { dir: "rim", layers: 4, takes: 2, gainDb: -12 },
  [DRUM_HIHAT_MIDI]: { dir: "hh_closed", layers: 4, takes: 2, gainDb: -10 },
  [DRUM_HIHAT_OPEN_MIDI]: { dir: "hh_open", layers: 4, takes: 2, gainDb: -11 },
  [DRUM_CRASH_MIDI]: { dir: "crash", layers: 3, takes: 2, gainDb: -10 },
  [DRUM_RIDE_MIDI]: { dir: "ride", layers: 3, takes: 2, gainDb: -11 },
  [DRUM_TOM_HI_MIDI]: { dir: "tom_hi", layers: 4, takes: 2, gainDb: -11 },
  [DRUM_TOM_MID_MIDI]: { dir: "tom_lo", layers: 4, takes: 2, rate: 1.19, gainDb: -11 },
  [DRUM_TOM_LO_MIDI]: { dir: "tom_lo", layers: 4, takes: 2, gainDb: -11 },
  // ハンドクラップ (Karoryfer body_percussion, CC0): 弱 / 強 の 2 段 × 2 テイク
  [DRUM_CLAP_MIDI]: { dir: "clap", layers: 2, takes: 2, gainDb: -8 },
};
/**
 * Studio V2 のハイハットだけの補正 (頭上のマイクで録った音なので、そのままだと胴鳴りが多い)。
 *   1) 低い成分を切る: そのままだと音色がライドとほぼ同じ配分になり、ライドのように聞こえた。
 *   2) 音量を上げる: キックより 19〜32dB 小さく鳴って埋もれていた (実測)。
 *   boostDb    : 音量を上げる量 (低い成分を切って減る分を含む)
 *   curve      : 強さ → 音量の曲がり方 (小さいほど弱い音が小さくなりすぎない)
 *   layerShift : 明るい (強く叩いた) 録音を選びやすくする量
 *   hpf        : これより低い成分を切る (Hz)
 */
const V2_HAT_TUNING: Record<string, { boostDb: number; curve: number; layerShift: number; hpf: number }> = {
  hh_closed: { boostDb: 8, curve: 0.9, layerShift: 0.15, hpf: 4500 },
  hh_open: { boostDb: 9, curve: 0.9, layerShift: 0.1, hpf: 3000 },
};
const aV2HatFilters: Record<string, Tone.Filter> = {};
function v2HatInput(dir: string, hpf: number): Tone.Filter | null {
  if (!aBus) return null;
  if (!aV2HatFilters[dir]) {
    aV2HatFilters[dir] = new Tone.Filter({ type: "highpass", frequency: hpf, rolloff: -12, Q: 0.7 }).connect(aBus);
  }
  return aV2HatFilters[dir];
}
let aStudioMode = false;
let selectedStudio: "studio" | "studioV2" = "studio";
let studioLoadGeneration = 0;
const LEGACY_STUDIO_KIT = Object.fromEntries(Object.entries(STUDIO_KIT).map(([midi, inst]) => {
  const old = { ...inst! };
  if (!["kick", "hh_closed", "clap"].includes(old.dir)) old.takes = 1;
  if (old.dir === "hh_open") old.layers = 3;
  if (old.dir === "crash") old.layers = 2;
  return [midi, old];
})) as Partial<Record<number, StudioInstrument>>;
let aStudioBuffers: Tone.ToneAudioBuffers | null = null;
const aStudioTakeCursor: Partial<Record<number, number>> = {};
/** 鳴っているオープンハイハット (クローズドで止めるため)。 */
let aOpenHatSources: Tone.ToneBufferSource[] = [];

function studioKey(midi: number, file: number): string {
  return `${midi}_${file}`;
}

function loadStudioKit(kitId: "studio" | "studioV2"): void {
  ensureAcousticDrums();
  if (aCurrentKitBase === kitId && !aKitLoadFailed) return;
  aKitLoadFailed = false;
  aStudioMode = false;
  selectedStudio = kitId;
  const generation = ++studioLoadGeneration;
  for (const midi of Object.keys(aStudioTakeCursor)) delete aStudioTakeCursor[Number(midi)];
  aStudioBuffers?.dispose();
  aStudioBuffers = null;
  // 旧キットのプレイヤーは止めて、シンセ代役に戻しておく (読み込み完了までの間)
  for (const k of Object.keys(aSamplers)) {
    const m = Number(k);
    try { aSamplers[m]?.stop(); } catch { /* ignore */ }
    try { aSamplers[m]?.dispose(); } catch { /* ignore */ }
    delete aSamplers[m];
    aSamplesReady[m] = false;
  }
  aSampleMode = false;
  aCurrentKitBase = kitId;
  const urls: Record<string, string> = {};
  for (const [midiStr, inst] of Object.entries(kitId === "studio" ? LEGACY_STUDIO_KIT : STUDIO_KIT)) {
    if (!inst) continue;
    for (let f = 0; f < inst.layers * inst.takes; f++) {
      const kit = kitId === "studio" || inst.dir === "clap" ? "studio" : "studio-v2";
      urls[studioKey(Number(midiStr), f)] = `${kit}/${inst.dir}/${f}.mp3`;
    }
  }
  aStudioBuffers = new Tone.ToneAudioBuffers({
    urls,
    baseUrl: `${import.meta.env.BASE_URL}drums/`,
    onload: () => {
      // 別キットに切り替えられていたら有効にしない
      if (aCurrentKitBase === kitId && generation === studioLoadGeneration) aStudioMode = true;
    },
    onerror: (e) => {
      if (aCurrentKitBase !== kitId || generation !== studioLoadGeneration) return;
      aKitLoadFailed = true;
      console.warn("[drumsAcoustic] Studio キットの読み込みに失敗しました (シンセで鳴らします)", e);
    },
  });
}

/**
 * 強さ (0..1) → 使う録音の段。
 * 普通の強さ (0.9 以上) は一番強い録音、0.3 以下はゴーストノート用の一番弱い録音。
 * 電子ドラム用のベロシティ (0.6〜1.0 が中心) でも自然な強さになるよう、この範囲を広げて割り当てる。
 */
function triggerStudio(midi: number, time: number, velocity: number): boolean {
  if (!aStudioMode || !aStudioBuffers || !aBus) return false;
  const inst = (selectedStudio === "studio" ? LEGACY_STUDIO_KIT : STUDIO_KIT)[midi];
  if (!inst) return false; // Studio キットに無い楽器はシンセで鳴らす
  const hatTuning = selectedStudio === "studioV2" ? V2_HAT_TUNING[inst.dir] : undefined;
  const layer = studioLayerFor(Math.min(1, velocity + (hatTuning?.layerShift ?? 0)), inst.layers);
  const take = (aStudioTakeCursor[midi] ?? 0) % inst.takes;
  aStudioTakeCursor[midi] = take + 1;
  const key = studioKey(midi, layer * inst.takes + take);
  if (!aStudioBuffers.has(key)) return false;
  const buffer = aStudioBuffers.get(key);
  if (!buffer.loaded) return false;

  // クローズドハイハットはオープンハイハットの余韻を止める (実機のハイハットと同じ)
  if (midi === DRUM_HIHAT_MIDI && aOpenHatSources.length > 0) {
    for (const src of aOpenHatSources) {
      try { src.stop(time); } catch { /* 既に止まっている */ }
    }
    aOpenHatSources = [];
  }

  const src = new Tone.ToneBufferSource({
    url: buffer,
    playbackRate: inst.rate ?? 1,
    fadeOut: 0.04,
  }).connect((hatTuning && v2HatInput(inst.dir, hatTuning.hpf)) || aBus);
  // 音色の強弱と録音レベルを分離。境界でハットが13〜16dB跳ねるのを防ぐ。
  const gainFor = selectedStudio === "studio" ? legacyVelocityGain : studioVelocityGain;
  const fineGain = hatTuning
    ? studioVelocityGain(inst.dir, layer * inst.takes + take, velocity, hatTuning.curve) * Tone.dbToGain(hatTuning.boostDb)
    : gainFor(inst.dir, layer * inst.takes + take, velocity);
  src.onended = () => {
    aOpenHatSources = aOpenHatSources.filter((x) => x !== src);
    src.dispose();
  };
  src.start(time, 0, undefined, fineGain * Tone.dbToGain(inst.gainDb));
  if (midi === DRUM_HIHAT_OPEN_MIDI) aOpenHatSources.push(src);
  return true;
}

/** サンプル差し替え動作中か */
export function isAcousticDrumSampleMode(): boolean {
  return aStudioMode || aSampleMode;
}

/** 1 発のサンプル発音。読み込み済みの楽器のみ鳴り、未読み込みは false を返す。 */
function triggerSample(midi: number, time: number, velocity: number): boolean {
  if (!aSamplesReady[midi]) return false;
  const player = aSamplers[midi];
  if (!player || !player.loaded) return false;
  // Tone.Player は volume をデシベルで持つ。velocity をリニア→dB に変換。
  const v = Math.max(0.05, Math.min(1, velocity));
  player.volume.value = Tone.gainToDb(v);
  try {
    player.start(time);
  } catch {
    // 同じプレイヤーを連打した時の "already started" を握りつぶす
    try {
      player.stop(time);
      player.start(time);
    } catch {
      return false;
    }
  }
  return true;
}

function ensureAcousticDrums() {
  if (aKickSub) return;

  // === マスタチェーン ===
  // 生ドラムらしさは「アタックを残しつつ、サスティンを軽く詰めて部屋鳴りで貼る」
  // 1. ナチュラルなグルーコンプ (バス全体をまとめる)
  //    アタック25ms・比率1.6で録音済みのトランジェントを保つ。
  aComp = new Tone.Compressor({
    threshold: -18,
    ratio: 1.6,
    attack: 0.025,
    release: 0.12,
    knee: 8,
  }).connect(getReverbInput("drumAcoustic", "room", 0.06));
  // 録音済みの胴鳴りとアタックを保つ。歪み・高域ブーストを重ねない。
  aEq = new Tone.EQ3({ low: 0, mid: 0, high: -1, lowFrequency: 180, highFrequency: 4500 }).connect(aComp);

  // 残響もミキサーフェーダーの後から送るため、mute/soloが正しく効く。
  aBus = new Tone.Channel({ volume: 5 });
  aBus.connect(aEq);

  // ---- KICK : サブ (低胴・タイト) + ボディ (中胴・スクエア寄り) + ビーター (アタック)
  // 実機キックは「低音の押し込み」と「ビーターのコンッ」の二層構造。
  // 電子ドラム感を抜く鍵: octaves を絞る (シンセベース化を防ぐ) +
  //                      ピッチエンベロープを浅くする (= "ドゥウーン" を避ける) +
  //                      pitchDecay を速く (= ピッチが落ちる瞬間が短い).
  aKickSub = new Tone.MembraneSynth({
    pitchDecay: 0.028,    // 0.05 → 0.028: ピッチが落ちる時間を短くして "ドスッ" に
    octaves: 5,            // 8 → 5: シンセ風スイープ感を抑えて生ドラム寄り
    envelope: { attack: 0.001, decay: 0.4, sustain: 0, release: 0.45 },
    oscillator: { type: "sine" },
    volume: 1,
  }).connect(aBus);
  aKickBody = new Tone.MembraneSynth({
    pitchDecay: 0.02,
    octaves: 3.5,          // 4.5 → 3.5: 胴鳴り中域を太く
    envelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.2 },
    oscillator: { type: "triangle" },
    volume: -6,
  }).connect(aBus);
  // ビーター: 帯域を 1.6kHz に下げてフェルト感 (= 木質のコンッ) を出す
  aKickBeaterHPF = new Tone.Filter({ type: "highpass", frequency: 1600, Q: 0.6 });
  aKickBeater = new Tone.NoiseSynth({
    noise: { type: "pink" },
    envelope: { attack: 0.0005, decay: 0.012, sustain: 0, release: 0.006 },
    volume: -10,
  }).chain(aKickBeaterHPF, aBus);

  // ---- SNARE : 胴の倍音 2 層 + スネアワイヤノイズ (BP) + テイル (HPF)
  // 実機スネアの音は「胴の鳴り (200Hz / 400Hz 付近)」+「スネアワイヤ (3〜6kHz の
  // バンドパスノイズ)」+「上半部のサスティン (HPF ノイズの長め減衰)」が混ざる。
  // 電子ドラム感の原因: BP の Q が高すぎて笛のような共振が出る + 胴鳴りが大きすぎる。
  // 解決: 胴を控えめに、ワイヤを広帯域に、テイルを長めに残す = 自然なスネア。
  aSnareShellHi = new Tone.MembraneSynth({
    pitchDecay: 0.008,
    octaves: 3,
    envelope: { attack: 0.001, decay: 0.13, sustain: 0, release: 0.12 },
    oscillator: { type: "triangle" },
    volume: -10,           // 胴鳴りは抑え目 (= ノイズ主体)
  }).connect(aBus);
  aSnareShellLo = new Tone.MembraneSynth({
    pitchDecay: 0.015,
    octaves: 2.6,
    envelope: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.14 },
    oscillator: { type: "sine" },
    volume: -12,
  }).connect(aBus);
  // スネアワイヤ: BP を 2.2kHz 中心 / Q 0.7 と広めにして「パン」を金属共振でなく
  // ホワイトノイズの帯域として出す (= 自然なスネアの粒感)
  aSnareBP = new Tone.Filter({ type: "bandpass", frequency: 2200, Q: 0.7 });
  aSnareNoise = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.0005, decay: 0.18, sustain: 0, release: 0.16 },
    volume: -2,
  }).chain(aSnareBP, aBus);
  // テイル: HPF を 3.5kHz と少し下げて、「シャラ…」感が長く残るように
  aSnareTailHPF = new Tone.Filter({ type: "highpass", frequency: 3500, Q: 0.4 });
  aSnareTail = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.28 },
    volume: -11,
  }).chain(aSnareTailHPF, aBus);
  // スナップ層: 5kHz BP (Q 高め) を 8ms だけ通す = スネアワイヤが弾ける瞬間の "パッ"
  // これだけで一気に「録音した生スネア」の感じが出る (= MembraneSynth では出せない鋭さ)
  aSnareSnapBP = new Tone.Filter({ type: "bandpass", frequency: 5200, Q: 2.5 });
  aSnareSnap = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.0003, decay: 0.012, sustain: 0, release: 0.006 },
    volume: -4,
  }).chain(aSnareSnapBP, aBus);

  // ---- RIM : 木のリム + 短いクリック
  aRimBP = new Tone.Filter({ type: "bandpass", frequency: 1400, Q: 5 });
  aRimNoise = new Tone.NoiseSynth({
    noise: { type: "pink" },
    envelope: { attack: 0.0005, decay: 0.035, sustain: 0, release: 0.02 },
    volume: -8,
  }).chain(aRimBP, aBus);
  aRimClick = new Tone.MembraneSynth({
    pitchDecay: 0.005,
    octaves: 2,
    envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.04 },
    oscillator: { type: "square" },
    volume: -22,
  }).connect(aBus);

  // ---- HAT CLOSED : 金属層 (MetalSynth) + 広帯域ノイズ層 (生ドラムの "シャッ")
  // MetalSynth 単体だと「ピーンッ」と電子的に響くので、3〜7kHz のバンドパスノイズを
  // 上から重ねて「チッ」「シャッ」のホワイトな粒感を加える。これだけで一気に生っぽくなる。
  aHatHPF = new Tone.Filter({ type: "highpass", frequency: 9000, Q: 0.5 });
  aHatMetal = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 0.05, release: 0.025 },
    harmonicity: 5.1,         // 3.7 → 5.1: より非整数 = 金物っぽい
    modulationIndex: 22,       // 32 → 22: 倍音をやや薄く
    resonance: 8500,           // 7200 → 8500: ピークを上に押し上げて自然な抜け感
    octaves: 1.2,
    volume: -22,               // -16 → -22: 金属層を弱くしてノイズ層が主役
  }).chain(aHatHPF, aBus);
  aHatNoiseBP = new Tone.Filter({ type: "bandpass", frequency: 6500, Q: 0.5 });
  aHatNoise = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.0005, decay: 0.04, sustain: 0, release: 0.02 },
    volume: -8,
  }).chain(aHatNoiseBP, aBus);

  // ---- HAT OPEN : 同じく + 長めシマー (ノイズで支援)
  aHatOpenHPF = new Tone.Filter({ type: "highpass", frequency: 7200, Q: 0.6 });
  aHatOpenMetal = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 0.4, release: 0.25 },
    harmonicity: 4.1,
    modulationIndex: 30,
    resonance: 6800,
    octaves: 1.5,
    volume: -16,
  }).chain(aHatOpenHPF, aBus);
  aHatOpenNoise = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.002, decay: 0.45, sustain: 0, release: 0.25 },
    volume: -22,
  }).chain(aHatOpenHPF, aBus);

  // ---- CRASH : 大きい金物 + 長いノイズシマー (非整数倍音)
  aCrashHPF = new Tone.Filter({ type: "highpass", frequency: 4200, Q: 0.4 });
  aCrashMetal = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 1.8, release: 1.0 },
    harmonicity: 5.3,
    modulationIndex: 50,
    resonance: 5500,
    octaves: 2,
    volume: -14,
  }).chain(aCrashHPF, aBus);
  aCrashNoise = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.001, decay: 1.8, sustain: 0, release: 1.0 },
    volume: -18,
  }).chain(aCrashHPF, aBus);

  // ---- RIDE : ベル中心 + スティック粒 (非整数倍音)
  aRideBell = new Tone.MetalSynth({
    envelope: { attack: 0.001, decay: 0.55, release: 0.4 },
    harmonicity: 3.9,
    modulationIndex: 28,
    resonance: 4800,
    octaves: 1.6,
    volume: -16,
  }).connect(aBus);
  aRideStickBP = new Tone.Filter({ type: "bandpass", frequency: 5800, Q: 1.6 });
  aRideStick = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.12 },
    volume: -18,
  }).chain(aRideStickBP, aBus);

  // ---- TOMS : ロック寄りに octaves/pitchDecay を絞り、アタックを強く
  // 生トムの特徴は「ヘッドの倍音 (sine) + 胴の倍音 (triangle 5度上) + 木質アタック (HPF pink noise)」
  // 単一 MembraneSynth だと "ボーン" としか鳴らないので、pitchDecay を浅くして
  // ピッチが落ちる時間を短くする (= "ドコッ" のドラム感)。
  aTomLo = new Tone.MembraneSynth({
    pitchDecay: 0.025,            // 0.04 → 0.025: ピッチ落ち時間を短く
    octaves: 2.8,                  // 3.5 → 2.8: シンセ風スイープ感を抑制
    envelope: { attack: 0.001, decay: 0.5, sustain: 0, release: 0.45 },
    oscillator: { type: "sine" },
    volume: -3,
  }).connect(aBus);
  aTomMid = new Tone.MembraneSynth({
    pitchDecay: 0.022,
    octaves: 2.6,
    envelope: { attack: 0.001, decay: 0.4, sustain: 0, release: 0.36 },
    oscillator: { type: "sine" },
    volume: -4,
  }).connect(aBus);
  aTomHi = new Tone.MembraneSynth({
    pitchDecay: 0.02,
    octaves: 2.4,
    envelope: { attack: 0.001, decay: 0.3, sustain: 0, release: 0.28 },
    oscillator: { type: "sine" },
    volume: -4,
  }).connect(aBus);

  // ---- CLAP : 生ドラム専用 (大きめ音量で aBus へ)
  aClapBP = new Tone.Filter({ type: "bandpass", frequency: 1700, Q: 1.0 });
  aClapNoise = new Tone.NoiseSynth({
    noise: { type: "white" },
    envelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.12 },
    volume: -2,
  }).chain(aClapBP, aBus);
}

// ---------------------------------------------------------------------------
// Humanization helpers
//
// 実機ドラマーは、同じ拍の同じヒットでも毎回まったく同じ音にはならない:
//   - ベロシティが ±10〜15% 揺らぐ
//   - スティック位置や角度で音色が微妙に変わる (ピッチが ±数十セント揺れる)
//   - タイミングが ±数 ms 前後する (バスドラ / スネアは正確、ハットは揺らぎ大)
// この差が「打ち込み」と「生演奏」の最大の違い。
// ここではトリガー時に決定論的でない (Math.random) 揺らぎを乗せる。
// ---------------------------------------------------------------------------

/** ベロシティを ±range の比率で揺らす。 */
function jitterVel(v: number, range: number): number {
  const j = 1 + (Math.random() * 2 - 1) * range;
  return Math.max(0.05, Math.min(1, v * j));
}

/** ピッチ (周波数) を半音 ±range セントの範囲で揺らす。
 *  Tone の MembraneSynth は note を文字列でも数値でも受けるが、
 *  軽い揺らぎは "ピッチ" ではなく playbackRate 相当で出すと自然。
 *  ここでは MIDI ノートを 0.01 半音単位でずらして対応する。 */
function jitterPitch(noteOrMidi: number, semitones: number): number {
  return noteOrMidi + (Math.random() * 2 - 1) * semitones;
}

/** タイミングを ±ms 揺らす (秒単位に変換)。 */
function jitterTime(t: number, ms: number): number {
  return t + ((Math.random() * 2 - 1) * ms) / 1000;
}

/** MIDI 数値を Tone 用のノート文字列に変換 (sharp 表記)。 */
const PC_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
function midiToNote(midi: number): string {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const octave = Math.floor(Math.round(midi) / 12) - 1;
  return `${PC_NAMES[pc]}${octave}`;
}

/**
 * 生ドラムを 1 発鳴らす。
 * Clap (DRUM_CLAP_MIDI) も生ドラム専用シンセを aBus 上に持つ。
 *
 * velocity がかなり小さい (< 0.35) ヒットは "ゴーストノート" 扱いとし、
 * 倍音 / テイル成分を弱めて柔らかい音色にする (スネアは特に効く)。
 */
export function triggerDrumHitAcoustic(
  midi: number,
  time?: number,
  velocity = 0.85,
) {
  ensureAcousticDrums();
  if (!Number.isFinite(velocity) || velocity <= 0) return;
  const vRaw = Math.min(1, velocity);
  const t0 = time ?? Tone.now();
  // Studio キット (強弱対応) が読み込めていれば、それだけで鳴らす
  if (aStudioMode && triggerStudio(midi, t0, vRaw)) {
    return;
  }
  // サンプル差し替え動作中で、この楽器のサンプルが読み込めていれば
  // サンプルだけ鳴らしてシンセ側はスキップ (= 完全に生ドラムの音)
  if (aSampleMode && triggerSample(midi, jitterTime(t0, 2), jitterVel(vRaw, 0.08))) {
    return;
  }
  // ゴースト判定 (微弱な裏拍ヒット)
  const ghost = vRaw < 0.35;

  switch (midi) {
    case DRUM_CLAP_MIDI: {
      // 3 連打感を出すために少しずらして 2 発、各回タイミング・ベロシティを揺らす
      const v = jitterVel(vRaw, 0.08);
      aClapNoise?.triggerAttackRelease(0.05, jitterTime(t0, 2), v);
      aClapNoise?.triggerAttackRelease(0.14, t0 + 0.014 + (Math.random() * 0.006 - 0.003), v * jitterVel(0.85, 0.1));
      return;
    }
    case DRUM_KICK_MIDI: {
      // キックはタイミング揺らぎ小 (±2ms 程度)、ピッチも狭く
      const t = jitterTime(t0, 2);
      const v = jitterVel(vRaw, 0.06);
      const subPitch = jitterPitch(33, 0.1); // A1 = 33
      const bodyPitch = jitterPitch(36, 0.1); // C2
      aKickSub?.triggerAttackRelease(midiToNote(subPitch), "4n", t, v);
      aKickBody?.triggerAttackRelease(midiToNote(bodyPitch), "8n", t, v * 0.85);
      // 強く叩くほどビーターの "コンッ" が際立つ
      aKickBeater?.triggerAttackRelease(0.022, t, v * (0.55 + vRaw * 0.35));
      return;
    }
    case DRUM_SNARE_MIDI: {
      // スネアはタイミング揺らぎ ±3ms、ベロシティ ±10%
      const t = jitterTime(t0, 3);
      const v = jitterVel(vRaw, 0.1);
      // ゴーストは胴鳴り＋ノイズを大幅に弱め、テイルもほぼ無く
      const shellMul = ghost ? 0.35 : 0.7;
      const noiseMul = ghost ? 0.45 : 1.0;
      const tailMul = ghost ? 0.0 : 0.55;
      const snapMul = ghost ? 0.25 : 1.0;
      aSnareShellHi?.triggerAttackRelease(midiToNote(jitterPitch(52, 0.15)), 0.13, t, v * shellMul);
      aSnareShellLo?.triggerAttackRelease(midiToNote(jitterPitch(45, 0.15)), 0.18, t, v * shellMul * 0.85);
      aSnareNoise?.triggerAttackRelease(0.18 + Math.random() * 0.03, t, v * noiseMul);
      // スナップ層: ヒット瞬間に "パッ" と弾ける成分 (生スネア感の決め手)
      aSnareSnap?.triggerAttackRelease(0.015, t, v * snapMul);
      if (!ghost) {
        aSnareTail?.triggerAttackRelease(0.32 + Math.random() * 0.05, t, v * tailMul);
      }
      return;
    }
    case DRUM_RIM_MIDI: {
      const t = jitterTime(t0, 2);
      const v = jitterVel(vRaw, 0.08);
      aRimNoise?.triggerAttackRelease(0.035, t, v);
      aRimClick?.triggerAttackRelease(midiToNote(jitterPitch(69, 0.2)), 0.04, t, v * 0.7);
      return;
    }
    case DRUM_HIHAT_MIDI: {
      // ハットは生っぽさが特に出る部分: タイミング ±6ms、ベロシティ ±15%、強弱で帯域変化
      const t = jitterTime(t0, 6);
      const v = jitterVel(vRaw, 0.15);
      // 強く叩くほど高域が伸びる (チック→チッ→チャッ)
      const decay = 0.035 + vRaw * 0.05;
      aHatMetal?.triggerAttackRelease("C6", decay, t, v * 0.55);
      // ノイズ層 (主役): 「チッ」のホワイト粒感
      aHatNoise?.triggerAttackRelease(decay * 1.1, t, v * 0.85);
      return;
    }
    case DRUM_HIHAT_OPEN_MIDI: {
      const t = jitterTime(t0, 5);
      const v = jitterVel(vRaw, 0.1);
      aHatOpenMetal?.triggerAttackRelease("C6", 0.35 + Math.random() * 0.08, t, v * 0.7);
      aHatOpenNoise?.triggerAttackRelease(0.4 + Math.random() * 0.08, t, v * 0.6);
      return;
    }
    case DRUM_CRASH_MIDI: {
      const t = jitterTime(t0, 4);
      const v = jitterVel(vRaw, 0.07);
      aCrashMetal?.triggerAttackRelease("C5", 1.6 + Math.random() * 0.2, t, v * 0.8);
      aCrashNoise?.triggerAttackRelease(1.6 + Math.random() * 0.2, t, v * 0.6);
      return;
    }
    case DRUM_RIDE_MIDI: {
      const t = jitterTime(t0, 4);
      const v = jitterVel(vRaw, 0.1);
      aRideBell?.triggerAttackRelease("C5", 0.45 + Math.random() * 0.1, t, v * 0.55);
      aRideStick?.triggerAttackRelease(0.14, t, v * 0.7);
      return;
    }
    case DRUM_TOM_LO_MIDI: {
      const t = jitterTime(t0, 3);
      const v = jitterVel(vRaw, 0.08);
      aTomLo?.triggerAttackRelease(midiToNote(jitterPitch(41, 0.2)), "4n", t, v);
      return;
    }
    case DRUM_TOM_MID_MIDI: {
      const t = jitterTime(t0, 3);
      const v = jitterVel(vRaw, 0.08);
      aTomMid?.triggerAttackRelease(midiToNote(jitterPitch(45, 0.2)), "4n", t, v);
      return;
    }
    case DRUM_TOM_HI_MIDI: {
      const t = jitterTime(t0, 3);
      const v = jitterVel(vRaw, 0.08);
      aTomHi?.triggerAttackRelease(midiToNote(jitterPitch(50, 0.2)), "8n", t, v);
      return;
    }
    default:
      return;
  }
}
