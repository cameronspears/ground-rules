import './style.css';
import { Game } from './game';

const game = new Game(document.getElementById('app')!, { worker: !new URLSearchParams(location.search).has('oneThread') }); // (the rules on a thread of their own: see split.ts; ?oneThread runs them here, as before)
game.spread = true; // (a big war's rules step is worked through over the frames before the next is due: see Game.update)

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  game.update(dt);
  game.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
