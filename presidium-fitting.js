"use strict";

const presidiumTabs = [
  ["presidiumBackdrops", "Задник"], ["presidiumLinens", "Скатерть"],
  ["presidiumFlorals", "Флористика"], ["extras-presidium", "Доп. декор"],
];
const presidiumRoles = {
  presidiumBackdrops: "backdrop", presidiumLinens: "linen", presidiumFlorals: "floral", presidium: "extra",
};
const presidiumDefaultBackdrop = "backdrop-34215";
const presidiumNeutralTable = "presidium-linen-6548";
const mobilePresidium = matchMedia("(max-width: 900px)");
let presidiumTab = presidiumTabs[0][0];
let presidiumDependencies;
let lastPresidiumCapture;

function initialisePresidium() {
  if (!Object.hasOwn(state.choices, "presidiumBackdrops") && items.has(presidiumDefaultBackdrop)) {
    setChoice("presidiumBackdrops", [presidiumDefaultBackdrop]);
  }
}

function presidiumHasLayer(key, item) {
  return window.setDecorPresidiumScene.hasLayer(visibleDrape(item), presidiumRoles[key]);
}

function orderPresidiumCards(key, groups) {
  const ready = item => (item.variants || [item]).some(option => presidiumHasLayer(key, option) === true);
  return groups.slice().sort((first, second) => Number(ready(second)) - Number(ready(first)));
}

function choosePresidiumSwatch(groupId, id) {
  const target = { variant: id, group: groupId };
  const extra = catalog.extras.presidium.find(group => group.id === groupId);
  state.active[groupId] = id;
  if (extra) {
    const previous = state.extras.presidium || [];
    if (previous.includes(id)) return;
    if (extra.variants.some(option => previous.includes(option.id))) {
      toggleExtra("presidium", id, target);
      return;
    }
  } else if (selected(presidiumTab)[0] !== id) {
    selectPrimary(presidiumTab, id, undefined, target);
    return;
  }
  render({ target, preservePosition: true });
}

function presidiumSceneSelection() {
  return {
    backdrop: items.get(selected("presidiumBackdrops")[0]),
    neutralTable: items.get(presidiumNeutralTable),
    linen: items.get(selected("presidiumLinens")[0]),
    floral: items.get(selected("presidiumFlorals")[0]),
    extras: (state.extras.presidium || []).map(id => visibleDrape(items.get(id))).filter(Boolean),
  };
}

function presidiumSceneMarkup() {
  return `<div class="presidium-scene" data-presidium-scene aria-label="Примерка президиума">
    <p class="presidium-scene-status" role="status" hidden></p>
  </div>`;
}

function preparePresidiumLayers() {
  if (!presidiumDependencies) {
    presidiumDependencies = window.setDecorPresidiumScene.configure()
      .then(() => {
        if (state.step === stepIndex.presidium) render();
      })
      .catch(error => { presidiumDependencies = undefined; throw error; });
  }
  return presidiumDependencies;
}

function presidiumCapture(selection) {
  if (!selection.backdrop && !selection.linen && !selection.floral && !selection.extras.length) {
    return Promise.resolve(null);
  }
  const key = JSON.stringify([
    selection.backdrop?.id, selection.linen?.id, selection.floral?.id,
    ...selection.extras.map(item => [item.id, item.drapeSide]),
  ]);
  if (lastPresidiumCapture?.key === key) return lastPresidiumCapture.promise;

  const promise = preparePresidiumLayers().then(() => window.setDecorPresidiumScene.capture(selection));
  lastPresidiumCapture = { key, promise };
  void promise.catch(() => {
    if (lastPresidiumCapture?.promise === promise) lastPresidiumCapture = undefined;
  });
  return promise;
}

function swapPresidiumPhoto(previous, next) {
  if (!previous.naturalWidth || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    previous.replaceWith(next);
    return;
  }
  const host = previous.parentElement;
  next.classList.add("presidium-photo-incoming");
  next.setAttribute("aria-hidden", "true");
  previous.after(next);
  const finish = () => {
    if (previous.parentElement === host) previous.remove();
    next.classList.remove("presidium-photo-incoming");
    next.removeAttribute("aria-hidden");
  };
  void next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: "ease-out" })
    .finished.then(finish, finish);
}

function preservePresidiumCardPhotos(previousPanel, panel) {
  const cards = new Map([...previousPanel.querySelectorAll("[data-presidium-card]")]
    .map(card => [card.dataset.presidiumCard, card.querySelector(".card-visual > img")]));
  for (const card of panel.querySelectorAll("[data-presidium-card]")) {
    const previous = cards.get(card.dataset.presidiumCard);
    if (!previous?.naturalWidth) continue;
    const next = card.querySelector(".card-visual > img");
    next.replaceWith(previous);
    if (previous.src === next.src) {
      previous.alt = next.alt;
      continue;
    }
    next.loading = "eager";
    void next.decode().then(() => {
      if (card.isConnected) swapPresidiumPhoto(previous, next);
    }, () => {
      if (card.isConnected) previous.replaceWith(next);
    });
  }
}

