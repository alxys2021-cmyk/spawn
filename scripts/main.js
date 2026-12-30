import { world, system } from "@minecraft/server";

console.warn("§a[Спавн] Скрипт загружен!");

const TRIGGER = "minecraft:emerald_block";
const R = 32;
const CLEAR = 8;
const BASE_DEPTH = 5;
const BUDGET = 300;
const RTP_COOLDOWN_MS = 30000;

const ORE_LIST = [
  { id: "minecraft:coal_ore", weight: 25 },
  { id: "minecraft:iron_ore", weight: 40 },
  { id: "minecraft:gold_ore", weight: 10 },
  { id: "minecraft:lapis_ore", weight: 8 },
  { id: "minecraft:redstone_ore", weight: 10 },
  { id: "minecraft:diamond_ore", weight: 5 },
  { id: "minecraft:emerald_ore", weight: 2 }
];

let spawnBuilt = false;
let spawnArea = null;
let spawnCenter = null;
let portalZone = null;
let mineBlocks = [];
let buildQueue = [];
let buildIndex = 0;
let buildIntervalId = null;
const rtpCooldown = new Map();

// ==================== ЗАГРУЗКА СОХРАНЁННОГО ====================
try {
  if (world.getDynamicProperty("spawnBuilt") === true) spawnBuilt = true;
  const sa = world.getDynamicProperty("spawnArea");
  if (typeof sa === "string") spawnArea = JSON.parse(sa);
  const sc = world.getDynamicProperty("spawnCenter");
  if (typeof sc === "string") spawnCenter = JSON.parse(sc);
  const pz = world.getDynamicProperty("portalZone");
  if (typeof pz === "string") portalZone = JSON.parse(pz);
  const mb = world.getDynamicProperty("mineBlocks");
  if (typeof mb === "string") mineBlocks = JSON.parse(mb);
} catch (e) {}

function inSpawnArea(x, y, z) {
  if (!spawnArea) return false;
  return x >= spawnArea.x1 && x <= spawnArea.x2 &&
         z >= spawnArea.z1 && z <= spawnArea.z2 &&
         y >= spawnArea.y1 && y <= spawnArea.y2;
}

function pickOre() {
  const total = ORE_LIST.reduce((s, o) => s + o.weight, 0);
  let r = Math.random() * total;
  for (const o of ORE_LIST) {
    r -= o.weight;
    if (r <= 0) return o.id;
  }
  return ORE_LIST[0].id;
}

function queueClear(x1, y1, z1, x2, y2, z2) {
  for (let x = x1; x <= x2; x++) {
    for (let z = z1; z <= z2; z++) {
      for (let y = y1; y <= y2; y++) {
        buildQueue.push({ type: "clear", x, y, z });
      }
    }
  }
}

function queueSet(x1, y1, z1, x2, y2, z2, blockType) {
  for (let x = x1; x <= x2; x++) {
    for (let z = z1; z <= z2; z++) {
      for (let y = y1; y <= y2; y++) {
        buildQueue.push({ type: "set", x, y, z, blockType });
      }
    }
  }
}

