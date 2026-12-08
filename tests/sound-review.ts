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

// Studio V2 のスネアとタム: 今 (近くのマイク1本) と 案 (近く＋頭上＋少し部屋) を、同じ叩き方で聞き比べる
const partBuffers = new Map<string, Tone.ToneAudioBuffer>();
async function partBuffer(url: string): Promise<Tone.ToneAudioBuffer> {
  if (!partBuffers.has(url)) partBuffers.set(url, await Tone.ToneAudioBuffer.fromUrl(url));
  return partBuffers.get(url)!;
}
// [拍の位置 (16分), フォルダ, 録音の番号, 音量, 速さ]
const PART_PATTERNS: Record<string, { label: string; hits: [number, string, number, number, number?][] }> = {
  snare: { label: 'スネア', hits: [[0, 'snare', 13, 1], [3, 'snare', 5, 0.5], [4, 'snare', 14, 1], [7, 'snare', 6, 0.5], [8, 'snare', 13, 1], [10, 'snare', 9, 0.7], [12, 'snare', 15, 1], [14, 'snare', 10, 0.8], [15, 'snare', 12, 0.9], [16, 'snare', 15, 1]] },
  tom: { label: 'タム', hits: [[0, 'tom_hi', 6, 1], [1, 'tom_hi', 5, 0.8], [2, 'tom_hi', 7, 1], [4, 'tom_lo', 6, 1, 1.19], [5, 'tom_lo', 5, 0.8, 1.19], [6, 'tom_lo', 7, 1, 1.19], [8, 'tom_lo', 6, 1], [9, 'tom_lo', 5, 0.8], [10, 'tom_lo', 7, 1], [12, 'tom_hi', 7, 1], [13, 'tom_lo', 6, 1, 1.19], [14, 'tom_lo', 7, 1]] },
};
const parts = document.querySelector('#parts')!;
for (const [id, pat] of Object.entries(PART_PATTERNS)) {
  const row = document.createElement('div'); row.className = 'row';
  row.innerHTML = `<div class="t">${pat.label}</div><button>今</button><button class="new">案</button>`;
  const [a, b] = row.querySelectorAll('button');
  const play = async (cand: boolean) => {
    await Tone.start();
    const base = cand ? './cand/' : '/drums/studio-v2/';
    const bufs = await Promise.all(pat.hits.map((h) => partBuffer(`${base}${h[1]}/${h[2]}.mp3`)));
    const t0 = Tone.now() + 0.1; const s = 60 / 100 / 4;
    pat.hits.forEach((h, i) => {
      const src = new Tone.ToneBufferSource({ url: bufs[i], playbackRate: h[4] ?? 1 }).toDestination();
      src.start(t0 + h[0] * s * (id === 'tom' ? 2 : 2), 0, undefined, h[3] * 1.6);
    });
  };
  a.onclick = () => play(false); b.onclick = () => play(true);
  (b as HTMLButtonElement).dataset.part = id;
  parts.appendChild(row);
}
