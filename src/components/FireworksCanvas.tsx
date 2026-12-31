import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { FireworkEngine } from '../graphics/FireworkEngine';
import type { SoundEngine } from '../audio/SoundEngine';
import type {
  FireworkSelection,
  GraphicsSettings,
  ShowMode,
  ShowStats,
} from '../types/fireworks';

export interface FireworksCanvasHandle {
  triggerGrandSalvo: () => void;
  triggerNewYearTextShow: () => void;
  launchManualType: (selection: FireworkSelection) => void;
  resetCamera: () => void;
  captureScreenshot: () => string | null;
}

interface FireworksCanvasProps {
  sound: SoundEngine;
  showMode: ShowMode;
  selectedType: FireworkSelection;
  graphics: GraphicsSettings;
  onStats: (stats: ShowStats) => void;
  onCanvasInteract?: () => void;
}

export const FireworksCanvas = forwardRef<FireworksCanvasHandle, FireworksCanvasProps>(
  ({ sound, showMode, selectedType, graphics, onStats, onCanvasInteract }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const engineRef = useRef<FireworkEngine | null>(null);
    const onStatsRef = useRef(onStats);
    onStatsRef.current = onStats;

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const engine = new FireworkEngine(container, sound, graphics, (stats) => {
        onStatsRef.current(stats);
      });
      engine.setShowMode(showMode);
      engine.setSelectedType(selectedType);
      engineRef.current = engine;

      return () => {
        engine.dispose();
        engineRef.current = null;
      };
      // Chỉ khởi tạo WebGL engine một lần khi mount
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sound]);

    useEffect(() => {
      engineRef.current?.setShowMode(showMode);
    }, [showMode]);

    useEffect(() => {
      engineRef.current?.setSelectedType(selectedType);
    }, [selectedType]);

    useEffect(() => {
      engineRef.current?.updateGraphics(graphics);
    }, [graphics]);

    useImperativeHandle(ref, () => ({
      triggerGrandSalvo: () => {
        engineRef.current?.triggerGrandSalvo();
      },
      triggerNewYearTextShow: () => {
        engineRef.current?.triggerNewYearTextShow();
      },
      launchManualType: (sel: FireworkSelection) => {
        engineRef.current?.launchManualType(sel);
      },
      resetCamera: () => {
        engineRef.current?.resetCamera();
      },
      captureScreenshot: () => {
        return engineRef.current?.captureScreenshot() ?? null;
      },
    }));

    return (
      <div
        ref={containerRef}
        onPointerDown={() => onCanvasInteract?.()}
        style={{
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100%',
          cursor: 'crosshair',
        }}
      />
    );
  }
);

FireworksCanvas.displayName = 'FireworksCanvas';
