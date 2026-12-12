/**
 * Unified mobile + desktop input controller for NEON REAPER.
 * - Full-screen floating virtual joystick on touch/pointer drag
 * - WASD + Arrow keys movement
 * - Spacebar / E overdrive trigger & Escape / P pause trigger
 * - Programmatic override hooks for headless testing & AI soak tests
 */

export interface VirtualJoystickState {
  active: boolean;
  originX: number;
  originY: number;
  currentX: number;
  currentY: number;
  maxRadius: number;
  vx: number;
  vy: number;
}

export interface InputCallbacks {
  onOverdrive?: () => void;
  onPauseToggle?: () => void;
  onAnyInteraction?: () => void;
}

export class InputController {
  private element: HTMLElement | null = null;
  private callbacks: InputCallbacks = {};
  private keys = new Set<string>();

  private pointerId: number | null = null;
  private originX = 0;
  private originY = 0;
  private currentX = 0;
  private currentY = 0;
  private readonly maxRadius = 58;
  private readonly deadzone = 6;
  private joyVx = 0;
  private joyVy = 0;

  private overrideVector: { x: number; y: number } | null = null;
  private overdriveQueued = false;

  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onVisibilityChangeBound: () => void;

  constructor(callbacks: InputCallbacks = {}) {
    this.callbacks = callbacks;
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onBlurBound = this.resetInputs.bind(this);
    this.onVisibilityChangeBound = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.resetInputs();
      }
    };
  }

  public setCallbacks(callbacks: InputCallbacks): void {
    this.callbacks = callbacks;
  }

  public attach(element: HTMLElement): void {
    this.detach();
    this.element = element;
    element.style.touchAction = 'none';
    element.addEventListener('pointerdown', this.onPointerDownBound);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.onPointerMoveBound, { passive: true });
      window.addEventListener('pointerup', this.onPointerUpBound, { passive: true });
      window.addEventListener('pointercancel', this.onPointerUpBound, { passive: true });
      window.addEventListener('keydown', this.onKeyDownBound);
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('blur', this.onBlurBound);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    }
  }

  public detach(): void {
    if (this.element) {
      this.element.removeEventListener('pointerdown', this.onPointerDownBound);
      this.element = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.onPointerMoveBound);
      window.removeEventListener('pointerup', this.onPointerUpBound);
      window.removeEventListener('pointercancel', this.onPointerUpBound);
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('blur', this.onBlurBound);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    }
    this.resetInputs();
  }

  public reset(): void {
    this.resetInputs();
  }

  public resetInputs(): void {
    this.keys.clear();
    this.pointerId = null;
    this.originX = 0;
    this.originY = 0;
    this.currentX = 0;
    this.currentY = 0;
    this.joyVx = 0;
    this.joyVy = 0;
    this.overdriveQueued = false;
  }

  public setProgrammaticVector(x: number, y: number): void {
    const len = Math.hypot(x, y);
    if (len > 1) {
      this.overrideVector = { x: x / len, y: y / len };
    } else {
      this.overrideVector = { x, y };
    }
  }

  public clearProgrammaticVector(): void {
    this.overrideVector = null;
  }

  public requestOverdrive(): void {
    this.overdriveQueued = true;
    this.callbacks.onOverdrive?.();
  }

  public consumeOverdriveRequest(): boolean {
    if (!this.overdriveQueued) return false;
    this.overdriveQueued = false;
    return true;
  }

  public getMoveVector(): { x: number; y: number } {
    if (this.overrideVector) {
      return { x: this.overrideVector.x, y: this.overrideVector.y };
    }

    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky += 1;

    if (kx !== 0 || ky !== 0) {
      const len = Math.hypot(kx, ky) || 1;
      return { x: kx / len, y: ky / len };
    }

    return { x: this.joyVx, y: this.joyVy };
  }

  public getJoystickState(): VirtualJoystickState {
    return {
      active: this.pointerId !== null,
      originX: this.originX,
      originY: this.originY,
      currentX: this.currentX,
      currentY: this.currentY,
      maxRadius: this.maxRadius,
      vx: this.joyVx,
      vy: this.joyVy,
    };
  }

  private getLocalPoint(e: PointerEvent): { x: number; y: number } {
    if (!this.element) return { x: e.clientX, y: e.clientY };
    const rect = this.element.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  private isUiInteractiveTarget(target: EventTarget | null): boolean {
    if (!target || typeof Element === 'undefined' || !(target instanceof Element)) {
      return false;
    }
    return Boolean(
      target.closest(
        '#ui-root, .modal-backdrop, .modal-card, .lobby-screen, button, a, input, textarea, select',
      ),
    );
  }

  private hasActiveModal(): boolean {
    if (typeof document === 'undefined') return false;
    return Boolean(document.querySelector('#ui-root .modal-backdrop'));
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.isUiInteractiveTarget(e.target) || this.hasActiveModal()) return;
    this.callbacks.onAnyInteraction?.();
    if (this.pointerId !== null) return;

    const pt = this.getLocalPoint(e);
    this.pointerId = e.pointerId;
    this.originX = pt.x;
    this.originY = pt.y;
    this.currentX = pt.x;
    this.currentY = pt.y;
    this.joyVx = 0;
    this.joyVy = 0;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.pointerId === null || e.pointerId !== this.pointerId) return;
    if (this.hasActiveModal()) {
      this.resetInputs();
      return;
    }

    const pt = this.getLocalPoint(e);
    let dx = pt.x - this.originX;
    let dy = pt.y - this.originY;
    let dist = Math.hypot(dx, dy);

    // Floating joystick gently follows thumb if pulled far past maxRadius
    const followLimit = this.maxRadius * 1.45;
    if (dist > followLimit) {
      const excess = dist - followLimit;
      const nx = dx / dist;
      const ny = dy / dist;
      this.originX += nx * excess;
      this.originY += ny * excess;
      dx = pt.x - this.originX;
      dy = pt.y - this.originY;
      dist = Math.hypot(dx, dy);
    }

    const clampedDist = Math.min(dist, this.maxRadius);
    const nx = dist > 0.0001 ? dx / dist : 0;
    const ny = dist > 0.0001 ? dy / dist : 0;
    this.currentX = this.originX + nx * clampedDist;
    this.currentY = this.originY + ny * clampedDist;

    if (dist < this.deadzone) {
      this.joyVx = 0;
      this.joyVy = 0;
    } else {
      const mag = Math.min(1, (dist - this.deadzone) / (this.maxRadius - this.deadzone));
      this.joyVx = nx * mag;
      this.joyVy = ny * mag;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.pointerId === null || e.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.joyVx = 0;
    this.joyVy = 0;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    // Do not hijack typing in auth/seed inputs
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }

    if (this.hasActiveModal()) {
      // Let modal keyboard shortcuts (1/2/3, Space/Enter, Esc) handle input cleanly
      // without leaking movement keys or accidental Overdrive triggers.
      return;
    }

    this.callbacks.onAnyInteraction?.();

    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }

    this.keys.add(e.code);

    if ((e.code === 'Space' || e.code === 'KeyE') && !e.repeat) {
      this.overdriveQueued = true;
      this.callbacks.onOverdrive?.();
    } else if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      this.callbacks.onPauseToggle?.();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }
}
