import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MenuStore } from "./data.js";
import { UserTracker } from "./users.js";
import { generateQuiz } from "./quiz.js";
import {
  createBot,
  buildMainMenu,
  buildSectionMenu,
  buildSegmentMenu,
  buildTasteMenu,
  buildTasteResults,
  buildItemCard,
  buildWebhookPath,
  createHealthAndWebhookServer,
  TASTE_FILTERS,
} from "./bot.js";

function assertCallbacksValid(keyboard, contextLabel) {
  for (const row of keyboard.inline_keyboard || []) {
    for (const btn of row) {
      if (btn.callback_data) {
        const byteLen = Buffer.byteLength(btn.callback_data, "utf8");
        assert.ok(
          byteLen <= 64,
          `callback_data слишком длинный (${byteLen} байт) в ${contextLabel}: ${btn.callback_data}`
        );
      }
    }
  }
}

const menu = new MenuStore();
assert.equal(menu.getSections(false).length, 2, "Активны оба раздела: Бар и Кухня");

// 1. Проверка Барного меню (179 настоек, 12 сегментов)
const barSegments = menu.getSegmentsBySection("bar");
const barItems = menu.getSectionItems("bar");
assert.equal(barSegments.length, 12, "У бара должно быть 12 сегментов");
assert.equal(barItems.length, 179, "У бара должно быть 179 настоек");

const expectedBarCounts = {
  b_garden: 24,
  b_herbs: 25,
  b_exotic: 31,
  b_citrus: 14,
  b_veggies: 10,
  b_classic: 15,
  b_berries: 26,
  b_conifers: 3,
  b_mushrooms: 2,
  b_nuts: 7,
  b_roots: 9,
  b_sweet: 13,
};
for (const [segId, expected] of Object.entries(expectedBarCounts)) {
  assert.equal(menu.getSegmentItems(segId).length, expected, `Неверное число настоек в ${segId}`);
}

// Проверка пагинации самого большого сегмента (Заморские фрукты: 31 поз. -> 4 стр.)
const exoticPage0 = menu.getSegmentPage("b_exotic", 0, 10);
assert.equal(exoticPage0.totalPages, 4);
assert.equal(exoticPage0.items.length, 10);

// 2. Проверка Меню кухни (68 блюд, 12 разделов)
const kitchenSegments = menu.getSegmentsBySection("kitchen");
const kitchenItems = menu.getSectionItems("kitchen");
assert.equal(kitchenSegments.length, 12, "У кухни должно быть 12 разделов");
assert.equal(kitchenItems.length, 68, "У кухни должно быть 68 блюд");
assert.equal(menu.items.length, 247, "Всего 179 + 68 = 247 позиций");

// 3. Проверка всех меню, фильтров вкуса и всех 247 карточек
assertCallbacksValid(buildMainMenu(null).keyboard, "MainMenu");
assertCallbacksValid(buildSectionMenu("bar", null).keyboard, "BarSectionMenu");
assertCallbacksValid(buildSectionMenu("kitchen", null).keyboard, "KitchenSectionMenu");
assertCallbacksValid(buildTasteMenu().keyboard, "TasteMenu");

for (const filter of TASTE_FILTERS) {
  const res = buildTasteResults(filter.id, 0);
  assert.ok(res, `Фильтр вкуса ${filter.id} должен работать`);
  assertCallbacksValid(res.keyboard, `TasteFilter ${filter.id}`);
}

for (const seg of [...barSegments, ...kitchenSegments]) {
  const view = buildSegmentMenu(seg.id, 0, null);
  assert.ok(view, `Сегмент ${seg.id} должен рендериться`);
  assertCallbacksValid(view.keyboard, `Segment ${seg.id}`);
}

