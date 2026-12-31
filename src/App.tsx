import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SoundEngine } from './audio/SoundEngine';
import {
  FireworksCanvas,
  type FireworksCanvasHandle,
} from './components/FireworksCanvas';
import type { GraphicsSettings } from './types/fireworks';

const DEFAULT_GRAPHICS: GraphicsSettings = {
  theme: 'harbor',
  bloomIntensity: 0.72,
  autoCamera: false,
  showStars: true,
};

const NOOP_STATS = () => {};

export function App() {
  const sound = useMemo(() => new SoundEngine(), []);
  const canvasRef = useRef<FireworksCanvasHandle | null>(null);
  const youtubePlayerRef = useRef<HTMLIFrameElement | null>(null);
  const startedRef = useRef(false);
  const [youtubeReady, setYoutubeReady] = useState(false);

  const requestYoutubePlayback = useCallback(() => {
    youtubePlayerRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
      'https://www.youtube.com'
    );
  }, []);

  useEffect(() => {
    return () => {
      sound.dispose();
    };
  }, [sound]);

  const handleStart = useCallback(async () => {
    if (startedRef.current) return;
    startedRef.current = true;

    sound.setMuted(false);
    sound.setSfxVolume(0.85);
    sound.setMusicEnabled(false);
    await sound.resume();

    window.setTimeout(() => {
      canvasRef.current?.triggerGrandSalvo();
    }, 150);
    window.setTimeout(() => {
      canvasRef.current?.triggerNewYearTextShow();
    }, 2400);
  }, [sound]);

  return (
    <main style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <FireworksCanvas
        ref={canvasRef}
        sound={sound}
        showMode="auto"
        selectedType="random"
        graphics={DEFAULT_GRAPHICS}
        onStats={NOOP_STATS}
        onCanvasInteract={() => {
          if (!startedRef.current) {
            void handleStart();
          } else {
            void sound.resume();
          }
        }}
      />
      <iframe
        ref={youtubePlayerRef}
        title="Nụ cười xuân — YouTube"
        src={`https://www.youtube.com/embed/77UJb2ydiyA?controls=1&enablejsapi=1&playsinline=1&origin=${encodeURIComponent(window.location.origin)}`}
        allow="autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        onLoad={() => setYoutubeReady(true)}
        style={{
          position: 'fixed',
          right: '16px',
          bottom: '16px',
          zIndex: 5,
          width: 'min(320px, calc(100vw - 32px))',
          aspectRatio: '16 / 9',
          border: '1px solid rgba(255, 255, 255, 0.3)',
          borderRadius: '12px',
          boxShadow: '0 8px 28px rgba(0, 0, 0, 0.5)',
        }}
      />
      <button
        type="button"
        onClick={requestYoutubePlayback}
        disabled={!youtubeReady}
        style={{
          position: 'fixed',
          left: '16px',
          bottom: '16px',
          zIndex: 6,
          border: '1px solid rgba(255, 255, 255, 0.36)',
          borderRadius: '999px',
          padding: '10px 16px',
          background: 'rgba(10, 15, 34, 0.88)',
          color: '#fff',
          font: '500 14px var(--font-sans)',
          cursor: youtubeReady ? 'pointer' : 'wait',
          opacity: youtubeReady ? 1 : 0.65,
        }}
      >
        {youtubeReady ? 'Phát nhạc xuân' : 'Đang tải trình phát...'}
      </button>
    </main>
  );
}

export default App;
