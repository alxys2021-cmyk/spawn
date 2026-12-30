import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

console.warn("§c[Чит-Меню] Скрипт загружен!");

const BLOCK_ID = "minecraft:netherite_block";
const BLOCK_NAME = "§cНезеритовый блок §7(Чит-Меню)";

const CHEATS = [
  { key: "killaura",   name: "§cKillAura",         desc: "Бьёт всех мобов в радиусе 4" },
  { key: "triggerbot", name: "§eTriggerBot",       desc: "Бьёт моба, на которого смотришь" },
  { key: "autoclick",  name: "§eAutoClick",        desc: "Авто-удар по ближайшему мобу" },
  { key: "autowalk",   name: "§bAutoWalk",         desc: "Идёт к ближайшему мобу" },
  { key: "jump360",    name: "§a360° Jump",        desc: "Крутится и прыгает у моба" },
  { key: "autodrink",  name: "§dAutoDrink",        desc: "Пьёт зелье при низком HP" },
  { key: "noknockback",name: "§6NoKnockback",      desc: "Убирает отбрасывание" },
  { key: "esp",        name: "§bESP",              desc: "Подсвечивает мобов сквозь блоки" },
  { key: "xray",       name: "§eMiner Vision",     desc: "Подсветка руд + ночное зрение" },
  { key: "autosprint", name: "§bAutoSprint",       desc: "Постоянная скорость" }
];

const playerStates = new Map();
const lastMenuOpen = new Map();
const lastAttack = new Map();
const lastDrink = new Map();
const lastXray = new Map();
const lastJump360 = new Map();
const hurtTimestamps = new Map();

// ==================== СОСТОЯНИЕ ИГРОКА ====================
function getState(player) {
  let st = playerStates.get(player.id);
  if (!st) {
    st = {};
    try {
      const raw = player.getDynamicProperty("cheat_state");
      if (typeof raw === "string") {
        const parsed = JSON.parse(raw);
        for (const c of CHEATS) st[c.key] = !!parsed[c.key];
      }
    } catch (e) {}
    for (const c of CHEATS) if (st[c.key] === undefined) st[c.key] = false;
    playerStates.set(player.id, st);
  }
  return st;
}

function saveState(player, st) {
  try { player.setDynamicProperty("cheat_state", JSON.stringify(st)); } catch (e) {}
}

// ==================== МЕНЮ ====================
function openMenu(player) {
  try {
    const now = Date.now();
    if (now - (lastMenuOpen.get(player.id) || 0) < 500) return;
    lastMenuOpen.set(player.id, now);

    const st = getState(player);
    const form = new ActionFormData()
      .title("§l§c✦ ЧИТ-МЕНЮ ✦")
      .body("§7Нажми на чит, чтобы переключить.\n§7Работает §cтолько на мобов§7.\n§7Включено: §a" + CHEATS.filter(c => st[c.key]).length + "§7/§e" + CHEATS.length);

    for (const c of CHEATS) {
      const on = st[c.key];
      form.button(`${on ? "§a✔ " : "§c✖ "}${c.name} §7— ${c.desc}\n${on ? "§a[ ВКЛЮЧЕНО ]" : "§7[ выключено ]"}`);
    }
    form.button("§l§c✖ ЗАКРЫТЬ");

    form.show(player).then((res) => {
      if (res.canceled) return;
      const sel = res.selection;
      if (sel === CHEATS.length) return;
      const cheat = CHEATS[sel];
      const s = getState(player);
      s[cheat.key] = !s[cheat.key];
      saveState(player, s);
      player.sendMessage(`${s[cheat.key] ? "§a[Чит] " : "§c[Чит] "}${cheat.name} ${s[cheat.key] ? "включён" : "выключен"}`);
      system.run(() => openMenu(player)); // Переоткрыть меню для обновления статуса
    }).catch((err) => {
      console.warn("[Чит-Меню] Ошибка открытия меню: " + err);
    });
  } catch (e) {
    console.warn("[Чит-Меню] Ошибка в openMenu: " + e);
  }
}

