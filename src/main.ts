import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import '@fontsource/barlow-condensed/500-italic.css';
import '@fontsource/share-tech-mono/400.css';
import './styles/base.css';
import './modules/MenuAndPatchManager/MenuAndPatchManager.css';
import './modules/TacticalScannerHUD/TacticalScannerHUD.css';
import './modules/WeaponArsenalManager/WeaponArsenalManager.css';
import { Game } from './core/Game';

function showFatal(message: string): void {
  const boot = document.getElementById('boot-screen');
  boot?.remove();
  const box = document.createElement('div');
  box.className = 'fatal-error';
  box.innerHTML = `<strong>ERREUR SYSTÈME</strong><p>${message}</p><small>WebGL 2 est requis pour la salle d'essai TRAUMA//LAB.</small>`;
  document.getElementById('app')?.appendChild(box);
}

try {
  const game = new Game();
  (window as unknown as { __game?: Game }).__game = game;
} catch (error) {
  console.error(error);
  showFatal(error instanceof Error ? error.message : String(error));
}
