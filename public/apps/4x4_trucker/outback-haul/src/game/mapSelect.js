import { $ } from '../util/dom.js';
import { MAPS } from '../maps/index.js';
import { gatewaysFor } from '../maps/world.js';
import { renderMapImage } from './minimap.js';
import { mapProgress } from './save.js';

/** Full-screen map chooser with a live-rendered overview thumbnail per map. */
export class MapSelect {
  constructor({ save, onPick }) {
    this.save = save;
    this.onPick = onPick;
    this.root = $('maps');
    this.list = $('mapList');
    this.hint = $('mapsClose');
    this.canClose = false;
    this.currentId = null;
    this.thumbs = new Map();

    // clicking the dimmed background (not a card) closes it, when there is a game to return to
    this.root.addEventListener('click', (e) => { if (this.canClose && !e.target.closest('.card')) this.hide(); });
  }

  _thumb(map) {
    if (!this.thumbs.has(map.id)) this.thumbs.set(map.id, renderMapImage(map, document.createElement('canvas'), 160));
    return this.thumbs.get(map.id);
  }

  show(currentId) {
    this.currentId = currentId;
    this.canClose = !!currentId;
    this.hint.style.display = this.canClose ? 'block' : 'none';
    this.list.innerHTML = '';
    for (const map of MAPS) {
      const card = document.createElement('div');
      card.className = 'card' + (map.id === currentId ? ' current' : '');
      card.tabIndex = 0;
      card.setAttribute('role', 'group');
      card.setAttribute('aria-label', map.name + ' map');
      const p = mapProgress(this.save, map.id);
      const canvas = this._thumb(map);
      const preview = document.createElement('canvas');
      preview.width = preview.height = 160;
      preview.getContext('2d').drawImage(canvas, 0, 0);
      const title = document.createElement('h2'); title.textContent = map.name;
      const tag = document.createElement('div'); tag.className = 'tag'; tag.textContent = map.tagline;
      const meta = document.createElement('div'); meta.className = 'meta';
      meta.textContent = 'Level ' + p.level + (p.earned ? ' · ' + p.earned + ' cr earned here' : ' · not played yet');
      card.append(preview, title, tag, meta);
      const gates = gatewaysFor(map.id);
      if (gates.length) { // which maps the roads out of this one lead to (free roam across the whole world)
        const roads = document.createElement('div');
        roads.className = 'meta roads';
        roads.textContent = '\u{1F6E3} Roads lead to ' + gates.map((g) => MAPS.find((m) => m.id === g.to)?.name || g.to).join(' \u00B7 ');
        card.append(roads);
      }
      const pick = (routeId = null) => { this.hide(); this.onPick(map, routeId); };
      card.onclick = () => pick();
      card.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === card) { e.preventDefault(); pick(); } };
      for (const route of map.routes || []) {
        const routeButton = document.createElement('button');
        routeButton.type = 'button';
        routeButton.className = 'route-pick';
        routeButton.textContent = '🏞 ' + route.name;
        routeButton.title = route.tagline || route.name;
        routeButton.setAttribute('aria-label', 'Start ' + route.name + ' route in ' + map.name);
        routeButton.addEventListener('click', (e) => { e.stopPropagation(); pick(route.id); });
        card.append(routeButton);
      }
      this.list.append(card);
    }
    this.root.style.display = 'flex';
  }

  hide() { this.root.style.display = 'none'; }
  get visible() { return this.root.style.display !== 'none'; }
}
