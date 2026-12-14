import { formatKeyCode, type KeybindMap } from '../core/Keybinds';

export type TutorialStepId = 'move_sprint' | 'dash' | 'interact' | 'attack' | 'parry' | 'ascend';

interface TutorialStepSpec {
  id: TutorialStepId;
  title: string;
  hint: (binds: Readonly<KeybindMap>) => string;
}

const STEPS: ReadonlyArray<TutorialStepSpec> = [
  {
    id: 'move_sprint',
    title: 'Move & Sprint',
    hint: (b) => {
      const move = `${formatKeyCode(b.moveUp)} ${formatKeyCode(b.moveLeft)} ${formatKeyCode(b.moveDown)} ${formatKeyCode(b.moveRight)}`;
      return `Use [${move}] to walk and hold [${formatKeyCode(b.sprint)}] to sprint.`;
    },
  },
  {
    id: 'dash',
    title: 'Double Dash',
    hint: (b) =>
      `Press [${formatKeyCode(b.dash)}] to dash (2 charges; invulnerable while dashing).`,
  },
  {
    id: 'interact',
    title: 'Talk & Light Shrine',
    hint: (b) =>
      `Approach the Lantern Keeper or Light Shrine and press [${formatKeyCode(b.interact)}] to interact.`,
  },
  {
    id: 'attack',
    title: 'Strike with Steel',
    hint: (b) =>
      `Aim with your cursor and press [${formatKeyCode(b.attack)}] to defeat the Hollow Husk ahead.`,
  },
  {
    id: 'parry',
    title: 'Parry & Deflect',
    hint: (b) =>
      `Press [${formatKeyCode(b.parry)}] right as a cyan bolt or amber glint arrives to deflect — or defeat the Ash Caster.`,
  },
  {
    id: 'ascend',
    title: 'Restore & Ascend',
    hint: (b) =>
      `Use [${formatKeyCode(b.heal)}] Flask, [${formatKeyCode(b.radiant)}] Ember Lance, or [${formatKeyCode(b.torch)}] Torch, then step into the Sun Seal Portal north.`,
  },
];

/**
 * Non-blocking top-right guided checklist shown strictly during the Tutorial
 * Level (`act0_tutorial`). All key labels stay live-synced with user keybinds.
 */
export class TutorialOverlay {
  public readonly element: HTMLDivElement;

  private readonly progressEl: HTMLSpanElement;
  private readonly activeTitleEl: HTMLDivElement;
  private readonly activeHintEl: HTMLDivElement;
  private readonly stepEls = new Map<TutorialStepId, HTMLLIElement>();

  private readonly completed = new Set<TutorialStepId>();
  private keybinds: KeybindMap;
  private active = false;
  private suppressed = false;

  constructor(container: HTMLElement, initialKeybinds: KeybindMap) {
    this.keybinds = { ...initialKeybinds };

    this.element = document.createElement('div');
    this.element.className = 'hud-tutorial';
    this.element.hidden = true;

    this.element.innerHTML = `
      <div class="hud-tutorial__head">
        <span class="hud-tutorial__heading">PROVING GLADE</span>
        <span class="hud-tutorial__progress">0/${STEPS.length}</span>
      </div>
      <div class="hud-tutorial__focus">
        <div class="hud-tutorial__active-title"></div>
        <div class="hud-tutorial__active-hint"></div>
      </div>
      <ul class="hud-tutorial__list"></ul>
    `;
    container.appendChild(this.element);

    this.progressEl = this.element.querySelector('.hud-tutorial__progress') as HTMLSpanElement;
    this.activeTitleEl = this.element.querySelector('.hud-tutorial__active-title') as HTMLDivElement;
    this.activeHintEl = this.element.querySelector('.hud-tutorial__active-hint') as HTMLDivElement;
    const listEl = this.element.querySelector('.hud-tutorial__list') as HTMLUListElement;

    for (const step of STEPS) {
      const li = document.createElement('li');
      li.className = 'hud-tutorial__item';
      li.innerHTML = `<span class="hud-tutorial__mark"></span><span class="hud-tutorial__label">${step.title}</span>`;
      listEl.appendChild(li);
      this.stepEls.set(step.id, li);
    }

    this.render();
  }

  public setActive(active: boolean): void {
    this.active = active;
    if (active) {
      this.completed.clear();
    }
    this.syncVisibility();
    this.render();
  }

  /** Hide temporarily while menus, title, death, or victory screens are open. */
  public setSuppressed(suppressed: boolean): void {
    this.suppressed = suppressed;
    this.syncVisibility();
  }

  public setKeybinds(binds: Readonly<KeybindMap>): void {
    this.keybinds = { ...binds };
    if (this.active) {
      this.render();
    }
  }

  public isStepComplete(id: TutorialStepId): boolean {
    return this.completed.has(id);
  }

  /** Mark a step complete; returns true if this call newly completed it. */
  public completeStep(id: TutorialStepId): boolean {
    if (!this.active || this.completed.has(id)) return false;
    this.completed.add(id);
    this.render();
    return true;
  }

  /** True once all core pre-portal steps (1..5) have been completed. */
  public areCoreStepsComplete(): boolean {
    return (
      this.completed.has('move_sprint') &&
      this.completed.has('dash') &&
      this.completed.has('interact') &&
      this.completed.has('attack') &&
      this.completed.has('parry')
    );
  }

  public dispose(): void {
    this.element.remove();
  }

  private syncVisibility(): void {
    this.element.hidden = !this.active || this.suppressed;
  }

  private render(): void {
    let nextStep: TutorialStepSpec | null = null;
    for (const step of STEPS) {
      if (!this.completed.has(step.id)) {
        nextStep = step;
        break;
      }
    }

    const doneCount = this.completed.size;
    this.progressEl.textContent = doneCount >= STEPS.length ? 'READY' : `${doneCount}/${STEPS.length}`;

    if (nextStep) {
      this.activeTitleEl.textContent = nextStep.title;
      this.activeHintEl.textContent = nextStep.hint(this.keybinds);
    } else {
      this.activeTitleEl.textContent = 'Trial Complete';
      this.activeHintEl.textContent = 'Step into the Sun Seal Portal to begin Act I: The Hollow Crossing.';
    }

    for (const step of STEPS) {
      const li = this.stepEls.get(step.id);
      if (!li) continue;
      const done = this.completed.has(step.id);
      const isCurrent = nextStep?.id === step.id;
      li.classList.toggle('is-done', done);
      li.classList.toggle('is-current', isCurrent);
      const mark = li.querySelector('.hud-tutorial__mark');
      if (mark) {
        mark.textContent = done ? '[x]' : isCurrent ? '[>]' : '[ ]';
      }
    }
  }
}