function startBuild(cx, baseY, cz, dim, player) {
  buildQueue = [];
  buildIndex = 0;
  mineBlocks = [];
  portalZone = null;

  // 1. Очистка
  queueClear(cx - R, baseY + 1, cz - R, cx + R, baseY + CLEAR, cz + R);

  // 2. Основание
  queueSet(cx - R, baseY - BASE_DEPTH, cz - R, cx + R, baseY - 1, cz + R, "minecraft:stone");

  // 3. Поверхность
  for (let dx = -R; dx <= R; dx++) {
    for (let dz = -R; dz <= R; dz++) {
      const isBorder = Math.max(Math.abs(dx), Math.abs(dz)) >= R - 1;
      const isPath = Math.abs(dx) <= 1 || Math.abs(dz) <= 1;
      const isCenter = Math.abs(dx) <= 4 && Math.abs(dz) <= 4;
      const bt = (isBorder || isPath || isCenter) ? "minecraft:stone_bricks" : "minecraft:grass_block";
      buildQueue.push({ type: "set", x: cx + dx, y: baseY, z: cz + dz, blockType: bt });
    }
  }

  // 4. Фонтан 7x7
  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -3; dz <= 3; dz++) {
      let bt;
      if (Math.abs(dx) === 3 || Math.abs(dz) === 3) bt = "minecraft:obsidian";
      else if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) bt = "minecraft:glowstone";
      else bt = "minecraft:water";
      buildQueue.push({ type: "set", x: cx + dx, y: baseY, z: cz + dz, blockType: bt });
    }
  }
  buildQueue.push({ type: "set", x: cx, y: baseY + 1, z: cz, blockType: "minecraft:sea_lantern" });

  // 5. Башни
  const towers = [[-R + 6, -R + 6], [-R + 6, R - 6], [R - 6, -R + 6], [R - 6, R - 6]];
  for (const [tx, tz] of towers) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dy = 1; dy <= 7; dy++) {
          const isEdge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
          const isTop = dy === 7;
          if (isEdge || isTop) {
            buildQueue.push({ type: "set", x: cx + tx + dx, y: baseY + dy, z: cz + tz + dz, blockType: "minecraft:stone_bricks" });
          }
        }
      }
    }
    buildQueue.push({ type: "set", x: cx + tx, y: baseY + 8, z: cz + tz, blockType: "minecraft:sea_lantern" });
  }

  // 6. Фонарные столбы
  const lamps = [[-15, 0], [15, 0], [0, -15], [0, 15], [-15, -15], [15, 15], [-15, 15], [15, -15]];
  for (const [lx, lz] of lamps) {
    buildQueue.push({ type: "set", x: cx + lx, y: baseY + 1, z: cz + lz, blockType: "minecraft:stone_bricks" });
    buildQueue.push({ type: "set", x: cx + lx, y: baseY + 2, z: cz + lz, blockType: "minecraft:stone_bricks" });
    buildQueue.push({ type: "set", x: cx + lx, y: baseY + 3, z: cz + lz, blockType: "minecraft:sea_lantern" });
  }

  // 7. Стена периметра
  for (let dx = -R; dx <= R; dx++) {
    for (let dz = -R; dz <= R; dz++) {
      const isPerim = Math.abs(dx) === R || Math.abs(dz) === R;
      if (!isPerim) continue;
      const isCorner = Math.abs(dx) >= R - 6 && Math.abs(dz) >= R - 6;
      if (isCorner) continue;
      buildQueue.push({ type: "set", x: cx + dx, y: baseY + 1, z: cz + dz, blockType: "minecraft:stone_bricks" });
      buildQueue.push({ type: "set", x: cx + dx, y: baseY + 2, z: cz + dz, blockType: "minecraft:stone_bricks" });
      if ((dx + dz) % 2 === 0) {
        buildQueue.push({ type: "set", x: cx + dx, y: baseY + 3, z: cz + dz, blockType: "minecraft:stone_bricks" });
      }
    }
  }

  // 8. Деревья
  const trees = [[-12, -12], [-12, 12], [12, -12], [12, 12]];
  for (const [tx, tz] of trees) {
    for (let dy = 1; dy <= 4; dy++) {
      buildQueue.push({ type: "set", x: cx + tx, y: baseY + dy, z: cz + tz, blockType: "minecraft:oak_log" });
    }
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dy = 3; dy <= 5; dy++) {
          if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
          buildQueue.push({ type: "set", x: cx + tx + dx, y: baseY + dy, z: cz + tz + dz, blockType: "minecraft:oak_leaves" });
        }
      }
    }
  }

  // 9. Клумбы
  const beds = [[-20, -20], [-20, 20], [20, -20], [20, 20]];
  for (const [bx, bz] of beds) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const isEdge = Math.abs(dx) === 1 || Math.abs(dz) === 1;
        buildQueue.push({ type: "set", x: cx + bx + dx, y: baseY, z: cz + bz + dz, blockType: isEdge ? "minecraft:stone_bricks" : "minecraft:grass_block" });
        if (!isEdge) {
          buildQueue.push({ type: "set", x: cx + bx + dx, y: baseY + 1, z: cz + bz + dz, blockType: "minecraft:poppy" });
        }
      }
    }
  }

  // 10. ПОРТАЛ RTP (запад): рамка 5x5 из обсидиана, внутри 3x3 фиолетовое стекло
  const px = cx - R + 10;
  const pz = cz;
  // Рамка
  for (let dx = -2; dx <= 2; dx++) {
    buildQueue.push({ type: "set", x: px + dx, y: baseY + 1, z: pz, blockType: "minecraft:obsidian" });
    buildQueue.push({ type: "set", x: px + dx, y: baseY + 5, z: pz, blockType: "minecraft:obsidian" });
  }
  for (let dy = 2; dy <= 4; dy++) {
    buildQueue.push({ type: "set", x: px - 2, y: baseY + dy, z: pz, blockType: "minecraft:obsidian" });
    buildQueue.push({ type: "set", x: px + 2, y: baseY + dy, z: pz, blockType: "minecraft:obsidian" });
  }
  // Внутри — фиолетовое стекло (визуальный портал)
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = 2; dy <= 4; dy++) {
      buildQueue.push({ type: "set", x: px + dx, y: baseY + dy, z: pz, blockType: "minecraft:purple_stained_glass" });
    }
  }
  // Площадка перед порталом
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      buildQueue.push({ type: "set", x: px + dx, y: baseY, z: pz + dz, blockType: "minecraft:stone_bricks" });
    }
  }
  // Сохраняем зону портала
  portalZone = {
    x1: px - 1, x2: px + 1,
    y1: baseY + 2, y2: baseY + 4,
    z: pz
  };

  // 11. АВТО-ШАХТА (восток)
  const mx = cx + R - 14;
  const mz = cz;
  queueClear(mx - 4, baseY + 1, mz - 4, mx + 4, baseY + 5, mz + 4);
  queueSet(mx - 4, baseY, mz - 4, mx + 4, baseY, mz + 4, "minecraft:stone_bricks");
  for (let dx = -4; dx <= 4; dx++) {
    for (let dz = -4; dz <= 4; dz++) {
      for (let dy = 1; dy <= 5; dy++) {
        const isWall = Math.abs(dx) === 4 || Math.abs(dz) === 4;
        const isCeil = dy === 5;
        if (isWall || isCeil) {
          const isEntrance = dz === 4 && Math.abs(dx) <= 1 && dy <= 2;
          if (isEntrance) continue;
          if (isWall && !isCeil && Math.random() < 0.6) {
            buildQueue.push({ type: "set", x: mx + dx, y: baseY + dy, z: mz + dz, blockType: "ORE" });
          } else {
            buildQueue.push({ type: "set", x: mx + dx, y: baseY + dy, z: mz + dz, blockType: "minecraft:stone_bricks" });
          }
        }
      }
    }
  }

  // Телепорт игроков из зоны
  try {
    for (const p of world.getPlayers()) {
      const loc = p.location;
      if (Math.abs(loc.x - cx) < R + 5 && Math.abs(loc.z - cz) < R + 5) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 40 + Math.random() * 15;
        const sx = Math.floor(cx + Math.cos(angle) * dist);
        const sz = Math.floor(cz + Math.sin(angle) * dist);
        let sy = baseY + 2;
        for (let y = baseY + 20; y >= baseY - 10; y--) {
          const b = dim.getBlock({ x: sx, y, z: sz });
          const a = dim.getBlock({ x: sx, y: y + 1, z: sz });
          if (b && a && b.typeId !== "minecraft:air" && a.typeId === "minecraft:air") { sy = y + 1; break; }
        }
        try { p.teleport({ x: sx, y: sy, z: sz }, { dimension: dim }); } catch (e) {}
      }
    }
  } catch (e) {}

  world.sendMessage("§a[Спавн] Строительство начато! Ждите...");

  buildIntervalId = system.runInterval(() => {
    let processed = 0;
    while (processed < BUDGET && buildIndex < buildQueue.length) {
      const t = buildQueue[buildIndex++];
      processed++;
      try {
        const b = dim.getBlock({ x: t.x, y: t.y, z: t.z });
        if (!b) continue;
        if (b.typeId === "minecraft:bedrock") continue;
        if (t.type === "clear") {
          if (b.typeId !== "minecraft:air") b.setType("minecraft:air");
        } else if (t.type === "set") {
          if (t.blockType === "ORE") {
            b.setType(pickOre());
            mineBlocks.push({ x: t.x, y: t.y, z: t.z });
          } else {
            b.setType(t.blockType);
          }
        }
      } catch (e) {}
    }

    if (buildIndex >= buildQueue.length) {
      if (buildIntervalId !== null) {
        try { system.clearRun(buildIntervalId); } catch (e) {}
        buildIntervalId = null;
      }
      spawnBuilt = true;
      spawnArea = {
        x1: cx - R - 3, z1: cz - R - 3,
        x2: cx + R + 3, z2: cz + R + 3,
        y1: baseY - BASE_DEPTH - 2,
        y2: baseY + CLEAR + 5
      };
      spawnCenter = { x: cx, y: baseY, z: cz, dimensionId: dim.id };
      try {
        world.setDefaultSpawnLocation({ x: cx, y: baseY + 1, z: cz + 4 });
      } catch (e) {}
      try {
        world.setDynamicProperty("spawnBuilt", true);
        world.setDynamicProperty("spawnArea", JSON.stringify(spawnArea));
        world.setDynamicProperty("spawnCenter", JSON.stringify(spawnCenter));
        world.setDynamicProperty("portalZone", JSON.stringify(portalZone));
        world.setDynamicProperty("mineBlocks", JSON.stringify(mineBlocks));
      } catch (e) {}
      world.sendMessage("§a[Спавн] Готово! Портал RTP — на западе (зайди в него). Шахта — на востоке.");
    }
  }, 1);
}

