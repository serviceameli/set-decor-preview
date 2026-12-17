import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

export const layerDirectory = "assets/presidium/layers";
const manifestName = `${layerDirectory}/manifest.json`;
const layerFile = /^[a-f0-9]{64}\.(webp|png)$/;
const allowedSlots = {
  stage: ["studio", "chairs"],
  backdrop: ["backdropShadow", "backdrop"],
  linen: ["linenShadow", "linen"],
  extra: ["extraShadow", "extraEdgeShadow", "extra"],
  floral: ["tableFlowersShadow", "tableFlowers", "floorFlowersShadow", "floorFlowers"],
};

export const layerDigest = bytes => createHash("sha256").update(bytes).digest("hex");

export async function readLayerCatalogue(root) {
  const context = vm.createContext({ window: {} });
  vm.runInContext(await readFile(path.join(root, "catalog.js"), "utf8"), context, { timeout: 1000 });
  const catalog = context.window.SET_DECOR_CATALOG;
  if (!catalog) throw Error("Не удалось прочитать каталог Set Decor");
  return catalog;
}

async function readRegular(file) {
  if (!(await lstat(file)).isFile()) throw Error(`Ожидался обычный файл: ${file}`);
  return readFile(file);
}

function imageInfo(bytes) {
  if (bytes.length >= 29 && bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return {
      type: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
      alpha: [4, 6].includes(bytes[25]) || bytes.includes(Buffer.from("tRNS")),
    };
  }
  if (bytes.length >= 30 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    const chunk = bytes.toString("ascii", 12, 16);
    if (chunk === "VP8X") {
      return {
        type: "webp", width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1,
        alpha: Boolean(bytes[20] & 0x10),
      };
    }
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      const flags = bytes.readUInt32LE(21);
      return {
        type: "webp", width: (flags & 0x3fff) + 1, height: ((flags >>> 14) & 0x3fff) + 1,
        alpha: Boolean(flags & 0x10000000),
      };
    }
    if (chunk === "VP8 " && bytes.subarray(23, 26).equals(Buffer.from("9d012a", "hex"))) {
      return { type: "webp", width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff, alpha: false };
    }
  }
  throw Error("Фотослой должен быть WebP или PNG");
}

