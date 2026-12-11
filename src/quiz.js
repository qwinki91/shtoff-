/**
 * Модуль автогенерации тестов для официантов на основе data/menu.json
 * Поддерживает тесты по Бару (179 настоек: сегменты, крепость, вкус, редкие описания)
 * и по Кухне (68 блюд: разделы, составы, соусы/ПФ, аллергены).
 */

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function pickDistractors(pool, correctValue, count = 3) {
  const unique = Array.from(new Set(pool.filter((v) => v && v !== correctValue)));
  return shuffle(unique).slice(0, count);
}

function shorten(text, max = 170) {
  const str = String(text || "").trim();
  if (str.length <= max) return str;
  return `${str.slice(0, max - 1).trim()}…`;
}

function extractPrepTitle(line) {
  const idx = String(line || "").indexOf(":");
  return idx > 0 ? line.slice(0, idx).trim() : "";
}

function buildQuestionForItem(item, menu) {
  const generators = [];
  const allItems = menu.getSectionItems(item.sectionId);
  const seg = menu.getSegment(item.segmentId);
  const allSegments = menu.getSegmentsBySection(item.sectionId);
  const safeName = escapeHtml(item.name);

  // Тип 1 (Кухня): Аллергены блюда
  const allergens = String(item.allergens || "").trim();
  if (
    allergens &&
    !allergens.toLowerCase().includes("требуется уточнение") &&
    allergens.length <= 54
  ) {
    const pool = allItems
      .map((i) => String(i.allergens || "").trim())
      .filter((a) => a && !a.toLowerCase().includes("требуется уточнение") && a.length <= 54);
    const distractors = pickDistractors(pool, allergens, 3);
    if (distractors.length >= 2) {
      generators.push(() => {
        const options = shuffle([allergens, ...distractors]);
        return {
          prompt: `Какие <b>аллергены</b> указаны по составу для позиции <b>«${safeName}»</b>?`,
          options,
          correctIndex: options.indexOf(allergens),
          explanation: `Аллергены «${item.name}»: ${allergens}.`,
          itemId: item.id,
        };
      });
    }
  }

  // Тип 2 (Бар — справочное пояснение редких/экзотических настоек)
  const desc = String(item.description || "").trim();
  if (item.sectionId === "bar" && desc.length >= 12) {
    const distractors = pickDistractors(
      allItems.filter((i) => i.id !== item.id && i.description !== desc).map((i) => i.name),
      item.name,
      3
    );
    if (distractors.length >= 2) {
      generators.push(() => {
        const options = shuffle([item.name, ...distractors]);
        return {
          prompt: `Какая это настойка по описанию?\n\n<i>«${escapeHtml(desc)}»</i>`,
          options,
          correctIndex: options.indexOf(item.name),
          explanation: `Это «${item.name}» (${seg?.name || "Бар"}, ${item.taste || ""}).`,
          itemId: item.id,
        };
      });
    }
  }

  // Тип 3 (Бар и Кухня): К какому сегменту / разделу относится позиция?
  if (seg && allSegments.length >= 2) {
    generators.push(() => {
      const distractors = pickDistractors(
        allSegments.map((s) => s.name),
        seg.name,
        3
      );
      if (distractors.length < 1) return null;
      const options = shuffle([seg.name, ...distractors]);
      const label = item.sectionId === "kitchen" ? "разделу меню" : "сегменту";
      return {
        prompt: `К какому ${label} относится <b>«${safeName}»</b>?`,
        options,
        correctIndex: options.indexOf(seg.name),
        explanation: `«${item.name}» находится в разделе «${seg.name}».`,
        itemId: item.id,
      };
    });
  }

  // Тип 4 (Бар): Крепость (исключаем "н/д")
  const strength = String(item.strength || "").trim();
  if (strength && strength.toLowerCase() !== "н/д") {
    const strengths = allItems
      .map((i) => String(i.strength || "").trim())
      .filter((s) => s && s.toLowerCase() !== "н/д");
    const distractors = pickDistractors(strengths, strength, 3);
    if (distractors.length >= 2) {
      generators.push(() => {
        const options = shuffle([strength, ...distractors]);
        return {
          prompt: `Какая крепость у настойки <b>«${safeName}»</b>?`,
          options,
          correctIndex: options.indexOf(strength),
          explanation: `Крепость «${item.name}» — ${strength}.`,
          itemId: item.id,
        };
      });
    }
  }

  // Тип 5 (Бар): Вкус настойки (подбираем варианты с другими вкусами, без дублей)
  const taste = String(item.taste || "").trim();
  if (item.sectionId === "bar" && taste) {
    const distinctTastes = allItems
      .map((i) => String(i.taste || "").trim())
      .filter((t) => t && t !== taste);
    const distractors = pickDistractors(distinctTastes, taste, 3);
    if (distractors.length >= 2) {
      generators.push(() => {
        const options = shuffle([taste, ...distractors]);
        return {
          prompt: `Какой вкус у настойки <b>«${safeName}»</b>?`,
          options,
          correctIndex: options.indexOf(taste),
          explanation: `Вкус «${item.name}»: ${taste}.`,
          itemId: item.id,
        };
      });
    }
  }

  // Тип 6 (Кухня): Угадай блюдо по составу
  const ingredients = String(item.ingredients || "").trim();
  if (
    item.sectionId === "kitchen" &&
    ingredients &&
    allItems.length >= 2 &&
    ingredients.toLowerCase() !== item.name.toLowerCase() + "."
  ) {
    const distractors = pickDistractors(
      allItems.map((i) => i.name),
      item.name,
      3
    );
    if (distractors.length >= 2) {
      generators.push(() => {
        const options = shuffle([item.name, ...distractors]);
        return {
          prompt: `Какое это блюдо по составу?\n\n<i>«${escapeHtml(shorten(ingredients, 220))}»</i>`,
          options,
          correctIndex: options.indexOf(item.name),
          explanation: `Правильный ответ — «${item.name}».`,
          itemId: item.id,
        };
      });
    }
  }

  // Тип 7 (Кухня): Соусы и полуфабрикаты
  if (Array.isArray(item.prepBreakdown) && item.prepBreakdown.length > 0) {
    const specificPrep = item.prepBreakdown.find((line) => {
      const title = extractPrepTitle(line).toLowerCase();
      return title && !title.startsWith("масло ") && !title.startsWith("бульон ");
    });
    if (specificPrep) {
      const prepTitle = extractPrepTitle(specificPrep);
      const otherItemsWithoutPrep = allItems.filter(
        (other) =>
          other.id !== item.id &&
          !(Array.isArray(other.prepBreakdown) && other.prepBreakdown.some((l) => l.startsWith(prepTitle + ":")))
      );
      const distractors = pickDistractors(
        otherItemsWithoutPrep.map((i) => i.name),
        item.name,
        3
      );
      if (distractors.length >= 2) {
        generators.push(() => {
          const options = shuffle([item.name, ...distractors]);
          return {
            prompt: `В каком из этих блюд используется заготовка / соус <b>«${escapeHtml(prepTitle)}»</b>?`,
            options,
            correctIndex: options.indexOf(item.name),
            explanation: `Заготовка «${prepTitle}» входит в блюдо «${item.name}».`,
            itemId: item.id,
          };
        });
      }
    }
  }

  for (const gen of shuffle(generators)) {
    const q = gen();
    if (q) return q;
  }
  return null;
}

export function generateQuiz(menu, { sectionId = null, segmentId = null, count = 10 } = {}) {
  let sourceItems = [];
  if (segmentId) {
    sourceItems = menu.getSegmentItems(segmentId);
  } else if (sectionId) {
    sourceItems = menu.getSectionItems(sectionId);
  } else {
    sourceItems = menu.items.filter((i) => {
      const sec = menu.getSection(i.sectionId);
      return !sec || sec.enabled !== false;
    });
  }

  const questions = [];
  for (const item of shuffle(sourceItems)) {
    const q = buildQuestionForItem(item, menu);
    if (q) {
      questions.push(q);
      if (questions.length >= count) break;
    }
  }

  return questions;
}
