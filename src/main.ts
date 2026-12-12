import './styles/main.css';
import { GameEngine } from './game/GameEngine';
import { UIManager } from './ui/UIManager';

function bootstrap(): void {
  const appEl = document.getElementById('app') ?? document.body;
  let stageFrame = document.getElementById('stage-frame');
  if (!stageFrame) {
    stageFrame = document.createElement('div');
    stageFrame.id = 'stage-frame';
    stageFrame.className = 'stage-frame';
    appEl.appendChild(stageFrame);
  }

  let canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'game-canvas';
    canvas.className = 'game-canvas';
    stageFrame.appendChild(canvas);
  }

  let uiRoot = document.getElementById('ui-root');
  if (!uiRoot) {
    uiRoot = document.createElement('div');
    uiRoot.id = 'ui-root';
    uiRoot.className = 'ui-root';
    stageFrame.appendChild(uiRoot);
  }

  const engine = new GameEngine();
  engine.attachCanvas(canvas);

  const handleResize = () => {
    const rect = stageFrame!.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      engine.resize(rect.width, rect.height);
    }
  };
  handleResize();

  window.addEventListener('resize', handleResize);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => handleResize());
    ro.observe(stageFrame);
  }

  // Auto-pause active run when switching mobile tabs/apps
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && engine.getState() === 'playing') {
      engine.pause();
    }
  });

  // Prevent iOS Safari pinch/double-tap zoom on the canvas
  canvas.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
    },
    { passive: false },
  );

  new UIManager(uiRoot, engine, canvas);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
