export type EndingId = 'noon_restored' | 'first_seed' | 'bearer_of_the_wilt';

export interface VictoryScreenCallbacks {
  onPlayAgain(): void;
  onMainMenu(): void;
  onClosePreview?(): void;
}

export interface VictoryRunSummary {
  endingId: EndingId;
  elapsedSeconds: number;
  boonNames: readonly string[];
  totalBoons: number;
  sealsClaimed: { readonly l1: boolean; readonly l2: boolean };
  bossDeaths: Readonly<Record<string, number>>;
  isPreview?: boolean;
}

interface EndingSpec {
  eyebrow: string;
  title: string;
  epilogue: string;
  themeClass: string;
}

const ENDING_SPECS: Readonly<Record<EndingId, EndingSpec>> = {
  noon_restored: {
    eyebrow: 'ENDING I — STANDARD ENDING',
    title: 'NOON RESTORED',
    epilogue:
      'The frozen noon shatters. Across five silent valleys, the long shadow finally burns away—leaving only warm stone, quiet wheat, and an open sky.',
    themeClass: 'wf-victory--noon',
  },
  first_seed: {
    eyebrow: 'ENDING II — DUNGEON SEAL ENDING',
    title: 'THE FIRST SEED',
    epilogue:
      'You carried the Frostbound Seed and the Waking Root past the broken crown. When the Pale Sovereign shatters, the sun does not burn the valley to ash—green shoots split the flagstones from the hollow to the spire.',
    themeClass: 'wf-victory--seed',
  },
  bearer_of_the_wilt: {
    eyebrow: 'ENDING III — LOSS-THRESHOLD ENDING',
    title: 'BEARER OF THE WILT',
    epilogue:
      'You fell at every threshold, and every time the Wilt knitted you back together. The noon breaks over the citadel—yet the frost never leaves your hands. Someone must hold the throne until the next ember climbs.',
    themeClass: 'wf-victory--wilt',
  },
};

const BOSS_LEVEL_SLOTS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'act1_hollow', label: 'L1' },
  { id: 'act2_orchard', label: 'L2' },
  { id: 'act3_wheatfield', label: 'L3' },
  { id: 'act4_colonnade', label: 'L4' },
  { id: 'act5_citadel', label: 'L5' },
];