async function mountPresidiumScene(host, selection, previousScene) {
  const status = host.querySelector('[role="status"]');
  const previous = previousScene?.querySelector(":scope > img");
  if (previous) {
    host.prepend(previous);
    const priorStatus = previousScene.querySelector('[role="status"]');
    status.textContent = priorStatus.textContent;
    status.hidden = priorStatus.hidden;
  }

  host.setAttribute("aria-busy", "true");
  try {
    const preview = await presidiumCapture(selection);
    if (!host.isConnected) return;
    if (preview?.image) {
      const alt = (preview.complete ? "Общий вид: " : "Доступные фотослои: ") + preview.parts.join(", ");
      if (previous?.src === preview.image) {
        previous.alt = alt;
      } else {
        const photo = new Image();
        photo.src = preview.image;
        photo.alt = alt;
        await photo.decode();
        if (!host.isConnected) return;
        if (previous) swapPresidiumPhoto(previous, photo);
        else host.prepend(photo);
      }
    } else {
      host.replaceChildren(status);
    }
    status.textContent = preview?.reason || (preview ? "" : "Выберите детали президиума.");
    status.hidden = !status.textContent;
  } catch {
    if (!host.isConnected) return;
    host.replaceChildren(status);
    status.textContent = "Фотослои не загрузились. Каталожные фото можно открыть в карточках.";
    status.hidden = false;
  } finally {
    host.removeAttribute("aria-busy");
  }
}

function presidium() {
  const panels = {
    presidiumBackdrops: () => zonePart("presidiumBackdrops", groupedCollection("presidiumBackdrops")),
    presidiumLinens: () => zonePart("presidiumLinens",
      `<div class="hint"><button type="button" class="button secondary" data-clear-presidium-part="presidiumLinens"
        ${pressed(!selected("presidiumLinens")[0])}>Базовый стол</button></div>
        ${collectionGrid(orderPresidiumCards("presidiumLinens", presidiumLinenGroups), group => groupedCard("presidiumLinens", group))}`),
    presidiumFlorals: () => zonePart("presidiumFlorals", `<p class="attention-note">Цвет композиции можно подобрать под вашу палитру.
      Новые формы будут добавляться.</p>
      <button type="button" class="button secondary" data-clear-presidium-part="presidiumFlorals" ${pressed(!selected("presidiumFlorals")[0])}>Без цветов</button>
      ${flatCollection("presidiumFlorals")}`),
    "extras-presidium": () => extras("presidium"),
  };
  return `<div class="presidium-fitting">
    <div class="presidium-side">
      <div class="presidium-dock">${presidiumSceneMarkup()}</div>
      <div class="presidium-comment">
        ${field("presidiumComment", "Что хотелось бы изменить?", {
          multiline: true, placeholder: "Например, изменить цвет композиции или добавить драпировку",
        })}
      </div>
    </div>
    <div class="presidium-options">
      <nav class="presidium-tabs" aria-label="Элементы президиума">
        ${presidiumTabs.map(([key, label]) => `<button type="button" data-presidium-tab="${key}"
          ${pressed(presidiumTab === key)} aria-controls="presidium-panel">${label}</button>`).join("")}
      </nav>
      <div class="presidium-panel" id="presidium-panel">${panels[presidiumTab]()}</div>
    </div>
  </div>`;
}

function layoutPresidiumTabs() {
  const tabs = main.querySelector(".presidium-tabs");
  if (!tabs) return;
  const parent = main.querySelector(mobilePresidium.matches ? ".presidium-dock" : ".presidium-options");
  if (tabs.parentElement === parent) return;
  if (mobilePresidium.matches) parent.append(tabs);
  else parent.prepend(tabs);
}
mobilePresidium.addEventListener("change", layoutPresidiumTabs);

function alignPresidium() {
  const fitting = main.querySelector(".presidium-fitting");
  const header = main.querySelector(".wizard-header");
  const position = window.scrollY + fitting.getBoundingClientRect().top - header.offsetHeight - 8;
  window.scrollTo({ top: Math.max(0, position), behavior: "instant" });
}

function scrollPresidiumPart() {
  const heading = document.getElementById("part-" + presidiumTab);
  if (!mobilePresidium.matches) {
    alignPresidium();
    heading.focus({ preventScroll: true });
    return;
  }
  const sticky = main.querySelector(".presidium-dock");
  const top = main.querySelector(".wizard-header").offsetHeight + sticky.offsetHeight + 8;
  const rect = heading.getBoundingClientRect();
  if (rect.top < top || rect.bottom > window.innerHeight - 54) {
    window.scrollTo({ top: window.scrollY + rect.top - top, behavior: "instant" });
  }
  heading.focus({ preventScroll: true });
}
