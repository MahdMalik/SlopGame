import * as Phaser from 'phaser';
import './style.css';
import type { Save } from './data/types.ts';
import { initMenu, mainMenu } from './ui/menu.ts';
import { show } from './ui/dom.ts';
import { GameScene } from './scenes/GameScene.ts';
import { OpeningScene } from './scenes/OpeningScene.ts';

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
  game.scene.add('opening', OpeningScene);
  game.scene.add('game', GameScene);
  game.scene.start('game', { save, quit });
}

initMenu(startGame);
