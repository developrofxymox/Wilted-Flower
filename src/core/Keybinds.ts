export type KeybindAction =
  | 'moveUp'
  | 'moveDown'
  | 'moveLeft'
  | 'moveRight'
  | 'sprint'
  | 'attack'
  | 'parry'
  | 'dash'
  | 'radiant'
  | 'torch'
  | 'heal'
  | 'interact'
  | 'inventory';

export type KeybindMap = Record<KeybindAction, string>;

export interface KeybindSpec {
  action: KeybindAction;
  label: string;
  defaultCode: string;
}

export const KEYBIND_STORAGE_KEY = 'ascii-engine.keybinds';

export const KEYBIND_SPECS: ReadonlyArray<KeybindSpec> = [
  { action: 'moveUp', label: 'Move North', defaultCode: 'KeyW' },
  { action: 'moveDown', label: 'Move South', defaultCode: 'KeyS' },
  { action: 'moveLeft', label: 'Move West', defaultCode: 'KeyA' },
  { action: 'moveRight', label: 'Move East', defaultCode: 'KeyD' },
  { action: 'sprint', label: 'Sprint', defaultCode: 'ShiftLeft' },
  { action: 'attack', label: 'Light / Heavy Strike', defaultCode: 'Mouse0' },
  { action: 'parry', label: 'Deflect / Parry', defaultCode: 'Mouse2' },
  { action: 'dash', label: 'Double Dash', defaultCode: 'Space' },
  { action: 'radiant', label: 'Ember Lance', defaultCode: 'KeyQ' },
  { action: 'torch', label: 'Toggle Torch', defaultCode: 'KeyT' },
  { action: 'heal', label: 'Healing Flask', defaultCode: 'KeyR' },
  { action: 'interact', label: 'Interact / Talk', defaultCode: 'KeyE' },
  { action: 'inventory', label: 'Loadout & Tuning', defaultCode: 'KeyI' },
];

export const DEFAULT_KEYBINDS: Readonly<KeybindMap> = {
  moveUp: 'KeyW',
  moveDown: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  sprint: 'ShiftLeft',
  attack: 'Mouse0',
  parry: 'Mouse2',
  dash: 'Space',
  radiant: 'KeyQ',
  torch: 'KeyT',
  heal: 'KeyR',
  interact: 'KeyE',
  inventory: 'KeyI',
};

export function createDefaultKeybinds(): KeybindMap {
  return { ...DEFAULT_KEYBINDS };
}

export function isMouseBind(code: string): boolean {
  return code.startsWith('Mouse');
}

export function mouseButtonToCode(button: number): string | null {
  if (button >= 0 && button <= 4) {
    return `Mouse${button}`;
  }
  return null;
}

export function formatKeyCode(code: string, compact = false): string {
  switch (code) {
    case 'Mouse0':
      return 'LMB';
    case 'Mouse1':
      return 'MMB';
    case 'Mouse2':
      return 'RMB';
    case 'Mouse3':
      return 'MB4';
    case 'Mouse4':
      return 'MB5';
    case 'Space':
      return compact ? 'SPC' : 'SPACE';
    case 'ShiftLeft':
      return compact ? 'SHF' : 'SHIFT';
    case 'ShiftRight':
      return compact ? 'RSHF' : 'R-SHIFT';
    case 'ControlLeft':
      return 'CTRL';
    case 'ControlRight':
      return 'R-CTRL';
    case 'AltLeft':
      return 'ALT';
    case 'AltRight':
      return 'R-ALT';
    case 'Tab':
      return 'TAB';
    case 'Enter':
    case 'NumpadEnter':
      return compact ? 'ENT' : 'ENTER';
    case 'Backspace':
      return 'BKSP';
    case 'CapsLock':
      return 'CAPS';
    case 'ArrowUp':
      return 'UP';
    case 'ArrowDown':
      return 'DOWN';
    case 'ArrowLeft':
      return 'LEFT';
    case 'ArrowRight':
      return 'RIGHT';
    case 'Backquote':
      return '`';
    case 'Minus':
      return '-';
    case 'Equal':
      return '=';
    case 'BracketLeft':
      return '[';
    case 'BracketRight':
      return ']';
    case 'Backslash':
      return '\\';
    case 'Semicolon':
      return ';';
    case 'Quote':
      return "'";
    case 'Comma':
      return ',';
    case 'Period':
      return '.';
    case 'Slash':
      return '/';
    default:
      break;
  }

  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad')) {
    return `NUM${code.slice(6).toUpperCase()}`;
  }
  return code.toUpperCase();
}

export function loadKeybinds(): KeybindMap {
  const result = createDefaultKeybinds();
  try {
    const raw = localStorage.getItem(KEYBIND_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as Partial<Record<KeybindAction, unknown>>;
    for (const spec of KEYBIND_SPECS) {
      const val = parsed[spec.action];
      if (typeof val === 'string' && val.length > 0 && val !== 'Escape') {
        result[spec.action] = val;
      }
    }
  } catch {
    // Ignore invalid storage data and fall back to defaults.
  }
  return result;
}

export function saveKeybinds(binds: Readonly<KeybindMap>): void {
  try {
    localStorage.setItem(KEYBIND_STORAGE_KEY, JSON.stringify(binds));
  } catch {
    // Storage may be unavailable in private browsing modes.
  }
}