function catalogueVariants(catalog) {
  return new Map([
    ...catalog.presidiumBackdrops.flatMap(group => group.variants.map(item => [item.id, { role: "backdrop", item }])),
    ...catalog.presidiumLinens.map(item => [item.id, { role: "linen", item }]),
    ...catalog.presidiumFlorals.map(item => [item.id, { role: "floral", item }]),
    ...catalog.extras.presidium.flatMap(group => (group.variants || [group]).map(item => [
      item.id, { role: "extra", item, sideRequired: group.id !== "presidium-drape" && Boolean(group.defaultDrapeSide && item.drapeImages?.left && item.drapeImages?.right) },
    ])),
  ]);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function collectSlots(stack, role, fields) {
  if (!isRecord(stack) || !Object.keys(stack).length) throw Error(`Пустой набор слоёв: ${role}`);
  for (const [slot, file] of Object.entries(stack)) {
    if (!allowedSlots[role].includes(slot)) throw Error(`Неподходящий слой ${slot} для ${role}`);
    if (typeof file !== "string" || !layerFile.test(file)) throw Error(`Неверное имя файла слоя: ${file}`);
    fields.set(file, slot !== "studio" || fields.get(file) === true);
  }
  if (role !== "stage" && role !== "floral" && !Object.hasOwn(stack, role)) throw Error(`Отсутствует основной слой: ${role}`);
  if (role === "floral" && !stack.tableFlowers && !stack.floorFlowers) throw Error("Отсутствует изображение флористики");
}

async function validate(manifest, catalog, findFile, publishedFiles) {
  if (manifest.schema !== 1 || manifest.canvas?.width !== 1024 || manifest.canvas?.height !== 1024 ||
      !isRecord(manifest.items) || !isRecord(manifest.stage)) {
    throw Error("Нужен манифест версии 1 для сцены 1024 × 1024");
  }
  if (!manifest.stage.studio || !manifest.stage.chairs) throw Error("В сцене нужны фон и стулья");
  const required = new Map();
  const known = catalogueVariants(catalog);
  collectSlots(manifest.stage, "stage", required);
  for (const [id, entry] of Object.entries(manifest.items)) {
    const catalogueItem = known.get(id);
    if (!catalogueItem || entry?.role !== catalogueItem.role || !isRecord(entry.views)) {
      throw Error(`Фотослой не соответствует позиции каталога: ${id}`);
    }
    const sides = Object.keys(entry.views);
    const hasSides = catalogueItem.sideRequired;
    if (!sides.length || sides.some(side => !(hasSides ? ["left", "right"] : ["default"]).includes(side))) {
      throw Error(`Проверьте стороны фотослоя: ${id}`);
    }
    if (publishedFiles && !publishedFiles.has(catalogueItem.item.image)) {
      throw Error(`Фото карточки не входит в сборку: ${id}`);
    }
    for (const [side, view] of Object.entries(entry.views)) {
      collectSlots(view?.layers, entry.role, required);
      if (view.linenLayout !== undefined && !/^[a-z0-9-]+$/.test(view.linenLayout)) throw Error(`Недопустимая посадка скатерти: ${id}`);
      const additional = view.additionalLinenLayouts;
      if (additional !== undefined && (entry.role !== "extra" || !view.linenLayout ||
          !Array.isArray(additional) || !additional.length ||
          additional.some(layout => typeof layout !== "string" || !/^[a-z0-9-]+$/.test(layout) || layout === view.linenLayout) ||
          new Set(additional).size !== additional.length)) {
        throw Error(`Проверьте дополнительные формы скатерти: ${id}`);
      }
      if (hasSides && publishedFiles && !publishedFiles.has(catalogueItem.item.drapeImages[side])) {
        throw Error(`Фото выбранной стороны не входит в сборку: ${id}`);
      }
      if (view.maskLinen !== undefined) {
        if (entry.role !== "extra" || !view.linenLayout || !layerFile.test(view.maskLinen)) throw Error(`Проверьте маску скатерти: ${id}`);
        required.set(view.maskLinen, true);
      }
    }
  }

  for (const [file, mustHaveAlpha] of required) {
    if (publishedFiles && !publishedFiles.has(`${layerDirectory}/${file}`)) throw Error(`Слой не входит в сборку: ${file}`);
    const bytes = await readRegular(await findFile(file));
    if (layerDigest(bytes) !== file.split(".")[0]) throw Error(`Проверка SHA-256 не прошла: ${file}`);
    const image = imageInfo(bytes);
    if (!file.endsWith(`.${image.type}`) || image.width !== manifest.canvas.width ||
        image.height !== manifest.canvas.height || (mustHaveAlpha && !image.alpha)) {
      throw Error(`Проверьте формат, размер и прозрачность: ${file}`);
    }
  }
  return required;
}

export async function validatePublishedLayers(root, trackedFiles) {
  const manifest = JSON.parse(await readRegular(path.join(root, manifestName)));
  const catalogue = await readLayerCatalogue(root);
  const publishedFiles = trackedFiles ? new Set(trackedFiles) : undefined;
  if (publishedFiles && !publishedFiles.has(manifestName)) throw Error("Манифест слоёв отсутствует в релизе");
  await validate(manifest, catalogue, file => path.join(root, layerDirectory, file), publishedFiles);
  return Object.keys(manifest.items).length;
}

async function mergePackage(root, incoming, target) {
  const catalogue = await readLayerCatalogue(root);
  const patch = JSON.parse(await readRegular(path.join(incoming, "manifest.json")));
  if (patch.schema !== 1 || !isRecord(patch.items)) throw Error("Неверный пакет слоёв Mini");
  const current = await readRegular(path.join(target, "manifest.json"))
    .then(JSON.parse).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  const items = Object.assign(Object.create(null), current?.items);
  for (const [id, entry] of Object.entries(patch.items)) {
    if (!isRecord(entry) || !isRecord(entry.views)) throw Error(`Неверная запись слоёв: ${id}`);
    items[id] = { ...entry, views: { ...items[id]?.views, ...entry.views } };
  }
  const merged = {
    schema: 1, canvas: patch.canvas || current?.canvas,
    stage: { ...current?.stage, ...patch.stage }, items,
  };
  const sources = new Map();
  const required = await validate(merged, catalogue, async file => {
    try {
      const source = path.join(incoming, file);
      if (!(await lstat(source)).isFile()) throw Error(`Ожидался готовый файл: ${source}`);
      sources.set(file, source);
      return source;
    } catch (error) {
      if (error.code === "ENOENT") return path.join(target, file);
      throw error;
    }
  });

  for (const [file, source] of sources) {
    if (required.has(file)) await copyFile(source, path.join(target, file));
  }
  const manifestFile = path.join(target, "manifest.json");
  const temporary = `${manifestFile}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(merged, null, 2) + "\n");
  await rename(temporary, manifestFile);
  return { entries: Object.keys(merged.items).length, files: [manifestName, ...[...sources.keys()].map(file => `${layerDirectory}/${file}`)] };
}

export async function importLayerPackage(root, incoming) {
  const target = path.join(root, layerDirectory);
  await mkdir(target, { recursive: true });
  const lock = path.join(target, ".import-lock");
  await mkdir(lock);
  try {
    return await mergePackage(root, incoming, target);
  } finally {
    await rmdir(lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [, , action, root, incoming] = process.argv;
  if (action === "import" && root && incoming) {
    console.log(JSON.stringify(await importLayerPackage(root, incoming), null, 2));
  } else if (action === "validate" && root) {
    console.log(`Проверены фотослои позиций: ${await validatePublishedLayers(root)}`);
  } else {
    throw Error("Команды: presidium-layers.mjs import <constructor> <пакет Mini> или validate <constructor>");
  }
}
