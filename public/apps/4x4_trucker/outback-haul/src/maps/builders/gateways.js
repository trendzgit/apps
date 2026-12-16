import {
  BoxGeometry, CanvasTexture, CylinderGeometry, Group, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, SRGBColorSpace,
} from 'three';
import { GANTRY_INSET, WORLD_MAPS, gatewayPoint, gatewaysFor, outward } from '../world.js';

/** Highway-style board: big title over a smaller line, both shrunk to fit. */
function boardTexture(title, subtitle, accent) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f3b32';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fit = (text, weight, start, min, maxWidth) => {
    let size = start;
    ctx.font = `${weight} ${size}px Arial, sans-serif`;
    while (ctx.measureText(text).width > maxWidth && size > min) {
      size -= 3;
      ctx.font = `${weight} ${size}px Arial, sans-serif`;
    }
  };
  ctx.fillStyle = '#f7f3e7';
  fit(title, 800, 100, 44, 930);
  ctx.fillText(title, canvas.width / 2, 108);
  ctx.fillStyle = accent;
  fit(subtitle, 700, 46, 26, 930);
  ctx.fillText(subtitle, canvas.width / 2, 196);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Overhead gantry across a border road, set GANTRY_INSET metres inside the map so a car passes under it just before
 * the crossing triggers. The face towards the border (seen by cars that have just arrived) welcomes them; the face
 * towards the map (seen by cars about to leave) names the next map.
 *
 * Local frame: +z points out of the map through the border, x runs across the road.
 */
export function addGatewayGantry(group, colliders, heightAt, {
  gate, bound, roadHalfWidth = 6, thisName, nextName, welcome = '', accent = '#d5b86f',
}) {
  const point = gatewayPoint(gate, bound);
  const out = outward(gate.side);
  const x = point.x - out.x * GANTRY_INSET;
  const z = point.z - out.z * GANTRY_INSET;
  const yaw = Math.atan2(out.x, out.z);

  const root = new Group();
  root.name = 'gateway-gantry';
  root.userData.gate = gate;
  root.position.set(x, heightAt(x, z), z);
  root.rotation.y = yaw;
  group.add(root);

  const half = roadHalfWidth + 1.8;      // posts stand just outside the road and its shoulder
  const beamY = 6.4;
  const steel = new MeshStandardMaterial({ color: 0x3a3f3d, roughness: 0.78, metalness: 0.3 });
  for (const side of [-1, 1]) {
    const post = new Mesh(new CylinderGeometry(0.26, 0.32, beamY + 0.6, 10), steel);
    post.position.set(side * half, (beamY + 0.6) / 2, 0);
    post.castShadow = post.receiveShadow = true;
    root.add(post);
    // posts are solid; the span between them is open
    colliders?.addCircle(x + side * half * Math.cos(yaw), z - side * half * Math.sin(yaw), 0.5);
  }
  const beam = new Mesh(new BoxGeometry(half * 2 + 0.9, 0.5, 0.6), steel);
  beam.position.set(0, beamY, 0);
  beam.castShadow = beam.receiveShadow = true;
  root.add(beam);

  // one solid sign box on the beam, a board on each of its two faces
  const boardWidth = Math.min(9.5, half * 2 - 1.2);
  const boardHeight = boardWidth / 4;
  const boxHeight = boardHeight + 0.4;
  const boxY = beamY + 0.25 + boxHeight / 2;
  const signBox = new Mesh(new BoxGeometry(boardWidth + 0.4, boxHeight, 0.5), steel);
  signBox.position.set(0, boxY, 0);
  signBox.castShadow = true;
  root.add(signBox);
  const faces = [
    { dir: 1, title: `WELCOME TO ${thisName.toUpperCase()}`, subtitle: welcome },
    { dir: -1, title: nextName.toUpperCase(), subtitle: 'NEXT MAP · BORDER AHEAD' },
  ];
  for (const { dir, title, subtitle } of faces) {
    const material = new MeshBasicMaterial({ map: boardTexture(title, subtitle, accent), toneMapped: false });
    const face = new Mesh(new PlaneGeometry(boardWidth, boardHeight), material);
    face.position.set(0, boxY, dir * 0.27);
    face.rotation.y = dir === 1 ? 0 : Math.PI;
    root.add(face);
  }
  return root;
}

/** Build a gantry for every gateway of a map. */
export function addMapGateways(group, colliders, heightAt, { mapId, bound, roadHalfWidth, accent }) {
  const me = WORLD_MAPS[mapId];
  return gatewaysFor(mapId).map((gate) => addGatewayGantry(group, colliders, heightAt, {
    gate, bound, roadHalfWidth, accent, thisName: me.name, nextName: WORLD_MAPS[gate.to].name, welcome: me.welcome,
  }));
}
