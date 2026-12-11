/**
 * Импорт каталога из Excel (.xlsx) в data/menu.json
 * Запуск: npm run import -- путь/к/файлу.xlsx
 *
 * Ожидаемые колонки в первой строке таблицы (регистр не важен):
 * - Раздел (опционально: "Бар" / "Кухня", по умолчанию "bar")
 * - Сегмент (обязательно, например: "Орехи")
 * - Название (обязательно)
 * - Крепость (опционально)
 * - Вкус (опционально)
 * - Состав (опционально)
 * - Описание (опционально)
 * - Подача (опционально)
 * - Сочетания (опционально)
 * - Аллергены (опционально — видно персоналу)
 * - Подсказка официанту / Заметки (опционально — видно персоналу)
 * - Цена (опционально)
 */
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { MENU_PATH } from "./data.js";

function slugify(str, fallbackIndex) {
  const map = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
    ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  };
  const slug = String(str || "")
    .toLowerCase()
    .split("")
    .map((ch) => (ch in map ? map[ch] : ch))
    .join("")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug || `seg_${fallbackIndex}`;
}

async function run() {
  const inputFile = process.argv[2];
  if (!inputFile) {
    console.error("Использование: npm run import -- путь/к/menu.xlsx");
    process.exit(1);
  }

  const resolved = path.resolve(inputFile);
  if (!fs.existsSync(resolved)) {
    console.error(`Файл не найден: ${resolved}`);
    process.exit(1);
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolved);
  const sheet = workbook.worksheets[0];

  const headers = {};
  sheet.getRow(1).eachCell((cell, colNumber) => {
    const key = String(cell.text || cell.value || "").trim().toLowerCase();
    headers[key] = colNumber;
  });

  const getCell = (row, aliases) => {
    for (const alias of aliases) {
      const col = headers[alias];
      if (col) {
        const val = row.getCell(col).text ?? row.getCell(col).value ?? "";
        return String(val).trim();
      }
    }
    return "";
  };

  const segmentsMap = new Map();
  const items = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const segmentName = getCell(row, ["сегмент", "категория", "segment"]);
    const name = getCell(row, ["название", "настойка", "позиция", "name"]);
    if (!segmentName || !name) return;

    const sectionRaw = getCell(row, ["раздел", "section"]).toLowerCase();
    const sectionId = sectionRaw.includes("кух") || sectionRaw === "kitchen" ? "kitchen" : "bar";

    const segKey = `${sectionId}:${segmentName.toLowerCase()}`;
    if (!segmentsMap.has(segKey)) {
      segmentsMap.set(segKey, {
        id: slugify(segmentName, segmentsMap.size + 1),
        sectionId,
        name: segmentName,
        description: "",
      });
    }
    const seg = segmentsMap.get(segKey);

    items.push({
      id: `i${String(items.length + 1).padStart(3, "0")}`,
      sectionId,
      segmentId: seg.id,
      name,
      strength: getCell(row, ["крепость", "градус", "strength"]),
      taste: getCell(row, ["вкус", "вкусовой профиль", "taste"]),
      ingredients: getCell(row, ["состав", "ингредиенты", "ingredients"]),
      description: getCell(row, ["описание", "информация", "description"]),
      serving: getCell(row, ["подача", "рекомендация", "serving"]),
      pairing: getCell(row, ["сочетания", "гастропара", "pairing"]),
      allergens: getCell(row, ["аллергены", "allergens"]),
      staffNotes: getCell(row, ["подсказка официанту", "заметки", "для персонала", "staffnotes"]),
      price: getCell(row, ["цена", "стоимость", "price"]),
    });
  });

  const hasKitchen = items.some((i) => i.sectionId === "kitchen");
  const output = {
    restaurantName: "Гид по барному меню (Персонал)",
    sections: [
      {
        id: "bar",
        name: "🍸 Барное меню",
        description: "Каталог настоек по сегментам. Выберите категорию для изучения:",
        enabled: true,
      },
      {
        id: "kitchen",
        name: "🍽 Меню кухни",
        description: "Блюда и категории кухни:",
        enabled: hasKitchen,
      },
    ],
    segments: Array.from(segmentsMap.values()),
    items,
  };

  fs.writeFileSync(MENU_PATH, JSON.stringify(output, null, 2), "utf8");
  console.log(`✅ Импортировано сегментов: ${output.segments.length}, позиций: ${output.items.length}`);
  console.log(`💾 Сохранено в: ${MENU_PATH}`);
}

run().catch((err) => {
  console.error("Ошибка импорта:", err);
  process.exit(1);
});