const CSS = `
  .wf-victory {
    position: absolute;
    inset: 0;
    z-index: 840;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: 'JetBrains Mono', 'Fira Code', monospace;
    -webkit-font-smoothing: none;
    -moz-osx-font-smoothing: grayscale;
    color: #f4efe2;
    user-select: none;
    animation: wf-victory-fade 0.85s ease both;
  }
  .wf-victory[hidden] { display: none; }
  @keyframes wf-victory-fade {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  /* Ending I — Radiant Solar-Gold */
  .wf-victory--noon {
    background: radial-gradient(ellipse at 50% 40%, rgba(118, 88, 30, 0.72), rgba(14, 11, 7, 0.94));
  }
  .wf-victory--noon .wf-victory__frame {
    border-top-color: #ebd089;
    border-left-color: #ebd089;
    border-bottom-color: #2b210e;
    border-right-color: #2b210e;
    box-shadow: 6px 6px 0 #000, inset 2px 2px 0 #19140a, inset -2px -2px 0 #7a6432;
  }
  .wf-victory--noon .wf-victory__eyebrow { color: #ebd089; }
  .wf-victory--noon .wf-victory__title {
    color: #fff8de;
    text-shadow: 2px 2px 0 #000, 0 0 22px rgba(255, 224, 134, 0.48);
  }
  .wf-victory--noon .wf-victory__rule { box-shadow: 0 1px 0 #7a6432; }

  /* Ending II — Luminous Emerald-Gold Dawn */
  .wf-victory--seed {
    background: radial-gradient(ellipse at 50% 40%, rgba(34, 92, 64, 0.72), rgba(8, 16, 12, 0.94));
  }
  .wf-victory--seed .wf-victory__frame {
    background:
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='80' height='80' filter='url(%23n)' opacity='0.12'/%3E%3C/svg%3E"),
      repeating-conic-gradient(#0f1b15 0% 25%, #15241c 0% 50%) 0 0 / 4px 4px;
    border-top-color: #96e6a8;
    border-left-color: #96e6a8;
    border-bottom-color: #10261a;
    border-right-color: #10261a;
    box-shadow: 6px 6px 0 #000, inset 2px 2px 0 #0b1610, inset -2px -2px 0 #4d8860;
  }
  .wf-victory--seed .wf-victory__eyebrow { color: #a8f0b2; }
  .wf-victory--seed .wf-victory__title {
    color: #f0ffe4;
    text-shadow: 2px 2px 0 #000, 0 0 22px rgba(154, 244, 172, 0.45);
  }
  .wf-victory--seed .wf-victory__rule { box-shadow: 0 1px 0 #4d8860; }
  .wf-victory--seed .wf-victory__stat {
    border-bottom-color: #3f7250;
    border-right-color: #3f7250;
  }
  .wf-victory--seed .wf-victory__stat-label { color: #96cca2; }
  .wf-victory--seed .wf-victory__boons {
    color: #c8f0c8;
    border-color: rgba(150, 230, 168, 0.34);
  }
  .wf-victory--seed .wf-victory__action--primary {
    border-top-color: #9ce8aa;
    border-left-color: #9ce8aa;
    background: rgba(24, 52, 36, 0.94);
  }

  /* Ending III — Haunting Pale Ash-Indigo / Muted Silver */
  .wf-victory--wilt {
    background: radial-gradient(ellipse at 50% 40%, rgba(56, 62, 92, 0.72), rgba(9, 10, 16, 0.95));
  }
  .wf-victory--wilt .wf-victory__frame {
    background:
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='80' height='80' filter='url(%23n)' opacity='0.12'/%3E%3C/svg%3E"),
      repeating-conic-gradient(#12141e 0% 25%, #181b28 0% 50%) 0 0 / 4px 4px;
    border-top-color: #b8c2dc;
    border-left-color: #b8c2dc;
    border-bottom-color: #161826;
    border-right-color: #161826;
    box-shadow: 6px 6px 0 #000, inset 2px 2px 0 #0c0e16, inset -2px -2px 0 #555c78;
  }
  .wf-victory--wilt .wf-victory__eyebrow { color: #aeb8d8; }
  .wf-victory--wilt .wf-victory__title {
    color: #e6ecfa;
    text-shadow: 2px 2px 0 #000, 0 0 22px rgba(170, 184, 226, 0.42);
  }
  .wf-victory--wilt .wf-victory__rule { box-shadow: 0 1px 0 #555c78; }
  .wf-victory--wilt .wf-victory__quote { color: #cfd6e8; }
  .wf-victory--wilt .wf-victory__stat {
    border-bottom-color: #4a516c;
    border-right-color: #4a516c;
  }
  .wf-victory--wilt .wf-victory__stat-label { color: #9ea8c8; }
  .wf-victory--wilt .wf-victory__stat-val { color: #e8eefc; }
  .wf-victory--wilt .wf-victory__boons {
    color: #c2cae0;
    border-color: rgba(176, 188, 220, 0.3);
  }
  .wf-victory--wilt .wf-victory__action--primary {
    border-top-color: #b8c2dc;
    border-left-color: #b8c2dc;
    background: rgba(34, 38, 58, 0.94);
  }

  .wf-victory__frame {
    width: min(560px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    padding: 28px 28px 24px;
    text-align: center;
    background:
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='80' height='80' filter='url(%23n)' opacity='0.12'/%3E%3C/svg%3E"),
      repeating-conic-gradient(#171510 0% 25%, #1e1b14 0% 50%) 0 0 / 4px 4px;
    border: 3px solid;
    image-rendering: pixelated;
    box-sizing: border-box;
  }
  .wf-victory__eyebrow {
    margin: 0 0 8px;
    font-size: 11px;
    letter-spacing: 2.6px;
    text-transform: uppercase;
  }
  .wf-victory__title {
    margin: 0 0 8px;
    font-size: 30px;
    font-weight: 700;
    letter-spacing: 4.5px;
  }
  .wf-victory__rule {
    height: 2px;
    margin: 14px 0;
    background: #14120c;
  }
  .wf-victory__quote {
    margin: 0 0 16px;
    font-family: Georgia, 'Times New Roman', serif;
    font-style: italic;
    font-size: 14px;
    line-height: 1.62;
    color: #e4dcc8;
    text-shadow: 1px 1px 0 #000;
  }
  .wf-victory__stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    margin-bottom: 10px;
    text-align: left;
  }
  .wf-victory__stat {
    padding: 8px 10px;
    background: rgba(12, 10, 7, 0.85);
    border: 2px solid;
    border-top-color: #14120c;
    border-left-color: #14120c;
    border-bottom-color: #5c5035;
    border-right-color: #5c5035;
  }
  .wf-victory__stat-label {
    font-size: 9px;
    letter-spacing: 1.3px;
    color: #b4a47c;
    text-transform: uppercase;
    margin-bottom: 4px;
  }
  .wf-victory__stat-val {
    font-size: 15px;
    font-weight: 700;
    color: #fff8e2;
    font-variant-numeric: tabular-nums;
  }
  .wf-victory__deaths {
    margin: 0 0 10px;
    padding: 8px 10px;
    background: rgba(10, 10, 14, 0.78);
    border: 1px solid rgba(180, 175, 160, 0.24);
    text-align: left;
  }
  .wf-victory__deaths-head {
    font-size: 9px;
    letter-spacing: 1.4px;
    color: #a8a49c;
    text-transform: uppercase;
    margin-bottom: 6px;
  }
  .wf-victory__deaths-row {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
  }
  .wf-victory__death-cell {
    padding: 4px 6px;
    text-align: center;
    font-size: 11px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: #d8d4ca;
    background: rgba(18, 18, 22, 0.9);
    border: 1px solid rgba(140, 140, 150, 0.28);
  }
  .wf-victory__death-cell.is-threshold {
    color: #dce4ff;
    border-color: #8f9cc8;
    background: rgba(38, 42, 66, 0.92);
  }
  .wf-victory__boons {
    margin: 0 0 16px;
    padding: 8px 11px;
    font-size: 11px;
    line-height: 1.5;
    color: #d8c89e;
    background: rgba(12, 10, 7, 0.72);
    border: 1px solid rgba(216, 194, 138, 0.28);
    text-align: center;
  }
  .wf-victory__actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .wf-victory__action {
    width: 100%;
    padding: 10px 13px;
    font: inherit;
    font-weight: 700;
    letter-spacing: 0.5px;
    color: #f4efe2;
    background: rgba(28, 25, 18, 0.9);
    border: 2px solid;
    border-top-color: #8a7c58;
    border-left-color: #8a7c58;
    border-bottom-color: #14120c;
    border-right-color: #14120c;
    cursor: pointer;
  }
  .wf-victory__action:hover {
    background: rgba(52, 46, 32, 0.95);
    border-top-color: #e0cb94;
    border-left-color: #e0cb94;
  }
  .wf-victory__action--primary {
    border-top-color: #e0cb94;
    border-left-color: #e0cb94;
    background: rgba(46, 39, 24, 0.92);
  }
  .wf-victory__action[hidden] {
    display: none;
  }
`;

