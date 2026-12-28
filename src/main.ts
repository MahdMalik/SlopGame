import * as Phaser from 'phaser';
import './style.css';
import type { Save } from './data/types.ts';
import { initMenu, mainMenu } from './ui/menu.ts';
import { show } from './ui/dom.ts';
import { CutsceneScene } from './scenes/CutsceneScene.ts';
import { GameScene } from './scenes/GameScene.ts';

let game: Phaser.Game | null = null;

function startGame(save: Save) {
  document.body.classList.add('playing');
  show();
  game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    backgroundColor: '#14110f',
    scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
    disableContextMenu: true, // right click is an attack
  });
  // Phaser is torn down between games so its key handling never touches the menu's text boxes.
  const quit = () => {
    game?.destroy(true);
    game = null;
    document.body.classList.remove('playing');
    mainMenu();
  };
  game.scene.add('cutscene', CutsceneScene);
  game.scene.add('game', GameScene);
  game.scene.start(save.seenIntro ? 'game' : 'cutscene', { save, quit });
}

initMenu(startGame);
