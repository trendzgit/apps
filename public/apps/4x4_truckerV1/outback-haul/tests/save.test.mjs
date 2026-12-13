import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.location = { search: '' };
globalThis.localStorage = {
  getItem: (key) => store.has(key) ? store.get(key) : null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};

const {
  loadSave, persist, mapProgress, normalizeSave, createSaveBackup, importSaveBackup,
} = await import('../src/game/save.js');

 test('v2 saves migrate without losing cash, owned vehicles or map levels', () => {
  const oldSave = {
    version: 2, cash: 845, owned: [1, 1, 0, 0],
    progress: { outback: { level: 4, earned: 620 }, farmland: { level: 2, earned: 225 } },
    lastMap: 'farmland',
  };
  const migrated = normalizeSave(oldSave, 4);
  assert.equal(migrated.version, 3);
  assert.equal(migrated.cash, 845);
  assert.deepEqual(migrated.owned, [true, true, false, false]);
  assert.deepEqual(migrated.progress.outback, { level: 4, earned: 620 });
  assert.equal(migrated.lastMap, 'farmland');
  assert.deepEqual(migrated.profile, { name: '', callsign: '' });
});

test('v1 saves migrate their legacy level and ownership fields', () => {
  const migrated = normalizeSave({ lv: 7, cash: 250, own: [1, 0, 1] }, 4);
  assert.equal(migrated.cash, 250);
  assert.deepEqual(migrated.owned, [true, false, true, false]);
  assert.deepEqual(migrated.progress.outback, { level: 7, earned: 0 });
});

test('session, profile and progress persist and reload', () => {
  const save = normalizeSave({
    cash: 360,
    owned: [1, 1, 0, 0],
    profile: { name: 'Road Runner', callsign: 'RR-7' },
    session: { mapId: 'outback', x: 124.25, z: -84.5, h: 1.25, vehicleIndex: 1, savedAt: 123456 },
    activeJob: { mapId: 'outback', aName: 'Dusty Creek', bName: 'Red Rock', picked: true, t: 135 },
    progress: { outback: { level: 3, earned: 220 } },
  }, 4);
  assert.equal(persist(save), true);
  const loaded = loadSave(4);
  assert.equal(loaded.profile.name, 'Road Runner');
  assert.equal(loaded.profile.callsign, 'RR-7');
  assert.deepEqual(loaded.session, save.session);
  assert.deepEqual(loaded.activeJob, save.activeJob);
  assert.equal(mapProgress(loaded, 'outback').level, 3);
});

test('backup round-trip imports player details and game progression', () => {
  const original = normalizeSave({
    cash: 1900,
    owned: [1, 1, 1, 0],
    profile: { name: 'Desert Driver', callsign: 'DD' },
    session: { mapId: 'river-ridge', x: -20, z: 35, h: 2.1, vehicleIndex: 2 },
    activeJob: { mapId: 'river-ridge', aName: 'River Camp', bName: 'Green Valley', picked: false, t: 0 },
    progress: { outback: { level: 6, earned: 900 } },
  }, 4);
  const backup = createSaveBackup(original);
  const target = normalizeSave(null, 4);
  importSaveBackup(target, backup, 4);
  assert.equal(target.cash, 1900);
  assert.equal(target.profile.name, 'Desert Driver');
  assert.deepEqual(target.session, original.session);
  assert.deepEqual(target.activeJob, original.activeJob);
  assert.deepEqual(target.progress.outback, original.progress.outback);
});

test('unrecognized JSON is rejected as a save backup', () => {
  const target = normalizeSave(null, 4);
  assert.throws(() => importSaveBackup(target, { hello: 'world' }, 4), /valid Outback Haul save/);
});
