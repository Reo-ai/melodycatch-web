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
