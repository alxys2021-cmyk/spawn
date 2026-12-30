import { world, system } from "@minecraft/server";

console.warn("§a[Спавн] Скрипт загружен!");

const SPAWN_TRIGGER = "minecraft:emerald_block";
const R = 30;              // половина стороны: 60x60
const CLEAR_HEIGHT = 8;    // сколько блоков над поверхностью очищаем (деревья)
const BASE_DEPTH = 5;      // сколько блоков под поверхностью заливаем камнем
const BUDGET = 250;        // блоков за 1 тик (чтобы Aternos не зависал)

let spawnBuilding = false;
let spawnBuilt = false;
let spawnArea = null;
let buildTasks = [];
let buildIndex = 0;
let buildIntervalId = null;

function inSpawnArea(x, y, z) {
  if (!spawnArea) return false;
  return x >= spawnArea.x1 && x <= spawnArea.x2 &&
         z >= spawnArea.z1 && z <= spawnArea.z2 &&
         y >= spawnArea.y1 && y <= spawnArea.y2;
}

function startBuild(cx, baseY, cz, dim, player) {
  spawnBuilding = true;
  buildTasks = [];
  buildIndex = 0;

  // 1. Очистка сверху (деревья, трава, листва и т.п.)
  for (let y = baseY + 1; y <= baseY + CLEAR_HEIGHT; y++) {
    for (let dx = -R; dx <= R; dx++) {
      for (let dz = -R; dz <= R; dz++) {
        buildTasks.push({ type: "clear", x: cx + dx, y, z: cz + dz });
      }
    }
  }

  // 2. Заливка основания под поверхностью
  for (let y = baseY - BASE_DEPTH; y <= baseY - 1; y++) {
    for (let dx = -R; dx <= R; dx++) {
      for (let dz = -R; dz <= R; dz++) {
        buildTasks.push({ type: "stone", x: cx + dx, y, z: cz + dz });
      }
    }
  }

  // 3. Поверхность: трава + каменные дорожки + бордюр
  for (let dx = -R; dx <= R; dx++) {
    for (let dz = -R; dz <= R; dz++) {
      let bt = "minecraft:grass_block";
      const isBorder = Math.max(Math.abs(dx), Math.abs(dz)) >= R - 1;
      const isPath = Math.abs(dx) <= 1 || Math.abs(dz) <= 1;
      const isCenter = Math.abs(dx) <= 4 && Math.abs(dz) <= 4;
      if (isBorder || isPath || isCenter) bt = "minecraft:stone_bricks";
      buildTasks.push({ type: "set", x: cx + dx, y: baseY, z: cz + dz, blockType: bt });
    }
  }

  // 4. Фонтан в центре (7x7)
  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -3; dz <= 3; dz++) {
      let bt;
      if (Math.abs(dx) === 3 || Math.abs(dz) === 3) bt = "minecraft:obsidian";
      else if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) bt = "minecraft:glowstone";
      else bt = "minecraft:water";
      buildTasks.push({ type: "set", x: cx + dx, y: baseY, z: cz + dz, blockType: bt });
    }
  }
  buildTasks.push({ type: "set", x: cx, y: baseY + 1, z: cz, blockType: "minecraft:sea_lantern" });

  // 5. Угловые башни (5x5, высота 7)
  const towers = [[-26, -26], [-26, 26], [26, -26], [26, 26]];
  for (const [tx, tz] of towers) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dy = 1; dy <= 7; dy++) {
          const isEdge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
          const isTop = dy === 7;
          if (isEdge || isTop) {
            buildTasks.push({ type: "set", x: cx + tx + dx, y: baseY + dy, z: cz + tz + dz, blockType: "minecraft:stone_bricks" });
          }
        }
      }
    }
    buildTasks.push({ type: "set", x: cx + tx, y: baseY + 8, z: cz + tz, blockType: "minecraft:sea_lantern" });
  }

  // 6. Фонарные столбы вдоль дорожек
  const lamps = [[-15, 0], [15, 0], [0, -15], [0, 15], [-15, -15], [15, 15], [-15, 15], [15, -15]];
  for (const [lx, lz] of lamps) {
    buildTasks.push({ type: "set", x: cx + lx, y: baseY + 1, z: cz + lz, blockType: "minecraft:stone_bricks" });
    buildTasks.push({ type: "set", x: cx + lx, y: baseY + 2, z: cz + lz, blockType: "minecraft:stone_bricks" });
    buildTasks.push({ type: "set", x: cx + lx, y: baseY + 3, z: cz + lz, blockType: "minecraft:sea_lantern" });
  }

  // 7. Крепостная стена по периметру с зубцами
  for (let dx = -R; dx <= R; dx++) {
    for (let dz = -R; dz <= R; dz++) {
      const isPerimeter = Math.abs(dx) === R || Math.abs(dz) === R;
      if (!isPerimeter) continue;
      const isCorner = Math.abs(dx) >= 25 && Math.abs(dz) >= 25;
      if (isCorner) continue;
      buildTasks.push({ type: "set", x: cx + dx, y: baseY + 1, z: cz + dz, blockType: "minecraft:stone_bricks" });
      buildTasks.push({ type: "set", x: cx + dx, y: baseY + 2, z: cz + dz, blockType: "minecraft:stone_bricks" });
      if ((dx + dz) % 2 === 0) {
        buildTasks.push({ type: "set", x: cx + dx, y: baseY + 3, z: cz + dz, blockType: "minecraft:stone_bricks" });
      }
    }
  }

  // Телепортируем всех игроков из зоны строительства подальше
  try {
    for (const p of world.getPlayers()) {
      const loc = p.location;
      if (Math.abs(loc.x - cx) < R + 5 && Math.abs(loc.z - cz) < R + 5) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 40 + Math.random() * 15;
        const safeX = Math.floor(cx + Math.cos(angle) * dist);
        const safeZ = Math.floor(cz + Math.sin(angle) * dist);
        let safeY = baseY + 2;
        for (let y = baseY + 20; y >= baseY - 10; y--) {
          const b = dim.getBlock({ x: safeX, y, z: safeZ });
          const a = dim.getBlock({ x: safeX, y: y + 1, z: safeZ });
          if (b && a && b.typeId !== "minecraft:air" && a.typeId === "minecraft:air") {
            safeY = y + 1;
            break;
          }
        }
        try { p.teleport({ x: safeX, y: safeY, z: safeZ }, { dimension: dim }); } catch (e) {}
      }
    }
  } catch (e) {}

  world.sendMessage("§a[Спавн] Строительство начато! Ждите несколько секунд...");

  buildIntervalId = system.runInterval(() => {
    let processed = 0;
    while (processed < BUDGET && buildIndex < buildTasks.length) {
      const task = buildTasks[buildIndex++];
      processed++;
      try {
        const block = dim.getBlock({ x: task.x, y: task.y, z: task.z });
        if (!block) continue;
        if (block.typeId === "minecraft:bedrock") continue;

        if (task.type === "clear") {
          if (block.typeId !== "minecraft:air") block.setType("minecraft:air");
        } else if (task.type === "stone") {
          block.setType("minecraft:stone");
        } else if (task.type === "set") {
          block.setType(task.blockType);
        }
      } catch (e) {}
    }

    if (buildIndex >= buildTasks.length) {
      if (buildIntervalId !== null) {
        try { system.clearRun(buildIntervalId); } catch (e) {}
        buildIntervalId = null;
      }
      spawnBuilding = false;
      spawnBuilt = true;
      spawnArea = {
        x1: cx - R - 3, z1: cz - R - 3,
        x2: cx + R + 3, z2: cz + R + 3,
        y1: baseY - BASE_DEPTH - 2,
        y2: baseY + CLEAR_HEIGHT + 5
      };
      world.sendMessage("§a[Спавн] Строительство завершено! Территория защищена.");
    }
  }, 1);
}