function updateMine() {
  if (mineBlocks.length === 0) return;
  const dim = world.getDimension(spawnCenter?.dimensionId || "overworld");
  for (const pos of mineBlocks) {
    try {
      const b = dim.getBlock(pos);
      if (b && b.typeId === "minecraft:air") {
        b.setType(pickOre());
      }
    } catch (e) {}
  }
}

function doRTP(player) {
  const now = Date.now();
  const last = rtpCooldown.get(player.id) || 0;
  if (now - last < RTP_COOLDOWN_MS) {
    player.sendMessage(`§c[RTP] Подожди ещё ${Math.ceil((RTP_COOLDOWN_MS - (now - last)) / 1000)} сек.`);
    return;
  }
  rtpCooldown.set(player.id, now);

  const dim = player.dimension;
  const cx = spawnCenter ? spawnCenter.x : 0;
  const cz = spawnCenter ? spawnCenter.z : 0;
  const angle = Math.random() * Math.PI * 2;
  const dist = 1000 + Math.random() * 4000;
  const tx = Math.floor(cx + Math.cos(angle) * dist);
  const tz = Math.floor(cz + Math.sin(angle) * dist);

  let ty = null;
  for (let y = 120; y >= 30; y--) {
    const b = dim.getBlock({ x: tx, y, z: tz });
    const a = dim.getBlock({ x: tx, y: y + 1, z: tz });
    if (b && a && b.typeId !== "minecraft:air" && b.typeId !== "minecraft:water" && b.typeId !== "minecraft:lava" && a.typeId === "minecraft:air") {
      ty = y + 1;
      break;
    }
  }
  if (ty === null) ty = 70;

  try {
    player.teleport({ x: tx, y: ty, z: tz }, { dimension: dim });
    player.sendMessage(`§a[RTP] Ты телепортирован на X=${tx}, Y=${ty}, Z=${tz}`);
    try { dim.spawnParticle("minecraft:basic_smoke_particle", { x: tx, y: ty, z: tz }); } catch (e) {}
  } catch (e) {}
}

