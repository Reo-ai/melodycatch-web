/**
 * Web MIDI 入力フック。
 *
 * - `navigator.requestMIDIAccess()` で全 MIDI 入力デバイスを購読する。
 * - Note On (status 0x90, velocity > 0) → onNoteOn
 * - Note Off (status 0x80, または Note On velocity 0) → onNoteOff
 */

import { useEffect, useRef, useState } from "react";

export interface MIDIStatus {
  supported: boolean;
  enabled: boolean;
  devices: string[];
  error: string | null;
}

interface Options {
  onNoteOn: (midi: number, velocity: number) => void;
  onNoteOff: (midi: number) => void;
}

// 環境によっては Web MIDI 型が無いので最小限を独自宣言してアクセスする。
interface MIDIMessageLike {
  data: Uint8Array;
}
interface MIDIInputLike {
  name?: string | null;
  onmidimessage: ((e: MIDIMessageLike) => void) | null;
}
interface MIDIInputMapLike {
  values(): IterableIterator<MIDIInputLike>;
}
interface MIDIAccessLike {
  inputs: MIDIInputMapLike;
  onstatechange: (() => void) | null;
}
interface NavigatorWithMIDI {
  requestMIDIAccess?: () => Promise<unknown>;
}

export function useWebMIDI({ onNoteOn, onNoteOff }: Options): MIDIStatus {
  const [status, setStatus] = useState<MIDIStatus>({
    supported:
      typeof navigator !== "undefined" &&
      typeof (navigator as unknown as NavigatorWithMIDI).requestMIDIAccess ===
        "function",
    enabled: false,
    devices: [],
    error: null,
  });

  // 呼び出し側は描き直すたびに新しい関数を渡してくる（インラインの矢印関数）。
  // それを effect の依存に入れると、描き直すたびに requestMIDIAccess をやり直し →
  // setStatus で新しいオブジェクト → また描き直し、の無限ループになる（2026-12-07 発見。
  // 何もしていない間も1秒に数百回 Studio 全体を描き直していた）。
  // 最新の関数は ref に入れて読み、MIDI の接続は最初の1回だけにする。
  const onNoteOnRef = useRef(onNoteOn);
  const onNoteOffRef = useRef(onNoteOff);
  useEffect(() => {
    onNoteOnRef.current = onNoteOn;
    onNoteOffRef.current = onNoteOff;
  }, [onNoteOn, onNoteOff]);

  useEffect(() => {
    const nav = navigator as unknown as NavigatorWithMIDI;
    if (typeof nav.requestMIDIAccess !== "function") return;

    let access: MIDIAccessLike | null = null;
    let cancelled = false;

    function handle(e: MIDIMessageLike) {
      const [status, data1, data2] = e.data;
      const cmd = status & 0xf0;
      if (cmd === 0x90 && data2 > 0) {
        onNoteOnRef.current(data1, data2 / 127);
      } else if (cmd === 0x80 || (cmd === 0x90 && data2 === 0)) {
        onNoteOffRef.current(data1);
      }
    }

    function bind(a: MIDIAccessLike) {
      const names: string[] = [];
      for (const input of a.inputs.values()) {
        input.onmidimessage = handle;
        if (input.name) names.push(input.name);
      }
      // 中身が同じなら、前の状態をそのまま返す（描き直しを起こさない）
      setStatus((s) =>
        s.enabled && s.error === null && s.devices.length === names.length && s.devices.every((d, i) => d === names[i])
          ? s
          : { ...s, enabled: true, devices: names, error: null },
      );
    }

    nav
      .requestMIDIAccess()
      .then((raw) => {
        if (cancelled) return;
        access = raw as MIDIAccessLike;
        bind(access);
        access.onstatechange = () => {
          if (access) bind(access);
        };
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (cancelled) return;
        setStatus((s) => (s.error === msg ? s : { ...s, error: msg }));
      });

    return () => {
      cancelled = true;
      if (access) {
        for (const input of access.inputs.values()) {
          input.onmidimessage = null;
        }
        access.onstatechange = null;
      }
    };
  }, []);

  return status;
}
