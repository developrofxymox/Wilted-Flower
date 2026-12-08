export interface VictoryScreenCallbacks {
  onPlayAgain(): void;
  onMainMenu(): void;
}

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
    background: radial-gradient(ellipse at 50% 42%, rgba(42,36,24,0.62), rgba(10,9,7,0.92));
    color: #f4efe2;
    user-select: none;
    animation: wf-victory-fade 0.85s ease both;
  }
  .wf-victory[hidden] { display: none; }
  @keyframes wf-victory-fade {
    from { opacity: 0; }
    to { opacity: 1; }
  }
  .wf-victory__frame {
    width: min(500px, calc(100vw - 32px));
    padding: 32px 30px 26px;
    text-align: center;
    background:
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='80' height='80' filter='url(%23n)' opacity='0.12'/%3E%3C/svg%3E"),
      repeating-conic-gradient(#171510 0% 25%, #1e1b14 0% 50%) 0 0 / 4px 4px;
    border: 3px solid;
    border-top-color: #d8c28a;
    border-left-color: #d8c28a;
    border-bottom-color: #241f14;
    border-right-color: #241f14;
    box-shadow: 6px 6px 0 #000, inset 2px 2px 0 #14120c, inset -2px -2px 0 #665a3c;
    image-rendering: pixelated;
  }
  .wf-victory__eyebrow {
    margin: 0 0 8px;
    font-size: 11px;
    letter-spacing: 3px;
    color: #d8c28a;
    text-transform: uppercase;
  }
  .wf-victory__title {
    margin: 0 0 8px;
    font-size: 34px;
    font-weight: 700;
    letter-spacing: 6px;
    color: #fff8e2;
    text-shadow: 2px 2px 0 #000, 0 0 18px rgba(255, 236, 178, 0.35);
  }
  .wf-victory__rule {
    height: 2px;
    margin: 16px 0;
    background: #14120c;
    box-shadow: 0 1px 0 #665a3c;
  }
  .wf-victory__quote {
    margin: 0 0 22px;
    font-size: 13px;
    line-height: 1.6;
    color: #e4dcc8;
    text-shadow: 1px 1px 0 #000;
  }
  .wf-victory__actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .wf-victory__action {
    width: 100%;
    padding: 11px 13px;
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
`;

let styleInjected = false;

/** Clean victory / end-of-demo banner shown after completing Act V (The Sunlit Citadel). */
export class VictoryScreen {
  public readonly element: HTMLDivElement;
  private readonly callbacks: VictoryScreenCallbacks;

  constructor(container: HTMLElement, callbacks: VictoryScreenCallbacks) {
    this.callbacks = callbacks;

    if (!styleInjected) {
      const style = document.createElement('style');
      style.textContent = CSS;
      document.head.appendChild(style);
      styleInjected = true;
    }

    this.element = document.createElement('div');
    this.element.className = 'wf-victory';
    this.element.hidden = true;
    this.element.innerHTML = `
      <div class="wf-victory__frame">
        <div class="wf-victory__eyebrow">END OF DEMO — ALL FIVE SEALS BROKEN</div>
        <h1 class="wf-victory__title">HIGH NOON</h1>
        <div class="wf-victory__rule"></div>
        <p class="wf-victory__quote">From the pitch-black hollow to the blinding citadel, every shadow in the valley has been answered.</p>
        <div class="wf-victory__actions">
          <button class="wf-victory__action wf-victory__action--primary" data-action="again" type="button">[ Begin Again — I. The Hollow Crossing ]</button>
          <button class="wf-victory__action" data-action="menu" type="button">[ Return to Title Screen ]</button>
        </div>
      </div>
    `;
    container.appendChild(this.element);

    this.element.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const action = target.closest('[data-action]') as HTMLElement | null;
      if (action?.dataset.action === 'again') this.callbacks.onPlayAgain();
      else if (action?.dataset.action === 'menu') this.callbacks.onMainMenu();
    });
  }

  public show(): void {
    this.element.hidden = false;
  }

  public hide(): void {
    this.element.hidden = true;
  }

  public dispose(): void {
    this.element.remove();
  }
}
