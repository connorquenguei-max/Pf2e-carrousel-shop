const MODULE_ID = "pf2e-carousel-shop";

const DEFAULT_SHOPS = {
  magic: {
    id: "magic",
    label: "Tienda Mágica",
    icon: "fa-solid fa-hat-wizard",
    vendor: null,
    items: []
  },
  supplies: {
    id: "supplies",
    label: "Tienda de Conveniencia",
    icon: "fa-solid fa-campground",
    vendor: null,
    items: []
  },
  blacksmith: {
    id: "blacksmith",
    label: "Herrería",
    icon: "fa-solid fa-hammer",
    vendor: null,
    items: []
  }
};

const HAGGLE_CACHE = {};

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

  // Nuevo ajuste: Estado de apertura de la tienda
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

// Botón en la barra lateral izquierda para GM y Jugadores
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

function calculateHaggleDC(priceInGp, rarity = "common") {
  let baseDC = 18;
  if (priceInGp > 10000) baseDC = 25;
  else if (priceInGp > 1000) baseDC = 23;
  else if (priceInGp > 150) baseDC = 20;
  else baseDC = 18;

  const rarityBonuses = {
    common: 0,
    uncommon: 2,
    rare: 4,
    unique: 5
  };

  const rarityBonus = rarityBonuses[rarity?.toLowerCase()] ?? 0;
  return {
    total: baseDC + rarityBonus,
    baseDC,
    rarityBonus
  };
}

function gpToCoins(priceGp) {
  const totalCopper = Math.max(1, Math.round(priceGp * 100));
  const gp = Math.floor(totalCopper / 100);
  const sp = Math.floor((totalCopper % 100) / 10);
  const cp = totalCopper % 10;
  return { gp, sp, cp, totalCopper };
}

function formatCoins(priceGp) {
  const { gp, sp, cp } = gpToCoins(priceGp);
  const parts = [];
  if (gp > 0) parts.push(`${gp} gp`);
  if (sp > 0) parts.push(`${sp} sp`);
  if (cp > 0) parts.push(`${cp} cp`);
  return parts.join(" ") || "1 cp";
}

