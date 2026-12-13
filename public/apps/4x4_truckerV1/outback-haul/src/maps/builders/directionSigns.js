import {
  BoxGeometry, CanvasTexture, CylinderGeometry, DoubleSide, Group, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace,
} from 'three';

const BOARD_W = 3.05;
const BOARD_H = 0.56;

function makeBoardTexture(label, arrow, accent = '#d5b86f') {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#18362f';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 7;
  ctx.strokeRect(5, 5, canvas.width - 10, canvas.height - 10);
  ctx.fillStyle = '#f7f3e7';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let fontSize = 43;
  ctx.font = `800 ${fontSize}px Arial, sans-serif`;
  while (ctx.measureText(label).width > 465 && fontSize > 25) {
    fontSize -= 1;
    ctx.font = `800 ${fontSize}px Arial, sans-serif`;
  }
  ctx.fillText(label, 28, 65, 470);
  ctx.textAlign = 'center';
  ctx.font = '900 61px Arial, sans-serif';
  ctx.fillStyle = accent;
  ctx.fillText(arrow || '→', 566, 64);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Add a roadside fingerpost with readable boards on both faces. Arrows are relative to the approaching road;
 * placement stays cosmetic and does not alter map boundaries or route transitions.
 */
export function addDirectionSignpost(group, heightAt, {
  x, z, yaw = 0, signs = [], accent = '#d5b86f', scale = 1,
} = {}) {
  if (!group || typeof heightAt !== 'function' || !Number.isFinite(x) || !Number.isFinite(z) || !signs.length) return null;

  const root = new Group();
  root.name = 'direction-signpost';
  root.position.set(x, heightAt(x, z), z);
  root.rotation.y = yaw;
  root.scale.setScalar(scale);
  group.add(root);

  const postMaterial = new MeshStandardMaterial({ color: 0x292c2b, roughness: 0.82, metalness: 0.14 });
  const boardMaterial = new MeshStandardMaterial({ color: 0x10251f, roughness: 0.72, metalness: 0.04 });
  const foot = new Mesh(new CylinderGeometry(0.13, 0.17, 0.16, 10), postMaterial);
  foot.position.y = 0.08;
  foot.castShadow = foot.receiveShadow = true;
  root.add(foot);
  const post = new Mesh(new CylinderGeometry(0.075, 0.095, 3.25, 10), postMaterial);
  post.position.y = 1.72;
  post.castShadow = post.receiveShadow = true;
  root.add(post);
  const cap = new Mesh(new CylinderGeometry(0.09, 0.09, 0.08, 10), postMaterial);
  cap.position.y = 3.36;
  cap.castShadow = cap.receiveShadow = true;
  root.add(cap);

  const rows = Math.min(signs.length, 4);
  const top = 2.88 + (rows - 1) * 0.06;
  signs.slice(0, rows).forEach((sign, index) => {
    const board = new Group();
    board.name = `direction-board-${index}`;
    board.position.set(0, top - index * 0.64, 0);
    root.add(board);

    const body = new Mesh(new BoxGeometry(BOARD_W, BOARD_H, 0.14), boardMaterial);
    body.castShadow = body.receiveShadow = true;
    board.add(body);
    const texture = makeBoardTexture(String(sign.label || '').toUpperCase(), sign.arrow || '→', accent);
    const faceMaterial = new MeshBasicMaterial({ map: texture, toneMapped: false, side: DoubleSide });
    const front = new Mesh(new PlaneGeometry(BOARD_W - 0.12, BOARD_H - 0.10), faceMaterial);
    front.position.z = 0.071;
    board.add(front);
    const back = new Mesh(new PlaneGeometry(BOARD_W - 0.12, BOARD_H - 0.10), faceMaterial);
    back.position.z = -0.071;
    back.rotation.y = Math.PI;
    board.add(back);
  });

  return root;
}
