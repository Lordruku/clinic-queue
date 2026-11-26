// Антисон и полноэкранный режим для табло на Android TV / Smart TV:
// 1) Screen Wake Lock API (HTTPS / localhost / совместимые браузеры),
// 2) Полноразмерный прозрачный зацикленный <video> (/keepawake.mp4, H.264 + тихий AAC) —
//    удерживает системный VideoWakeLock (FLAG_KEEP_SCREEN_ON) даже по HTTP в локальной сети,
// 3) Watchdog и автоматический перезапуск при visibilitychange / fullscreenchange / паузе / зависании.
import type { RefObject } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

type WakeLockSentinelLike = {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
};

type NavigatorWithWakeLock = Navigator & {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
};

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  mozFullScreenEnabled?: boolean;
  msFullscreenEnabled?: boolean;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
};

export function isFullscreenActive(): boolean {
  const doc = document as FullscreenDocument;
  return Boolean(
    doc.fullscreenElement ??
      doc.webkitFullscreenElement ??
      doc.mozFullScreenElement ??
      doc.msFullscreenElement,
  );
}

export function isFullscreenSupported(): boolean {
  const doc = document as FullscreenDocument;
  const el = document.documentElement as FullscreenElement;
  if (typeof el.requestFullscreen === 'function') {
    return doc.fullscreenEnabled !== false;
  }
  if (typeof el.webkitRequestFullscreen === 'function') {
    return doc.webkitFullscreenEnabled !== false;
  }
  if (typeof el.mozRequestFullScreen === 'function') {
    return doc.mozFullScreenEnabled !== false;
  }
  if (typeof el.msRequestFullscreen === 'function') {
    return doc.msFullscreenEnabled !== false;
  }
  return false;
}