// ==================== ВЫДАЧА БЛОКА ====================
function giveBlockIfMissing(player) {
  try {
    const inv = player.getComponent("inventory").container;
    for (let i = 0; i < inv.size; i++) {
      const it = inv.getItem(i);
      if (it && it.typeId === BLOCK_ID) return; // Блок уже есть
    }
    const item = new ItemStack(BLOCK_ID, 1);
    item.nameTag = BLOCK_NAME;
    item.setLore(["§7Поставь (ПКМ), чтобы открыть меню", "§7Блок не тратится"]);
    inv.addItem(item);
  } catch (e) {}
}

// ==================== СПАВН / ВХОД ====================
world.afterEvents.playerSpawn.subscribe((eventData) => {
  const player = eventData.player;
  getState(player);
  // Выдаем блок при каждом спавне (входе/возрождении), если его нет
  system.run(() => {
    giveBlockIfMissing(player);
    if (eventData.initialSpawn) {
      player.sendMessage("§c[Чит-Меню] Тебе выдан Незеритовый блок. Поставь его, чтобы открыть меню.");
    }
  });
});

// ==================== ТРИГГЕР МЕНЮ (ЧЕРЕЗ AFTER_EVENTS) ====================
world.afterEvents.playerPlaceBlock.subscribe((eventData) => {
  try {
    const block = eventData.block;
    const player = eventData.player;
    if (!block || block.typeId !== BLOCK_ID) return;

    // 1. Удаляем поставленный блок
    try { block.setType("minecraft:air"); } catch (e) {}

    // 2. Возвращаем блок в инвентарь (чтобы он был "бесконечным")
    system.run(() => {
      giveBlockIfMissing(player);
      openMenu(player);
    });
  } catch (e) {}
});

// ==================== УРОН (NoKnockback) ====================
world.afterEvents.entityHurt.subscribe((eventData) => {
  try {
    const ent = eventData.hurtEntity;
    if (!ent || ent.typeId !== "minecraft:player") return;
    const st = getState(ent);
    if (st.noknockback) hurtTimestamps.set(ent.id, Date.now());
  } catch (e) {}
});