// Триггер: постановка изумрудного блока
world.afterEvents.playerPlaceBlock.subscribe((eventData) => {
  try {
    const block = eventData.block;
    const player = eventData.player;
    if (block.typeId !== SPAWN_TRIGGER) return;

    if (!player.hasTag("admin")) {
      player.sendMessage("§c[Спавн] Только админ может построить спавн.");
      return;
    }
    if (spawnBuilding) {
      player.sendMessage("§c[Спавн] Строительство уже идёт!");
      return;
    }
    if (spawnBuilt) {
      player.sendMessage("§c[Спавн] Спавн уже построен.");
      return;
    }

    const cx = Math.floor(block.x);
    const baseY = Math.floor(block.y);
    const cz = Math.floor(block.z);
    try { block.setType("minecraft:air"); } catch (e) {}
    startBuild(cx, baseY, cz, player.dimension, player);
  } catch (e) {}
});

// Защита: нельзя ломать в зоне спавна
world.beforeEvents.playerBreakBlock.subscribe((eventData) => {
  try {
    const { block, player } = eventData;
    if (!spawnArea) return;
    if (player.hasTag("admin")) return;
    if (inSpawnArea(block.x, block.y, block.z)) {
      eventData.cancel = true;
      player.sendMessage("§c[Спавн] Здесь нельзя ломать блоки!");
    }
  } catch (e) {}
});

// Защита: нельзя ставить блоки в зоне спавна
world.beforeEvents.playerPlaceBlock.subscribe((eventData) => {
  try {
    const { block, player } = eventData;
    if (!spawnArea) return;
    if (player.hasTag("admin")) return;
    if (inSpawnArea(block.x, block.y, block.z)) {
      eventData.cancel = true;
      player.sendMessage("§c[Спавн] Здесь нельзя ставить блоки!");
    }
  } catch (e) {}
});

// Приветствие + выдача админ-тега
world.afterEvents.playerSpawn.subscribe((eventData) => {
  if (eventData.initialSpawn) {
    eventData.player.addTag("admin");
    eventData.player.sendMessage("§a[Спавн] Мод загружен! Поставь Изумрудный Блок, чтобы построить спавн 60×60.");
  }
});
