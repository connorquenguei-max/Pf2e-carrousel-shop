const MODULE_ID = "pf2e-carousel-shop";

const DEFAULT_SHOPS = {
  magic: { id: "magic", label: "Tienda Mágica", icon: "fa-solid fa-hat-wizard", vendor: null, reputation: 50, items: [], forSale: [], encargos: [] },
  supplies: { id: "supplies", label: "Conveniencia", icon: "fa-solid fa-campground", vendor: null, reputation: 50, items: [], forSale: [], encargos: [] },
  blacksmith: { id: "blacksmith", label: "Herrería", icon: "fa-solid fa-hammer", vendor: null, reputation: 50, items: [], forSale: [], encargos: [] },
  alchemist: { id: "alchemist", label: "Alquimista", icon: "fa-solid fa-flask", vendor: null, reputation: 50, items: [], forSale: [], encargos: [] },
  itinerant: { id: "itinerant", label: "Itinerante", icon: "fa-solid fa-wagon-covered", vendor: null, reputation: 50, items: [], forSale: [], encargos: [] },
  blackmarket: { id: "blackmarket", label: "Mercado Negro", icon: "fa-solid fa-mask", vendor: null, reputation: 50, keyItem: null, items: [], forSale: [], encargos: [] },
  tavern: { id: "tavern", label: "Taberna", icon: "fa-solid fa-beer-mug-empty", vendor: null, reputation: 50, rumors: [], encargos: [] }
};

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "shopsData", {
    name: "Datos de las Tiendas",
    scope: "world",
    config: false,
    type: Object,
    default: foundry.utils.deepClone(DEFAULT_SHOPS),
    onChange: () => { if (game.pf2eCarouselShop?.rendered) game.pf2eCarouselShop.render(); }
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

  game.settings.register(MODULE_ID, "itinerantOpen", {
    name: "Vendedor Itinerante Activo",
    scope: "world",
    config: false,
    type: Boolean,
    default: false,
    onChange: () => { if (game.pf2eCarouselShop?.rendered) game.pf2eCarouselShop.render(); }
  });
});

// Socket para que el GM actualice el stock cuando un jugador compra o roba
Hooks.once("ready", () => {
  game.socket.on(`module.${MODULE_ID}`, async (payload) => {
    if (!game.user.isGM) return;
    if (payload.action === "decrementStock") {
      await decrementStockAsGM(payload.shopId, payload.listKey, payload.itemId);
    }
  });
});

async function decrementStockAsGM(shopId, listKey, itemId) {
  const shops = getMergedShops();
  const item = shops[shopId]?.[listKey]?.find((i) => i.id === itemId);
  if (item && item.stock > 0) {
    item.stock = Math.max(0, item.stock - 1);
    await game.settings.set(MODULE_ID, "shopsData", shops);
  }
}

async function requestStockDecrement(shopId, listKey, itemId) {
  if (game.user.isGM) {
    await decrementStockAsGM(shopId, listKey, itemId);
  } else {
    game.socket.emit(`module.${MODULE_ID}`, { action: "decrementStock", shopId, listKey, itemId });
  }
}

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
      if (!game.pf2eCarouselShop) game.pf2eCarouselShop = new CarouselShopApp();
      game.pf2eCarouselShop.render(true);
    }
  });
});

