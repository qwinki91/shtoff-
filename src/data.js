import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MENU_PATH = path.resolve(__dirname, "../data/menu.json");

export class MenuStore {
  constructor(menuPath = MENU_PATH) {
    this.menuPath = menuPath;
    this.restaurantName = "Петровский Штофъ — Гид по меню";
    this.sections = [];
    this.segments = [];
    this.items = [];
    this.sectionsById = new Map();
    this.segmentsById = new Map();
    this.segmentsBySection = new Map();
    this.itemsById = new Map();
    this.itemsBySegment = new Map();
    this.itemsBySection = new Map();
    this.reload();
  }

  reload() {
    const raw = fs.readFileSync(this.menuPath, "utf8");
    const parsed = JSON.parse(raw);

    this.restaurantName = parsed.restaurantName || "Петровский Штофъ — Гид по меню";
    this.sections = Array.isArray(parsed.sections) && parsed.sections.length > 0
      ? parsed.sections
      : [{ id: "bar", name: "🍸 Барное меню", description: "Выберите сегмент:", enabled: true }];

    this.segments = Array.isArray(parsed.segments) ? parsed.segments : [];
    this.items = Array.isArray(parsed.items)
      ? parsed.items
      : Array.isArray(parsed.tinctures)
        ? parsed.tinctures
        : [];

    this.sectionsById = new Map();
    this.segmentsById = new Map();
    this.segmentsBySection = new Map();
    this.itemsById = new Map();
    this.itemsBySegment = new Map();
    this.itemsBySection = new Map();

    for (const sec of this.sections) {
      const id = String(sec.id);
      this.sectionsById.set(id, sec);
      this.segmentsBySection.set(id, []);
      this.itemsBySection.set(id, []);
    }

    for (const seg of this.segments) {
      const id = String(seg.id);
      const sectionId = String(seg.sectionId || "bar");
      const normalized = { ...seg, id, sectionId };
      this.segmentsById.set(id, normalized);
      if (!this.segmentsBySection.has(sectionId)) {
        this.segmentsBySection.set(sectionId, []);
      }
      this.segmentsBySection.get(sectionId).push(normalized);
      this.itemsBySegment.set(id, []);
    }

    for (const item of this.items) {
      const id = String(item.id);
      const segmentId = String(item.segmentId);
      const seg = this.segmentsById.get(segmentId);
      const sectionId = String(item.sectionId || seg?.sectionId || "bar");
      const normalized = { ...item, id, segmentId, sectionId };
      this.itemsById.set(id, normalized);
      if (!this.itemsBySegment.has(segmentId)) {
        this.itemsBySegment.set(segmentId, []);
      }
      this.itemsBySegment.get(segmentId).push(normalized);
      if (!this.itemsBySection.has(sectionId)) {
        this.itemsBySection.set(sectionId, []);
      }
      this.itemsBySection.get(sectionId).push(normalized);
    }

    return {
      sectionsCount: this.sections.length,
      segmentsCount: this.segments.length,
      itemsCount: this.items.length,
    };
  }

  getSections(includeDisabled = false) {
    return includeDisabled ? this.sections : this.sections.filter((s) => s.enabled !== false);
  }

  getSection(sectionId) {
    return this.sectionsById.get(String(sectionId)) || null;
  }

  getSectionItems(sectionId) {
    return this.itemsBySection.get(String(sectionId)) || [];
  }

  getSegmentsBySection(sectionId = "bar") {
    return this.segmentsBySection.get(String(sectionId)) || [];
  }

  getSegment(segmentId) {
    return this.segmentsById.get(String(segmentId)) || null;
  }

  getSegmentItems(segmentId) {
    return this.itemsBySegment.get(String(segmentId)) || [];
  }

  getSegmentPage(segmentId, page = 0, pageSize = 10) {
    const all = this.getSegmentItems(segmentId);
    const totalPages = Math.max(1, Math.ceil(all.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const start = safePage * pageSize;
    return {
      items: all.slice(start, start + pageSize),
      page: safePage,
      totalPages,
      totalItems: all.length,
    };
  }

  getItem(itemId) {
    return this.itemsById.get(String(itemId)) || null;
  }

  search(query, limit = 16) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    const results = [];
    for (const item of this.items) {
      const seg = this.getSegment(item.segmentId);
      const sec = this.getSection(item.sectionId);
      if (sec && sec.enabled === false) continue;

      const haystack = [
        item.name,
        item.taste,
        item.ingredients,
        item.description,
        item.serving,
        item.pairing,
        item.allergens,
        item.checkLabels,
        item.staffNotes,
        Array.isArray(item.prepBreakdown) ? item.prepBreakdown.join(" ") : "",
        seg?.name,
        sec?.name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (haystack.includes(q)) {
        results.push(item);
        if (results.length >= limit) break;
      }
    }
    return results;
  }
}
