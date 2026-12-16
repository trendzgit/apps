import { Group, SpotLight } from 'three';
import { LOW_QUALITY } from '../config.js';
import { $ } from '../util/dom.js';
import { disposeTree } from '../util/dispose.js';
import { createStage } from '../engine/stage.js';
import { createPerformanceHud } from '../engine/performanceHud.js';
import { Atmosphere } from '../engine/atmosphere.js';
import { PhysicsWorld } from '../engine/physics.js';
import { VehiclePhysics } from '../engine/vehiclePhysics.js';
import { DriverAssist } from '../engine/driverAssist.js';
import { createHazardProbe } from '../engine/hazards.js';
import { ColliderGrid, resolveColliders } from '../engine/colliders.js';
import { EngineAudio } from '../engine/audio.js';
import { DustParticles } from '../engine/particles.js';
import { VEHICLES, createStreetVehicleDef } from '../vehicles/vehicleDefs.js';
import { createVehicleVisual, tryLoadGlb } from '../vehicles/vehicleModels.js';
import { createCockpit } from '../vehicles/cockpit.js?v=emblem-d1-20261213';
import { MAPS, getMap } from '../maps/index.js';
import { MAP_LINKS, edgeCrossed, arrivalPoint, drivableArrival, gateStart } from '../maps/edges.js';
import { gatewaysFor } from '../maps/world.js';
import { loadSave, persist, mapProgress } from './save.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Minimap } from './minimap.js';
import { CameraRig } from './cameraRig.js';
import { CharacterController } from './characterController.js';
import { JobSystem } from './jobs.js';
import { MapSelect } from './mapSelect.js';
import { TrafficSystem } from '../traffic/trafficSystem.js';
import { PedestrianSystem } from '../pedestrians/pedestrianSystem.js';
import { StandingVehicles } from './standingVehicles.js';
import { initCloudSave } from './cloudSave.js';

