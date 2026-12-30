/**
 * 播放时钟（时间轴时间 = 视频时间）。加载了参考视频且时间落在视频范围内时以视频为准
 * （声音不会被反复拉扯），否则用 performance.now()。
 */
import { getState, setState, useStudio } from './store';

let video: HTMLVideoElement | null = null;
let raf = 0;
let base = 0; // 起播时的合成时间
let t0 = 0; // 起播时的 performance.now()
let usingVideo = false;

export function registerVideo(el: HTMLVideoElement | null) {
  video = el;
}

// 项目切换和撤销也可能停止播放。
useStudio.subscribe((s, prev) => {
  if (prev.playing && !s.playing) {
    cancelAnimationFrame(raf);
    video?.pause();
  }
});

function videoUsable(t: number) {
  const s = getState();
  if (!video || !s.video.url || !Number.isFinite(video.duration)) return false;
  const vt = t / 1000;
  return vt >= 0 && vt < video.duration - 0.05;
}

export function syncVideoTo(t: number) {
  const s = getState();
  if (!video || !s.video.url) return;
  const vt = t / 1000;
  if (vt >= 0 && Number.isFinite(video.duration) && vt <= video.duration) {
    if (Math.abs(video.currentTime - vt) > 0.02) video.currentTime = vt;
  }
}

function startClock(t: number) {
  base = t;
  t0 = performance.now();
  usingVideo = videoUsable(t);
  if (video && getState().video.url) {
    syncVideoTo(t);
    if (usingVideo) video.play().catch(() => (usingVideo = false));
    else video.pause();
  }
}

function frame() {
  const s = getState();
  if (!s.playing) return;
  const dur = s.range?.end ?? s.project.comp.duration;
  const start = s.range?.start ?? 0;
  let t: number;
  if (usingVideo && video && !video.paused && !video.ended && !video.seeking) {
    t = video.currentTime * 1000;
    // 记住最近一次由视频得到的时间：视频卡住/播完时备用时钟从这里接着走，不会跳
    base = t;
    t0 = performance.now();
  } else {
    t = base + (performance.now() - t0);
    if (usingVideo && video && (video.ended || !videoUsable(t))) {
      // 视频播完了，接着用系统时钟
      usingVideo = false;
      base = t;
      t0 = performance.now();
    }
  }
  if (t < start || t >= dur) {
    if (s.loop) {
      setState({ time: start });
      startClock(start);
      raf = requestAnimationFrame(frame);
      return;
    }
    setState({ time: dur, playing: false });
    video?.pause();
    return;
  }
  setState({ time: Math.max(0, Math.round(t)) });
  raf = requestAnimationFrame(frame);
}

export function play() {
  const s = getState();
  if (s.playing) return;
  let t = s.time;
  const start = s.range?.start ?? 0;
  if (t < start || t >= (s.range?.end ?? s.project.comp.duration) - 1) t = start;
  setState({ playing: true, time: t });
  startClock(t);
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
}

export function pause() {
  if (!getState().playing) return;
  cancelAnimationFrame(raf);
  setState({ playing: false });
  video?.pause();
}

export function togglePlay() {
  if (getState().playing) pause();
  else play();
}

/** 播放中跳转时间（例如拖动时间指针） */
export function seekWhilePlaying(t: number) {
  const range = getState().range;
  if (range && (t < range.start || t >= range.end)) pause();
  setState({ time: t });
  if (getState().playing) startClock(t);
}
