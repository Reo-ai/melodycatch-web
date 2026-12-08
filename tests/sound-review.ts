// FX (前の合成 / 新しい本物の録音) と、生ドラムのキットを聞き比べるページ
import * as Tone from 'tone';
import { triggerFx, setFxLegacy, preloadFx, FX_LABEL_JA, FX_MIDI_LIST } from '../src/audio/fxEngine';
import { setAcousticDrumKit, triggerDrumHitAcoustic, ACOUSTIC_DRUM_KIT_LABEL_JA, type AcousticDrumKitId } from '../src/audio/drumsAcoustic';

const meter = new Tone.Meter({ normalRange: true, smoothing: 0 });
Tone.getDestination().connect(meter);
// 確認用: 鳴らした音の一番大きい所を window.__peak に残す (0 に戻せば測り直せる)
const w = window as unknown as { __peak: number };
w.__peak = 0;
setInterval(() => {
  const v = meter.getValue() as number;
  if (v > w.__peak) w.__peak = v;
}, 20);

const DUR: Record<number, number> = { 0: 0.4, 1: 1.5, 2: 1.5, 3: 4, 4: 1.6, 5: 1.1, 6: 2.1, 7: 2.5 };
const fx = document.querySelector('#fx')!;
for (const m of FX_MIDI_LIST) {
  const row = document.createElement('div'); row.className = 'row';
  row.innerHTML = `<div class="t">${FX_LABEL_JA[m]}</div><button>前</button><button class="new">新しい</button>`;
  const [a, b] = row.querySelectorAll('button');
  const play = async (legacy: boolean) => { await Tone.start(); preloadFx(); await Tone.loaded(); setFxLegacy(legacy); triggerFx(m, DUR[m], 0.85); };
  a.onclick = () => play(true); b.onclick = () => play(false);
  (b as HTMLButtonElement).dataset.fx = String(m);
  fx.appendChild(row);
}
const kits = document.querySelector('#kits')!;
for (const id of ['studio', 'studioV2', 'kit1', 'kit2'] as AcousticDrumKitId[]) {
  const row = document.createElement('div'); row.className = 'row';
  row.innerHTML = `<div class="t">${ACOUSTIC_DRUM_KIT_LABEL_JA[id]}</div><button class="new">▶</button>`;
  row.querySelector('button')!.onclick = async () => {
    await Tone.start(); setAcousticDrumKit(id); await Tone.loaded();
    const t0 = Tone.now() + 0.15; const s = 60 / 112 / 2;
    for (let i = 0; i < 32; i++) {
      const t = t0 + i * s;
      triggerDrumHitAcoustic(42, t, i % 2 ? 0.5 : 0.72);
      if (i % 8 === 0 || i % 8 === 5) triggerDrumHitAcoustic(36, t, 0.9);
      if (i % 8 === 2 || i % 8 === 6) triggerDrumHitAcoustic(38, t, 0.85);
      if (i === 0 || i === 16) triggerDrumHitAcoustic(49, t, 0.8);
      if (i === 29) triggerDrumHitAcoustic(50, t, 0.8);
      if (i === 30) triggerDrumHitAcoustic(47, t, 0.8);
      if (i === 31) triggerDrumHitAcoustic(45, t, 0.85);
    }
  };
  kits.appendChild(row);
}

// Studio V2 のスネア: 候補を同じ叩き方で聞き比べる (タムは案に決定済み)
const partBuffers = new Map<string, Tone.ToneAudioBuffer>();
async function partBuffer(url: string): Promise<Tone.ToneAudioBuffer> {
  if (!partBuffers.has(url)) partBuffers.set(url, await Tone.ToneAudioBuffer.fromUrl(url));
  return partBuffers.get(url)!;
}
// 弱・中・強・強2 の4つの録音 (1つしか無いキットは同じ音を音量だけ変える)
const SNARES: { id: string; label: string; files: string[]; gains?: number[] }[] = [
  { id: 'now', label: '今', files: [5, 10, 14, 15].map((n) => `/drums/studio-v2/snare/${n}.mp3`) },
  { id: 'mix', label: 'マイクを混ぜる', files: [5, 10, 14, 15].map((n) => `./cand/snare/${n}.mp3`) },
  { id: 'fat', label: '太く低く', files: [0, 1, 2, 3].map((n) => `./cand/snare_fat/${n}.mp3`) },
  { id: 'rimshot', label: 'リムショット', files: [0, 1, 2, 3].map((n) => `./cand/snare_rimshot/${n}.mp3`) },
  { id: 'muted', label: 'ミュート', files: [0, 1, 2, 3].map((n) => `./cand/snare_muted/${n}.mp3`) },
  { id: 'orig', label: '元の生ドラム', files: [2, 4, 6, 7].map((n) => `/drums/studio/snare/${n}.mp3`), gains: [0.5, 0.7, 0.6, 0.6] },
  { id: 'kit1', label: 'Kit1', files: Array(4).fill('/drums/kit1/snare.wav'), gains: [0.12, 0.3, 0.6, 0.6] },
  { id: 'kit3', label: 'Kit3', files: Array(4).fill('/drums/kit3/snare.wav'), gains: [0.12, 0.3, 0.55, 0.55] },
];
// [拍の位置 (16分), 録音 (0=弱 1=中 2=強 3=強2)]。キックとハイハットも一緒に鳴らして、曲の中での聞こえ方にする
const SNARE_HITS: [number, number][] = [[4, 2], [7, 0], [12, 3], [20, 2], [23, 0], [26, 1], [28, 3], [30, 1], [31, 1]];
const parts = document.querySelector('#parts')!;
for (const sn of SNARES) {
  const row = document.createElement('div'); row.className = 'row';
  row.innerHTML = `<div class="t">${sn.label}</div><button class="new">▶</button>`;
  const btn = row.querySelector('button')!;
  btn.dataset.snare = sn.id;
  btn.onclick = async () => {
    await Tone.start(); setAcousticDrumKit('studioV2'); await Tone.loaded();
    const bufs = await Promise.all(sn.files.map(partBuffer));
    const t0 = Tone.now() + 0.15; const s = 60 / 104 / 4;
    for (let i = 0; i < 32; i += 2) triggerDrumHitAcoustic(42, t0 + i * s, i % 4 ? 0.5 : 0.7);
    for (const i of [0, 10, 16, 18, 26]) triggerDrumHitAcoustic(36, t0 + i * s, 0.9);
    for (const [pos, k] of SNARE_HITS) {
      const src = new Tone.ToneBufferSource({ url: bufs[k] }).toDestination();
      src.start(t0 + pos * s, 0, undefined, (sn.gains?.[k] ?? 1) * 0.55);
    }
  };
  parts.appendChild(row);
}