// ==================== ТРИГГЕР ПОСТРОЙКИ ====================
world.afterEvents.playerPlaceBlock.subscribe((eventData) => {
  try {
    const block = eventData.block;
    const player = eventData.player;
    if (!block || block.typeId !== TRIGGER) return;
    if (!player.hasTag("admin")) {
      player.sendMessage("§c[Спавн] Только админ может построить спавн.");
      return;
    }
    if (buildIntervalId !== null) {
      player.sendMessage("§c[Спавн] Строительство уже идёт!");
      return;
    }
    if (spawnBuilt) {
      player.sendMessage("§c[Спавн] Спавн уже построен.");
      return;
    }
    const loc = block.location;
    const cx = Math.floor(loc.x);
    const baseY = Math.floor(loc.y);
    const cz = Math.floor(loc.z);
    try { block.setType("minecraft:air"); } catch (e) {}
    startBuild(cx, baseY, cz, player.dimension, player);
  } catch (e) {}
});

// ==================== ПРОВЕРКА ВХОДА В ПОРТАЛ (ТИКЕР) ====================
system.runInterval(() => {
  if (!portalZone) return;
  try {
    const dim = world.getDimension(spawnCenter?.dimensionId || "overworld");
    for (const p of world.getPlayers()) {
      if (p.dimension.id !== dim.id) continue;
      const loc = p.location;
      const fx = Math.floor(loc.x);
      const fy = Math.floor(loc.y);
      const fz = Math.floor(loc.z);
      if (fx >= portalZone.x1 && fx <= portalZone.x2 &&
          fy >= portalZone.y1 && fy <= portalZone.y2 &&
          Math.abs(loc.z - (portalZone.z + 0.5)) < 0.8) {
        doRTP(p);
      }
    }
    // Частицы портала
    if (Math.random() < 0.3) {
      const px = portalZone.x1 + Math.random() * 3;
      const py = portalZone.y1 + Math.random() * 3;
      try {
        dim.spawnParticle("minecraft:portal", { x: px, y: py, z: portalZone.z + 0.5 });
      } catch (e) {}
    }
  } catch (e) {}
}, 2);