/** Wires every system together and runs the main loop. */
export function createGame() {
  const params = new URLSearchParams(location.search);
  const stage = createStage();
  const performanceHud = createPerformanceHud(stage.renderer, { benchmark: params.has('bench'), scene: stage.scene });
  const atmosphere = new Atmosphere(stage);
  const physics = new PhysicsWorld();
  const vehiclePhysics = new VehiclePhysics(physics);
  const colliders = new ColliderGrid();
  // Calm drive: smooth steering/pedals, cruise control (V), lane centring (K). ?comfort=0 restores raw key steering.
  const assist = new DriverAssist({ onEvent: (message) => hud.toast(message), comfort: params.get('comfort') !== '0' });
  const audio = new EngineAudio();
  const dust = new DustParticles(stage.scene);
  const hud = new Hud();
  const input = new Input();
  const minimap = new Minimap();
  let navPlayer = null; // latest player state, for the map on the in-car screen
  /** Paints the dashboard screen's map: a square, heading-up view with a little more range than the HUD circle. */
  const navDraw = (ctx, size) => { if (navPlayer) minimap.drawInto(ctx, size, navPlayer, jobs.job, { range: 190, headingUp: true, shape: 'square' }); };
  const cameraRig = new CameraRig(stage);
  const character = new CharacterController(stage.scene);
  const save = loadSave(VEHICLES.length);
  const jobs = new JobSystem({ scene: stage.scene, hud, save });
  const mapSelect = new MapSelect({ save, onPick: (m, routeId) => loadMap(m, routeId) });

  /** The vehicle's live state, written by VehiclePhysics each frame. */
  const state = { x: 0, z: 0, h: 0, v: 0, y: 0, ss: 0, hit: 0, land: 0, air: false };
  let map = null, mapGroup = null, mapRuntime = null, mapSpawn = null, vehicleIndex = 0, visual = null, loading = false;
  let traffic = null, peds = null;
  // Cloud save (Cloudflare D1): dormant unless /api answers; guests keep using localStorage.
  initCloudSave(save, {
    vehicleCount: VEHICLES.length,
    toast: (m) => hud.toast(m),
    onChange: () => { if (map) hud.setStats(mapProgress(save, map.id).level, save.cash); },
  });
  const hazardProbe = createHazardProbe({
    colliders, getTraffic: () => traffic, getPeds: () => peds, getStanding: () => standing.getList(),
  });
  let dynamics = [], footDynamics = []; // moving/standing obstacles for the driven car, and for the character on foot
  let activeVehicleDef = VEHICLES[0];
  const parkedVehicles = [];
  const streetDrivers = [];
  const doorAnimations = [];
  const pedestrianLooks = [
    { skin: 0xc98f68, shirt: 0x315b73, trousers: 0x303944, hair: 0x29231f, shoes: 0x262321, height: 1.0 },
    { skin: 0x8e5d42, shirt: 0x8b3d32, trousers: 0x263f35, hair: 0x171412, shoes: 0x292725, cap: 0xd2a13a, height: 0.96 },
    { skin: 0xe0b18b, shirt: 0x547a43, trousers: 0x414b5a, hair: 0x6b4930, shoes: 0x252525, bag: 0x9d6b34, height: 1.06 },
    { skin: 0x9a674d, shirt: 0x674e87, trousers: 0x262b35, hair: 0x24201e, shoes: 0x35312e, cap: 0x253c56, height: 1.02 },
    { skin: 0xd5a27d, shirt: 0xb67a2b, trousers: 0x454545, hair: 0x4a3023, shoes: 0x1f242b, bag: 0x435b68, height: 0.93 },
  ];
  let gameMode = 'vehicle'; // vehicle | foot | entering | exiting
  const playerInfo = { x: 0, z: 0, h: 0, v: 0, length: 4.4, width: 1.8 };

  const activePlayer = () => gameMode === 'vehicle' ? state : character.state;
  const vehicleObstacle = () => [
    { x: state.x, z: state.z, h: state.h, length: activeVehicleDef.length, width: activeVehicleDef.width },
    ...parkedVehicles.map((parked) => ({ x: parked.state.x, z: parked.state.z, h: parked.state.h, length: parked.def.length, width: parked.def.width })),
  ];

  // Cars the player has left standing (parked ones, and the one just exited) are solid for the driven car and for AI traffic.
  const standing = new StandingVehicles(() => {
    const list = parkedVehicles.map((p) => ({ x: p.state.x, z: p.state.z, h: p.state.h, length: p.def.length, width: p.def.width }));
    if (gameMode !== 'vehicle') list.push({ x: state.x, z: state.z, h: state.h, length: activeVehicleDef.length, width: activeVehicleDef.width });
    return list;
  });

  function animateDoor(targetVisual, seat, open, duration = 0.26, delay = 0) {
    const door = targetVisual?.doorRig?.[seat];
    if (!door) return;
    // A new opening starts a fresh sequence. A delayed close is queued alongside it
    // and must not cancel the opening tween before it has had a chance to run.
    if (open || delay <= 0) {
      for (let i = doorAnimations.length - 1; i >= 0; i--) {
        if (doorAnimations[i].door === door) doorAnimations.splice(i, 1);
      }
    }
    doorAnimations.push({
      door,
      from: open ? door.rotation.y : (delay > 0 ? door.userData.openAngle : door.rotation.y),
      to: open ? door.userData.openAngle : 0,
      elapsed: 0,
      delay: Math.max(0, delay),
      duration: Math.max(0.08, duration),
    });
  }

  function updateDoorAnimations(dt) {
    for (let i = doorAnimations.length - 1; i >= 0; i--) {
      const track = doorAnimations[i];
      if (!track.door.parent) { doorAnimations.splice(i, 1); continue; }
      track.elapsed += dt;
      if (track.elapsed < track.delay) continue;
      const p = Math.min(1, (track.elapsed - track.delay) / track.duration);
      const eased = p * p * (3 - 2 * p);
      track.door.rotation.y = track.from + (track.to - track.from) * eased;
      if (p >= 1) doorAnimations.splice(i, 1);
    }
  }

  // ---- vehicles ---------------------------------------------------------------------------
  function selectVehicle(index) {
    vehicleIndex = index % VEHICLES.length;
    const def = VEHICLES[vehicleIndex];
    activeVehicleDef = def;
    assist.reset();
    if (visual) {
      doorAnimations.length = 0;
      stage.scene.remove(visual.group);
      cameraRig.setCockpit(visual.cockpit, null);
      disposeTree(visual.group);
      if (visual.cockpit) disposeTree(visual.cockpit);
    }
    visual = createVehicleVisual(def);
    stage.scene.add(visual.group);

    const lamp = new SpotLight(0xfff1d0, 0, 80, 0.5, 0.6, 1);
    lamp.position.set(0, 0.9, 1.8);
    lamp.target.position.set(0, 0, 14);
    visual.group.add(lamp, lamp.target);
    visual.lamp = lamp;

    tryLoadGlb(def, visual, stage.renderer);
    visual.cockpit = createCockpit(def, navDraw, cameraRig.mirrorTextures);
    cameraRig.setCockpit(null, visual.cockpit);
    hud.setVehicle(def.name);
    vehiclePhysics.spawn(def, state.x, map.heightAt(state.x, state.z) + 1.4, state.z, state.h);
    hud.setLowRange(false);
  }

  function removeCockpit(target) {
    if (!target?.cockpit) return;
    cameraRig.setCockpit(target.cockpit, null);
    disposeTree(target.cockpit);
    target.cockpit = null;
  }

  /** Keep the previous player car parked in the world when a street car is taken. */
  function parkCurrentVisual() {
    if (!visual) return;
    removeCockpit(visual);
    parkedVehicles.push({
      visual,
      def: activeVehicleDef,
      state: { ...state },
    });
    visual = null;
  }

  function createDrivingVisual(def, { loadModel = true } = {}) {
    const nextVisual = createVehicleVisual(def);
    stage.scene.add(nextVisual.group);
    const lamp = new SpotLight(0xfff1d0, 0, 80, 0.5, 0.6, 1);
    lamp.position.set(0, 0.9, 1.8);
    lamp.target.position.set(0, 0, 14);
    nextVisual.group.add(lamp, lamp.target);
    nextVisual.lamp = lamp;
    if (loadModel && (def.model || def.modelUrl)) tryLoadGlb(def, nextVisual, stage.renderer);
    nextVisual.cockpit = createCockpit(def, navDraw, cameraRig.mirrorTextures);
    cameraRig.setCockpit(null, nextVisual.cockpit);
    return nextVisual;
  }

  function activateStreetVehicle(stolen) {
    parkCurrentVisual();
    assist.reset();
    const def = createStreetVehicleDef(stolen);
    activeVehicleDef = def;
    visual = createDrivingVisual(def);
    Object.assign(state, {
      x: stolen.x, z: stolen.z, h: stolen.h, v: 0, ss: 0,
      y: map.heightAt(stolen.x, stolen.z), hit: 0, land: 0, air: false,
    });
    // Keep the visual at the traffic car's world position throughout the enter animation;
    // VehiclePhysics takes over the pose on the first driving frame after the transition.
    visual.group.position.set(state.x, state.y, state.z);
    visual.group.rotation.set(0, state.h, 0);
    vehiclePhysics.spawn(def, state.x, state.y + 1.4, state.z, state.h);
    hud.setVehicle(def.name);
    return visual;
  }

  function activateParkedVehicle(index) {
    if (index < 0 || index >= parkedVehicles.length) return false;
    parkCurrentVisual();
    assist.reset();
    const parked = parkedVehicles.splice(index, 1)[0];
    visual = parked.visual;
    activeVehicleDef = parked.def;
    Object.assign(state, parked.state);
    visual.cockpit = createCockpit(activeVehicleDef, navDraw, cameraRig.mirrorTextures);
    cameraRig.setCockpit(null, visual.cockpit);
    vehiclePhysics.spawn(activeVehicleDef, state.x, map.heightAt(state.x, state.z) + 1.4, state.z, state.h);
    hud.setVehicle(activeVehicleDef.name);
    return true;
  }

  function findNearestParkedVehicle(point, maxDistance = 5.6) {
    let bestIndex = -1, bestDistance = maxDistance;
    parkedVehicles.forEach((parked, index) => {
      const d = Math.hypot(point.x - parked.state.x, point.z - parked.state.z);
      if (d < bestDistance) { bestDistance = d; bestIndex = index; }
    });
    return bestIndex >= 0 ? { index: bestIndex, distance: bestDistance } : null;
  }

  function spawnStreetOccupants(stolen, targetVisual) {
    const seats = [
      { id: 'driver', side: -1, localX: -0.22, localZ: 0.34 },
      { id: 'passenger', side: 1, localX: 0.22, localZ: 0.34 },
      { id: 'rearDriver', side: -1, localX: -0.22, localZ: -0.56 },
      { id: 'rearPassenger', side: 1, localX: 0.22, localZ: -0.56 },
    ];
    const available = stolen.type >= 2 ? seats.slice(0, 2) : seats;
    const count = Math.max(1, Math.min(available.length, stolen.occupants || 1));
    const c = Math.cos(stolen.h), sn = Math.sin(stolen.h);

    for (let i = 0; i < count; i++) {
      const seat = available[i];
      const npc = new CharacterController(stage.scene, pedestrianLooks[(Math.random() * pedestrianLooks.length) | 0]);
      const x = stolen.x + c * seat.localX + sn * seat.localZ;
      const z = stolen.z - sn * seat.localX + c * seat.localZ;
      const outwardX = c * seat.side;
      const outwardZ = -sn * seat.side;
      npc.teleport(x, z, Math.atan2(outwardX, outwardZ), map);
      npc.startAction('exit', {
        duration: 0.72 + i * 0.08,
        moveX: outwardX * 1.18,
        moveZ: outwardZ * 1.18,
      });
      animateDoor(targetVisual, seat.id, true, 0.22, i * 0.08);
      animateDoor(targetVisual, seat.id, false, 0.24, 1.05 + i * 0.08);
      streetDrivers.push({
        npc, age: 0,
        escape: {
          x: outwardX * 0.72 + sn * 0.32,
          y: outwardZ * 0.72 + c * 0.32,
        },
      });
    }
  }

  function updateStreetDrivers(dt) {
    for (let i = streetDrivers.length - 1; i >= 0; i--) {
      const driver = streetDrivers[i];
      driver.age += dt;
      if (driver.npc.action) driver.npc.updateAction(dt, map);
      else if (driver.age < 5.4) {
        driver.npc.update(dt, driver.escape, 0, map, colliders, footDynamics, vehicleObstacle(), true);
      } else {
        stage.scene.remove(driver.npc.root);
        disposeTree(driver.npc.root);
        streetDrivers.splice(i, 1);
      }
    }
  }

  function clearParkedVehicles() {
    doorAnimations.length = 0;
    for (const parked of parkedVehicles) {
      stage.scene.remove(parked.visual.group);
      removeCockpit(parked.visual);
      disposeTree(parked.visual.group);
    }
    parkedVehicles.length = 0;
    for (const driver of streetDrivers) {
      stage.scene.remove(driver.npc.root);
      disposeTree(driver.npc.root);
    }
    streetDrivers.length = 0;
  }

  /** Called by the pedestrian system when the driven car knocks someone down. */
  function onPedestrianHit(speed) {
    const fine = peds.fine;
    save.cash = Math.max(0, save.cash - fine);
    persist(save);
    hud.setStats(mapProgress(save, map.id).level, save.cash);
    hud.toast('Careful! You hit a pedestrian: -' + fine + ' cr');
    audio.thud(Math.min(10, speed));
    cameraRig.bump(Math.min(8, speed * 0.6));
  }

  // ---- maps -------------------------------------------------------------------------------
  function unloadMap() {
    clearParkedVehicles();
    if (!mapGroup) return;
    stage.scene.remove(mapGroup);
    disposeTree(mapGroup);
    colliders.clear();
    physics.clearMapBodies();
    mapGroup = mapRuntime = null;
    mapSpawn = null;
    traffic = peds = null;
    dynamics = footDynamics = [];
    jobs.cancel(true);
  }

  // Driving off a linked edge loads the neighbouring map and places the car on its matching edge.
  function travelTo(side) {
    const next = MAPS.find((m) => m.id === MAP_LINKS[map.id]?.[side]);
    if (!next) return;
    const arrival = drivableArrival(next, arrivalPoint(side, next.bound, state.x, state.z), side);
    arrival.h = state.h;
    // Keep rolling: the car arrives at the speed it left at, with cruise control and lane assist as they were.
    arrival.carry = { v: state.v, cruise: assist.cruiseOn ? assist.setSpeed : 0, lka: assist.lkaOn, from: map.name };
    hud.toast('Driving into ' + next.name + '…');
    loadMap(next, null, arrival);
  }

  /** Restore what a border crossing carries over (called once the new map's vehicle has been spawned). */
  function applyCarry(arrival) {
    const { v, cruise, lka } = arrival.carry;
    vehiclePhysics.chassis.velocity.set(Math.sin(arrival.h) * v, 0, Math.cos(arrival.h) * v);
    state.v = v;
    if (cruise) assist.toggleCruise(cruise);
    if (lka) assist.toggleLane(map.laneGuide || null);
  }

  function loadMap(next, routeId = null, arrival = null) {
    const selectedRoute = (next.routes || []).find((route) => route.id === routeId) || null;
    const selectedSpawn = selectedRoute?.spawn || next.spawn;
    loading = true;
    $('loadingText').textContent = 'Loading ' + next.name + '…';
    $('loading').style.display = 'flex';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      unloadMap();
      map = next;
      mapSpawn = selectedSpawn;
      physics.setTerrain(map.heightAt, map.size, map.physicsDivisions);
      mapGroup = new Group();
      mapGroup.userData.renderer = stage.renderer;
      stage.scene.add(mapGroup);
      mapRuntime = map.build({ group: mapGroup, colliders, low: LOW_QUALITY, physics }) || {};
      atmosphere.configure(map.atmosphere);
      minimap.setMap(map);
      jobs.setMap(map);
      dust.clear();

      gameMode = 'vehicle';
      character.setVisible(false);
      character.action = null;
      cameraRig.setOnFoot(false);
      hud.setMode('vehicle');
      hud.setInteract('🚶 Exit · E', false);

      const prog = mapProgress(save, map.id);
      hud.setMapName(selectedRoute ? selectedRoute.name : map.name);
      hud.setHomeLabel(selectedSpawn.name || map.spawn.name);
      hud.setStats(prog.level, save.cash);
      hud.hideJob();
      hud.hideLevelComplete();
      save.lastMap = map.id;
      persist(save);

      const placement = arrival || selectedSpawn;
      Object.assign(state, { x: placement.x, z: placement.z, h: placement.h, v: 0, ss: 0 });
      if (!save.owned[vehicleIndex]) vehicleIndex = save.owned.findIndex(Boolean);
      selectVehicle(vehicleIndex);
      hud.setLowRange(false);
      if (arrival?.carry) applyCarry(arrival);
      // ?traffic=N / ?peds=N override the counts (0 = none); low quality uses fewer by default
      const scale = LOW_QUALITY ? 0.6 : 1;
      const amount = (name, base) => (params.has(name) ? Math.max(0, parseInt(params.get(name), 10) || 0) : Math.round((base ?? 0) * scale));
      if (map.traffic) {
        traffic = new TrafficSystem({
          config: { ...map.traffic, count: amount('traffic', map.traffic.count) },
          group: mapGroup, colliders, onHonk: (d) => audio.honk(d),
        });
        traffic.statics = standing;
        Object.assign(playerInfo, { x: state.x, z: state.z, h: state.h, v: 0 });
        traffic.populate(playerInfo);
        const pedCount = map.pedestrians ? amount('peds', map.pedestrians.count) : 0;
        if (pedCount > 0) {
          peds = new PedestrianSystem({
            config: { ...map.traffic, ...map.pedestrians, count: pedCount },
            traffic, group: mapGroup, colliders, onHit: onPedestrianHit,
          });
          peds.populate(playerInfo);
          traffic.peds = peds;
        }
      }
      dynamics = [traffic, peds, standing].filter(Boolean);
      footDynamics = [traffic, peds].filter(Boolean);
      hud.toast(arrival?.carry
        ? 'Welcome to ' + map.name + ' · you drove in from ' + arrival.carry.from
        : 'Free roam. Stop and press E to exit; press E beside your vehicle to enter.');
      $('loading').style.display = 'none';
      loading = false;
    }));
  }

  // Pressing against a map edge that has no gateway: say so (at most every 6 s) instead of just stopping dead.
  let lastBoundaryNotice = 0;
  function boundaryNotice() {
    if (Math.max(Math.abs(state.x), Math.abs(state.z)) < map.bound - 1.5 || Math.abs(state.v) < 1) return;
    const now = performance.now();
    if (now - lastBoundaryNotice < 6000) return;
    lastBoundaryNotice = now;
    hud.toast('End of the map. Follow the main roads to a gateway to reach the next map.');
  }

  // ---- on-foot / vehicle interaction -------------------------------------------------------
  function findExitPoint(def) {
    const c = Math.cos(state.h), s = Math.sin(state.h);
    const options = [
      { x: -(def.width / 2 + 0.88), z: -0.18, side: -1, forward: 0 },
      { x: def.width / 2 + 0.88, z: -0.18, side: 1, forward: 0 },
      { x: 0, z: -(def.length / 2 + 1.05), side: 0, forward: -1 },
      { x: 0, z: def.length / 2 + 1.05, side: 0, forward: 1 },
    ];
    for (const o of options) {
      const x = state.x + c * o.x + s * o.z;
      const z = state.z - s * o.x + c * o.z;
      if (Math.abs(x) > map.bound - 1 || Math.abs(z) > map.bound - 1) continue;
      const test = { x, z }, vel = { x: 0, z: 0 };
      resolveColliders(colliders, test, vel, 0.38, state.h, 0);
      if (Math.hypot(test.x - x, test.z - z) > 0.1) continue;
      if (traffic) {
        const trafficTest = { x, z }, trafficVel = { x: 0, z: 0 };
        traffic.resolve(trafficTest, trafficVel, 0.38, state.h, 0);
        if (Math.hypot(trafficTest.x - x, trafficTest.z - z) > 0.1) continue;
      }
      const awayLocalX = o.side ? o.side * 0.55 : 0;
      const awayLocalZ = o.forward ? o.forward * 0.55 : 0;
      return {
        x, z,
        moveX: c * awayLocalX + s * awayLocalZ,
        moveZ: -s * awayLocalX + c * awayLocalZ,
        door: o.side < 0 ? 'driver' : (o.side > 0 ? 'passenger' : 'driver'),
      };
    }
    return null;
  }

  // Move the pedestrian to the driver's door during the enter animation instead of
  // making a vehicle takeover happen from several metres away.
  function startVehicleEntry(def = activeVehicleDef) {
    const c = Math.cos(state.h), s = Math.sin(state.h);
    const localX = -(def.width / 2 + 0.72);
    const localZ = -0.12;
    const doorX = state.x + c * localX + s * localZ;
    const doorZ = state.z - s * localX + c * localZ;
    const dx = doorX - character.state.x;
    const dz = doorZ - character.state.z;
    const distance = Math.hypot(dx, dz);
    const duration = Math.max(0.72, Math.min(1.25, distance / 5.8));
    if (distance > 0.08) {
      character.state.h = Math.atan2(dx, dz);
      character.root.rotation.y = character.state.h;
    }
    character.startAction('enter', { duration, moveX: dx, moveZ: dz });
    animateDoor(visual, 'driver', true, 0.22);
    animateDoor(visual, 'driver', false, 0.24, duration + 0.12);
  }

  function interact() {
    if (!map || loading || mapSelect.visible || gameMode === 'entering' || gameMode === 'exiting') return;
    const def = activeVehicleDef;
    if (gameMode === 'vehicle') {
      if (Math.abs(state.v) > 0.7) {
        hud.toast('Bring the vehicle to a stop before exiting');
        return;
      }
      const exit = findExitPoint(def);
      if (!exit) {
        hud.toast('No clear space to exit. Move the vehicle first');
        return;
      }
      vehiclePhysics.park();
      assist.reset();
      audio.park();
      character.teleport(exit.x, exit.z, state.h, map);
      character.startAction('exit', { duration: 0.72, moveX: exit.moveX, moveZ: exit.moveZ });
      animateDoor(visual, exit.door || 'driver', true, 0.22);
      animateDoor(visual, exit.door || 'driver', false, 0.24, 0.92);
      gameMode = 'exiting';
      cameraRig.setOnFoot(true, character.state, visual);
      hud.setMode('foot');
      hud.toast('Sprint is automatic. Hold Ctrl (or WALK on mobile) to slow down. Press C to switch shoulder / high camera, or E beside a street car to take it.');
      return;
    }

    const point = character.state;
    const street = traffic?.findNearestVehicle(point, 5.6);
    const parked = findNearestParkedVehicle(point, 5.6);
    const ownDistance = Math.hypot(point.x - state.x, point.z - state.z);

    // Take the closest eligible vehicle. Street traffic is removed from its lane, its occupants
    // exit through their assigned doors, and the vehicle becomes player-controlled.
    let choice = { kind: 'current', distance: ownDistance };
    if (parked && parked.distance < choice.distance) choice = { kind: 'parked', ...parked };
    if (street && street.distance < choice.distance) choice = { kind: 'street', ...street };

    if (choice.distance > 5.6) {
      hud.toast('Get closer to a vehicle. Press E to enter or take it.');
      return;
    }

    if (choice.kind === 'street') {
      const stolen = traffic?.takeVehicle(choice.car);
      if (!stolen) return hud.toast('That vehicle is no longer available');
      const takenVisual = activateStreetVehicle(stolen);
      spawnStreetOccupants(stolen, takenVisual);
      startVehicleEntry(activeVehicleDef);
      gameMode = 'entering';
      hud.setInteract('Taking vehicle…', false);
      hud.toast((stolen.occupants > 1 ? 'Occupants got out. ' : 'Driver got out. ') + 'Vehicle taken!');
      return;
    }

    if (choice.kind === 'parked') {
      if (!activateParkedVehicle(choice.index)) return;
      startVehicleEntry(activeVehicleDef);
      gameMode = 'entering';
      hud.setInteract('Entering…', false);
      hud.toast('Getting into your parked vehicle');
      return;
    }

    if (ownDistance > 4.2) {
      hud.toast('Move closer to your vehicle to enter');
      return;
    }
    startVehicleEntry(activeVehicleDef);
    gameMode = 'entering';
    hud.setInteract('Entering…', false);
    hud.toast('Entering vehicle…');
  }

  // ---- actions ----------------------------------------------------------------------------
  const goHome = () => {
    if (!map) return;
    if (gameMode !== 'vehicle') {
      hud.toast('Enter your vehicle before returning home');
      return;
    }
    const s = mapSpawn || map.spawn;
    Object.assign(state, { x: s.x, z: s.z, h: s.h, v: 0 });
    vehiclePhysics.teleport(s.x, map.heightAt(s.x, s.z) + 1.4, s.z, s.h);
  };

  input.bindActions({
    switchVehicle() {
      if (!map) return;
      if (gameMode !== 'vehicle') return hud.toast('Enter your vehicle to switch vehicles');
      let i = vehicleIndex;
      do i = (i + 1) % VEHICLES.length; while (!save.owned[i]);
      selectVehicle(i);
      hud.toast(VEHICLES[vehicleIndex].name);
    },
    buyVehicle() {
      if (!map) return;
      if (gameMode !== 'vehicle') return hud.toast('Enter your vehicle before using the vehicle shop');
      const i = save.owned.indexOf(0);
      if (i < 0) return hud.toast('All vehicles owned');
      const def = VEHICLES[i];
      if (save.cash < def.cost) return hud.toast(def.name + ': ' + def.cost + ' cr to unlock (you have ' + save.cash + ')');
      save.cash -= def.cost;
      save.owned[i] = 1;
      selectVehicle(i);
      persist(save);
      hud.setStats(mapProgress(save, map.id).level, save.cash);
      hud.toast(def.name + ' unlocked');
    },
    toggleJob() { if (map) jobs.toggle(activePlayer()); },
    goHome,
    cycleCamera() {
      if (gameMode !== 'vehicle') {
        if (cameraRig.onFoot) return hud.toast(cameraRig.toggleFootCamera());
        return hud.toast('Camera toggle is available while on foot or driving');
      }
      hud.toast(cameraRig.cycle());
    },
    toggleMute() { $('mu').textContent = audio.toggleMute() ? '🔇' : '🔊'; },
    toggleCruise() {
      if (gameMode !== 'vehicle') return hud.toast('Cruise control works while driving');
      assist.toggleCruise(state.v);
    },
    cruiseUp() { if (gameMode === 'vehicle') assist.adjustCruise(5); },
    cruiseDown() { if (gameMode === 'vehicle') assist.adjustCruise(-5); },
    toggleLane() {
      if (gameMode !== 'vehicle') return hud.toast('Lane assist works while driving');
      assist.toggleLane(map.laneGuide || null);
    },
    toggleLowRange() {
      if (gameMode !== 'vehicle') return hud.toast('Enter the vehicle to change range');
      if (Math.abs(state.v) > 2.2) return hud.toast('Slow below 8 km/h before shifting range');
      const enabled = vehiclePhysics.setLowRange(!vehiclePhysics.lowRange);
      hud.setLowRange(enabled);
      hud.toast(enabled ? '4L engaged · more crawl torque, lower speed' : '4H engaged · normal range');
    },
    interact,
    openMaps() {
      if (loading) return;
      if (mapSelect.visible) { if (mapSelect.canClose) mapSelect.hide(); } else mapSelect.show(map && map.id);
    },
  });

  $('nx').onclick = () => { hud.hideLevelComplete(); jobs.start(activePlayer()); };
  $('fr').onclick = () => hud.hideLevelComplete();

  // ---- frame ------------------------------------------------------------------------------
  function update(dt) {
    const def = activeVehicleDef;
    let player = activePlayer();

    if (gameMode === 'vehicle') {
      const surface = map.surfaces[map.surfaceAt(state.x, state.z)];
      const drive = assist.update(dt, {
        input: input.drive, state, def, surface, lowRange: vehiclePhysics.lowRange, guide: map.laneGuide || null, hazard: hazardProbe,
      });
      const throttle = drive.th;
      vehiclePhysics.step(def, visual, state, drive, surface, dt, colliders, map, dynamics);
      const crossed = edgeCrossed(map.id, map.bound, state.x, state.z);
      if (crossed && !loading) travelTo(crossed);
      else if (!crossed) boundaryNotice();
      if (state.hit > 2 || state.land > 3) {
        const force = Math.max(state.hit, state.land);
        audio.thud(force);
        cameraRig.bump(force);
        if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(Math.min(80, force * 6));
      }
      audio.update(def, state, throttle, surface);
      const assistInfo = assist.info;
      hud.setAssist(assistInfo);
      cameraRig.update(dt, { def, visual, state, surface, heightAt: map.heightAt, throttle, assist: assistInfo, clock: atmosphere.clockText });
      const forwardX = Math.sin(state.h), forwardZ = Math.cos(state.h);
      const rightX = Math.cos(state.h), rightZ = -Math.sin(state.h);
      const rearAxle = def.length * (def.wheelFactor ?? 0.32);
      const halfTrack = def.width * 0.38;
      const rearWheelEmitters = [-1, 1].map((side) => ({
        x: state.x - forwardX * rearAxle + rightX * halfTrack * side,
        z: state.z - forwardZ * rearAxle + rightZ * halfTrack * side,
        y: state.y + 0.16,
      }));
      dust.update(
        dt,
        state.x - forwardX * def.length / 2,
        state.z - forwardZ * def.length / 2,
        state.y,
        surface.dust,
        state.air ? 0 : state.v,
        rearWheelEmitters,
      );
    } else {
      if (gameMode === 'foot') {
        character.update(dt, input.movement, cameraRig.movementYaw, map, colliders, footDynamics, vehicleObstacle(), !input.held.walk || !!input.held.run);
      } else {
        const finished = character.updateAction(dt, map);
        if (finished) {
          if (gameMode === 'entering') {
            gameMode = 'vehicle';
            cameraRig.setOnFoot(false);
            hud.setMode('vehicle');
            hud.toast('Back in the driver seat');
          } else if (gameMode === 'exiting') {
            gameMode = 'foot';
          }
        }
      }
      player = character.state;
      cameraRig.updateOnFoot(dt, player, map.heightAt, colliders, mapGroup?.userData.cameraObstacles);
    }

    updateStreetDrivers(dt);
    updateDoorAnimations(dt);
    player = activePlayer();
    if (traffic) {
      if (gameMode === 'vehicle') {
        Object.assign(playerInfo, { x: state.x, z: state.z, h: state.h, v: state.v, length: def.length, width: def.width });
      } else {
        Object.assign(playerInfo, { x: player.x, z: player.z, h: player.h, v: player.v, length: 0.8, width: 0.7 });
      }
      traffic.update(dt, playerInfo);
      peds?.update(dt, playerInfo);
    }

    atmosphere.update(dt, player);
    visual.lamp.intensity = atmosphere.night * 1.6;
    traffic?.setNight(atmosphere.night);
    mapRuntime?.update?.(dt, {
      night: atmosphere.night, camera: stage.camera,
      player: state, vehicle: activeVehicleDef, gameMode,
    });

    hud.setClock(atmosphere.clockText);
    hud.setSpeed(Math.round(Math.abs(player.v) * 3.6));
    navPlayer = player;
    minimap.draw(player, jobs.job);
    jobs.update(dt, player, map.heightAt);

    if (gameMode === 'vehicle') {
      hud.setInteract('🚶 Exit · E', Math.abs(state.v) <= 0.7);
    } else if (gameMode === 'foot') {
      const street = traffic?.findNearestVehicle(character.state, 5.6);
      const parked = findNearestParkedVehicle(character.state, 5.6);
      const ownDistance = Math.hypot(character.state.x - state.x, character.state.z - state.z);
      if (street && street.distance < Math.min(ownDistance, parked?.distance ?? Infinity)) {
        hud.setInteract('🚗 Take car · E', true);
      } else if (parked && parked.distance < ownDistance) {
        hud.setInteract('🚙 Enter parked · E', true);
      } else {
        hud.setInteract('🚙 Enter · E', ownDistance <= 4.2);
      }
    } else {
      hud.setInteract('…', false);
    }
  }

  let last = performance.now();
  (function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!map || loading) return;
    if (dt > 0 && !mapSelect.visible) update(dt);
    cameraRig.render(activePlayer());
    performanceHud?.update(now);
  })(last);

  // ---- boot -------------------------------------------------------------------------------
  const direct = params.has('bench') ? 'outback' : params.get('map');
  if (direct && MAPS.some((m) => m.id === direct)) {
    const first = getMap(direct);
    // ?gate=<next map id> (or a side) starts 120 m inside that border on the gateway road, heading out: a quick way to
    // test a crossing, e.g. index.html?map=outback&gate=farmland
    const gate = gatewaysFor(first.id).find((g) => g.to === params.get('gate') || g.side === params.get('gate'));
    loadMap(first, null, gate ? gateStart(first, gate) : null);
  } else mapSelect.show(null);

  if (params.has('debug')) window.__game = {
    update, colliders, get traffic() { return traffic; }, get peds() { return peds; }, standing, state, character, get gameMode() { return gameMode; },
    save, get map() { return map; }, input, assist, vehiclePhysics, cameraRig, stage, atmosphere, jobs, loadMap, MAPS, parkedVehicles, streetDrivers, doorAnimations,
  };
}