class CarouselShopApp extends Application {
  constructor(options = {}) {
    super(options);
    this.activeShop = "magic";
    this.carouselIndex = 0;
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "pf2e-carousel-shop-app",
      title: "Mercado de la Campaña",
      template: `modules/${MODULE_ID}/templates/shop.hbs`,
      width: 860,
      height: 640,
      resizable: true,
      classes: ["pf2e-carousel-shop-window"]
    });
  }

  getActiveActor() {
    return canvas.tokens.controlled[0]?.actor || game.user.character || null;
  }

  getData() {
    const shops = foundry.utils.deepClone(game.settings.get(MODULE_ID, "shopsData"));
    const currentShop = shops[this.activeShop] || shops.magic;
    const isGM = game.user.isGM;
    const shopOpen = game.settings.get(MODULE_ID, "shopOpen");
    const actor = this.getActiveActor();

    if (this.carouselIndex >= currentShop.items.length) {
      this.carouselIndex = Math.max(0, currentShop.items.length - 1);
    }

    const items = currentShop.items.map((item, idx) => {
      const cacheKey = actor ? `${actor.id}_${item.id}` : null;
      const haggleState = cacheKey ? HAGGLE_CACHE[cacheKey] : null;
      const finalPrice = haggleState ? item.price * haggleState.mult : item.price;
      const dcInfo = calculateHaggleDC(item.price, item.rarity);

      return {
        ...item,
        index: idx,
        isActive: idx === this.carouselIndex,
        formattedPrice: formatCoins(finalPrice),
        baseFormattedPrice: formatCoins(item.price),
        finalPrice,
        haggleState,
        dcTotal: dcInfo.total
      };
    });

    const selectedItem = items[this.carouselIndex] || null;

    return {
      isGM,
      shopOpen,
      shops: Object.values(shops).map((s) => ({
        ...s,
        isActive: s.id === this.activeShop
      })),
      currentShop,
      items,
      selectedItem,
      actorName: actor ? actor.name : "Sin personaje seleccionado",
      actorCoins: actor?.inventory?.coins ? formatCoins(actor.inventory.coins.goldValue) : "0 gp"
    };
  }

  activateListeners(html) {
    super.activateListeners(html);

    html.find(".shop-tab").click((ev) => {
      this.activeShop = ev.currentTarget.dataset.shop;
      this.carouselIndex = 0;
      this.render();
    });

    html.find(".carousel-prev").click(() => {
      const shops = game.settings.get(MODULE_ID, "shopsData");
      const len = shops[this.activeShop].items.length;
      if (len === 0) return;
      this.carouselIndex = (this.carouselIndex - 1 + len) % len;
      this.render();
    });

    html.find(".carousel-next").click(() => {
      const shops = game.settings.get(MODULE_ID, "shopsData");
      const len = shops[this.activeShop].items.length;
      if (len === 0) return;
      this.carouselIndex = (this.carouselIndex + 1) % len;
      this.render();
    });

    html.find(".carousel-thumb").click((ev) => {
      this.carouselIndex = Number(ev.currentTarget.dataset.index);
      this.render();
    });

    html.find(".btn-buy").click((ev) => this._onBuyItem(ev.currentTarget.dataset.itemId));
    html.find(".btn-haggle").click((ev) => this._onHaggleItem(ev.currentTarget.dataset.itemId));

    if (game.user.isGM) {
      // Botón Abrir/Cerrar tienda para jugadores
      html.find(".gm-toggle-shop").click(async () => {
        const current = game.settings.get(MODULE_ID, "shopOpen");
        await game.settings.set(MODULE_ID, "shopOpen", !current);
        ui.notifications.info(!current ? "Tienda ABIERTA para los jugadores." : "Tienda CERRADA para los jugadores.");
      });

      html.find(".gm-price-input").change(async (ev) => {
        const itemId = ev.currentTarget.dataset.itemId;
        const newPrice = Math.max(0.01, parseFloat(ev.currentTarget.value) || 0.01);
        const shops = foundry.utils.deepClone(game.settings.get(MODULE_ID, "shopsData"));
        const item = shops[this.activeShop].items.find((i) => i.id === itemId);
        if (item) {
          item.price = newPrice;
          await game.settings.set(MODULE_ID, "shopsData", shops);
        }
      });

      html.find(".gm-remove-item").click(async (ev) => {
        const itemId = ev.currentTarget.dataset.itemId;
        const shops = foundry.utils.deepClone(game.settings.get(MODULE_ID, "shopsData"));
        shops[this.activeShop].items = shops[this.activeShop].items.filter((i) => i.id !== itemId);
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });

      html.find(".gm-remove-vendor").click(async () => {
        const shops = foundry.utils.deepClone(game.settings.get(MODULE_ID, "shopsData"));
        shops[this.activeShop].vendor = null;
        await game.settings.set(MODULE_ID, "shopsData", shops);
      });

      const dropZone = html[0];
      dropZone.addEventListener("dragover", (e) => e.preventDefault());
      dropZone.addEventListener("drop", (e) => this._onDrop(e));
    }
  }

  async _onDrop(event) {
    event.preventDefault();
    if (!game.user.isGM) return;

    let data;
    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
    } catch {
      return;
    }

    const shops = foundry.utils.deepClone(game.settings.get(MODULE_ID, "shopsData"));

    if (data.type === "Actor") {
      const actor = await fromUuid(data.uuid);
      if (!actor) return;
      shops[this.activeShop].vendor = {
        uuid: actor.uuid,
        name: actor.name,
        img: actor.img
      };
      await game.settings.set(MODULE_ID, "shopsData", shops);
      ui.notifications.info(`${actor.name} asignado como vendedor.`);
      return;
    }

    if (data.type === "Item") {
      const item = await fromUuid(data.uuid);
      if (!item) return;

      const priceValue = item.system?.price?.value;
      let priceInGp = 1;
      if (priceValue) {
        priceInGp = (priceValue.pp || 0) * 10 + (priceValue.gp || 0) + (priceValue.sp || 0) / 10 + (priceValue.cp || 0) / 100;
      }
      if (priceInGp <= 0) priceInGp = 1;

      const rarity = item.system?.traits?.rarity || "common";

      shops[this.activeShop].items.push({
        id: foundry.utils.randomID(),
        uuid: item.uuid,
        name: item.name,
        img: item.img,
        price: priceInGp,
        rarity
      });

      this.carouselIndex = shops[this.activeShop].items.length - 1;
      await game.settings.set(MODULE_ID, "shopsData", shops);
      ui.notifications.info(`${item.name} añadido a la tienda.`);
    }
  }

  async _onBuyItem(itemId) {
    const actor = this.getActiveActor();
    if (!actor) {
      return ui.notifications.warn("Selecciona tu token o ten un personaje asignado para comprar.");
    }

    const shops = game.settings.get(MODULE_ID, "shopsData");
    const shopItem = shops[this.activeShop].items.find((i) => i.id === itemId);
    if (!shopItem) return;

    const cacheKey = `${actor.id}_${shopItem.id}`;
    const haggleState = HAGGLE_CACHE[cacheKey];
    const finalPriceGp = haggleState ? shopItem.price * haggleState.mult : shopItem.price;
    const cost = gpToCoins(finalPriceGp);

    if (actor.inventory.coins.copperValue < cost.totalCopper) {
      return ui.notifications.error(`${actor.name} no tiene suficiente dinero (${formatCoins(finalPriceGp)}).`);
    }

    const sourceItem = await fromUuid(shopItem.uuid);
    if (!sourceItem) {
      return ui.notifications.error("No se encontró el objeto original en el mundo o compendio.");
    }

    await actor.inventory.removeCoins({ gp: cost.gp, sp: cost.sp, cp: cost.cp });
    const itemData = sourceItem.toObject();
    await actor.createEmbeddedDocuments("Item", [itemData]);

    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="pf2e-shop-chat"><strong>${actor.name}</strong> compró <strong>${shopItem.name}</strong> por <strong>${formatCoins(finalPriceGp)}</strong>.</div>`
    });

    ui.notifications.info(`¡Compraste ${shopItem.name}!`);
    this.render();
  }

  async _onHaggleItem(itemId) {
    const actor = this.getActiveActor();
    if (!actor) {
      return ui.notifications.warn("Selecciona tu token o ten un personaje asignado para regatear.");
    }

    const cacheKey = `${actor.id}_${itemId}`;
    if (HAGGLE_CACHE[cacheKey]) {
      return ui.notifications.warn("Ya intentaste regatear por este objeto.");
    }

    const shops = game.settings.get(MODULE_ID, "shopsData");
    const shopItem = shops[this.activeShop].items.find((i) => i.id === itemId);
    if (!shopItem) return;

    const dcInfo = calculateHaggleDC(shopItem.price, shopItem.rarity);
    const diplomacy = actor.skills?.diplomacy;

    if (!diplomacy) {
      return ui.notifications.error("Este personaje no tiene la habilidad de Diplomacia.");
    }

    const roll = await diplomacy.roll({
      dc: { value: dcInfo.total, visible: true },
      extraRollOptions: ["action:haggle"]
    });

    if (!roll) return;

    const degree = roll.degreeOfSuccess;
    let mult = 1.0;
    let label = "Fallo (Sin descuento)";

    if (degree === 3) {
      mult = 0.5;
      label = "Éxito Crítico (-50%)";
    } else if (degree === 2) {
      mult = 0.75;
      label = "Éxito (-25%)";
    } else if (degree === 0) {
      mult = 1.25;
      label = "Fallo Crítico (+25%)";
    }

    HAGGLE_CACHE[cacheKey] = { mult, label };
    ui.notifications.info(`Regateo: ${label}`);
    this.render();
  }
}
