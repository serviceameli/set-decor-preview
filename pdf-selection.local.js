"use strict";

// Personal selection layout adapted from the original Set Decor createPresentation.
(() => {
function decodeBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function encodeBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function unpackFont(base64, inflate) {
  const woff = decodeBase64(base64);
  const source = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (source.getUint32(0) !== 0x774f4646) throw Error("Не распознан файл Montserrat");
  const count = source.getUint16(12);
  const font = new Uint8Array(source.getUint32(16));
  const target = new DataView(font.buffer);
  const selector = Math.floor(Math.log2(count));
  const searchRange = 16 * 2 ** selector;
  target.setUint32(0, source.getUint32(4));
  target.setUint16(4, count);
  target.setUint16(6, searchRange);
  target.setUint16(8, selector);
  target.setUint16(10, count * 16 - searchRange);
  let offset = 12 + count * 16;
  let head = -1;
  for (let index = 0; index < count; index++) {
    const entry = 44 + index * 20;
    const out = 12 + index * 16;
    const tag = source.getUint32(entry);
    const inputOffset = source.getUint32(entry + 4);
    const compressedLength = source.getUint32(entry + 8);
    const length = source.getUint32(entry + 12);
    const compressed = woff.subarray(inputOffset, inputOffset + compressedLength);
    const bytes = compressedLength === length ? compressed : inflate(compressed);
    if (bytes.length !== length || offset + length > font.length) throw Error("Не удалось распаковать Montserrat");
    target.setUint32(out, tag);
    target.setUint32(out + 4, source.getUint32(entry + 16));
    target.setUint32(out + 8, offset);
    target.setUint32(out + 12, length);
    font.set(bytes, offset);
    if (tag === 0x68656164) head = offset;
    offset += (length + 3) & ~3;
  }
  if (head < 0 || offset !== font.length) throw Error("Неполный файл Montserrat");
  target.setUint32(head + 8, 0);
  let sum = 0;
  for (let i = 0; i < font.length; i += 4) sum = (sum + target.getUint32(i)) >>> 0;
  target.setUint32(head + 8, (0xb1b0afba - sum) >>> 0);
  return encodeBase64(font);
}

async function createPersonalPresentation({ jsPDF, selection, terms, tableclothOffer, fontData, inflate, readImage }) {
  const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4", compress: true, putOnlyUsedFonts: true });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 48;
  const CW = W - 2 * M;
  const ink = "#303330";
  const mid = "#60625e";
  const rule = "#d7d6cd";
  const tint = "#f1eee7";
  const paper = "#faf9f4";
  const accent = "#b8a23e";
  for (const [family, weight] of [["Body", "regular"], ["Display", "medium"]]) {
    const name = `Montserrat-${weight}.ttf`;
    pdf.addFileToVFS(name, unpackFont(fontData[weight], inflate));
    pdf.addFont(name, family, "normal");
  }
  pdf.setProperties({ title: "Ваше свадебное оформление · Амели Декор", author: "Амели Декор", subject: "Свадебный декор под ключ" });

  const clean = value => String(value ?? "").replace(/[\u00a0\u202f]/g, " ");
  function useFont(family, size, color = ink) {
    pdf.setFont(family, "normal");
    pdf.setFontSize(size);
    pdf.setTextColor(color);
  }
  function lines(value, width, size, family) {
    useFont(family, size);
    return pdf.splitTextToSize(clean(value), width);
  }
  function text(value, x, y, size = 10, family = "Body", color = ink, width) {
    const rows = width ? lines(value, width, size, family) : clean(value).split("\n");
    useFont(family, size, color);
    pdf.text(rows, x, y, { lineHeightFactor: 1.4 });
    return y + Math.max(0, rows.length - 1) * size * 1.4;
  }
  function ruleAt(x, y, right = W - M) {
    pdf.setDrawColor(rule);
    pdf.setLineWidth(0.5);
    pdf.line(x, y, right, y);
  }
  function label(value, x, y) {
    text(clean(value).toUpperCase(), x, y, 7.3, "Display", mid);
  }
  function fitted(value, x, y, width, size = 17, maxLines = 2, family = "Display", color = ink) {
    let rows = lines(value, width, size, family);
    while (rows.length > maxLines && size > 9) rows = lines(value, width, --size, family);
    if (rows.length > maxLines) {
      rows = rows.slice(0, maxLines);
      let last = rows[maxLines - 1];
      while (last && pdf.getTextWidth(last + "…") > width) last = last.slice(0, -1);
      rows[maxLines - 1] = last + "…";
    }
    return text(rows.join("\n"), x, y, size, family, color);
  }

  let first = true;
  function page(code, title, subtitle = "", titleLines = 1) {
    if (!first) pdf.addPage();
    first = false;
    pdf.setFillColor(paper);
    pdf.rect(0, 0, W, H, "F");
    const brand = "Амели Декор";
    text(brand, M, 37, 21, "Display");
    text(".", M + pdf.getTextWidth(brand), 37, 21, "Display", accent);
    useFont("Display", 7.3);
    label(code, W - M - pdf.getTextWidth(code.toUpperCase()), 34);
    ruleAt(M, 54);
    const titleEnd = fitted(title, M, 85, CW, 22, titleLines);
    if (subtitle) text(subtitle, M, titleEnd + 16, 9, "Body", mid, CW);
    return titleEnd;
  }
  function note(value, y = 545) {
    text(value, M, y, 8, "Body", mid, CW);
  }
  function palette(colors, x, y, width) {
    const gap = 12;
    const cell = Math.min(156, (width - gap * (colors.length - 1)) / colors.length);
    const radius = 9;
    const labelOffset = radius * 2 + 7;
    colors.forEach((color, i) => {
      const left = x + i * (cell + gap);
      pdf.setFillColor(/^#[\da-f]{6}$/i.test(color.hex) ? color.hex : tint);
      pdf.setDrawColor(rule);
      pdf.setLineWidth(0.3);
      pdf.circle(left + radius, y + radius, radius, "FD");
      const role = color.role || (i === 0 ? "Основной" : "Дополнительный");
      text(role, left + labelOffset, y + 8, 8, "Display", mid);
      fitted(color.name, left + labelOffset, y + 21, cell - labelOffset, 9, 2, "Body");
    });
  }
  const imageCache = new Map();
  function imageData(path) {
    if (!imageCache.has(path)) imageCache.set(path, Promise.resolve().then(() => readImage(path)).catch(() => null));
    return imageCache.get(path);
  }
  async function photo(item, x, y, w, h) {
    const bytes = item.image?.startsWith("data:image/png;base64,") ? item.image :
      item.image ? await imageData(item.image) : null;
    if (bytes) {
      try {
        const props = pdf.getImageProperties(bytes);
        const scale = Math.min(w / props.width, h / props.height);
        const iw = props.width * scale;
        const ih = props.height * scale;
        pdf.addImage(bytes, props.fileType, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih, item.image, "FAST");
        return;
      } catch {
        // Keep the exact position and its catalogue link if this photo cannot be decoded.
      }
    }
    text("Фото недоступно", x + 8, y + h / 2, 8, "Body", mid);
  }

  const guestLabel = selection.guests ? `Гостей ${selection.guests}` : "";
  const tableLabel = selection.tableCount ? `Гостевых столов ${selection.tableCount}` : "";
  const zones = selection.zones;
  const venueViews = selection.venueViews || {};
  const chosen = zones.flatMap(zone => zone.rows);
  const sectionPages = [];
  const statusGroups = {
    main: { title: "Основной выбор", background: "#efdfa2" },
    alternate: { title: "Варианты на замену", background: tint },
    extra: { title: "Дополнительный декор", background: paper },
  };

  function panel(x, y, width, height, fill = paper) {
    pdf.setFillColor(fill);
    pdf.setDrawColor(rule);
    pdf.setLineWidth(0.55);
    pdf.roundedRect(x, y, width, height, 7, 7, "FD");
  }

  function rightText(value, y, size, family = "Display", color = mid) {
    useFont(family, size);
    text(value, W - M - pdf.getTextWidth(value), y, size, family, color);
  }

  async function coverView(view, title, x, y, width, height, compact = false) {
    panel(x, y, width, height, "#ffffff");
    const photoWidth = compact ? Math.min(167, width * 0.55) : width - 16;
    const captionWidth = compact && view.image ? width - photoWidth - 28 : width - 20;
    text(title, x + 10, y + 17, 9, "Display", mid);
    if (!view.image || compact) {
      fitted(view.title, x + 10, y + 34, captionWidth, 10, 3);
    }
    if (view.image) {
      const photoX = compact ? x + width - photoWidth - 8 : x + 8;
      await photo(view, photoX, y + (compact ? 7 : 25), photoWidth, height - (compact ? 14 : 55));
      if (!compact) fitted(view.title, x + 10, y + height - 15, captionWidth, 10, 1);
    }
  }

  const counts = [guestLabel, tableLabel].filter(Boolean).join(" · ");
  const date = selection.weddingDate;
  const eventDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split("-").reverse().join(".") : date;
  const wishes = selection.comment?.trim();
  const wishSize = 9.5;
  const wishRows = wishes ? lines(wishes, CW - 20, wishSize, "Body") : [];
  const coverWishes = wishRows.slice(0, 4);
  const remainingWishes = wishRows.slice(coverWishes.length);
  const wishHeight = coverWishes.length
    ? 40 + (coverWishes.length - 1) * wishSize * 1.4 + (remainingWishes.length ? 13 : 0) : 0;
  const paletteHeight = selection.palette.length ? 52 : 0;
  const titleEnd = page("Подборка оформления", selection.coupleNames?.trim() || "Ваше свадебное оформление", "", 2);
  const dateEnd = eventDate ? text(eventDate, M, titleEnd + 23, 15, "Display") : titleEnd;
  const venueY = dateEnd + 24;
  const venueEnd = fitted(selection.venue || "Площадка подбирается", M, venueY, counts ? CW - 265 : CW, 14, 2);
  if (counts) rightText(counts, venueY, 10, "Display", ink);
  ruleAt(M, venueEnd + 10);

  const mediaTop = venueEnd + 24;
  const mediaBottom = Math.min(422, 530 - 22 - paletteHeight - wishHeight);
  const mediaHeight = mediaBottom - mediaTop;
  const places = [
    [venueViews.presidium, "Место президиума"],
    [venueViews.ceremony, "Место церемонии"],
  ].filter(([view]) => Boolean(view));
  const layout = venueViews.layout;
  let detailsTop = mediaTop;
  if (layout?.image) {
    const planWidth = places.length ? CW * 0.55 : CW;
    await coverView(layout, "Схема столов", M, mediaTop, planWidth, mediaHeight);
    const height = (mediaHeight - 10 * (places.length - 1)) / Math.max(1, places.length);
    for (const [index, [view, title]] of places.entries()) {
      await coverView(view, title, M + planWidth + 12, mediaTop + index * (height + 10), CW - planWidth - 12, height, true);
    }
    detailsTop = mediaBottom + 22;
  } else if (layout || places.length) {
    const views = [...(layout ? [[layout, "Схема столов"]] : []), ...places];
    const anyPhotos = views.some(([view]) => Boolean(view.image));
    const width = (CW - 12 * (views.length - 1)) / views.length;
    const height = anyPhotos ? mediaHeight : 78;
    for (const [index, [view, title]] of views.entries()) {
      await coverView(view, title, M + index * (width + 12), mediaTop, width, height);
    }
    detailsTop = mediaTop + height + 22;
  }

  if (selection.palette.length) {
    text("Цветовая гамма", M, detailsTop, 13, "Display");
    palette(selection.palette, M, detailsTop + 11, CW);
    detailsTop += paletteHeight;
  }
  if (coverWishes.length) {
    panel(M, detailsTop, CW, wishHeight);
    text("Пожелания", M + 10, detailsTop + 14, 10, "Display");
    const wishEnd = text(coverWishes.join("\n"), M + 10, detailsTop + 30, wishSize, "Body", mid);
    if (remainingWishes.length) {
      text("Продолжение в разделе «Детали и пожелания».", M + 10, wishEnd + 13, 8, "Body", mid);
    }
    detailsTop += wishHeight + 16;
  }
  const notesText = [
    remainingWishes.length ? ["Пожелания (продолжение)", ...remainingWishes].join("\n") : "",
    ...(selection.notes || []),
  ].filter(Boolean).join("\n\n");
  const noteRows = notesText ? lines(notesText, CW, 9, "Body") : [];
  const longerNotes = remainingWishes.length > 0 ||
    (noteRows.length > 0 && detailsTop + 15 + (noteRows.length - 1) * 12.6 > 524);
  if (noteRows.length && !longerNotes) {
    text("Детали и пожелания", M, detailsTop, 10, "Display");
    text(noteRows.join("\n"), M, detailsTop + 15, 9, "Body", mid);
  }

  function rowHeading(status, top) {
    const { title, background } = statusGroups[status];
    panel(M, top, CW, 18, background);
    text(title, M + 8, top + 12, 9.5, "Display");
  }

  async function itemCard(row, x, y, width, height) {
    panel(x, y, width, height, "#ffffff");
    const textX = x + 8;
    const textWidth = width - 16;
    const captionY = y + height - 27;
    if (row.title) fitted(row.title, textX, y + 11, textWidth, 7.5, 1, "Body", mid);
    await photo(row.item, textX, y + 15, textWidth, captionY - y - 25);
    const name = row.title === "Раннер" ? row.item.title.replace(/^Раннер · /, "") : row.item.title;
    fitted(name, textX, captionY, textWidth, 10, 2);
    if (row.subtext) fitted(row.subtext, textX, y + height - 5.5, textWidth, 7, 1, "Body", mid);
    if (row.item.sourceUrl) pdf.link(x, y, width, height, { url: row.item.sourceUrl });
  }

  const rowTop = 114;
  const rowGap = 9;
  const rowBottom = 533;
  async function cardRow(status, rows, columns, top, height) {
    const header = status ? 23 : 0;
    if (status) rowHeading(status, top);
    const gap = 10;
    const width = columns === 1 ? Math.min(CW, 530) : (CW - (columns - 1) * gap) / columns;
    for (const [index, row] of rows.entries()) {
      await itemCard(row, M + index * (width + gap), top + header, width, height - header);
    }
  }

  async function zonePages(zone) {
    const main = zone.rows.filter(row => row.status === "main");
    const alternate = zone.rows.filter(row => row.status === "alternate");
    const extras = zone.rows.filter(row => row.status === "extra");
    const place = venueViews[zone.key];
    if (zone.key === "ceremony" && place?.image && main.length === 1) {
      main.push({ title: "Место церемонии", item: place });
    }
    const groupRows = [[zone.key === "presidium" ? "" : "main", main], ["alternate", alternate]].filter(([, rows]) => rows.length);
    const subtitle = zone.key === "tables"
      ? [counts, selection.tableShape].filter(Boolean).join(" · ")
      : place?.title || "";
    const extrasInline = extras.length > 0 && extras.length <= 4;
    if (extrasInline) groupRows.push(["extra", extras]);
    const preview = zone.key === "presidium" ? selection.presidiumPreview : null;
    if (preview?.image) {
      page("Подборка оформления", zone.title, preview.complete === false ? "Доступные фотослои" : "Общий вид");
      sectionPages.push({ title: zone.title, number: pdf.getNumberOfPages() });
      await photo(preview, M, rowTop, CW, rowBottom - rowTop);
      if (preview.complete === false && preview.reason) note(preview.reason);
    }
    page("Подборка оформления", zone.title, subtitle);
    if (!preview?.image) sectionPages.push({ title: zone.title, number: pdf.getNumberOfPages() });
    if (groupRows.length) {
      const columns = Math.max(...groupRows.map(([, rows]) => rows.length));
      const height = Math.min(340, (rowBottom - rowTop - (groupRows.length - 1) * rowGap) / groupRows.length);
      for (const [index, [status, rows]] of groupRows.entries()) {
        await cardRow(status, rows, columns, rowTop + index * (height + rowGap), height);
      }
    }
    if (!extrasInline && extras.length) {
      for (let offset = 0; offset < extras.length;) {
        if (groupRows.length || offset) page("Подборка оформления", zone.title, "Дополнительный декор");
        const remaining = extras.length - offset;
        const size = Math.ceil(remaining / Math.ceil(remaining / 8));
        const rows = extras.slice(offset, offset + size);
        const columns = Math.min(rows.length, 4);
        offset += size;
        const height = (rowBottom - rowTop - rowGap - 23) / 2;
        await cardRow("extra", rows.slice(0, columns), columns, rowTop, height + 23);
        if (rows.length > columns) {
          await cardRow("", rows.slice(columns), columns, rowTop + height + 23 + rowGap, height);
        }
        if (offset < extras.length) note("Наличие выбранного декора на дату мероприятия подтвердит менеджер.");
      }
    }
    note("Наличие выбранного декора на дату мероприятия подтвердит менеджер.");
  }

  const decorPreviewWidth = 66;
  const decorPreviewHeight = 48;
  const decorCardHeight = 88;

  function decorPreview(id, left, top) {
    const linen = "#ece3cf";
    panel(left, top, decorPreviewWidth, decorPreviewHeight, "#f8f5ed");
    const x = left + 9;
    const y = top + 6;
    pdf.setDrawColor("#737864");
    pdf.setLineWidth(0.75);
    pdf.setLineCap("round");
    switch (id) {
      case "seating-plan":
        pdf.line(x + 19, y + 25, x + 15, y + 34);
        pdf.line(x + 29, y + 25, x + 33, y + 34);
        pdf.setFillColor("#ffffff");
        pdf.roundedRect(x + 11, y + 3, 26, 25, 2, 2, "FD");
        pdf.setFillColor("#e9d596");
        pdf.roundedRect(x + 15, y + 7, 18, 4, 1, 1, "F");
        for (const offset of [15, 18.5, 22]) {
          pdf.line(x + 15, y + offset, x + 21, y + offset);
          pdf.line(x + 26, y + offset, x + 33, y + offset);
        }
        break;
      case "place-cards":
        for (const [leftOffset, topOffset] of [[21, 7], [5, 17]]) {
          const cardX = x + leftOffset;
          const cardY = y + topOffset;
          pdf.setFillColor(linen);
          pdf.lines([[16, 0], [4, 12], [-22, 0]], cardX + 3, cardY, [1, 1], "FD", true);
          pdf.setFillColor("#ffffff");
          pdf.lines([[16, 0], [-2, 12], [-19, 0]], cardX + 3, cardY, [1, 1], "FD", true);
          pdf.line(cardX + 5, cardY + 6, cardX + 13, cardY + 6);
        }
        break;
    }
    pdf.setLineCap("butt");
  }

  async function decorCards(groups, top, height) {
    const width = (CW - rowGap) / 2;
    for (const [index, group] of groups.entries()) {
      const x = M + index * (width + rowGap);
      panel(x, top, width, height, "#ffffff");
      text(group.title, x + 12, top + 20, 11, "Display");
      const [first] = group.choices;
      const previews = first.examples || group.choices;
      if (first.examples) text(first.title, x + 12, top + 36, 10, "Body", mid);
      const previewTop = top + (first.examples ? 45 : 29);
      const optionWidth = (width - 24) / previews.length;
      for (const [choiceIndex, choice] of previews.entries()) {
        const left = x + 12 + choiceIndex * optionWidth;
        if (choice.image) {
          await photo(choice, left, previewTop, decorPreviewWidth, decorPreviewHeight);
        } else {
          decorPreview(choice.id, left, previewTop);
        }
        fitted(choice.title, left + decorPreviewWidth + 9, previewTop + 25,
          optionWidth - decorPreviewWidth - 17, 10, 2, "Body", mid);
      }
    }
  }

  async function eventDecorPages(backdrop, groups = []) {
    const title = "Дополнительный декор";
    const groupsHeight = groups.some(group => group.choices[0].examples) ? decorCardHeight + 16 : decorCardHeight;
    sectionPages.push({ title, number: pdf.getNumberOfPages() + 1 });
    if (!backdrop) {
      page("Подборка оформления", title);
      await decorCards(groups, rowTop, groupsHeight);
      return;
    }

    const photoWidth = CW * 0.52;
    const photoHeight = (photoWidth - 24) * 3 / 4;
    const x = M + photoWidth + 17;
    const width = CW - photoWidth - 34;
    const fontSize = 10.5;
    const descriptionY = rowTop + 120;
    const rows = backdrop.description ? lines(backdrop.description, width, fontSize, "Body") : [];
    for (let offset = 0; offset < Math.max(1, rows.length);) {
      const showGroups = offset === 0 && groups.length > 0;
      const bottom = rowBottom - (showGroups ? groupsHeight + rowGap : 0);
      const maxRows = Math.floor((bottom - 15 - descriptionY) / (fontSize * 1.4)) + 1;
      const pageRows = rows.slice(offset, offset + maxRows);
      const descriptionBottom = descriptionY + (pageRows.length - 1) * fontSize * 1.4;
      const height = Math.max(photoHeight + 24, descriptionBottom - rowTop + 15);
      page("Подборка оформления", title);
      panel(M, rowTop, CW, height, "#ffffff");
      await photo(backdrop, M + 12, rowTop + 12, photoWidth - 24, photoHeight);
      panel(x, rowTop + 22, 119, 19, "#efdfa2");
      text("Печать на текстиле", x + 8, rowTop + 35, 9, "Display");
      fitted(backdrop.title, x, rowTop + 64, width, 14, 2);
      if (pageRows.length) {
        text(offset ? "Что напечатать (продолжение)" : "Что напечатать", x, rowTop + 101, 9, "Display", mid);
        text(pageRows.join("\n"), x, descriptionY, fontSize, "Body");
      }
      if (showGroups) await decorCards(groups, rowTop + height + rowGap, groupsHeight);
      offset += maxRows;
    }
  }

  for (const zone of zones) await zonePages(zone);
  if (selection.textilePrint || selection.otherEventDecor?.length) {
    await eventDecorPages(selection.textilePrint, selection.otherEventDecor);
  }
  if (sectionPages.length) {
    const currentPage = pdf.getNumberOfPages();
    pdf.setPage(1);
    rightText(sectionPages.map(({ title, number }) => `${title} ${String(number).padStart(2, "0")}`).join(" · "), 548, 8, "Body");
    pdf.setPage(currentPage);
  }
  function longTextPages(rows, eyebrow, title, width, size) {
    const count = 27;
    for (let i = 0; i < rows.length; i += count) {
      page(eyebrow, title);
      text(rows.slice(i, i + count).join("\n"), M, 145, size, "Body", mid, width);
    }
  }
  if (longerNotes) longTextPages(lines(notesText, CW, 10, "Body"), "Детали события", "Детали и пожелания", CW, 10);
  if (terms.length) {
    page("Перед бронированием", "Условия оформления", "Основные условия работы и согласования декора.");
    const giftSelected = chosen.some(row => row.key === "tablecloths" && row.status === "main");
    const notices = terms.filter(term => term.showInPresentation !== false);
    const split = notices.findIndex(term => term.title === "Изменения и дополнения");
    const boundary = split < 0 ? Math.ceil(notices.length / 2) : split;
    const groups = [notices.slice(0, boundary), notices.slice(boundary)];
    if (giftSelected && tableclothOffer?.title) {
      groups[1].push({
        title: tableclothOffer.title,
        text: [tableclothOffer.bookingNote, tableclothOffer.availabilityNote, tableclothOffer.replacementNote].filter(Boolean).join(" "),
      });
    }
    const width = (CW - 48) / 2;
    groups.forEach((group, index) => {
      const x = M + index * (width + 48);
      let y = 153;
      for (const term of group) {
        ruleAt(x, y - 11, x + width);
        const heading = text(term.title, x, y + 9, 14, "Display", ink, width);
        const bottom = text(term.text, x, heading + 20, 9.3, "Body", mid, width);
        y = bottom + 42;
      }
    });
  }
  for (let number = 1; number <= pdf.getNumberOfPages(); number++) {
    pdf.setPage(number);
    ruleAt(M, H - 33);
    text("АМЕЛИ ДЕКОР · СВАДЕБНЫЙ ДЕКОР", M, H - 17, 7, "Body", mid);
    const counter = `${String(number).padStart(2, "0")} / ${String(pdf.getNumberOfPages()).padStart(2, "0")}`;
    useFont("Body", 7.3);
    text(counter, W - M - pdf.getTextWidth(counter), H - 17, 7.3, "Body", mid);
  }
  return pdf;
}

window.setDecorProposal = { createPersonalPresentation };
})();