let maxCardLen = 0;
for (const item of menu.items) {
  const compact = buildItemCard(item.id, item.segmentId, 0, null, { showPreps: false, isStaff: true });
  const expanded = buildItemCard(item.id, item.segmentId, 0, null, { showPreps: true, isStaff: true });
  const guestView = buildItemCard(item.id, item.segmentId, 0, null, { showPreps: true, isStaff: false });
  assert.ok(compact && expanded && guestView);
  assert.ok(compact.text.length <= 4096, `Компактная карточка ${item.id} > 4096`);
  assert.ok(expanded.text.length <= 4096, `Расширенная карточка ${item.id} > 4096`);
  if (item.prepBreakdown?.length > 0) {
    assert.ok(expanded.text.includes("Соусы и полуфабрикаты"));
    assert.ok(!guestView.text.includes("Соусы и полуфабрикаты"));
  }
  maxCardLen = Math.max(maxCardLen, expanded.text.length);
  assertCallbacksValid(compact.keyboard, `Card ${item.id}`);
  assertCallbacksValid(expanded.keyboard, `ExpandedCard ${item.id}`);
}

// 4. Проверка поиска по Бару и Кухне
assert.ok(menu.search("саган").some((i) => i.name === "Саган-Дайля"));
assert.ok(menu.search("макадамия").some((i) => i.name === "Макадамия"));
assert.ok(menu.search("рододендрон").some((i) => i.name === "Саган-Дайля"));
assert.ok(menu.search("анчоус").length >= 4);
assert.ok(menu.search("ракообразные").length >= 5);

// 5. Проверка генерации тестов (Бар 20, Кухня 20, отдельные сегменты)
const barExam = generateQuiz(menu, { sectionId: "bar", count: 20 });
assert.equal(barExam.length, 20, "Аттестация по бару должна давать 20 вопросов");
for (const q of barExam) {
  assert.ok(q.options.length >= 3 && q.options.length <= 4);
  assert.ok(q.correctIndex >= 0 && q.correctIndex < q.options.length);
  assert.ok(!q.options.includes("н/д"), "В вариантах ответа не должно быть 'н/д'");
}

const kitchenExam = generateQuiz(menu, { sectionId: "kitchen", count: 20 });
assert.equal(kitchenExam.length, 20, "Аттестация по кухне должна давать 20 вопросов");

for (const seg of barSegments) {
  const segQuiz = generateQuiz(menu, { segmentId: seg.id, count: 5 });
  assert.ok(segQuiz.length >= Math.min(2, menu.getSegmentItems(seg.id).length), `Тест для ${seg.id}`);
}

// 6. Проверка трекера пользователей и grammy Bot
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tinctures-bot-test-"));
const tracker = new UserTracker(path.join(tmpDir, "users.json"), { defaultStaffOnly: true });
const entry = tracker.recordEntry(
  { id: 1001, username: "waiter_ivan", first_name: "Иван" },
  { defaultRole: "pending" }
);
assert.equal(entry.isNew, true);
tracker.setRole(1001, "staff");
tracker.recordQuizResult({ id: 1001 }, { scopeName: "Библиотека настоек (Аттестация)", correct: 19, total: 20 });
assert.equal(tracker.getRecentQuizResults(5)[0].percent, 95);

const bot = createBot("123456:TEST_TOKEN_DO_NOT_CALL_API");
assert.ok(bot && typeof bot.start === "function");

// 7. Проверка встроенного HTTP health-check и webhook-сервера
const webhookPath = buildWebhookPath("123456:TEST_TOKEN_DO_NOT_CALL_API");
assert.ok(webhookPath.startsWith("/webhook/") && webhookPath.length > 20);
const server = createHealthAndWebhookServer(bot, { webhookPath });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
try {
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, "ok");
  assert.equal(body.mode, "webhook");
  assert.equal(body.barItems, 179);
  assert.equal(body.kitchenItems, 68);
} finally {
  await new Promise((resolve) => server.close(resolve));
}

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(
  `✅ Все проверки пройдены! Бар: 179 настоек (12 сегм.) + Кухня: 68 блюд (12 разд.) = 247 позиций. Макс. карточка: ${maxCardLen} симв., все callback_data <= 64 байт, webhook/health-сервер, 8 фильтров вкуса и аттестации работают!`
);
