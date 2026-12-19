const MODULE_ID = "pf2e-carousel-shop";

const DEFAULT_SHOPS = {
  magic: {
    id: "magic",
    label: "Tienda Mágica",
    icon: "fa-solid fa-hat-wizard",
    vendor: null,
    items: [],
    forSale: [],
    encargos: []
  },
  supplies: {
    id: "supplies",
    label: "Conveniencia",
    icon: "fa-solid fa-campground",
    vendor: null,
    items: [],
    forSale: [],
    encargos: []
  },
  blacksmith: {
    id: "blacksmith",
    label: "Herrería",
    icon: "fa-solid fa-hammer",
    vendor: null,
    items: [],
    forSale: [],
    encargos: []
  },
  tavern: {
    id: "tavern",
    label: "Taberna",
    icon: "fa-solid fa-beer-mug-empty",
    vendor: null,
    rumors: [],
    encargos: []
  }
};

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "shopsData", {
    name: "Datos de las Tiendas",
    scope: "world",
    config: false,
    type: Object,
    default: foundry.utils.deepClone(DEFAULT_SHOPS),
    onChange: () => {
      if (game.pf2eCarouselShop?.rendered) game.pf2eCarouselShop.render();
    }
  });

  game.settings.register(MODULE_ID, "shopOpen", {
    name: "Tienda Abierta",
    scope: "world",
    config: false,
    type: Boolean,
    default: true,
    onChange: (isOpen) => {
      if (!isOpen && !game.user.isGM && game.pf2eCarouselShop?.rendered) {
        game.pf2eCarouselShop.close();
        ui.notifications.warn("El GM ha cerrado la tienda temporalmente.");
      } else if (game.pf2eCarouselShop?.rendered) {
        game.pf2eCarouselShop.render();
      }
    }
  });
});

Hooks.on("getSceneControlButtons", (controls) => {
  const tokenControls = controls.find((c) => c.name === "token");
  if (!tokenControls) return;

  tokenControls.tools.push({
    name: "pf2e-carousel-shop",
    title: "Abrir Tiendas",
    icon: "fa-solid fa-store",
    button: true,
    visible: true,
    onClick: () => {
      const isOpen = game.settings.get(MODULE_ID, "shopOpen");
      if (!isOpen && !game.user.isGM) {
        return ui.notifications.warn("La tienda está cerrada en este momento.");
      }
      if (!game.pf2eCarouselShop) {
        game.pf2eCarouselShop = new CarouselShopApp();
      }
      game.pf2eCarouselShop.render(true);
    }
  });
});

function getMergedShops() {
  const saved = game.settings.get(MODULE_ID, "shopsData") || {};
  const merged = foundry.utils.mergeObject(foundry.utils.deepClone(DEFAULT_SHOPS), saved, { inplace: false });
  for (const key of Object.keys(merged)) {
    if (!Array.isArray(merged[key].encargos)) merged[key].encargos = [];
    if (key === "tavern") {
      if (!Array.isArray(merged[key].rumors)) merged[key].rumors = [];
    } else {
      if (!Array.isArray(merged[key].items)) merged[key].items = [];
      if (!Array.isArray(merged[key].forSale)) merged[key].forSale = [];
    }
  }
  return merged;
}

function calculateHaggleDC(priceInGp, rarity = "common") {
  let baseDC = 18;
  if (priceInGp > 10000) baseDC = 25;
  else if (priceInGp > 1000) baseDC = 23;
  else if (priceInGp > 150) baseDC = 20;
  else baseDC = 18;

  const rarityBonuses = { common: 0, uncommon: 2, rare: 4, unique: 5 };
  const rarityBonus = rarityBonuses[rarity?.toLowerCase()] ?? 0;
  return { total: baseDC + rarityBonus, baseDC, rarityBonus };
}

function gpToCoins(priceGp) {
  const totalCopper = Math.max(0, Math.round(priceGp * 100));
  const gp = Math.floor(totalCopper / 100);
  const sp = Math.floor((totalCopper % 100) / 10);
  const cp = totalCopper % 10;
  return { gp, sp, cp, totalCopper };
}