// ==================== ЗАЩИТА ====================
world.beforeEvents.playerBreakBlock.subscribe((eventData) => {
  try {
    const { block, player } = eventData;
    if (!spawnArea) return;
    if (player.hasTag("admin")) return;
    const loc = block.location;
    if (inSpawnArea(Math.floor(loc.x), Math.floor(loc.y), Math.floor(loc.z))) {
      eventData.cancel = true;
      player.sendMessage("§c[Спавн] Здесь нельзя ломать блоки!");
    }
  } catch (e) {}
});

world.beforeEvents.playerPlaceBlock.subscribe((eventData) => {
  try {
    const { block, player } = eventData;
    if (!spawnArea) return;
    if (player.hasTag("admin")) return;
    const loc = block.location;
    if (inSpawnArea(Math.floor(loc.x), Math.floor(loc.y), Math.floor(loc.z))) {
      eventData.cancel = true;
      player.sendMessage("§c[Спавн] Здесь нельзя ставить блоки!");
    }
  } catch (e) {}
});

// ==================== ПРИВЕТСТВИЕ ====================
world.afterEvents.playerSpawn.subscribe((eventData) => {
  if (eventData.initialSpawn) {
    eventData.player.addTag("admin");
    eventData.player.sendMessage("§a[Спавн] Мод загружен! Поставь Изумрудный Блок, чтобы построить спавн.");
  }
});

// Обновление шахты раз в 30 сек
try { system.runInterval(updateMine, 30 * 20); } catch (e) {}