let styleInjected = false;

function formatRunTime(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

/** Atmospheric 3-Ending End-of-Run overlay shown after defeating The Pale Sovereign (Act V) or via preview. */
export class VictoryScreen {
  public readonly element: HTMLDivElement;
  private readonly callbacks: VictoryScreenCallbacks;
  private readonly eyebrowEl: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly quoteEl: HTMLParagraphElement;
  private readonly timeEl: HTMLDivElement;
  private readonly boonCountEl: HTMLDivElement;
  private readonly sealCountEl: HTMLDivElement;
  private readonly deathsRowEl: HTMLDivElement;
  private readonly boonListEl: HTMLDivElement;
  private readonly closePreviewBtn: HTMLButtonElement;

  constructor(container: HTMLElement, callbacks: VictoryScreenCallbacks) {
    this.callbacks = callbacks;

    if (!styleInjected) {
      const style = document.createElement('style');
      style.textContent = CSS;
      document.head.appendChild(style);
      styleInjected = true;
    }

    this.element = document.createElement('div');
    this.element.className = 'wf-victory wf-victory--noon';
    this.element.hidden = true;
    this.element.innerHTML = `
      <div class="wf-victory__frame">
        <div class="wf-victory__eyebrow">ENDING I — STANDARD ENDING</div>
        <h1 class="wf-victory__title">NOON RESTORED</h1>
        <div class="wf-victory__rule"></div>
        <p class="wf-victory__quote"></p>
        <div class="wf-victory__stats">
          <div class="wf-victory__stat">
            <div class="wf-victory__stat-label">RUN TIME</div>
            <div class="wf-victory__stat-val wf-victory__time">00:00</div>
          </div>
          <div class="wf-victory__stat">
            <div class="wf-victory__stat-label">BOONS CLAIMED</div>
            <div class="wf-victory__stat-val wf-victory__boon-count">0 / 2</div>
          </div>
          <div class="wf-victory__stat">
            <div class="wf-victory__stat-label">DUNGEON SEALS</div>
            <div class="wf-victory__stat-val wf-victory__seal-count">0 / 2</div>
          </div>
        </div>
        <div class="wf-victory__deaths">
          <div class="wf-victory__deaths-head">BOSS DEATHS BY THRESHOLD (L1–L5)</div>
          <div class="wf-victory__deaths-row"></div>
        </div>
        <div class="wf-victory__boons"></div>
        <div class="wf-victory__actions">
          <button class="wf-victory__action wf-victory__action--primary" data-action="close-preview" type="button" hidden>[ Close Ending Preview ]</button>
          <button class="wf-victory__action wf-victory__action--primary" data-action="again" type="button">[ Play Again — I. The Hollow Crossing ]</button>
          <button class="wf-victory__action" data-action="menu" type="button">[ Return to Title Screen ]</button>
        </div>
      </div>
    `;
    container.appendChild(this.element);

    this.eyebrowEl = this.element.querySelector('.wf-victory__eyebrow') as HTMLDivElement;
    this.titleEl = this.element.querySelector('.wf-victory__title') as HTMLHeadingElement;
    this.quoteEl = this.element.querySelector('.wf-victory__quote') as HTMLParagraphElement;
    this.timeEl = this.element.querySelector('.wf-victory__time') as HTMLDivElement;
    this.boonCountEl = this.element.querySelector('.wf-victory__boon-count') as HTMLDivElement;
    this.sealCountEl = this.element.querySelector('.wf-victory__seal-count') as HTMLDivElement;
    this.deathsRowEl = this.element.querySelector('.wf-victory__deaths-row') as HTMLDivElement;
    this.boonListEl = this.element.querySelector('.wf-victory__boons') as HTMLDivElement;
    this.closePreviewBtn = this.element.querySelector('[data-action="close-preview"]') as HTMLButtonElement;

    this.element.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const action = target.closest('[data-action]') as HTMLElement | null;
      if (action?.dataset.action === 'again') this.callbacks.onPlayAgain();
      else if (action?.dataset.action === 'menu') this.callbacks.onMainMenu();
      else if (action?.dataset.action === 'close-preview') this.callbacks.onClosePreview?.();
    });
  }

  public show(summary?: VictoryRunSummary): void {
    const endingId: EndingId = summary?.endingId ?? 'noon_restored';
    const spec = ENDING_SPECS[endingId];
    const isPreview = summary?.isPreview === true;

    this.element.className = `wf-victory ${spec.themeClass}`;
    this.eyebrowEl.textContent = isPreview ? `${spec.eyebrow} · PREVIEW` : spec.eyebrow;
    this.titleEl.textContent = spec.title;
    this.quoteEl.textContent = `"${spec.epilogue}"`;

    const elapsed = summary ? summary.elapsedSeconds : 0;
    const names = summary ? summary.boonNames : [];
    const total = summary ? summary.totalBoons : 2;
    const seals = summary?.sealsClaimed ?? { l1: false, l2: false };
    const sealCount = (seals.l1 ? 1 : 0) + (seals.l2 ? 1 : 0);
    const deaths = summary?.bossDeaths ?? {};

    this.timeEl.textContent = formatRunTime(elapsed);
    this.boonCountEl.textContent = `${names.length} / ${total}`;
    this.sealCountEl.textContent = `${sealCount} / 2`;

    let deathsHtml = '';
    for (let i = 0; i < BOSS_LEVEL_SLOTS.length; i++) {
      const slot = BOSS_LEVEL_SLOTS[i];
      const count = deaths[slot.id] ?? 0;
      const cls = count >= 2 ? ' is-threshold' : '';
      deathsHtml += `<div class="wf-victory__death-cell${cls}">${slot.label}: ${count}</div>`;
    }
    this.deathsRowEl.innerHTML = deathsHtml;

    this.boonListEl.textContent =
      names.length > 0 ? `Relics Borne: ${names.join(' · ')}` : 'Pure Blade Run — No Crypt Boons Claimed';

    this.closePreviewBtn.hidden = !isPreview;
    this.element.hidden = false;
  }

  public hide(): void {
    this.element.hidden = true;
  }

  public dispose(): void {
    this.element.remove();
  }
}