function formatCoins(priceGp) {
  if (priceGp <= 0) return "0 gp";
  const { gp, sp, cp } = gpToCoins(priceGp);
  const parts = [];
  if (gp > 0) parts.push(`${gp} gp`);
  if (sp > 0) parts.push(`${sp} sp`);
  if (cp > 0) parts.push(`${cp} cp`);
  return parts.join(" ") || "1 cp";
}

function getItemPriceGp(item) {
  const priceValue = item?.system?.price?.value;
  if (!priceValue) return 0;
  return (priceValue.pp || 0) * 10 + (priceValue.gp || 0) + (priceValue.sp || 0) / 10 + (priceValue.cp || 0) / 100;
}

class CarouselShopApp extends Application {
  constructor(options = {}) {
    super(options);
    this.activeShop = "magic";
    this.activeSection = "catalog"; // catalog | forSale | encargos | sell | rumors
    this.carouselIndex = 0;
    this.stagedMaterials = {};
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "pf2e-carousel-shop-app",
      title: "Mercado de la Campaña",
      template: `modules/${MODULE_ID}/templates/shop.hbs`,
      width: 940,
      height: 700,
      resizable: true,
      classes: ["pf2e-carousel-shop-window"]
    });
  }

  getActiveActor() {
    return canvas.tokens.controlled[0]?.actor || game.user.character || null;
  }

  getRationsCount(actor) {
    if (!actor) return 0;
    return actor.items
      .filter((i) => /raci[oó]n|ration/i.test(i.name))
      .reduce((acc, i) => acc + (i.system?.quantity || 1), 0);
  }

  getBulkInfo(actor) {
    const bulk = actor?.inventory?.bulk;
    if (!bulk) return { text: "0 / 0", isEncumbered: false };
    const current = bulk.value?.toString() ?? "0";
    const encumberedAt = bulk.encumberedAfter ?? 5;
    const max = bulk.max ?? 10;
    return {
      text: `${current} / ${encumberedAt} (Máx ${max})`,
      isEncumbered: Boolean(bulk.isEncumbered || bulk.isOverMax)
    };
  }

  getSellableItems(actor) {
    if (!actor?.inventory) return [];
    return actor.inventory
      .filter((i) => !i.isCoinage && (i.system?.quantity || 0) > 0)
      .map((i) => {
        const baseGp = getItemPriceGp(i);
        const sellGp = baseGp * 0.7; // 30% de descuento al vender
        return {
          id: i.id,
          name: i.name,
          img: i.img,
          qty: i.system?.quantity || 1,
          baseFormatted: formatCoins(baseGp),
          sellGp,
          sellFormatted: formatCoins(sellGp),
          canSell: sellGp > 0
        };
      })
      .filter((i) => i.canSell)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getData() {
    const shops = getMergedShops();
    const currentShop = shops[this.activeShop] || shops.magic;
    const isGM = game.user.isGM;
    const shopOpen = game.settings.get(MODULE_ID, "shopOpen");
    const actor = this.getActiveActor();

    const isTavern = this.activeShop === "tavern";
    const isSupplies = this.activeShop === "supplies";
    const isBlacksmith = this.activeShop === "blacksmith";

    if (isTavern && !["rumors", "encargos"].includes(this.activeSection)) {
      this.activeSection = "rumors";
    } else if (!isTavern && !["catalog", "forSale", "encargos", "sell"].includes(this.activeSection)) {
      this.activeSection = "catalog";
    }

    const negotiations = actor?.getFlag(MODULE_ID, "negotiations") || {};
    const steals = actor?.getFlag(MODULE_ID, "steals") || {};
    const unlockedRumors = actor?.getFlag(MODULE_ID, "rumors") || {};

    let rawItems = [];
    if (this.activeSection === "catalog") rawItems = currentShop.items || [];
    else if (this.activeSection === "forSale") rawItems = currentShop.forSale || [];

    if (this.carouselIndex >= rawItems.length) {
      this.carouselIndex = Math.max(0, rawItems.length - 1);
    }

    const isForSale = this.activeSection === "forSale";

    const items = rawItems.map((item, idx) => {
      const negState = isForSale ? null : (negotiations[item.id] || null);
      const stealState = isForSale ? null : (steals[item.id] || null);

      let priceAfterSocial = item.price;
      if (isForSale) priceAfterSocial = item.price * 0.75;
      else if (negState) priceAfterSocial = item.price * negState.mult;

      const staged = this.stagedMaterials[item.id] || [];
      const stagedValueGp = staged.reduce((sum, m) => sum + m.valueGp * m.qty, 0);
      const maxMatDiscount = priceAfterSocial * 0.5;
      const appliedMatDiscount = Math.min(stagedValueGp, maxMatDiscount);
      const finalPrice = Math.max(0.01, priceAfterSocial - appliedMatDiscount);

      const reqMats = item.materials || [];
      const canCraft = isBlacksmith && reqMats.length > 0 && reqMats.every((req) => {
        const totalStaged = staged
          .filter((s) => s.name.toLowerCase() === req.name.toLowerCase())
          .reduce((a, b) => a + b.qty, 0);
        return totalStaged >= (req.qty || 1);
      });

      const dcInfo = calculateHaggleDC(item.price, item.rarity);

      return {
        ...item,
        index: idx,
        isActive: idx === this.carouselIndex,
        formattedPrice: formatCoins(finalPrice),
        baseFormattedPrice: formatCoins(item.price),
        appliedMatDiscountFormatted: appliedMatDiscount > 0 ? formatCoins(appliedMatDiscount) : null,
        finalPrice,
        negState,
        stealState,
        dcTotal: dcInfo.total,
        materials: reqMats,
        staged,
        canCraft,
        recipeAllowed: Boolean(item.recipeAllowed)
      };
    });

    const selectedItem = items[this.carouselIndex] || null;

    const rumors = (currentShop.rumors || []).map((r) => ({
      ...r,
      formattedPrice: formatCoins(r.price),
      isUnlocked: isGM || Boolean(unlockedRumors[r.id])
    }));

    const encargos = (currentShop.encargos || []).map((e) => ({
      ...e,
      formattedReward: formatCoins(e.reward)
    }));

    return {
      isGM,
      shopOpen,
      isTavern,
      isSupplies,
      isBlacksmith,
      isForSale,
      activeSection: this.activeSection,
      shops: Object.values(shops).map((s) => ({
        ...s,
        isActive: s.id === this.activeShop
      })),
      currentShop,
      items,
      selectedItem,
      rumors,
      encargos,
      sellableItems: this.activeSection === "sell" ? this.getSellableItems(actor) : [],
      rationsCount: isSupplies ? this.getRationsCount(actor) : 0,
      bulkInfo: !isTavern ? this.getBulkInfo(actor) : null,
      actorName: actor ? actor.name : "Sin personaje seleccionado",
      actorCoins: actor?.inventory?.coins ? formatCoins(actor.inventory.coins.goldValue) : "0 gp"
    };
  }

  activateListeners(html) {
    super.activateListeners(html);

    html.find(".shop-tab").click((ev) => {
      this.activeShop = ev.currentTarget.dataset.shop;
      this.activeSection = this.activeShop === "tavern" ? "rumors" : "catalog";
      this.carouselIndex = 0;
      this.render();
    });

    html.find(".sub-tab").click((ev) => {
      this.activeSection = ev.currentTarget.dataset.section;
      this.carouselIndex = 0;
      this.render();
    });

    html.find(".carousel-prev").click(() => {
      const len = this._getCurrentListLength();
      if (len === 0) return;
      this.carouselIndex = (this.carouselIndex - 1 + len) % len;
      this.render();
    });

    html.find(".carousel-next").click(() => {
      const len = this._getCurrentListLength();
      if (len === 0) return;
      this.carouselIndex = (this.carouselIndex + 1) % len;
      this.render();
    });

    html.find(".carousel-thumb").click((ev) => {
      this.carouselIndex = Number(ev.currentTarget.dataset.index);
      this.render();
    });

    // Acciones de Jugador
    html.find(".btn-buy").click((ev) => this._onBuyItem(ev.currentTarget.dataset.itemId));
    html.find(".btn-haggle").click((ev) => this._onNegotiate(ev.currentTarget.dataset.itemId, "diplomacy"));
    html.find(".btn-intimidate").click((ev) => this._onNegotiate(ev.currentTarget.dataset.itemId, "intimidation"));
    html.find(".btn-steal").click((ev) => this._onSteal(ev.currentTarget.dataset.itemId));
    html.find(".btn-learn-recipe").click((ev) => this._onLearnRecipe(ev.currentTarget.dataset.itemId));
    html.find(".btn-craft").click((ev) => this._onCraftItem(ev.currentTarget.dataset.itemId));
    html.find(".btn-clear-staged").click((ev) => {
      delete this.stagedMaterials[ev.currentTarget.dataset.itemId];
      this.render();
    });
    html.find(".btn-buy-rumor").click((ev) => this._onBuyRumor(ev.currentTarget.dataset.rumorId));
    html.find(".btn-deliver-encargo").click((ev) => this._onDeliverEncargo(ev.currentTarget.dataset.encargoId));
    html.find(".btn-sell-item").click((ev) => this._onSellItem(ev.currentTarget.dataset.actorItemId));

    const dropZone = html[0];
    dropZone.addEventListener("dragover", (e) => e.preventDefault());
    dropZone.addEventListener("drop", (e) => this._onDrop(e));

    // Acciones GM
    if (game.user.isGM) {
      html.find(".gm-toggle-shop").click(async () => {
        const current = game.settings.get(MODULE_ID, "shopOpen");
        await game.settings.set(MODULE_ID, "shopOpen", !current);
        ui.notifications.info(!current ? "Tienda ABIERTA para jugadores." : "Tienda CERRADA para jugadores.");
      });

      html.find(".gm-price-input").change(async (ev) => {
        const itemId = ev.currentTarget.dataset.itemId;
        const newPrice = Math.max(0.01, parseFloat(ev.currentTarget.value) || 0.01);
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const item = shops[this.activeShop][listKey].find((i) => i.id === itemId);
        if (item) {
          item.price = newPrice;
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
      });

      html.find(".gm-toggle-recipe").click(async (ev) => {
        const itemId = ev.currentTarget.dataset.itemId;
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const item = shops[this.activeShop][listKey].find((i) => i.id === itemId);
        if (item) {
          item.recipeAllowed = !item.recipeAllowed;
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
      });

      html.find(".gm-remove-item").click(async (ev) => {
        const itemId = ev.currentTarget.dataset.itemId;
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        shops[this.activeShop][listKey] = shops[this.activeShop][listKey].filter((i) => i.id !== itemId);
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });

      html.find(".gm-remove-mat").click(async (ev) => {
        const { itemId, matId } = ev.currentTarget.dataset;
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const item = shops[this.activeShop][listKey].find((i) => i.id === itemId);
        if (item && item.materials) {
          item.materials = item.materials.filter((m) => m.id !== matId);
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
      });

      html.find(".gm-remove-vendor").click(async () => {
        const shops = getMergedShops();
        shops[this.activeShop].vendor = null;
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });

      html.find(".gm-add-rumor").click(() => this._onAddRumorDialog());
      html.find(".gm-remove-rumor").click(async (ev) => {
        const rumorId = ev.currentTarget.dataset.rumorId;
        const shops = getMergedShops();
        shops.tavern.rumors = shops.tavern.rumors.filter((r) => r.id !== rumorId);
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });

      html.find(".gm-encargo-qty, .gm-encargo-reward").change(async (ev) => {
        const encargoId = ev.currentTarget.dataset.encargoId;
        const field = ev.currentTarget.classList.contains("gm-encargo-qty") ? "qty" : "reward";
        const val = Math.max(field === "qty" ? 1 : 0.01, parseFloat(ev.currentTarget.value) || 1);
        const shops = getMergedShops();
        const enc = shops[this.activeShop].encargos.find((e) => e.id === encargoId);
        if (enc) {
          enc[field] = field === "qty" ? Math.round(val) : val;
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
      });

      html.find(".gm-remove-encargo").click(async (ev) => {
        const encargoId = ev.currentTarget.dataset.encargoId;
        const shops = getMergedShops();
        shops[this.activeShop].encargos = shops[this.activeShop].encargos.filter((e) => e.id !== encargoId);
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });
    }
  }

  _getCurrentListLength() {
    const shops = getMergedShops();
    const listKey = this.activeSection === "forSale" ? "forSale" : "items";
    return (shops[this.activeShop][listKey] || []).length;
  }

  async _onDrop(event) {
    event.preventDefault();
    let data;
    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
    } catch {
      return;
    }

    const isMatDropZone = event.target.closest(".material-dropzone");
    const item = data.type === "Item" ? await fromUuid(data.uuid) : null;

    if (isMatDropZone && item && this.activeShop === "blacksmith") {
      const targetItemId = isMatDropZone.dataset.itemId;
      const actor = this.getActiveActor();

      if (game.user.isGM && (!item.parent || item.parent.id !== actor?.id)) {
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const shopItem = shops[this.activeShop][listKey].find((i) => i.id === targetItemId);
        if (shopItem) {
          if (!shopItem.materials) shopItem.materials = [];
          shopItem.materials.push({
            id: foundry.utils.randomID(),
            name: item.name,
            img: item.img,
            valueGp: Math.max(0.01, getItemPriceGp(item)),
            qty: 1
          });
          await game.settings.set(MODULE_ID, "shopsData", shops);
          ui.notifications.info(`Material "${item.name}" añadido.`);
        }
        return;
      }

      if (actor && item.parent?.id === actor.id) {
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const shopItem = shops[this.activeShop][listKey].find((i) => i.id === targetItemId);
        const allowed = (shopItem?.materials || []).some((m) => m.name.toLowerCase() === item.name.toLowerCase());

        if (!allowed) {
          return ui.notifications.warn(`"${item.name}" no está en la lista de materiales aceptados.`);
        }

        if (!this.stagedMaterials[targetItemId]) this.stagedMaterials[targetItemId] = [];
        const existing = this.stagedMaterials[targetItemId].find((m) => m.actorItemId === item.id);
        const maxOwned = item.system?.quantity || 1;

        if (existing) {
          if (existing.qty >= maxOwned) return ui.notifications.warn("No tienes más unidades de ese material.");
          existing.qty += 1;
        } else {
          this.stagedMaterials[targetItemId].push({
            actorItemId: item.id,
            name: item.name,
            img: item.img,
            valueGp: Math.max(0.01, getItemPriceGp(item)),
            qty: 1
          });
        }
        this.render();
        return;
      }
    }

    if (!game.user.isGM) return;

    const shops = getMergedShops();

    if (data.type === "Actor") {
      const actor = await fromUuid(data.uuid);
      if (!actor) return;
      shops[this.activeShop].vendor = { uuid: actor.uuid, name: actor.name, img: actor.img };
      await game.settings.set(MODULE_ID, "shopsData", shops);
      ui.notifications.info(`${actor.name} asignado como vendedor.`);
      return;
    }

    if (data.type === "Item" && item) {
      if (this.activeSection === "encargos") {
        shops[this.activeShop].encargos.push({
          id: foundry.utils.randomID(),
          uuid: item.uuid,
          name: item.name,
          img: item.img,
          qty: 1,
          reward: Math.max(1, getItemPriceGp(item))
        });
        await game.settings.set(MODULE_ID, "shopsData", shops);
        ui.notifications.info(`Encargo "${item.name}" añadido.`);
        return;
      }

      if (this.activeShop === "tavern" || this.activeSection === "sell") return;

      const listKey = this.activeSection === "forSale" ? "forSale" : "items";
      shops[this.activeShop][listKey].push({
        id: foundry.utils.randomID(),
        uuid: item.uuid,
        name: item.name,
        img: item.img,
        price: Math.max(1, getItemPriceGp(item)),
        rarity: item.system?.traits?.rarity || "common",
        recipeAllowed: false,
        materials: []
      });

      this.carouselIndex = shops[this.activeShop][listKey].length - 1;
      await game.settings.set(MODULE_ID, "shopsData", shops);
      ui.notifications.info(`${item.name} añadido.`);
    }
  }

  async _consumeStagedMaterials(actor, itemId) {
    const staged = this.stagedMaterials[itemId] || [];
    for (const mat of staged) {
      const actorItem = actor.items.get(mat.actorItemId);
      if (!actorItem) continue;
      const currentQty = actorItem.system?.quantity || 1;
      if (currentQty <= mat.qty) await actorItem.delete();
      else await actorItem.update({ "system.quantity": currentQty - mat.qty });
    }
    delete this.stagedMaterials[itemId];
  }

  async _onBuyItem(itemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const shops = getMergedShops();
    const listKey = this.activeSection === "forSale" ? "forSale" : "items";
    const shopItem = shops[this.activeShop][listKey].find((i) => i.id === itemId);
    if (!shopItem) return;

    const isForSale = this.activeSection === "forSale";
    const negotiations = actor.getFlag(MODULE_ID, "negotiations") || {};
    const negState = isForSale ? null : negotiations[itemId];

    let priceAfterSocial = isForSale ? shopItem.price * 0.75 : (negState ? shopItem.price * negState.mult : shopItem.price);
    const staged = this.stagedMaterials[itemId] || [];
    const stagedValueGp = staged.reduce((sum, m) => sum + m.valueGp * m.qty, 0);
    const appliedDiscount = Math.min(stagedValueGp, priceAfterSocial * 0.5);
    const finalPriceGp = Math.max(0.01, priceAfterSocial - appliedDiscount);
    const cost = gpToCoins(finalPriceGp);

    if (actor.inventory.coins.copperValue < cost.totalCopper) {
      return ui.notifications.error(`${actor.name} no tiene suficiente dinero (${formatCoins(finalPriceGp)}).`);
    }

    const sourceItem = await fromUuid(shopItem.uuid);
    if (!sourceItem) return ui.notifications.error("No se encontró el objeto original.");

    await actor.inventory.removeCoins({ gp: cost.gp, sp: cost.sp, cp: cost.cp });
    if (staged.length > 0) await this._consumeStagedMaterials(actor, itemId);
    await actor.createEmbeddedDocuments("Item", [sourceItem.toObject()]);

    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> compró <strong>${shopItem.name}</strong> por <strong>${formatCoins(finalPriceGp)}</strong>.</div>`
    });

    ui.notifications.info(`¡Compraste ${shopItem.name}!`);
    this.render();
  }

  async _onSellItem(actorItemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const item = actor.items.get(actorItemId);
    if (!item) return;

    const sellGp = getItemPriceGp(item) * 0.7; // 30% menos que el precio base
    if (sellGp <= 0) return ui.notifications.warn("Este objeto no tiene valor de venta.");

    const coins = gpToCoins(sellGp);
    const currentQty = item.system?.quantity || 1;
    const itemName = item.name;

    if (currentQty <= 1) {
      await item.delete();
    } else {
      await item.update({ "system.quantity": currentQty - 1 });
    }

    await actor.inventory.addCoins({ gp: coins.gp, sp: coins.sp, cp: coins.cp });

    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> vendió <strong>1x ${itemName}</strong> por <strong>${formatCoins(sellGp)}</strong> (-30%).</div>`
    });

    ui.notifications.info(`Vendiste ${itemName} por ${formatCoins(sellGp)}.`);
    this.render();
  }

  async _onCraftItem(itemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const shops = getMergedShops();
    const listKey = this.activeSection === "forSale" ? "forSale" : "items";
    const shopItem = shops[this.activeShop][listKey].find((i) => i.id === itemId);
    if (!shopItem) return;

    const sourceItem = await fromUuid(shopItem.uuid);
    if (!sourceItem) return ui.notifications.error("No se encontró el objeto original.");

    await this._consumeStagedMaterials(actor, itemId);
    await actor.createEmbeddedDocuments("Item", [sourceItem.toObject()]);

    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> crafteó <strong>${shopItem.name}</strong> en la Herrería.</div>`
    });

    ui.notifications.info(`¡Crafteaste ${shopItem.name}!`);
    this.render();
  }

  async _onNegotiate(itemId, skillKey) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const negotiations = foundry.utils.deepClone(actor.getFlag(MODULE_ID, "negotiations") || {});
    if (negotiations[itemId]) return ui.notifications.warn("Ya negociaste por este objeto. El precio quedó bloqueado.");

    const shops = getMergedShops();
    const shopItem = shops[this.activeShop].items.find((i) => i.id === itemId);
    if (!shopItem) return;

    const skill = actor.skills?.[skillKey];
    if (!skill) return ui.notifications.error(`Este personaje no tiene la habilidad ${skillKey}.`);

    const dcInfo = calculateHaggleDC(shopItem.price, shopItem.rarity);
    const roll = await skill.roll({ dc: { value: dcInfo.total, visible: true } });
    if (!roll) return;

    const degree = roll.degreeOfSuccess;
    let mult = 1.0;
    let label = "Fallo (Sin cambio)";

    if (skillKey === "diplomacy") {
      if (degree === 3) { mult = 0.5; label = "Regateo Éxito Crítico (-50%)"; }
      else if (degree === 2) { mult = 0.75; label = "Regateo Éxito (-25%)"; }
      else if (degree === 0) { mult = 1.25; label = "Regateo Fallo Crítico (+25%)"; }
    } else {
      if (degree === 3) { mult = 0.90; label = "Intimidar Éxito Crítico (-10%)"; }
      else if (degree === 2) { mult = 0.95; label = "Intimidar Éxito (-5%)"; }
      else if (degree === 0) { mult = 1.10; label = "Intimidar Fallo Crítico (+10%)"; }
    }

    negotiations[itemId] = { mult, label };
    await actor.setFlag(MODULE_ID, "negotiations", negotiations);
    ui.notifications.info(label);
    this.render();
  }

  async _onSteal(itemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const steals = foundry.utils.deepClone(actor.getFlag(MODULE_ID, "steals") || {});
    if (steals[itemId]) return ui.notifications.warn("Ya intentaste robar este objeto.");

    const shops = getMergedShops();
    const shopItem = shops[this.activeShop].items.find((i) => i.id === itemId);
    if (!shopItem) return;

    const thievery = actor.skills?.thievery;
    if (!thievery) return ui.notifications.error("Este personaje no tiene la habilidad Thievery.");

    const dcInfo = calculateHaggleDC(shopItem.price, shopItem.rarity);
    const roll = await thievery.roll({ dc: { value: dcInfo.total, visible: true } });
    if (!roll) return;

    steals[itemId] = true;
    await actor.setFlag(MODULE_ID, "steals", steals);

    if (roll.degreeOfSuccess >= 2) {
      const sourceItem = await fromUuid(shopItem.uuid);
      if (sourceItem) await actor.createEmbeddedDocuments("Item", [sourceItem.toObject()]);
      ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> logró robar <strong>${shopItem.name}</strong> sin ser visto.</div>`
      });
      ui.notifications.info(`¡Robaste ${shopItem.name}!`);
    } else {
      ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="pf2e-shop-chat" style="color:#ef4444;"><strong>${actor.name}</strong> fue descubierto intentando robar <strong>${shopItem.name}</strong>.</div>`
      });
      ui.notifications.error("¡Te descubrieron intentando robar!");
    }
    this.render();
  }

  async _onLearnRecipe(itemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const shops = getMergedShops();
    const listKey = this.activeSection === "forSale" ? "forSale" : "items";
    const shopItem = shops[this.activeShop][listKey].find((i) => i.id === itemId);
    if (!shopItem || !shopItem.recipeAllowed) return;

    const formulas = foundry.utils.deepClone(actor.system?.crafting?.formulas || []);
    if (formulas.some((f) => f.uuid === shopItem.uuid)) {
      return ui.notifications.info("Ya conoces esta fórmula.");
    }

    formulas.push({ uuid: shopItem.uuid });
    await actor.update({ "system.crafting.formulas": formulas });

    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> aprendió la receta de <strong>${shopItem.name}</strong>.</div>`
    });
    ui.notifications.info(`¡Receta de ${shopItem.name} añadida a tu libro de fórmulas!`);
  }

  async _onAddRumorDialog() {
    new Dialog({
      title: "Nuevo Rumor o Trabajo",
      content: `
        <form>
          <div class="form-group"><label>Título:</label><input type="text" name="title" placeholder="Ej: Rumor del bosque oscuro" /></div>
          <div class="form-group"><label>Precio (GP):</label><input type="number" name="price" value="5" step="0.01" min="0" /></div>
          <div class="form-group"><label>Información / Misión:</label><textarea name="content" rows="4" placeholder="Escribe el rumor o detalles del trabajo..."></textarea></div>
        </form>
      `,
      buttons: {
        save: {
          icon: '<i class="fa-solid fa-check"></i>',
          label: "Guardar",
          callback: async (html) => {
            const title = html.find('[name="title"]').val()?.trim() || "Rumor sin título";
            const price = Math.max(0, parseFloat(html.find('[name="price"]').val()) || 0);
            const content = html.find('[name="content"]').val()?.trim() || "";
            const shops = getMergedShops();
            shops.tavern.rumors.push({ id: foundry.utils.randomID(), title, price, content });
            await game.settings.set(MODULE_ID, "shopsData", shops);
          }
        },
        cancel: { label: "Cancelar" }
      },
      default: "save"
    }).render(true);
  }

  async _onBuyRumor(rumorId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const shops = getMergedShops();
    const rumor = shops.tavern.rumors.find((r) => r.id === rumorId);
    if (!rumor) return;

    const cost = gpToCoins(rumor.price);
    if (cost.totalCopper > 0 && actor.inventory.coins.copperValue < cost.totalCopper) {
      return ui.notifications.error(`${actor.name} no tiene suficiente dinero (${formatCoins(rumor.price)}).`);
    }

    if (cost.totalCopper > 0) {
      await actor.inventory.removeCoins({ gp: cost.gp, sp: cost.sp, cp: cost.cp });
    }

    const unlocked = foundry.utils.deepClone(actor.getFlag(MODULE_ID, "rumors") || {});
    unlocked[rumorId] = true;
    await actor.setFlag(MODULE_ID, "rumors", unlocked);

    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> pagó <strong>${formatCoins(rumor.price)}</strong> en la Taberna por: <strong>${rumor.title}</strong>.</div>`
    });

    this.render();
  }

  async _onDeliverEncargo(encargoId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const shops = getMergedShops();
    const encargo = shops[this.activeShop].encargos.find((e) => e.id === encargoId);
    if (!encargo) return;

    const matchingItems = actor.items.filter((i) => i.name.toLowerCase() === encargo.name.toLowerCase());
    const totalOwned = matchingItems.reduce((sum, i) => sum + (i.system?.quantity || 1), 0);

    if (totalOwned < encargo.qty) {
      return ui.notifications.error(`Necesitas ${encargo.qty}x ${encargo.name} (tienes ${totalOwned}).`);
    }

    let remaining = encargo.qty;
    for (const item of matchingItems) {
      if (remaining <= 0) break;
      const qty = item.system?.quantity || 1;
      if (qty <= remaining) {
        remaining -= qty;
        await item.delete();
      } else {
        await item.update({ "system.quantity": qty - remaining });
        remaining = 0;
      }
    }

    const rewardCoins = gpToCoins(encargo.reward);
    await actor.inventory.addCoins({ gp: rewardCoins.gp, sp: rewardCoins.sp, cp: rewardCoins.cp });

    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> entregó <strong>${encargo.qty}x ${encargo.name}</strong> y recibió <strong>${formatCoins(encargo.reward)}</strong>.</div>`
    });

    ui.notifications.info(`¡Encargo completado! Recibiste ${formatCoins(encargo.reward)}.`);
    this.render();
  }
}
