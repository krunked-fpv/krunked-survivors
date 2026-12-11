import type { AudioSettings } from '../audio/settings.ts';

export interface AudioControlCallbacks {
  readonly onToggleMute: () => void;
  readonly onCycleMusic: () => void;
  readonly onCycleSfx: () => void;
}

export interface AudioControlRow {
  readonly element: HTMLElement;
  update(settings: AudioSettings): void;
}

const PIP_COUNT = 3;

function levelButton(action: string, label: string): string {
  return `
    <button type="button" class="audio-btn" data-audio="${action}">
      <span class="audio-label">${label}</span>
      <span class="audio-pips" aria-hidden="true">${'<i></i>'.repeat(PIP_COUNT)}</span>
    </button>`;
}

/** Three thumb-sized buttons: mute, music level, SFX level. Safe to re-parent between menus. */
export function createAudioControlRow(callbacks: AudioControlCallbacks): AudioControlRow {
  const element = document.createElement('div');
  element.className = 'audio-row';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Audio controls');
  element.innerHTML = `
    <button type="button" class="audio-btn" data-audio="mute">
      <span class="audio-label">SOUND</span>
      <span class="audio-state"></span>
    </button>
    ${levelButton('music', 'MUSIC')}
    ${levelButton('sfx', 'SFX')}
  `;
  const muteBtn = element.querySelector('[data-audio="mute"]') as HTMLButtonElement;
  const muteState = element.querySelector('.audio-state') as HTMLElement;
  const musicBtn = element.querySelector('[data-audio="music"]') as HTMLButtonElement;
  const sfxBtn = element.querySelector('[data-audio="sfx"]') as HTMLButtonElement;

  const bind = (btn: HTMLButtonElement, run: () => void): void => {
    btn.addEventListener('click', () => {
      run();
      // Never leave focus behind: Space/Enter belong to the game
      btn.blur();
    });
  };
  bind(muteBtn, callbacks.onToggleMute);
  bind(musicBtn, callbacks.onCycleMusic);
  bind(sfxBtn, callbacks.onCycleSfx);

  const paintLevel = (btn: HTMLButtonElement, name: string, level: number): void => {
    const lit = Math.ceil(level * PIP_COUNT - 0.01);
    btn.querySelectorAll('i').forEach((pip, i) => pip.classList.toggle('is-lit', i < lit));
    btn.classList.toggle('is-off', level <= 0);
    btn.setAttribute('aria-label', `${name} level ${level <= 0 ? 'off' : `${lit} of ${PIP_COUNT}`}`);
  };

  return {
    element,
    update(settings) {
      muteState.textContent = settings.muted ? 'OFF' : 'ON';
      muteBtn.classList.toggle('is-off', settings.muted);
      muteBtn.setAttribute('aria-pressed', settings.muted ? 'true' : 'false');
      muteBtn.setAttribute('aria-label', settings.muted ? 'Unmute sound' : 'Mute sound');
      paintLevel(musicBtn, 'Music', settings.music);
      paintLevel(sfxBtn, 'Sound effects', settings.sfx);
      element.classList.toggle('is-muted', settings.muted);
    },
  };
}