function getMergedShops() {
  const saved = game.settings.get(MODULE_ID, "shopsData") || {};
  const merged = foundry.utils.mergeObject(foundry.utils.deepClone(DEFAULT_SHOPS), saved, { inplace: false });
  for (const key of Object.keys(merged)) {
    if (typeof merged[key].reputation !== "number") merged[key].reputation = 50;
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
  const rarityBonuses = { common: 0, uncommon: 2, rare: 4, unique: 5 };
  return { total: baseDC + (rarityBonuses[rarity?.toLowerCase()] ?? 0) };
}

function gpToCoins(priceGp) {
  const totalCopper = Math.max(0, Math.round(priceGp * 100));
  return {
    gp: Math.floor(totalCopper / 100),
    sp: Math.floor((totalCopper % 100) / 10),
    cp: totalCopper % 10,
    totalCopper
  };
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
  const p = item?.system?.price?.value;
  if (!p) return 0;
  return (p.pp || 0) * 10 + (p.gp || 0) + (p.sp || 0) / 10 + (p.cp || 0) / 100;
}

function getReputationInfo(rep) {
  const val = Math.max(0, Math.min(100, Number(rep) || 0));
  if (val < 45) return { value: val, face: "😠", label: "Hostil", cls: "rep-angry", canLuck: false };
  if (val <= 55) return { value: val, face: "😐", label: "Neutral", cls: "rep-neutral", canLuck: false };
  return { value: val, face: "😄", label: val > 90 ? "Venerado (Suerte)" : "Amistoso", cls: "rep-happy", canLuck: val > 90 };
}

class CarouselShopApp extends Application {
  constructor(options = {}) {
    super(options);
    this.activeShop = "magic";
    this.activeSection = "catalog";
    this.carouselIndex = 0;
    this.stagedMaterials = {};
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "pf2e-carousel-shop-app",
      title: "Mercado de la Campaña",
      template: `modules/${MODULE_ID}/templates/shop.hbs`,
      width: 980,
      height: 740,
      resizable: true,
      classes: ["pf2e-carousel-shop-window"]
    });
  }

  getActiveActor() {
    return canvas.tokens.controlled[0]?.actor || game.user.character || null;
  }

  getRationsCount(actor) {
    if (!actor) return 0;
    return actor.items.filter((i) => /raci[oó]n|ration/i.test(i.name)).reduce((a, i) => a + (i.system?.quantity || 1), 0);
  }

  getBulkInfo(actor) {
    const bulk = actor?.inventory?.bulk;
    if (!bulk) return { text: "0 / 0", isEncumbered: false };
    return {
      text: `${bulk.value?.toString() ?? "0"} / ${bulk.encumberedAfter ?? 5} (Máx ${bulk.max ?? 10})`,
      isEncumbered: Boolean(bulk.isEncumbered || bulk.isOverMax)
    };
  }

  getSellableItems(actor) {
    if (!actor?.inventory) return [];
    return actor.inventory
      .filter((i) => !i.isCoinage && (i.system?.quantity || 0) > 0)
      .map((i) => {
        const baseGp = getItemPriceGp(i);
        const sellGp = baseGp * 0.7;
        return { id: i.id, name: i.name, img: i.img, qty: i.system?.quantity || 1, baseFormatted: formatCoins(baseGp), sellGp, sellFormatted: formatCoins(sellGp), canSell: sellGp > 0 };
      })
      .filter((i) => i.canSell)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getData() {
    const shops = getMergedShops();
    const isGM = game.user.isGM;
    const shopOpen = game.settings.get(MODULE_ID, "shopOpen");
    const itinerantOpen = game.settings.get(MODULE_ID, "itinerantOpen");
    const actor = this.getActiveActor();

    if (this.activeShop === "itinerant" && !itinerantOpen && !isGM) {
      this.activeShop = "magic";
    }

    const currentShop = shops[this.activeShop] || shops.magic;
    const isTavern = this.activeShop === "tavern";
    const isSupplies = this.activeShop === "supplies";
    const isBlacksmith = this.activeShop === "blacksmith";
    const isAlchemist = this.activeShop === "alchemist";
    const isBlackmarket = this.activeShop === "blackmarket";
    const isItinerant = this.activeShop === "itinerant";

    // Acceso al Mercado Negro
    const bmUnlocked = isGM || !isBlackmarket || !currentShop.keyItem || Boolean(actor?.getFlag(MODULE_ID, "bmUnlocked"));

    if (isTavern && !["rumors", "encargos"].includes(this.activeSection)) this.activeSection = "rumors";
    else if (!isTavern && !["catalog", "forSale", "encargos", "sell"].includes(this.activeSection)) this.activeSection = "catalog";

    const negotiations = actor?.getFlag(MODULE_ID, "negotiations") || {};
    const steals = actor?.getFlag(MODULE_ID, "steals") || {};
    const luckRolls = actor?.getFlag(MODULE_ID, "luckRolls") || {};
    const unlockedRumors = actor?.getFlag(MODULE_ID, "rumors") || {};

    let rawItems = this.activeSection === "forSale" ? (currentShop.forSale || []) : (currentShop.items || []);
    if (this.carouselIndex >= rawItems.length) this.carouselIndex = Math.max(0, rawItems.length - 1);

    const isForSale = this.activeSection === "forSale";
    const repInfo = getReputationInfo(currentShop.reputation);

    const items = rawItems.map((item, idx) => {
      const bmMult = isBlackmarket ? 10 : 1; // Mercado Negro x10
      const effectiveBasePrice = item.price * bmMult;

      const negState = isForSale ? null : (negotiations[item.id] || null);
      const stealState = isForSale ? null : (steals[item.id] || null);
      const luckState = luckRolls[item.id] || null;

      let priceAfterSocial = isForSale ? effectiveBasePrice * 0.75 : (negState ? effectiveBasePrice * negState.mult : effectiveBasePrice);
      if (luckState) {
        priceAfterSocial = priceAfterSocial * (1 - luckState.discount / 100);
      }

      const staged = this.stagedMaterials[item.id] || [];
      const stagedValueGp = staged.reduce((sum, m) => sum + m.valueGp * m.qty, 0);
      const appliedMatDiscount = isBlacksmith ? Math.min(stagedValueGp, priceAfterSocial * 0.5) : 0;
      const finalPrice = Math.max(0.01, priceAfterSocial - appliedMatDiscount);

      const reqMats = item.materials || [];
      const canCraft = isBlacksmith && reqMats.length > 0 && reqMats.every((req) => {
        const totalStaged = staged.filter((s) => s.name.toLowerCase() === req.name.toLowerCase()).reduce((a, b) => a + b.qty, 0);
        return totalStaged >= (req.qty || 1);
      });

      const baseCoins = gpToCoins(item.price);
      const stockVal = typeof item.stock === "number" ? item.stock : -1;
      const isOutOfStock = stockVal === 0;

      return {
        ...item,
        index: idx,
        isActive: idx === this.carouselIndex,
        formattedPrice: formatCoins(finalPrice),
        baseFormattedPrice: formatCoins(effectiveBasePrice),
        appliedMatDiscountFormatted: appliedMatDiscount > 0 ? formatCoins(appliedMatDiscount) : null,
        baseGp: baseCoins.gp,
        baseSp: baseCoins.sp,
        baseCp: baseCoins.cp,
        stock: stockVal,
        isInfiniteStock: stockVal < 0,
        isOutOfStock,
        negState,
        stealState,
        luckState,
        dcTotal: calculateHaggleDC(effectiveBasePrice, item.rarity).total,
        materials: reqMats,
        staged,
        canCraft,
        recipeAllowed: Boolean(item.recipeAllowed)
      };
    });

    const visibleShops = Object.values(shops)
      .filter((s) => s.id !== "itinerant" || itinerantOpen || isGM)
      .map((s) => ({ ...s, isActive: s.id === this.activeShop }));

    return {
      isGM,
      shopOpen,
      itinerantOpen,
      isTavern,
      isSupplies,
      isBlacksmith,
      isAlchemist,
      isBlackmarket,
      isItinerant,
      bmUnlocked,
      isForSale,
      activeSection: this.activeSection,
      shops: visibleShops,
      currentShop,
      repInfo,
      items,
      selectedItem: items[this.carouselIndex] || null,
            rumors: (currentShop.rumors || []).map((r) => ({
        ...r,
        formattedPrice: formatCoins(r.price),
        formattedReward: r.reward ? formatCoins(r.reward) : null,
        isUnlocked: isGM || r.isBounty || r.price <= 0 || Boolean(unlockedRumors[r.id])
      })),

      encargos: (currentShop.encargos || []).map((e) => ({ ...e, formattedReward: formatCoins(e.reward) })),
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
    html.find(".btn-luck").click((ev) => this._onLuckRoll(ev.currentTarget.dataset.itemId));
    html.find(".btn-learn-recipe").click((ev) => this._onLearnRecipe(ev.currentTarget.dataset.itemId));
    html.find(".btn-craft").click((ev) => this._onCraftItem(ev.currentTarget.dataset.itemId));
    html.find(".btn-clear-staged").click((ev) => { delete this.stagedMaterials[ev.currentTarget.dataset.itemId]; this.render(); });
    html.find(".btn-buy-rumor").click((ev) => this._onBuyRumor(ev.currentTarget.dataset.rumorId));
    html.find(".btn-deliver-encargo").click((ev) => this._onDeliverEncargo(ev.currentTarget.dataset.encargoId));
    html.find(".btn-sell-item").click((ev) => this._onSellItem(ev.currentTarget.dataset.actorItemId));
    html.find(".btn-unlock-bm").click(() => this._onUnlockBlackmarket());

    const dropZone = html[0];
    dropZone.addEventListener("dragover", (e) => e.preventDefault());
    dropZone.addEventListener("drop", (e) => this._onDrop(e));

    // Acciones GM
    if (game.user.isGM) {
      html.find(".gm-toggle-shop").click(async () => {
        const cur = game.settings.get(MODULE_ID, "shopOpen");
        await game.settings.set(MODULE_ID, "shopOpen", !cur);
      });

      html.find(".gm-toggle-itinerant").click(async () => {
        const cur = game.settings.get(MODULE_ID, "itinerantOpen");
        await game.settings.set(MODULE_ID, "itinerantOpen", !cur);
        ui.notifications.info(!cur ? "Vendedor Itinerante HABILITADO." : "Vendedor Itinerante OCULTO.");
      });

      html.find(".gm-rep-input").change(async (ev) => {
        const val = Math.max(0, Math.min(100, parseInt(ev.currentTarget.value) || 0));
        const shops = getMergedShops();
        shops[this.activeShop].reputation = val;
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });

      // Precio separado en GP / SP / CP
      html.find(".gm-coin-gp, .gm-coin-sp, .gm-coin-cp").change(async (ev) => {
        const parent = ev.currentTarget.closest(".gm-coins-editor");
        const itemId = parent.dataset.itemId;
        const gp = Math.max(0, parseInt(parent.querySelector(".gm-coin-gp").value) || 0);
        const sp = Math.max(0, parseInt(parent.querySelector(".gm-coin-sp").value) || 0);
        const cp = Math.max(0, parseInt(parent.querySelector(".gm-coin-cp").value) || 0);
        const totalGp = Math.max(0.01, gp + sp / 10 + cp / 100);

        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const item = shops[this.activeShop][listKey].find((i) => i.id === itemId);
        if (item) {
          item.price = totalGp;
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
      });

      // Stock del ítem (-1 = infinito, 0 = agotado)
      html.find(".gm-stock-input").change(async (ev) => {
        const itemId = ev.currentTarget.dataset.itemId;
        const raw = ev.currentTarget.value.trim();
        const stock = raw === "" ? -1 : Math.max(-1, parseInt(raw));
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const item = shops[this.activeShop][listKey].find((i) => i.id === itemId);
        if (item) {
          item.stock = isNaN(stock) ? -1 : stock;
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
      });

      // Cantidad de material en Herrería / Alquimista
      html.find(".gm-mat-qty").change(async (ev) => {
        const { itemId, matId } = ev.currentTarget.dataset;
        const qty = Math.max(1, parseInt(ev.currentTarget.value) || 1);
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const item = shops[this.activeShop][listKey].find((i) => i.id === itemId);
        const mat = item?.materials?.find((m) => m.id === matId);
        if (mat) {
          mat.qty = qty;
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
        if (item?.materials) {
          item.materials = item.materials.filter((m) => m.id !== matId);
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
      });

      html.find(".gm-remove-vendor").click(async () => {
        const shops = getMergedShops();
        shops[this.activeShop].vendor = null;
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });

      html.find(".gm-remove-bm-key").click(async () => {
        const shops = getMergedShops();
        shops.blackmarket.keyItem = null;
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });

      html.find(".gm-add-rumor").click(() => this._onAddRumorDialog());
            html.find(".gm-add-bounty").click(() => this._onAddBountyDialog());
      html.find(".gm-remove-rumor").click(async (ev) => {
        const shops = getMergedShops();
        shops.tavern.rumors = shops.tavern.rumors.filter((r) => r.id !== ev.currentTarget.dataset.rumorId);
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
        const shops = getMergedShops();
        shops[this.activeShop].encargos = shops[this.activeShop].encargos.filter((e) => e.id !== ev.currentTarget.dataset.encargoId);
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
    try { data = JSON.parse(event.dataTransfer.getData("text/plain")); } catch { return; }

    const item = data.type === "Item" ? await fromUuid(data.uuid) : null;
    const isMatDropZone = event.target.closest(".material-dropzone");
    const isBmKeyZone = event.target.closest(".bm-key-dropzone");

    // Zona de llave del Mercado Negro
    if (isBmKeyZone && item && this.activeShop === "blackmarket") {
      if (game.user.isGM) {
        const shops = getMergedShops();
        shops.blackmarket.keyItem = { name: item.name, img: item.img, uuid: item.uuid };
        await game.settings.set(MODULE_ID, "shopsData", shops);
        ui.notifications.info(`Llave del Mercado Negro configurada: ${item.name}`);
      } else {
        await this._onUnlockBlackmarket(item);
      }
      return;
    }

    // Zona de materiales (Herrería y Alquimista)
    if (isMatDropZone && item && (this.activeShop === "blacksmith" || this.activeShop === "alchemist")) {
      const targetItemId = isMatDropZone.dataset.itemId;
      const actor = this.getActiveActor();

      if (game.user.isGM && (!item.parent || item.parent.id !== actor?.id)) {
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const shopItem = shops[this.activeShop][listKey].find((i) => i.id === targetItemId);
        if (shopItem) {
          if (!shopItem.materials) shopItem.materials = [];
          shopItem.materials.push({ id: foundry.utils.randomID(), name: item.name, img: item.img, valueGp: Math.max(0.01, getItemPriceGp(item)), qty: 1 });
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
        return;
      }

      if (this.activeShop === "blacksmith" && actor && item.parent?.id === actor.id) {
        const shops = getMergedShops();
        const listKey = this.activeSection === "forSale" ? "forSale" : "items";
        const shopItem = shops[this.activeShop][listKey].find((i) => i.id === targetItemId);
        if (!(shopItem?.materials || []).some((m) => m.name.toLowerCase() === item.name.toLowerCase())) {
          return ui.notifications.warn(`"${item.name}" no es un material aceptado para este objeto.`);
        }
        if (!this.stagedMaterials[targetItemId]) this.stagedMaterials[targetItemId] = [];
        const existing = this.stagedMaterials[targetItemId].find((m) => m.actorItemId === item.id);
        const maxOwned = item.system?.quantity || 1;
        if (existing) {
          if (existing.qty >= maxOwned) return ui.notifications.warn("No tienes más unidades.");
          existing.qty += 1;
        } else {
          this.stagedMaterials[targetItemId].push({ actorItemId: item.id, name: item.name, img: item.img, valueGp: Math.max(0.01, getItemPriceGp(item)), qty: 1 });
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
      return;
    }

    if (data.type === "Item" && item) {
      if (this.activeSection === "encargos") {
        shops[this.activeShop].encargos.push({ id: foundry.utils.randomID(), uuid: item.uuid, name: item.name, img: item.img, qty: 1, reward: Math.max(1, getItemPriceGp(item)) });
        await game.settings.set(MODULE_ID, "shopsData", shops);
        return;
      }

      if (this.activeShop === "tavern" || this.activeSection === "sell") return;

      const listKey = this.activeSection === "forSale" ? "forSale" : "items";

      // Regla Vendedor Itinerante: solo 1 ítem por tipo (reemplaza el anterior de ese tipo)
      if (this.activeShop === "itinerant") {
        const existingIdx = shops.itinerant[listKey].findIndex((i) => i.itemType === item.type);
        if (existingIdx !== -1) {
          shops.itinerant[listKey].splice(existingIdx, 1);
          ui.notifications.info(`Itinerante: se reemplazó el objeto anterior de tipo "${item.type}".`);
        }
      }

      shops[this.activeShop][listKey].push({
        id: foundry.utils.randomID(),
        uuid: item.uuid,
        name: item.name,
        img: item.img,
        itemType: item.type,
        price: Math.max(0.01, getItemPriceGp(item) || 1),
        rarity: item.system?.traits?.rarity || "common",
        stock: -1, // -1 = Ilimitado
        recipeAllowed: this.activeShop === "alchemist",
        materials: []
      });

      this.carouselIndex = shops[this.activeShop][listKey].length - 1;
      await game.settings.set(MODULE_ID, "shopsData", shops);
    }
  }

  async _onUnlockBlackmarket(droppedItem = null) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu personaje primero.");

    const keyItem = getMergedShops().blackmarket.keyItem;
    if (!keyItem) return;

    const invItem = droppedItem && droppedItem.parent?.id === actor.id
      ? droppedItem
      : actor.items.find((i) => i.name.toLowerCase() === keyItem.name.toLowerCase());

    if (!invItem || invItem.name.toLowerCase() !== keyItem.name.toLowerCase()) {
      return ui.notifications.error(`Necesitas tener "${keyItem.name}" en tu inventario para entrar.`);
    }

    const qty = invItem.system?.quantity || 1;
    if (qty <= 1) await invItem.delete();
    else await invItem.update({ "system.quantity": qty - 1 });

    await actor.setFlag(MODULE_ID, "bmUnlocked", true);
    ui.notifications.info("¡Acceso al Mercado Negro desbloqueado!");
    this.render();
  }

  async _consumeStagedMaterials(actor, itemId) {
    const staged = this.stagedMaterials[itemId] || [];
    for (const mat of staged) {
      const actorItem = actor.items.get(mat.actorItemId);
      if (!actorItem) continue;
      const qty = actorItem.system?.quantity || 1;
      if (qty <= mat.qty) await actorItem.delete();
      else await actorItem.update({ "system.quantity": qty - mat.qty });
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
    if (shopItem.stock === 0) return ui.notifications.error("Este objeto está agotado.");

    const isForSale = this.activeSection === "forSale";
    const bmMult = this.activeShop === "blackmarket" ? 10 : 1;
    const effectiveBase = shopItem.price * bmMult;

    const negState = isForSale ? null : (actor.getFlag(MODULE_ID, "negotiations") || {})[itemId];
    const luckState = (actor.getFlag(MODULE_ID, "luckRolls") || {})[itemId];

    let priceAfterSocial = isForSale ? effectiveBase * 0.75 : (negState ? effectiveBase * negState.mult : effectiveBase);
    if (luckState) priceAfterSocial = priceAfterSocial * (1 - luckState.discount / 100);

    const staged = this.stagedMaterials[itemId] || [];
    const appliedDiscount = this.activeShop === "blacksmith" ? Math.min(staged.reduce((s, m) => s + m.valueGp * m.qty, 0), priceAfterSocial * 0.5) : 0;
    const finalPriceGp = Math.max(0.01, priceAfterSocial - appliedDiscount);
    const cost = gpToCoins(finalPriceGp);

    if (actor.inventory.coins.copperValue < cost.totalCopper) {
      return ui.notifications.error(`${actor.name} no tiene suficiente dinero (${formatCoins(finalPriceGp)}).`);
    }

    const sourceItem = await fromUuid(shopItem.uuid);
    if (!sourceItem) return ui.notifications.error("No se encontró el objeto original.");

    await actor.inventory.removeCoins({ gp: cost.gp, sp: cost.sp, cp: cost.cp });
    if (staged.length > 0) await this._consumeStagedMaterials(actor, itemId);

    const qtyToGive = luckState?.duplicated ? 2 : 1;

    // En Alquimista, comprar aprende la receta automáticamente
    if (this.activeShop === "alchemist") {
      const formulas = foundry.utils.deepClone(actor.system?.crafting?.formulas || []);
      if (!formulas.some((f) => f.uuid === shopItem.uuid)) {
        formulas.push({ uuid: shopItem.uuid });
        await actor.update({ "system.crafting.formulas": formulas });
      }
      ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> compró la receta de <strong>${shopItem.name}</strong> por <strong>${formatCoins(finalPriceGp)}</strong>.</div>`
      });
    } else {
      const itemData = sourceItem.toObject();
      if (qtyToGive > 1 && itemData.system?.quantity !== undefined) {
        itemData.system.quantity = qtyToGive;
        await actor.createEmbeddedDocuments("Item", [itemData]);
      } else {
        for (let k = 0; k < qtyToGive; k++) await actor.createEmbeddedDocuments("Item", [sourceItem.toObject()]);
      }
      ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> compró <strong>${qtyToGive}x ${shopItem.name}</strong> por <strong>${formatCoins(finalPriceGp)}</strong>${qtyToGive > 1 ? " (¡Suerte crítica: duplicado!)" : ""}.</div>`
      });
    }

    await requestStockDecrement(this.activeShop, listKey, itemId);
    ui.notifications.info(`¡Compra realizada!`);
    this.render();
  }

  async _onLuckRoll(itemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu token o ten un personaje asignado.");

    const shops = getMergedShops();
    if ((shops[this.activeShop].reputation || 0) <= 90) {
      return ui.notifications.warn("Necesitas más de 90 de reputación en esta tienda para tirar Suerte.");
    }

    const luckRolls = foundry.utils.deepClone(actor.getFlag(MODULE_ID, "luckRolls") || {});
    if (luckRolls[itemId]) return ui.notifications.warn("Ya tiraste el dado de suerte para este objeto.");

    const roll = await new Roll("1d100").evaluate();
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: "Tirada de Suerte en Tienda (Reputación > 90)" });

    const total = roll.total;
    const discount = Math.min(total, 60);
    const duplicated = total >= 95;
    const label = duplicated ? `¡Suerte ${total}! -60% y x2 Ítem` : `Suerte ${total}: -${discount}%`;

    luckRolls[itemId] = { total, discount, duplicated, label };
    await actor.setFlag(MODULE_ID, "luckRolls", luckRolls);
    ui.notifications.info(label);
    this.render();
  }

  async _onSellItem(actorItemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu personaje.");
    const item = actor.items.get(actorItemId);
    if (!item) return;

    const sellGp = getItemPriceGp(item) * 0.7;
    if (sellGp <= 0) return;
    const coins = gpToCoins(sellGp);
    const qty = item.system?.quantity || 1;
    const name = item.name;

    if (qty <= 1) await item.delete();
    else await item.update({ "system.quantity": qty - 1 });

    await actor.inventory.addCoins({ gp: coins.gp, sp: coins.sp, cp: coins.cp });
    ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> vendió <strong>1x ${name}</strong> por <strong>${formatCoins(sellGp)}</strong> (-30%).</div>` });
    this.render();
  }

  async _onCraftItem(itemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu personaje.");
    const shops = getMergedShops();
    const listKey = this.activeSection === "forSale" ? "forSale" : "items";
    const shopItem = shops[this.activeShop][listKey].find((i) => i.id === itemId);
    const sourceItem = shopItem ? await fromUuid(shopItem.uuid) : null;
    if (!sourceItem) return;

    await this._consumeStagedMaterials(actor, itemId);
    await actor.createEmbeddedDocuments("Item", [sourceItem.toObject()]);
    ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> crafteó <strong>${shopItem.name}</strong>.</div>` });
    this.render();
  }

  async _onNegotiate(itemId, skillKey) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu personaje.");

    const negotiations = foundry.utils.deepClone(actor.getFlag(MODULE_ID, "negotiations") || {});
    if (negotiations[itemId]) return ui.notifications.warn("Ya negociaste por este objeto.");

    const shopItem = getMergedShops()[this.activeShop].items.find((i) => i.id === itemId);
    if (!shopItem) return;

    const skill = actor.skills?.[skillKey];
    if (!skill) return ui.notifications.error(`No tienes ${skillKey}.`);

    const bmMult = this.activeShop === "blackmarket" ? 10 : 1;
    const dc = calculateHaggleDC(shopItem.price * bmMult, shopItem.rarity).total;
    const roll = await skill.roll({ dc: { value: dc, visible: true } });
    if (!roll) return;

    const d = roll.degreeOfSuccess;
    let mult = 1.0, label = "Fallo (Sin cambio)";
    if (skillKey === "diplomacy") {
      if (d === 3) { mult = 0.5; label = "Regateo Crítico (-50%)"; }
      else if (d === 2) { mult = 0.75; label = "Regateo Éxito (-25%)"; }
      else if (d === 0) { mult = 1.25; label = "Regateo Pifia (+25%)"; }
    } else {
      if (d === 3) { mult = 0.9; label = "Intimidar Crítico (-10%)"; }
      else if (d === 2) { mult = 0.95; label = "Intimidar Éxito (-5%)"; }
      else if (d === 0) { mult = 1.1; label = "Intimidar Pifia (+10%)"; }
    }

    negotiations[itemId] = { mult, label };
    await actor.setFlag(MODULE_ID, "negotiations", negotiations);
    this.render();
  }

  async _onSteal(itemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu personaje.");
    const steals = foundry.utils.deepClone(actor.getFlag(MODULE_ID, "steals") || {});
    if (steals[itemId]) return ui.notifications.warn("Ya intentaste robar este objeto.");

    const shopItem = getMergedShops()[this.activeShop].items.find((i) => i.id === itemId);
    if (!shopItem || shopItem.stock === 0) return;

    const thievery = actor.skills?.thievery;
    if (!thievery) return;

    const bmMult = this.activeShop === "blackmarket" ? 10 : 1;
    const roll = await thievery.roll({ dc: { value: calculateHaggleDC(shopItem.price * bmMult, shopItem.rarity).total, visible: true } });
    if (!roll) return;

    steals[itemId] = true;
    await actor.setFlag(MODULE_ID, "steals", steals);

    if (roll.degreeOfSuccess >= 2) {
      const sourceItem = await fromUuid(shopItem.uuid);
      if (sourceItem) await actor.createEmbeddedDocuments("Item", [sourceItem.toObject()]);
      await requestStockDecrement(this.activeShop, "items", itemId);
      ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> robó <strong>${shopItem.name}</strong>.</div>` });
    } else {
      ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="pf2e-shop-chat" style="color:#ef4444;"><strong>${actor.name}</strong> fue descubierto intentando robar <strong>${shopItem.name}</strong>.</div>` });
    }
    this.render();
  }

  async _onLearnRecipe(itemId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu personaje.");
    const listKey = this.activeSection === "forSale" ? "forSale" : "items";
    const shopItem = getMergedShops()[this.activeShop][listKey].find((i) => i.id === itemId);
    if (!shopItem?.recipeAllowed) return;

    const formulas = foundry.utils.deepClone(actor.system?.crafting?.formulas || []);
    if (formulas.some((f) => f.uuid === shopItem.uuid)) return ui.notifications.info("Ya conoces esta fórmula.");
    formulas.push({ uuid: shopItem.uuid });
    await actor.update({ "system.crafting.formulas": formulas });
    ui.notifications.info(`¡Receta de ${shopItem.name} aprendida!`);
  }

  async _onAddRumorDialog() {
    new Dialog({
      title: "Nuevo Rumor o Trabajo",
      content: `<form><div class="form-group"><label>Título:</label><input type="text" name="title"/></div><div class="form-group"><label>Precio (GP):</label><input type="number" name="price" value="5" step="0.01" min="0"/></div><div class="form-group"><label>Información:</label><textarea name="content" rows="4"></textarea></div></form>`,
      buttons: {
        save: {
          label: "Guardar",
          callback: async (html) => {
            const shops = getMergedShops();
            shops.tavern.rumors.push({
              id: foundry.utils.randomID(),
              title: html.find('[name="title"]').val()?.trim() || "Rumor",
              price: Math.max(0, parseFloat(html.find('[name="price"]').val()) || 0),
              content: html.find('[name="content"]').val()?.trim() || ""
            });
            await game.settings.set(MODULE_ID, "shopsData", shops);
          }
        }
      }
     }).render(true);
  }

  async _onAddBountyDialog() {
    let selectedImg = "icons/svg/mystery-man.svg";

    new Dialog({
      title: "Nuevo Bounty (Se Busca)",
      content: `
        <form class="bounty-form">
          <div class="form-group">
            <label>Objetivo:</label>
            <input type="text" name="title" placeholder="Nombre del personaje o criatura" />
          </div>
          <div class="form-group">
            <label>Recompensa (GP):</label>
            <input type="number" name="reward" value="50" step="0.01" min="0" />
          </div>
          <div class="form-group" style="flex-direction:column; align-items:stretch;">
            <label>Imagen del objetivo:</label>
            <div class="bounty-dropzone" style="border:2px dashed #7f1d1d; padding:10px; text-align:center; border-radius:6px; cursor:pointer; background:#141111; color:#d1d5db; margin-top:4px;">
              <img class="bounty-preview" src="${selectedImg}" style="width:72px; height:72px; object-fit:cover; border-radius:6px; border:1px solid #dc2626; display:block; margin:0 auto 6px;" />
              <span style="font-size:12px;">Arrastra una imagen de tu PC, un NPC de Foundry, o haz clic para buscar</span>
              <input type="file" class="bounty-file-input" accept="image/*" style="display:none;" />
            </div>
          </div>
          <div class="form-group" style="flex-direction:column; align-items:stretch;">
            <label>Información sobre el objetivo:</label>
            <textarea name="content" rows="4" placeholder="Última ubicación conocida, delitos, detalles..."></textarea>
          </div>
        </form>
      `,
      render: (html) => {
        const zone = html.find(".bounty-dropzone")[0];
        const fileInput = html.find(".bounty-file-input")[0];
        const preview = html.find(".bounty-preview")[0];

        const loadFile = (file) => {
          if (!file || !file.type.startsWith("image/")) return;
          const reader = new FileReader();
          reader.onload = (e) => {
            selectedImg = e.target.result;
            preview.src = selectedImg;
          };
          reader.readAsDataURL(file);
        };

        zone.addEventListener("click", () => fileInput.click());
        fileInput.addEventListener("change", (e) => loadFile(e.target.files[0]));
        zone.addEventListener("dragover", (e) => e.preventDefault());
        zone.addEventListener("drop", async (e) => {
          e.preventDefault();
          if (e.dataTransfer.files?.length) {
            loadFile(e.dataTransfer.files[0]);
            return;
          }
          try {
            const data = JSON.parse(e.dataTransfer.getData("text/plain"));
            if (data.type === "Actor") {
              const actor = await fromUuid(data.uuid);
              if (actor?.img) {
                selectedImg = actor.img;
                preview.src = selectedImg;
                if (!html.find('[name="title"]').val()) {
                  html.find('[name="title"]').val(actor.name);
                }
              }
            }
          } catch {}
        });
      },
      buttons: {
        save: {
          icon: '<i class="fa-solid fa-crosshairs"></i>',
          label: "Publicar Bounty",
          callback: async (html) => {
            const shops = getMergedShops();
            shops.tavern.rumors.push({
              id: foundry.utils.randomID(),
              isBounty: true,
              title: html.find('[name="title"]').val()?.trim() || "Objetivo Desconocido",
              reward: Math.max(0, parseFloat(html.find('[name="reward"]').val()) || 0),
              img: selectedImg,
              price: 0,
              content: html.find('[name="content"]').val()?.trim() || ""
            });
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
    if (!actor) return ui.notifications.warn("Selecciona tu personaje.");
    const rumor = getMergedShops().tavern.rumors.find((r) => r.id === rumorId);
    if (!rumor) return;
    const cost = gpToCoins(rumor.price);
    if (cost.totalCopper > 0 && actor.inventory.coins.copperValue < cost.totalCopper) return ui.notifications.error("Sin dinero suficiente.");
    if (cost.totalCopper > 0) await actor.inventory.removeCoins({ gp: cost.gp, sp: cost.sp, cp: cost.cp });
    const unlocked = foundry.utils.deepClone(actor.getFlag(MODULE_ID, "rumors") || {});
    unlocked[rumorId] = true;
    await actor.setFlag(MODULE_ID, "rumors", unlocked);
    this.render();
  }

  async _onDeliverEncargo(encargoId) {
    const actor = this.getActiveActor();
    if (!actor) return ui.notifications.warn("Selecciona tu personaje.");
    const encargo = getMergedShops()[this.activeShop].encargos.find((e) => e.id === encargoId);
    if (!encargo) return;
    const matching = actor.items.filter((i) => i.name.toLowerCase() === encargo.name.toLowerCase());
    const owned = matching.reduce((s, i) => s + (i.system?.quantity || 1), 0);
    if (owned < encargo.qty) return ui.notifications.error(`Necesitas ${encargo.qty}x ${encargo.name}.`);

    let rem = encargo.qty;
    for (const it of matching) {
      if (rem <= 0) break;
      const q = it.system?.quantity || 1;
      if (q <= rem) { rem -= q; await it.delete(); }
      else { await it.update({ "system.quantity": q - rem }); rem = 0; }
    }
    const rew = gpToCoins(encargo.reward);
    await actor.inventory.addCoins({ gp: rew.gp, sp: rew.sp, cp: rew.cp });
    ui.notifications.info(`¡Encargo completado! +${formatCoins(encargo.reward)}`);
    this.render();
  }
}