export async function requestDisplayFullscreen(): Promise<boolean> {
  const el = document.documentElement as FullscreenElement;
  try {
    if (typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen({ navigationUI: 'hide' });
      } catch {
        await el.requestFullscreen();
      }
      return true;
    }
    if (typeof el.webkitRequestFullscreen === 'function') {
      await el.webkitRequestFullscreen();
      return true;
    }
    if (typeof el.mozRequestFullScreen === 'function') {
      await el.mozRequestFullScreen();
      return true;
    }
    if (typeof el.msRequestFullscreen === 'function') {
      await el.msRequestFullscreen();
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export interface KeepAwakeState {
  videoRef: RefObject<HTMLVideoElement | null>;
  active: boolean;
  wakeLockActive: boolean;
  videoActive: boolean;
  activate: (fromUserGesture?: boolean) => Promise<boolean>;
}

export function useKeepAwake(): KeepAwakeState {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const acquiringLockRef = useRef(false);
  const playingVideoRef = useRef(false);
  const unmountedRef = useRef(false);
  const lastTimeRef = useRef(-1);
  const stalledTicksRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);

  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [videoActive, setVideoActive] = useState(false);

  const acquireWakeLock = useCallback(async (): Promise<boolean> => {
    if (unmountedRef.current || document.visibilityState !== 'visible') return false;
    if (sentinelRef.current && !sentinelRef.current.released) return true;
    if (acquiringLockRef.current) return false;

    const nav = navigator as NavigatorWithWakeLock;
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') return false;

    acquiringLockRef.current = true;
    try {
      const sentinel = await nav.wakeLock.request('screen');
      if (unmountedRef.current) {
        void sentinel.release().catch(() => undefined);
        return false;
      }
      sentinelRef.current = sentinel;
      setWakeLockActive(true);
      const onRelease = () => {
        if (sentinelRef.current === sentinel) {
          sentinelRef.current = null;
        }
        if (!unmountedRef.current) {
          setWakeLockActive(false);
          if (document.visibilityState === 'visible') {
            window.setTimeout(() => {
              if (!unmountedRef.current && document.visibilityState === 'visible') {
                void acquireWakeLock();
              }
            }, 1000);
          }
        }
      };
      sentinel.addEventListener?.('release', onRelease);
      return true;
    } catch {
      // На обычном http:// (LAN IP) Screen Wake Lock API недоступен — сработает видео-антисон.
      return false;
    } finally {
      acquiringLockRef.current = false;
    }
  }, []);

  const ensureVideoPlaying = useCallback(async (fromUserGesture: boolean): Promise<boolean> => {
    const video = videoRef.current;
    if (!video || unmountedRef.current || document.visibilityState !== 'visible') return false;

    video.loop = true;
    video.playsInline = true;

    const alreadyPlaying = !video.paused && !video.ended && video.readyState >= 2;
    if (alreadyPlaying && (!fromUserGesture || !video.muted)) {
      setVideoActive(true);
      return true;
    }
    if (playingVideoRef.current && !fromUserGesture) {
      return !video.paused;
    }

    playingVideoRef.current = true;
    try {
      if (alreadyPlaying) {
        // После клика переводим тихий AAC-поток в unmuted: Chromium гарантированно держит VideoWakeLock.
        video.muted = false;
        video.volume = 0.01;
        try {
          await video.play();
          setVideoActive(true);
          return true;
        } catch {
          video.muted = true;
          try {
            await video.play();
            setVideoActive(true);
            return true;
          } catch {
            setVideoActive(false);
            return false;
          }
        }
      }

      if (video.error) {
        video.load();
      }

      if (fromUserGesture) {
        video.muted = false;
        video.volume = 0.01;
        try {
          await video.play();
          setVideoActive(true);
          return true;
        } catch {
          // Если браузер запретил unmuted — сразу откатываемся на muted.
        }
      }

      video.muted = true;
      try {
        await video.play();
        setVideoActive(true);
        return true;
      } catch {
        setVideoActive(false);
        return false;
      }
    } finally {
      playingVideoRef.current = false;
    }
  }, []);

  const activate = useCallback(
    async (fromUserGesture = false): Promise<boolean> => {
      // Запускаем оба слоя параллельно, чтобы оба получили текущий контекст жеста.
      const [wl, vid] = await Promise.all([
        acquireWakeLock(),
        ensureVideoPlaying(fromUserGesture),
      ]);
      return wl || vid;
    },
    [acquireWakeLock, ensureVideoPlaying],
  );

  useEffect(() => {
    unmountedRef.current = false;

    const video = videoRef.current;
    const scheduleRetry = () => {
      if (unmountedRef.current || document.visibilityState !== 'visible') return;
      if (retryTimerRef.current !== null) return;
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        void ensureVideoPlaying(false);
      }, 1500);
    };

    const onPlaying = () => {
      stalledTicksRef.current = 0;
      setVideoActive(true);
    };
    const onPause = () => {
      setVideoActive(false);
      scheduleRetry();
    };
    const onEnded = () => {
      if (video) {
        video.currentTime = 0;
        void video.play().catch(() => {
          setVideoActive(false);
          scheduleRetry();
        });
      }
    };
    const onError = () => {
      setVideoActive(false);
    };

    if (video) {
      video.addEventListener('playing', onPlaying);
      video.addEventListener('pause', onPause);
      video.addEventListener('ended', onEnded);
      video.addEventListener('error', onError);
    }

    // Пробуем сразу на загрузке страницы (Wake Lock + muted autoplay видео).
    void activate(false);

    // Сторож каждые 15 секунд: восстанавливает Wake Lock и видео после многочасовой работы.
    const watchdog = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void acquireWakeLock();
      const v = videoRef.current;
      if (!v) return;
      if (v.error) {
        v.load();
        void ensureVideoPlaying(false);
        return;
      }
      if (v.paused || v.ended) {
        void ensureVideoPlaying(false);
        return;
      }
      const nowTime = v.currentTime;
      if (nowTime === lastTimeRef.current) {
        stalledTicksRef.current += 1;
        if (stalledTicksRef.current >= 2) {
          stalledTicksRef.current = 0;
          try {
            v.currentTime = 0;
          } catch {
            /* noop */
          }
          void ensureVideoPlaying(false);
        }
      } else {
        stalledTicksRef.current = 0;
        lastTimeRef.current = nowTime;
      }
    }, 15_000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void activate(false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);

    return () => {
      unmountedRef.current = true;
      window.clearInterval(watchdog);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      if (video) {
        video.removeEventListener('playing', onPlaying);
        video.removeEventListener('pause', onPause);
        video.removeEventListener('ended', onEnded);
        video.removeEventListener('error', onError);
        try {
          video.pause();
        } catch {
          /* noop */
        }
      }
      const s = sentinelRef.current;
      sentinelRef.current = null;
      if (s && !s.released) {
        void s.release().catch(() => undefined);
      }
    };
  }, [acquireWakeLock, activate, ensureVideoPlaying]);

  return {
    videoRef,
    active: wakeLockActive || videoActive,
    wakeLockActive,
    videoActive,
    activate,
  };
}