// ==================== ТИКЕР ЧИТОВ ====================
system.runInterval(() => {
  const now = Date.now();
  const players = world.getPlayers();

  for (const player of players) {
    const st = getState(player);
    if (!CHEATS.some(c => st[c.key])) continue;

    const dim = player.dimension;

    // --- Поиск ближайшего моба ---
    let mobs = [];
    try {
      const ents = dim.getEntities({ location: player.location, maxDistance: 32 });
      for (const e of ents) {
        if (e.typeId === "minecraft:player") continue;
        if (!e.getComponent("health")) continue;
        mobs.push(e);
      }
    } catch (e) {}

    let nearest = null;
    let nearestDist = 1e9;
    for (const m of mobs) {
      const d = Math.hypot(m.location.x - player.location.x, m.location.y - player.location.y, m.location.z - player.location.z);
      if (d < nearestDist) { nearestDist = d; nearest = m; }
    }

    // --- KillAura ---
    if (st.killaura) {
      const last = lastAttack.get(player.id) || 0;
      if (now - last > 250) {
        lastAttack.set(player.id, now);
        for (const m of mobs) {
          const d = Math.hypot(m.location.x - player.location.x, m.location.y - player.location.y, m.location.z - player.location.z);
          if (d <= 4) {
            try { m.applyDamage(4, { cause: "entityAttack", damagingEntity: player }); } catch (e) {}
          }
        }
      }
    }

    // --- TriggerBot ---
    if (st.triggerbot && nearest) {
      const last = lastAttack.get(player.id) || 0;
      if (now - last > 200) {
        const view = player.getViewDirection();
        const dx = nearest.location.x - player.location.x;
        const dy = (nearest.location.y + 0.9) - (player.location.y + 1.6);
        const dz = nearest.location.z - player.location.z;
        const len = Math.hypot(dx, dy, dz);
        if (len < 4) {
          const dot = (dx * view.x + dy * view.y + dz * view.z) / len;
          if (dot > 0.92) {
            lastAttack.set(player.id, now);
            try { nearest.applyDamage(4, { cause: "entityAttack", damagingEntity: player }); } catch (e) {}
          }
        }
      }
    }

    // --- AutoClick ---
    if (st.autoclick && nearest && nearestDist <= 4) {
      const last = lastAttack.get(player.id) || 0;
      if (now - last > 300) {
        lastAttack.set(player.id, now);
        try { nearest.applyDamage(4, { cause: "entityAttack", damagingEntity: player }); } catch (e) {}
      }
    }

    // --- AutoWalk ---
    if (st.autowalk && nearest && nearestDist > 1.5 && nearestDist < 16) {
      const dx = nearest.location.x - player.location.x;
      const dz = nearest.location.z - player.location.z;
      const len = Math.hypot(dx, dz) || 1;
      try { player.applyImpulse({ x: (dx / len) * 0.1, y: 0, z: (dz / len) * 0.1 }); } catch (e) {}
    }

    // --- 360° Jump ---
    if (st.jump360 && nearest && nearestDist < 6) {
      const last = lastJump360.get(player.id) || 0;
      if (now - last > 2000) {
        let onGround = true;
        try { if (typeof player.isOnGround === "boolean") onGround = player.isOnGround; } catch (e) {}
        if (onGround) {
          lastJump360.set(player.id, now);
          try {
            const rot = player.getRotation();
            player.setRotation({ x: rot.x, y: rot.y + 180 });
            player.applyImpulse({ x: 0, y: 0.55, z: 0 });
            player.playSound("random.orb");
          } catch (e) {}
        }
      }
    }

    // --- AutoDrink ---
    if (st.autodrink) {
      const last = lastDrink.get(player.id) || 0;
      if (now - last > 3000) {
        let hp = 20;
        try { hp = player.getComponent("health").currentValue; } catch (e) {}
        if (hp < 10) {
          try {
            const inv = player.getComponent("inventory").container;
            for (let i = 0; i < inv.size; i++) {
              const it = inv.getItem(i);
              if (!it) continue;
              if (it.typeId.includes("potion")) {
                inv.setItem(i, undefined);
                player.addEffect("regeneration", 200, { amplifier: 1 });
                player.addEffect("absorption", 200, { amplifier: 1 });
                lastDrink.set(player.id, now);
                player.sendMessage("§d[AutoDrink] Выпил зелье!");
                break;
              }
            }
          } catch (e) {}
        }
      }
    }

    // --- NoKnockback ---
    if (st.noknockback) {
      const hurtTime = hurtTimestamps.get(player.id);
      if (hurtTime && now - hurtTime < 100) {
        try {
          const v = player.getVelocity();
          const sp = Math.hypot(v.x, v.z);
          if (sp > 0.4) {
            player.applyImpulse({ x: -v.x * 0.8, y: 0, z: -v.z * 0.8 });
          }
        } catch (e) {}
      }
    }

    // --- ESP ---
    if (st.esp) {
      for (const m of mobs) {
        try { m.addEffect("glowing", 20, { amplifier: 0 }); } catch (e) {}
      }
    }

    // --- AutoSprint ---
    if (st.autosprint) {
      try { player.addEffect("speed", 20, { amplifier: 1, showParticles: false }); } catch (e) {}
    }

    // --- Miner Vision (Xray) ---
    if (st.xray) {
      const last = lastXray.get(player.id) || 0;
      if (now - last > 3000) {
        lastXray.set(player.id, now);
        try { player.addEffect("night_vision", 100, { amplifier: 0, showParticles: false }); } catch (e) {}
        let count = 0;
        try {
          const p = player.location;
          for (let dx = -3; dx <= 3; dx++) {
            for (let dy = -3; dy <= 3; dy++) {
              for (let dz = -3; dz <= 3; dz++) {
                const b = dim.getBlock({ x: Math.floor(p.x) + dx, y: Math.floor(p.y) + dy, z: Math.floor(p.z) + dz });
                if (!b) continue;
                if (b.typeId.includes("_ore")) {
                  count++;
                  try { dim.spawnParticle("minecraft:basic_crit_particle", { x: b.x + 0.5, y: b.y + 0.5, z: b.z + 0.5 }); } catch (e) {}
                }
              }
            }
          }
        } catch (e) {}
        try { player.onScreenDisplay.setActionBar(`§eMiner Vision: §aнайдено руд — ${count}`); } catch (e) {}
      }
    }
  }
}, 2);
