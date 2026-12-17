"use strict";

(() => {
  const directory = "assets/presidium/layers/";
  const order = [
    "studio", "backdropShadow", "backdrop", "linenShadow", "chairs", "linen",
    "extraShadow", "extraEdgeShadow", "extra",
    "tableFlowersShadow", "tableFlowers", "floorFlowersShadow", "floorFlowers",
  ];
  const imageCache = new Map();
  let manifest;

  async function configure() {
    const response = await fetch(directory + "manifest.json", {
      credentials: "same-origin", cache: "no-cache", signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) throw Error("Не удалось загрузить список фотослоёв");
    const data = await response.json();
    if (data.schema !== 1 || !data.stage?.studio || !data.canvas || !data.items) {
      throw Error("Не удалось прочитать список фотослоёв");
    }
    manifest = data;
  }

  function view(item, role) {
    if (!manifest || !item || !Object.hasOwn(manifest.items, item.id)) return undefined;
    const entry = manifest.items[item.id];
    return entry.role === role ? entry.views[item.drapeSide || "default"] : undefined;
  }

  function hasLayer(item, role) {
    return manifest ? Boolean(view(item, role)) : undefined;
  }

  function describe({ backdrop, neutralTable, linen, floral, extras = [] }) {
    const back = view(backdrop, "backdrop");
    const cloth = view(linen, "linen");
    const table = cloth || view(neutralTable, "linen");
    const unavailable = [!back && backdrop?.title, !cloth && linen?.title].filter(Boolean);

    const candidates = [
      ...extras.map(item => ({ item, view: view(item, "extra") })),
      ...(floral ? [{ item: floral, view: view(floral, "floral") }] : []),
    ];
    const overlays = [];
    const unsupported = [];
    for (const candidate of candidates) {
      const { view: placement, item } = candidate;
      if (!table || !placement) {
        unavailable.push(item.title);
      } else if (placement.linenLayout && placement.linenLayout !== table.linenLayout &&
          !placement.additionalLinenLayouts?.includes(table.linenLayout)) {
        unsupported.push(item.title);
      } else {
        overlays.push(candidate);
      }
    }

    const reason = [
      unavailable.length ? "В примерке пока отсутствует: " + unavailable.join(", ") + "." : "",
      unsupported.length ? "Для выбранной формы скатерти пока нет слоя: " + unsupported.join(", ") + "." : "",
      !cloth && table ? (linen ? "На сцене показан базовый стол." : "Базовый стол. Выберите скатерть.") : "",
      !backdrop ? "Выберите задник." : "",
    ].filter(Boolean).join(" ");
    if (!back && !table) return { reason };

    const stages = [{ studio: manifest.stage.studio, chairs: table && manifest.stage.chairs },
      back?.layers, table?.layers, ...overlays.map(entry => entry.view.layers)].filter(Boolean);
    const layers = order.flatMap(slot => stages.flatMap(stage => stage[slot] ? [{ slot, file: stage[slot] }] : []));
    return {
      layers, mask: overlays.find(({ view }) => view.maskLinen && view.linenLayout === table.linenLayout)?.view.maskLinen,
      parts: [back && backdrop.title, cloth && linen.title, ...overlays.map(entry => entry.item.title)].filter(Boolean),
      complete: Boolean(back && cloth && !unavailable.length && !unsupported.length),
      reason,
    };
  }

  function load(file) {
    const cached = imageCache.get(file);
    if (cached) {
      imageCache.delete(file);
      imageCache.set(file, cached);
      return cached;
    }
    const photo = new Image();
    photo.src = directory + file;
    const pending = photo.decode().then(() => photo).catch(error => {
      if (imageCache.get(file) === pending) imageCache.delete(file);
      throw error;
    });
    imageCache.set(file, pending);
    if (imageCache.size > 32) imageCache.delete(imageCache.keys().next().value);
    return pending;
  }

  function createCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = manifest.canvas.width;
    canvas.height = manifest.canvas.height;
    return canvas;
  }

  async function capture(selection) {
    const scene = describe(selection);
    if (!scene.layers) return scene;
    const [images, mask] = await Promise.all([
      Promise.all(scene.layers.map(layer => load(layer.file))),
      scene.mask ? load(scene.mask) : undefined,
    ]);

    const canvas = createCanvas();
    const context = canvas.getContext("2d");
    for (const [index, layer] of scene.layers.entries()) {
      const image = images[index];
      if (mask && layer.slot === "linen") {
        const masked = createCanvas();
        const blend = masked.getContext("2d");
        blend.drawImage(image, 0, 0);
        blend.globalCompositeOperation = "destination-in";
        blend.drawImage(mask, 0, 0);
        context.drawImage(masked, 0, 0);
      } else {
        context.drawImage(image, 0, 0);
      }
    }
    return { image: canvas.toDataURL("image/png"), parts: scene.parts, complete: scene.complete, reason: scene.reason };
  }

  window.setDecorPresidiumScene = { configure, hasLayer, describe, capture };
})();
