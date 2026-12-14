import type { IInputManager, InputState, Vec2 } from './types';
import {
  createDefaultKeybinds,
  KEYBIND_SPECS,
  loadKeybinds,
  mouseButtonToCode,
  saveKeybinds,
  type KeybindAction,
  type KeybindMap,
} from './Keybinds';

const PREVENT_DEFAULT_KEYS: ReadonlySet<string> = new Set([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export class InputManager implements IInputManager {
  private readonly element: HTMLElement;
  private readonly pressed: Set<string> = new Set();
  private readonly mouseNdc: Vec2 = { x: 0, y: 0 };
  private readonly stateScratch: InputState = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    mouseNdc: { x: 0, y: 0 },
  };
  private keybinds: KeybindMap = loadKeybinds();
  private readonly boundCodes: Set<string> = new Set();
  private suspended = false;

  private wheelDelta = 0;
  private attackQueued = false;
  private parryQueued = false;
  private dashQueued = false;
  private interactQueued = false;
  private lightAbilityQueued = false;
  private torchQueued = false;
  private cancelQueued = false;
  private inventoryQueued = false;
  private healQueued = false;
  private rectLeft = 0;
  private rectTop = 0;
  private rectWidth = 0;
  private rectHeight = 0;
  private rectDirty = true;

  private readonly handleRectInvalidate = (): void => {
    this.rectDirty = true;
  };

  private refreshRect(): void {
    const rect = this.element.getBoundingClientRect();
    this.rectLeft = rect.left;
    this.rectTop = rect.top;
    this.rectWidth = rect.width;
    this.rectHeight = rect.height;
    this.rectDirty = false;
  }

  private rebuildBoundCodeSet(): void {
    this.boundCodes.clear();
    for (const spec of KEYBIND_SPECS) {
      this.boundCodes.add(this.keybinds[spec.action]);
    }
  }

  private triggerActionForCode(code: string): boolean {
    const b = this.keybinds;
    let matched = false;
    if (code === b.attack) {
      this.attackQueued = true;
      matched = true;
    }
    if (code === b.parry) {
      this.parryQueued = true;
      matched = true;
    }
    if (code === b.dash) {
      this.dashQueued = true;
      matched = true;
    }
    if (code === b.interact) {
      this.interactQueued = true;
      matched = true;
    }
    if (code === b.radiant) {
      this.lightAbilityQueued = true;
      matched = true;
    }
    if (code === b.torch) {
      this.torchQueued = true;
      matched = true;
    }
    if (code === b.heal) {
      this.healQueued = true;
      matched = true;
    }
    if (code === b.inventory || (code === 'Tab' && !this.boundCodes.has('Tab'))) {
      this.inventoryQueued = true;
      matched = true;
    }
    return matched;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (this.suspended) return;

    if (event.code === 'Escape') {
      if (!event.repeat) {
        this.cancelQueued = true;
      }
      return;
    }

    if (isEditableTarget(event.target)) {
      return;
    }

    if (PREVENT_DEFAULT_KEYS.has(event.code) || this.boundCodes.has(event.code)) {
      if (
        event.code === 'Space' ||
        event.code === 'Tab' ||
        event.code === 'ArrowUp' ||
        event.code === 'ArrowDown' ||
        event.code === 'ArrowLeft' ||
        event.code === 'ArrowRight'
      ) {
        event.preventDefault();
      }
    }

    if (!event.repeat) {
      this.triggerActionForCode(event.code);
    }
    this.pressed.add(event.code);
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (this.rectDirty || this.rectWidth === 0 || this.rectHeight === 0) {
      this.refreshRect();
    }
    if (this.rectWidth === 0 || this.rectHeight === 0) {
      return;
    }
    this.mouseNdc.x = ((event.clientX - this.rectLeft) / this.rectWidth) * 2 - 1;
    this.mouseNdc.y = -(((event.clientY - this.rectTop) / this.rectHeight) * 2 - 1);
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.wheelDelta += event.deltaY;
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (this.suspended) return;
    const code = mouseButtonToCode(event.button);
    if (!code) return;
    this.pressed.add(code);
    this.triggerActionForCode(code);
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const code = mouseButtonToCode(event.button);
    if (!code) return;
    this.pressed.delete(code);
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly handleBlur = (): void => {
    this.pressed.clear();
  };

  constructor(element: HTMLElement) {
    this.element = element;
    this.rebuildBoundCodeSet();
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('resize', this.handleRectInvalidate);
    window.addEventListener('scroll', this.handleRectInvalidate, { passive: true });
    element.addEventListener('mousemove', this.handleMouseMove);
    element.addEventListener('wheel', this.handleWheel, { passive: false });
    element.addEventListener('pointerdown', this.handlePointerDown);
    element.addEventListener('contextmenu', this.handleContextMenu);
  }

  /** Return a snapshot copy of all active keybinds. */
  public getKeybinds(): KeybindMap {
    return { ...this.keybinds };
  }

  /** Rebind an action to `code` (swapping cleanly if another action already holds `code`). */
  public setKeybind(action: KeybindAction, code: string): KeybindMap {
    if (!code || code === 'Escape') {
      return this.getKeybinds();
    }
    const prevCode = this.keybinds[action];
    if (prevCode !== code) {
      for (const spec of KEYBIND_SPECS) {
        if (spec.action !== action && this.keybinds[spec.action] === code) {
          this.keybinds[spec.action] = prevCode;
          break;
        }
      }
      this.keybinds[action] = code;
      this.rebuildBoundCodeSet();
      saveKeybinds(this.keybinds);
    }
    this.pressed.clear();
    return this.getKeybinds();
  }

  /** Restore all default keybinds and persist them. */
  public resetKeybinds(): KeybindMap {
    this.keybinds = createDefaultKeybinds();
    this.rebuildBoundCodeSet();
    saveKeybinds(this.keybinds);
    this.pressed.clear();
    return this.getKeybinds();
  }

  /** Temporarily suspend normal input capture (e.g. while listening for a new keybind). */
  public setInputSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (suspended) {
      this.pressed.clear();
    }
  }

  getState(): InputState {
    let moveX = 0;
    let moveY = 0;

    const b = this.keybinds;
    const leftPressed =
      this.pressed.has(b.moveLeft) ||
      (!this.boundCodes.has('ArrowLeft') && this.pressed.has('ArrowLeft'));
    const rightPressed =
      this.pressed.has(b.moveRight) ||
      (!this.boundCodes.has('ArrowRight') && this.pressed.has('ArrowRight'));
    const upPressed =
      this.pressed.has(b.moveUp) ||
      (!this.boundCodes.has('ArrowUp') && this.pressed.has('ArrowUp'));
    const downPressed =
      this.pressed.has(b.moveDown) ||
      (!this.boundCodes.has('ArrowDown') && this.pressed.has('ArrowDown'));

    if (leftPressed) moveX -= 1;
    if (rightPressed) moveX += 1;
    if (upPressed) moveY += 1;
    if (downPressed) moveY -= 1;

    const length = Math.hypot(moveX, moveY);
    if (length > 1) {
      moveX /= length;
      moveY /= length;
    }

    const sprint =
      this.pressed.has(b.sprint) ||
      (b.sprint === 'ShiftLeft' &&
        !this.boundCodes.has('ShiftRight') &&
        this.pressed.has('ShiftRight'));

    const out = this.stateScratch;
    out.moveX = moveX;
    out.moveY = moveY;
    out.sprint = sprint;
    out.mouseNdc.x = this.mouseNdc.x;
    out.mouseNdc.y = this.mouseNdc.y;
    return out;
  }

  /** True once per sword swing (default LMB), then cleared. */
  takeAttack(): boolean {
    const value = this.attackQueued;
    this.attackQueued = false;
    return value;
  }

  /** True once per parry (default RMB), then cleared. */
  consumeParry(): boolean {
    const value = this.parryQueued;
    this.parryQueued = false;
    return value;
  }

  /** True once per dash press (default Space), then cleared. */
  consumeDash(): boolean {
    const value = this.dashQueued;
    this.dashQueued = false;
    return value;
  }

  /** True once per interact press (default E), then cleared. */
  consumeInteract(): boolean {
    const value = this.interactQueued;
    this.interactQueued = false;
    return value;
  }

  /** True once per Ember Lance press (default Q), then cleared. */
  consumeLightAbility(): boolean {
    const value = this.lightAbilityQueued;
    this.lightAbilityQueued = false;
    return value;
  }

  /** True once per handheld torch toggle press (default T), then cleared. */
  consumeTorch(): boolean {
    const value = this.torchQueued;
    this.torchQueued = false;
    return value;
  }

  /** True once per cancel press (Escape), then cleared. */
  consumeCancel(): boolean {
    const value = this.cancelQueued;
    this.cancelQueued = false;
    return value;
  }

  /** True once per inventory press (default I or unbound Tab), then cleared. */
  consumeInventory(): boolean {
    const value = this.inventoryQueued;
    this.inventoryQueued = false;
    return value;
  }

  /** True once per health-potion press (default R), then cleared. */
  consumeHeal(): boolean {
    const value = this.healQueued;
    this.healQueued = false;
    return value;
  }

  /** Accumulated mouse-wheel delta since the last call, then cleared. */
  takeWheelDelta(): number {
    const value = this.wheelDelta;
    this.wheelDelta = 0;
    return value;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('resize', this.handleRectInvalidate);
    window.removeEventListener('scroll', this.handleRectInvalidate);
    this.element.removeEventListener('mousemove', this.handleMouseMove);
    this.element.removeEventListener('wheel', this.handleWheel);
    this.element.removeEventListener('pointerdown', this.handlePointerDown);
    this.element.removeEventListener('contextmenu', this.handleContextMenu);
    this.pressed.clear();
  }
}
