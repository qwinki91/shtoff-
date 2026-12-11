import crypto from "node:crypto";
import http from "node:http";
import dotenv from "dotenv";
import { Bot, InlineKeyboard, InputFile, webhookCallback } from "grammy";
import { MenuStore } from "./data.js";
import { UserTracker, formatFullName } from "./users.js";
import { generateQuiz } from "./quiz.js";

dotenv.config();

const BOT_TOKEN = process.env.BOT_TOKEN;
const ITEMS_PER_PAGE = Math.max(4, Number(process.env.ITEMS_PER_PAGE) || 10);
const TIMEZONE = process.env.TIMEZONE || "Europe/Moscow";
const DEFAULT_STAFF_ONLY = String(process.env.STAFF_ONLY ?? "true").toLowerCase() !== "false";
const STAFF_ACCESS_CODE = String(process.env.STAFF_ACCESS_CODE || "").trim();

function parseIdSet(raw) {
  return new Set(
    String(raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

const ADMIN_IDS = parseIdSet(process.env.ADMIN_IDS);
const APPROVED_STAFF_IDS = parseIdSet(process.env.APPROVED_STAFF_IDS);

export const TASTE_FILTERS = [
  { id: "sweet", name: "🍯 Сладкие и медовые", pattern: /сладк|медов|карамел|ванил|шоколад/i },
  { id: "sour", name: "🍋 Кислые и кисло-сладкие", pattern: /кисл/i },
  { id: "spicy", name: "🌶 Острые и жгучие", pattern: /остр|жгуч|переч|чесноч/i },
  { id: "creamy", name: "🍦 Сливочные и десертные", pattern: /сливоч|кофей|шоколад|карамел|клубнич/i },
  { id: "herbal", name: "🌿 Травяные и хвойные", pattern: /травян|цветоч|хвойн|смолист|древесн/i },
  { id: "bitter", name: "🥃 Горькие и терпкие", pattern: /горьк|терпк|вяжущ|крепк/i },
  { id: "nutty", name: "🌰 Ореховые и пряные", pattern: /орехов|прян|дымн|миндал|хлебн/i },
  { id: "fresh", name: "❄️ Освежающие и цитрусовые", pattern: /освеж|охлажд|цитрус|свеж|лимон/i },
];

const menu = new MenuStore();
const tracker = new UserTracker(undefined, { defaultStaffOnly: DEFAULT_STAFF_ONLY });
const activeQuizzes = new Map(); // userId -> { scopeName, questions, index, correct }

function isAdmin(userId) {
  return ADMIN_IDS.has(String(userId));
}

function getEffectiveRole(userId) {
  const id = String(userId);
  if (ADMIN_IDS.has(id)) return "admin";
  const stored = tracker.getRole(userId);
  if (stored === "blocked") return "blocked";
  if (stored === "staff" || APPROVED_STAFF_IDS.has(id)) return "staff";
  return tracker.staffOnly ? "pending" : "guest";
}

function isStaffOrAdmin(userId) {
  const role = getEffectiveRole(userId);
  return role === "admin" || role === "staff";
}

function canUseBot(userId) {
  const role = getEffectiveRole(userId);
  if (role === "blocked") return false;
  if (tracker.staffOnly) {
    return role === "admin" || role === "staff";
  }
  return true;
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatDateTime(iso) {
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      timeZone: TIMEZONE,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function roleLabel(role) {
  switch (role) {
    case "admin":
      return "👑 Админ";
    case "staff":
      return "🧑‍🍳 Персонал";
    case "guest":
      return "🙋 Гость";
    case "blocked":
      return "⛔ Заблокирован";
    default:
      return "⏳ Ожидает доступа";
  }
}

function buildAccessDeniedMessage() {
  const lines = [
    "🔒 <b>Доступ только для персонала ресторана «Петровский Штофъ»</b>",
    "",
    "Запрос на доступ отправлен администратору. Как только вас одобрят, бот сразу пришлёт уведомление и откроет меню.",
  ];
  if (STAFF_ACCESS_CODE) {
    lines.push("", "Если у вас есть код доступа для официантов — просто отправьте его сюда сообщением.");
  }
  return lines.join("\n");
}

export function buildMainMenu(userId) {
  const activeSections = menu.getSections(false);
  const staff = isStaffOrAdmin(userId);
  const kb = new InlineKeyboard();

  if (activeSections.length === 1) {
    const onlySection = activeSections[0];
    const segments = menu.getSegmentsBySection(onlySection.id);

    segments.forEach((seg, idx) => {
      const count = menu.getSegmentItems(seg.id).length;
      kb.text(`${seg.name} (${count})`, `seg:${seg.id}:0`);
      if (idx % 2 === 1) kb.row();
    });
    if (segments.length % 2 === 1) kb.row();

    if (onlySection.id === "bar") {
      kb.text("👅 Подбор по вкусу", "taste:menu").row();
    }

    kb.text("🔍 Поиск", "search:prompt");
    if (staff) {
      kb.text("🎓 Тесты", "quiz:menu");
    }
    if (isAdmin(userId)) {
      kb.row().text("⚙️ Админ-панель", "adm:home");
    }

    const text = [
      `<b>${escapeHtml(menu.restaurantName)}</b>`,
      `<i>${escapeHtml(onlySection.name)}</i>`,
      "",
      escapeHtml(onlySection.description || "Выберите сегмент ниже:"),
      `Всего позиций в каталоге: <b>${menu.items.length}</b>`,
    ].join("\n");

    return { text, keyboard: kb };
  }

  for (const sec of activeSections) {
    const count = menu.getSectionItems(sec.id).length;
    kb.text(`${sec.name} (${count})`, `sec:${sec.id}`).row();
  }
  kb.text("👅 Подбор настойки по вкусу", "taste:menu").row();
  kb.text("🔍 Поиск", "search:prompt");
  if (staff) {
    kb.text("🎓 Тесты", "quiz:menu");
  }
  if (isAdmin(userId)) {
    kb.row().text("⚙️ Админ-панель", "adm:home");
  }

  const text = [
    `<b>${escapeHtml(menu.restaurantName)}</b>`,
    "",
    "Выберите раздел меню для изучения или напишите название / вкус / аллерген в чат для поиска:",
  ].join("\n");

  return { text, keyboard: kb };
}

export function buildSectionMenu(sectionId, userId) {
  const sec = menu.getSection(sectionId);
  if (!sec) return buildMainMenu(userId);

  const segments = menu.getSegmentsBySection(sec.id);
  const staff = isStaffOrAdmin(userId);
  const kb = new InlineKeyboard();

  segments.forEach((seg, idx) => {
    const count = menu.getSegmentItems(seg.id).length;
    kb.text(`${seg.name} (${count})`, `seg:${seg.id}:0`);
    if (idx % 2 === 1) kb.row();
  });
  if (segments.length % 2 === 1) kb.row();

  if (sec.id === "bar") {
    kb.text("👅 Подбор настойки по вкусу", "taste:menu").row();
  }

  kb.text("🔍 Поиск", "search:prompt");
  if (staff) kb.text(`🎓 Тест (${sec.id === "kitchen" ? "Кухня" : "Бар"})`, `quiz:sec:${sec.id}`);
  kb.row().text("🏠 Главная", "home");

  const totalItems = menu.getSectionItems(sec.id).length;
  const text = [
    `<b>${escapeHtml(sec.name)}</b>`,
    sec.description ? `\n${escapeHtml(sec.description)}` : "",
    `\n\nСегментов: <b>${segments.length}</b> • Позиций: <b>${totalItems}</b>`,
  ].join("");

  return { text, keyboard: kb };
}

export function buildTasteMenu() {
  const barItems = menu.getSectionItems("bar");
  const kb = new InlineKeyboard();

  for (const filter of TASTE_FILTERS) {
    const count = barItems.filter((i) => filter.pattern.test(`${i.taste || ""} ${i.description || ""}`)).length;
    kb.text(`${filter.name} (${count})`, `taste:${filter.id}:0`).row();
  }
  kb.text("⬅️ К сегментам бара", "sec:bar").text("🏠 Главная", "home");

  const text = [
    "<b>👅 Подбор настойки по вкусу</b>",
    "",
    "Быстрый фильтр для официантов у стола — выберите вкусовой профиль, который просит гость:",
  ].join("\n");

  return { text, keyboard: kb };
}

export function buildTasteResults(filterId, page = 0) {
  const filter = TASTE_FILTERS.find((f) => f.id === filterId);
  if (!filter) return null;

  const matched = menu
    .getSectionItems("bar")
    .filter((i) => filter.pattern.test(`${i.taste || ""} ${i.description || ""}`));

  const totalPages = Math.max(1, Math.ceil(matched.length / ITEMS_PER_PAGE));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = matched.slice(safePage * ITEMS_PER_PAGE, (safePage + 1) * ITEMS_PER_PAGE);

  const kb = new InlineKeyboard();
  slice.forEach((item, idx) => {
    kb.text(item.name, `itemt:${item.id}:${filterId}:${safePage}`);
    if (idx % 2 === 1) kb.row();
  });
  if (slice.length % 2 === 1) kb.row();

  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️ Назад", `taste:${filterId}:${safePage - 1}`);
    kb.text(`${safePage + 1} / ${totalPages}`, "noop");
    if (safePage < totalPages - 1) kb.text("Далее ➡️", `taste:${filterId}:${safePage + 1}`);
    kb.row();
  }

  kb.text("⬅️ Все вкусы", "taste:menu").text("🏠 Главная", "home");

  const text = [
    `<b>${escapeHtml(filter.name)}</b>`,
    "",
    `Найдено настоек: <b>${matched.length}</b> (стр. ${safePage + 1} из ${totalPages})`,
    "Выберите позицию:",
  ].join("\n");

  return { text, keyboard: kb };
}

export function buildSegmentMenu(segmentId, page = 0, userId = null) {
  const seg = menu.getSegment(segmentId);
  if (!seg) return null;

  const { items, page: safePage, totalPages, totalItems } = menu.getSegmentPage(
    segmentId,
    page,
    ITEMS_PER_PAGE
  );

  const singleColumn =
    seg.sectionId === "kitchen" || items.some((i) => String(i.name || "").length > 22);

  const kb = new InlineKeyboard();
  if (singleColumn) {
    for (const item of items) {
      kb.text(item.name, `item:${item.id}:${segmentId}:${safePage}`).row();
    }
  } else {
    items.forEach((item, idx) => {
      kb.text(item.name, `item:${item.id}:${segmentId}:${safePage}`);
      if (idx % 2 === 1) kb.row();
    });
    if (items.length % 2 === 1) kb.row();
  }

  if (totalPages > 1) {
    if (safePage > 0) {
      kb.text("⬅️ Назад", `seg:${segmentId}:${safePage - 1}`);
    }
    kb.text(`${safePage + 1} / ${totalPages}`, "noop");
    if (safePage < totalPages - 1) {
      kb.text("Далее ➡️", `seg:${segmentId}:${safePage + 1}`);
    }
    kb.row();
  }

  if (isStaffOrAdmin(userId)) {
    kb.text("🎓 Тест по разделу", `quiz:seg:${segmentId}`).row();
  }

  const activeSections = menu.getSections(false);
  if (activeSections.length > 1) {
    kb.text("⬅️ К разделам", `sec:${seg.sectionId}`);
  }
  kb.text("🏠 Главное меню", "home");

  const lines = [
    `<b>${escapeHtml(seg.name)}</b>`,
    seg.description ? `<i>${escapeHtml(seg.description)}</i>` : "",
    "",
    `Позиций: <b>${totalItems}</b> (стр. ${safePage + 1} из ${totalPages})`,
    "Выберите позицию:",
  ].filter((line, i, arr) => !(line === "" && arr[i - 1] === ""));

  return { text: lines.join("\n"), keyboard: kb };
}

export function buildItemCard(
  itemId,
  backTargetId,
  backPage = 0,
  userId = null,
  { showPreps = false, isStaff = null, backKind = "seg" } = {}
) {
  const item = menu.getItem(itemId);
  if (!item) return null;

  const seg = menu.getSegment(item.segmentId);
  const staff = isStaff !== null ? Boolean(isStaff) : isStaffOrAdmin(userId);
  const preps = Array.isArray(item.prepBreakdown) ? item.prepBreakdown : [];
  const lines = [`<b>${escapeHtml(item.name)}</b>`];

  if (seg) {
    const label = item.sectionId === "bar" ? "Сегмент" : "Раздел";
    lines.push(`📂 ${label}: ${escapeHtml(seg.name)}`);
  }
  if (item.strength) {
    const strengthDisplay =
      String(item.strength).toLowerCase() === "н/д" ? "не указана (н/д)" : item.strength;
    lines.push(`🥃 Крепость: <b>${escapeHtml(strengthDisplay)}</b>`);
  }
  if (item.volume) lines.push(`📏 Объём: ${escapeHtml(item.volume)}`);
  if (item.price) lines.push(`💰 Цена: <b>${escapeHtml(item.price)}</b>`);

  if (item.taste) {
    lines.push("", `👅 <b>Вкус:</b> ${escapeHtml(item.taste)}`);
  }
  if (item.description) {
    lines.push("", `ℹ️ <b>Описание:</b> ${escapeHtml(item.description)}`);
  }
  if (item.ingredients) {
    lines.push("", `🧾 <b>Состав:</b> ${escapeHtml(item.ingredients)}`);
  }
  if (item.serving) {
    lines.push(`🧊 <b>Подача:</b> ${escapeHtml(item.serving)}`);
  }
  if (item.pairing) {
    lines.push(`🍽 <b>Сочетания:</b> ${escapeHtml(item.pairing)}`);
  }

  if (staff && showPreps && preps.length > 0) {
    lines.push("", "<b>🥣 Соусы и полуфабрикаты (ПФ):</b>");
    for (const prep of preps) {
      const idx = prep.indexOf(":");
      if (idx > 0) {
        const title = escapeHtml(prep.slice(0, idx).trim());
        const body = escapeHtml(prep.slice(idx + 1).trim());
        lines.push(`• <b>${title}:</b> ${body}`);
      } else {
        lines.push(`• ${escapeHtml(prep)}`);
      }
    }
  }

  if (item.allergens) {
    lines.push("", `⚠️ <b>Аллергены по составу:</b> ${escapeHtml(item.allergens)}`);
  }

  if (staff) {
    if (item.checkLabels) {
      lines.push(`🔎 <b>Проверить этикетки / ПФ:</b> ${escapeHtml(item.checkLabels)}`);
    }
    if (item.staffNotes) {
      lines.push("", `💼 <b>Особенность (для официанта):</b>\n<i>${escapeHtml(item.staffNotes)}</i>`);
    }
  }

  const kb = new InlineKeyboard();
  const segId = backTargetId || item.segmentId;

  if (staff && preps.length > 0) {
    if (showPreps) {
      kb.text("📕 Скрыть соусы и ПФ", `item:${item.id}:${segId}:${backPage}`).row();
    } else {
      kb.text(`🥣 Соусы и ПФ (${preps.length})`, `itemp:${item.id}:${segId}:${backPage}`).row();
    }
  }

  if (backKind === "taste" && backTargetId) {
    kb.text("⬅️ Назад к подборке вкуса", `taste:${backTargetId}:${backPage}`).row();
  } else if (segId) {
    const backLabel = item.sectionId === "bar" ? "⬅️ Назад к сегменту" : "⬅️ Назад к разделу";
    kb.text(backLabel, `seg:${segId}:${backPage}`).row();
  }
  kb.text("🏠 Главное меню", "home");

  return { text: lines.join("\n"), keyboard: kb, item };
}

function buildQuizMenu() {
  const kb = new InlineKeyboard();
  const activeSections = menu.getSections(false);

  for (const sec of activeSections) {
    const count = menu.getSectionItems(sec.id).length;
    if (count > 0) {
      kb.text(`🎯 ${sec.name} — тест (10 вопр.)`, `quiz:run:sec:${sec.id}:10`).row();
    }
  }

  if (menu.getSectionItems("bar").length >= 20) {
    kb.text("🏆 Аттестация по бару (20 вопросов)", "quiz:run:sec:bar:20").row();
  }
  if (menu.getSectionItems("kitchen").length >= 20) {
    kb.text("🏆 Аттестация по кухне (20 вопросов)", "quiz:run:sec:kitchen:20").row();
  }

  for (const sec of activeSections) {
    if (menu.getSegmentsBySection(sec.id).length > 0) {
      kb.text(`📚 Выбрать раздел: ${sec.name}`, `quiz:sec:${sec.id}`).row();
    }
  }

  kb.text("🏠 Главное меню", "home");

  const text = [
    "<b>🎓 Обучение и аттестация персонала</b>",
    "",
    "Вопросы формируются автоматически по базе меню «Петровский Штофъ»: сегменты, крепость, вкусы, редкие настойки, составы блюд, соусы/ПФ и аллергены.",
    "Выберите режим тестирования:",
  ].join("\n");

  return { text, keyboard: kb };
}

function buildQuizSectionSegments(sectionId) {
  const sec = menu.getSection(sectionId);
  if (!sec) return buildQuizMenu();

  const segments = menu.getSegmentsBySection(sec.id).filter(
    (seg) => menu.getSegmentItems(seg.id).length > 0
  );
  const kb = new InlineKeyboard();
  kb.text(`🎯 Общий тест: ${sec.name} (10 вопр.)`, `quiz:run:sec:${sec.id}:10`).row();

  segments.forEach((seg, idx) => {
    kb.text(seg.name, `quiz:seg:${seg.id}`);
    if (idx % 2 === 1) kb.row();
  });
  if (segments.length % 2 === 1) kb.row();

  kb.text("⬅️ К тестам", "quiz:menu").text("🏠 Главная", "home");

  return {
    text: `<b>🎓 Тесты — ${escapeHtml(sec.name)}</b>\n\nВыберите конкретный сегмент / раздел для тренировки:`,
    keyboard: kb,
  };
}

function buildQuizQuestionView(session, feedbackLine = "") {
  const q = session.questions[session.index];
  const kb = new InlineKeyboard();
  const letters = ["A", "B", "C", "D"];

  q.options.forEach((opt, idx) => {
    const label = `${letters[idx] || idx + 1}. ${opt}`;
    kb.text(label.slice(0, 62), `quiz:ans:${idx}`).row();
  });
  kb.text("❌ Завершить тест", "quiz:menu");

  const lines = [];
  if (feedbackLine) {
    lines.push(feedbackLine, "");
  }
  lines.push(
    `<b>🎓 Тест: ${escapeHtml(session.scopeName)}</b>`,
    `Вопрос <b>${session.index + 1}</b> из <b>${session.questions.length}</b> | Верно: <b>${session.correct}</b>`,
    "",
    q.prompt
  );

  return { text: lines.join("\n"), keyboard: kb };
}

function buildAdminHome() {
  const stats = tracker.getStats();
  const notifyStatus = tracker.notifyOnEntry ? "ВКЛ 🔔" : "ВЫКЛ 🔕";
  const accessMode = tracker.staffOnly ? "🔒 Только персонал" : "🌍 Персонал + гости";

  const kb = new InlineKeyboard()
    .text("📊 Статистика", "adm:stats")
    .text("👥 Пользователи", "adm:users:0")
    .row()
    .text("🕒 Последние входы", "adm:visits")
    .text("🎓 Результаты тестов", "adm:quizzes")
    .row()
    .text(`Уведомления: ${notifyStatus}`, "adm:toggle_notify")
    .text(`Доступ: ${accessMode}`, "adm:toggle_staff_only")
    .row()
    .text("🔄 Перезагрузить меню", "adm:reload")
    .text("📥 Бэкап базы", "adm:backup")
    .row()
    .text("🏠 В меню бота", "home");

  const text = [
    "<b>⚙️ Админ-панель</b>",
    "",
    `🔐 Режим доступа: <b>${accessMode}</b>`,
    `👥 Всего пользователей: <b>${stats.totalUsers}</b> (персонал: <b>${stats.staffCount}</b>, ожидают: <b>${stats.pendingCount}</b>)`,
    `📅 Активны сегодня: <b>${stats.activeToday}</b>`,
    `🚪 Всего входов: <b>${stats.totalVisits}</b>`,
    `👁 Просмотров карточек: <b>${stats.totalViews}</b>`,
    `🎓 Пройдено тестов: <b>${stats.totalQuizzes}</b>`,
    `🔔 Уведомления о входах: <b>${tracker.notifyOnEntry ? "Включены" : "Выключены"}</b>`,
  ].join("\n");

  return { text, keyboard: kb };
}

function buildAdminStats() {
  const stats = tracker.getStats();
  const lines = [
    "<b>📊 Подробная статистика</b>",
    "",
    `👥 Уникальных пользователей: <b>${stats.totalUsers}</b>`,
    `🧑‍🍳 Одобренный персонал: <b>${stats.staffCount}</b>`,
    `⏳ Ожидают одобрения: <b>${stats.pendingCount}</b>`,
    `📅 Активных сегодня: <b>${stats.activeToday}</b>`,
    `🚪 Всего входов (/start): <b>${stats.totalVisits}</b>`,
    `👁 Просмотров позиций: <b>${stats.totalViews}</b>`,
    `🎓 Пройдено тестов: <b>${stats.totalQuizzes}</b>`,
    `🍸 Бар: <b>${menu.getSectionItems("bar").length}</b> поз. | 🍽 Кухня: <b>${menu.getSectionItems("kitchen").length}</b> поз.`,
  ];

  if (stats.topTinctures.length > 0) {
    lines.push("", "<b>🏆 Топ просматриваемых позиций:</b>");
    stats.topTinctures.forEach((t, i) => {
      lines.push(`${i + 1}. ${escapeHtml(t.name)} — <b>${t.count}</b>`);
    });
  }

  const kb = new InlineKeyboard()
    .text("🔄 Обновить", "adm:stats")
    .text("⬅️ Админ-панель", "adm:home");

  return { text: lines.join("\n"), keyboard: kb };
}

function buildAdminUsers(page = 0) {
  const { items, page: safePage, totalPages, totalItems } = tracker.getUsersPage(page, 8);
  const lines = [`<b>👥 Пользователи бота (${totalItems})</b>`, ""];

  if (items.length === 0) {
    lines.push("Пока никто не заходил в бота.");
  } else {
    items.forEach((u, idx) => {
      const num = safePage * 8 + idx + 1;
      const name = escapeHtml(formatFullName(u));
      const uname = u.username ? ` (@${escapeHtml(u.username)})` : "";
      const quizInfo =
        u.quizzesTaken > 0
          ? ` | Тестов: <b>${u.quizzesTaken}</b> (лучший: <b>${u.bestQuizPercent}%</b>)`
          : "";
      lines.push(
        `${num}. <a href="tg://user?id=${u.id}">${name}</a>${uname} — ${roleLabel(getEffectiveRole(u.id))}\n` +
          `   ID: <code>${u.id}</code> | Входов: <b>${u.visits}</b> | Просмотров: <b>${u.views || 0}</b>${quizInfo}\n` +
          `   Последний вход: ${formatDateTime(u.lastSeenAt)}` +
          (u.lastTincture ? `\n   Смотрел: <i>${escapeHtml(u.lastTincture)}</i>` : "")
      );
    });
  }

  const kb = new InlineKeyboard();
  if (totalPages > 1) {
    if (safePage > 0) kb.text("⬅️", `adm:users:${safePage - 1}`);
    kb.text(`${safePage + 1} / ${totalPages}`, "noop");
    if (safePage < totalPages - 1) kb.text("➡️", `adm:users:${safePage + 1}`);
    kb.row();
  }
  kb.text("🔄 Обновить", `adm:users:${safePage}`).text("⬅️ Админ-панель", "adm:home");

  return { text: lines.join("\n"), keyboard: kb };
}

function buildAdminVisits() {
  const visits = tracker.getRecentVisits(15);
  const lines = ["<b>🕒 Последние входы в бот</b>", ""];

  if (visits.length === 0) {
    lines.push("Записей о входах пока нет.");
  } else {
    visits.forEach((v) => {
      const badge = v.isNew ? "🆕" : "👋";
      const uname = v.username ? ` (@${escapeHtml(v.username)})` : "";
      lines.push(
        `${badge} <b>${formatDateTime(v.at)}</b> — <a href="tg://user?id=${v.userId}">${escapeHtml(v.fullName)}</a>${uname} [вход #${v.visitNumber}]`
      );
    });
  }

  const kb = new InlineKeyboard()
    .text("🔄 Обновить", "adm:visits")
    .text("⬅️ Админ-панель", "adm:home");

  return { text: lines.join("\n"), keyboard: kb };
}

function buildAdminQuizzes() {
  const results = tracker.getRecentQuizResults(15);
  const lines = ["<b>🎓 Последние результаты тестов</b>", ""];

  if (results.length === 0) {
    lines.push("Тесты пока никто не проходил.");
  } else {
    results.forEach((r) => {
      const uname = r.username ? ` (@${escapeHtml(r.username)})` : "";
      lines.push(
        `• <b>${formatDateTime(r.at)}</b> — <a href="tg://user?id=${r.userId}">${escapeHtml(r.fullName)}</a>${uname}\n` +
          `  ${escapeHtml(r.scopeName)}: <b>${r.correct}/${r.total} (${r.percent}%)</b>`
      );
    });
  }

  const kb = new InlineKeyboard()
    .text("🔄 Обновить", "adm:quizzes")
    .text("⬅️ Админ-панель", "adm:home");

  return { text: lines.join("\n"), keyboard: kb };
}

async function notifyAdminsOnEntry(bot, entryResult) {
  if (!entryResult || !tracker.notifyOnEntry || ADMIN_IDS.size === 0) return;

  const { record, isNew, at } = entryResult;
  if (isAdmin(record.id)) return;

  const badge = isNew ? "🆕 Новый пользователь зашёл в бот!" : "👋 Пользователь снова зашёл в бот";
  const name = escapeHtml(formatFullName(record));
  const uname = record.username ? `@${escapeHtml(record.username)}` : "не указан";
  const effRole = getEffectiveRole(record.id);

  const message = [
    `<b>${badge}</b>`,
    "",
    `👤 Имя: <a href="tg://user?id=${record.id}">${name}</a>`,
    `🔗 Username: ${uname}`,
    `🆔 ID: <code>${record.id}</code>`,
    `🏷 Статус: ${roleLabel(effRole)}`,
    `🔢 Всего входов: <b>${record.visits}</b>`,
    `🕒 Время: ${formatDateTime(at)}`,
  ].join("\n");

  const kb = new InlineKeyboard();
  if (effRole !== "staff") {
    kb.text("✅ Одобрить (Персонал)", `adm:approve:${record.id}`)
      .text("⛔ Отклонить", `adm:block:${record.id}`)
      .row();
  }
  kb.text("⚙️ Открыть админ-панель", "adm:home");

  for (const adminId of ADMIN_IDS) {
    try {
      await bot.api.sendMessage(adminId, message, {
        parse_mode: "HTML",
        reply_markup: kb,
      });
    } catch (err) {
      console.error(`Не удалось отправить уведомление админу ${adminId}:`, err.message);
    }
  }
}

async function safeEdit(ctx, text, keyboard) {
  try {
    await ctx.editMessageText(text, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  } catch (err) {
    if (!String(err.message || "").includes("message is not modified")) {
      await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
    }
  }
}

export function createBot(token) {
  const bot = new Bot(token);

  bot.command("myid", async (ctx) => {
    const id = ctx.from?.id;
    await ctx.reply(
      `Ваш Telegram ID: <code>${id}</code>\nДобавьте его в <code>ADMIN_IDS</code> в настройках сервера (или <code>.env</code>), чтобы активировать админ-панель и уведомления.`,
      { parse_mode: "HTML" }
    );
  });

  bot.command(["start", "menu"], async (ctx) => {
    const payload = ctx.match ? String(ctx.match).trim() : "";
    const defaultRole = isAdmin(ctx.from?.id)
      ? "admin"
      : APPROVED_STAFF_IDS.has(String(ctx.from?.id)) ||
          (STAFF_ACCESS_CODE && payload === STAFF_ACCESS_CODE)
        ? "staff"
        : tracker.staffOnly
          ? "pending"
          : "guest";

    const entry = tracker.recordEntry(ctx.from, { defaultRole });
    if (STAFF_ACCESS_CODE && payload === STAFF_ACCESS_CODE && !isAdmin(ctx.from?.id)) {
      tracker.setRole(ctx.from.id, "staff");
      if (entry) entry.record.role = "staff";
    }

    if (ctx.message?.text?.startsWith("/start")) {
      await notifyAdminsOnEntry(bot, entry);
    }

    if (!canUseBot(ctx.from?.id)) {
      await ctx.reply(buildAccessDeniedMessage(), { parse_mode: "HTML" });
      return;
    }

    const { text, keyboard } = buildMainMenu(ctx.from?.id);
    await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
  });

  bot.command("quiz", async (ctx) => {
    if (!isStaffOrAdmin(ctx.from?.id)) {
      await ctx.reply("🔒 Тестирование доступно только для персонала ресторана.");
      return;
    }
    const { text, keyboard } = buildQuizMenu();
    await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
  });

  bot.command("admin", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply("⛔ У вас нет доступа к админ-панели.");
      return;
    }
    const { text, keyboard } = buildAdminHome();
    await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
  });

  bot.use(async (ctx, next) => {
    if (ctx.from && !tracker.hasUser(ctx.from.id)) {
      const entry = tracker.recordEntry(ctx.from, {
        defaultRole: isAdmin(ctx.from.id)
          ? "admin"
          : APPROVED_STAFF_IDS.has(String(ctx.from.id))
            ? "staff"
            : tracker.staffOnly
              ? "pending"
              : "guest",
      });
      await notifyAdminsOnEntry(bot, entry);
    }
    await next();
  });

  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;

    if (data.startsWith("adm:")) {
      if (!isAdmin(ctx.from?.id)) {
        await ctx.answerCallbackQuery({ text: "⛔ Нет доступа", show_alert: true });
        return;
      }

      if (data === "adm:home") {
        const { text, keyboard } = buildAdminHome();
        await safeEdit(ctx, text, keyboard);
        await ctx.answerCallbackQuery();
        return;
      }

      if (data === "adm:stats") {
        const { text, keyboard } = buildAdminStats();
        await safeEdit(ctx, text, keyboard);
        await ctx.answerCallbackQuery();
        return;
      }

      if (data.startsWith("adm:users:")) {
        const page = Number(data.split(":")[2]) || 0;
        const { text, keyboard } = buildAdminUsers(page);
        await safeEdit(ctx, text, keyboard);
        await ctx.answerCallbackQuery();
        return;
      }

      if (data === "adm:visits") {
        const { text, keyboard } = buildAdminVisits();
        await safeEdit(ctx, text, keyboard);
        await ctx.answerCallbackQuery();
        return;
      }

      if (data === "adm:quizzes") {
        const { text, keyboard } = buildAdminQuizzes();
        await safeEdit(ctx, text, keyboard);
        await ctx.answerCallbackQuery();
        return;
      }

      if (data === "adm:toggle_notify") {
        const enabled = tracker.toggleNotifications();
        const { text, keyboard } = buildAdminHome();
        await safeEdit(ctx, text, keyboard);
        await ctx.answerCallbackQuery({
          text: enabled ? "🔔 Уведомления включены" : "🔕 Уведомления выключены",
        });
        return;
      }

      if (data === "adm:toggle_staff_only") {
        const staffOnly = tracker.toggleStaffOnly();
        const { text, keyboard } = buildAdminHome();
        await safeEdit(ctx, text, keyboard);
        await ctx.answerCallbackQuery({
          text: staffOnly ? "🔒 Режим: только персонал" : "🌍 Режим: открыто и для гостей",
        });
        return;
      }

      if (data === "adm:reload") {
        const res = menu.reload();
        const { text, keyboard } = buildAdminHome();
        await safeEdit(ctx, text, keyboard);
        await ctx.answerCallbackQuery({
          text: `✅ Меню обновлено: ${res.segmentsCount} разд., ${res.itemsCount} поз.`,
          show_alert: true,
        });
        return;
      }

      if (data === "adm:backup") {
        tracker.save();
        await ctx.answerCallbackQuery({ text: "📤 Отправляю бэкап базы..." });
        await ctx.replyWithDocument(new InputFile(tracker.filePath, "users-backup.json"), {
          caption: "📥 Резервная копия базы пользователей, входов и результатов тестов.",
        });
        return;
      }

      if (data.startsWith("adm:approve:")) {
        const targetId = data.slice("adm:approve:".length);
        const updated = tracker.setRole(targetId, "staff");
        if (updated) {
          await ctx.answerCallbackQuery({ text: "✅ Доступ для сотрудника выдан!", show_alert: true });
          const { text, keyboard } = buildMainMenu(targetId);
          try {
            await bot.api.sendMessage(
              targetId,
              "✅ <b>Администратор открыл вам доступ к гиду для персонала!</b>",
              { parse_mode: "HTML" }
            );
            await bot.api.sendMessage(targetId, text, {
              parse_mode: "HTML",
              reply_markup: keyboard,
            });
          } catch {
            // пользователь мог заблокировать бота
          }
        } else {
          await ctx.answerCallbackQuery({ text: "Пользователь не найден", show_alert: true });
        }
        return;
      }

      if (data.startsWith("adm:block:")) {
        const targetId = data.slice("adm:block:".length);
        tracker.setRole(targetId, "blocked");
        await ctx.answerCallbackQuery({ text: "⛔ Доступ отклонён", show_alert: true });
        return;
      }
    }

    if (!canUseBot(ctx.from?.id)) {
      await ctx.answerCallbackQuery({ text: "🔒 Доступ только для персонала", show_alert: true });
      return;
    }

    if (data === "noop") {
      await ctx.answerCallbackQuery();
      return;
    }

    if (data === "home") {
      activeQuizzes.delete(ctx.from?.id);
      const { text, keyboard } = buildMainMenu(ctx.from?.id);
      await safeEdit(ctx, text, keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data === "search:prompt") {
      const kb = new InlineKeyboard().text("🏠 Главное меню", "home");
      await safeEdit(
        ctx,
        "🔍 <b>Поиск по меню</b>\n\nНапишите в чат название настойки или блюда, вкус, ингредиент или аллерген (например: <i>макадамия</i>, <i>хвойная</i>, <i>анчоус</i>, <i>ракообразные</i>).",
        kb
      );
      await ctx.answerCallbackQuery();
      return;
    }

    if (data === "taste:menu") {
      const { text, keyboard } = buildTasteMenu();
      await safeEdit(ctx, text, keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data.startsWith("taste:")) {
      const [, filterId, pageStr] = data.split(":");
      const page = Number(pageStr) || 0;
      const view = buildTasteResults(filterId, page);
      if (!view) {
        await ctx.answerCallbackQuery({ text: "Фильтр не найден", show_alert: true });
        return;
      }
      await safeEdit(ctx, view.text, view.keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data.startsWith("sec:")) {
      const sectionId = data.slice(4);
      const { text, keyboard } = buildSectionMenu(sectionId, ctx.from?.id);
      await safeEdit(ctx, text, keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data.startsWith("seg:")) {
      const [, segmentId, pageStr] = data.split(":");
      const page = Number(pageStr) || 0;
      const view = buildSegmentMenu(segmentId, page, ctx.from?.id);
      if (!view) {
        await ctx.answerCallbackQuery({ text: "Раздел не найден", show_alert: true });
        return;
      }
      await safeEdit(ctx, view.text, view.keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data.startsWith("item:") || data.startsWith("itemp:") || data.startsWith("itemt:")) {
      const showPreps = data.startsWith("itemp:");
      const backKind = data.startsWith("itemt:") ? "taste" : "seg";
      const [, itemId, backTargetId, backPageStr] = data.split(":");
      const backPage = Number(backPageStr) || 0;
      const card = buildItemCard(itemId, backTargetId, backPage, ctx.from?.id, {
        showPreps,
        backKind,
      });
      if (!card) {
        await ctx.answerCallbackQuery({ text: "Позиция не найдена", show_alert: true });
        return;
      }
      if (!showPreps) {
        tracker.recordView(ctx.from, card.item);
      }
      await safeEdit(ctx, card.text, card.keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data === "quiz:menu") {
      if (!isStaffOrAdmin(ctx.from?.id)) {
        await ctx.answerCallbackQuery({ text: "🔒 Тесты только для персонала", show_alert: true });
        return;
      }
      activeQuizzes.delete(ctx.from?.id);
      const { text, keyboard } = buildQuizMenu();
      await safeEdit(ctx, text, keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data.startsWith("quiz:sec:")) {
      if (!isStaffOrAdmin(ctx.from?.id)) {
        await ctx.answerCallbackQuery({ text: "🔒 Тесты только для персонала", show_alert: true });
        return;
      }
      const sectionId = data.slice("quiz:sec:".length);
      const { text, keyboard } = buildQuizSectionSegments(sectionId);
      await safeEdit(ctx, text, keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data.startsWith("quiz:run:sec:")) {
      if (!isStaffOrAdmin(ctx.from?.id)) {
        await ctx.answerCallbackQuery({ text: "🔒 Тесты только для персонала", show_alert: true });
        return;
      }
      const [, , , sectionId, countStr] = data.split(":");
      const count = Number(countStr) || 10;
      const sec = menu.getSection(sectionId);
      const questions = generateQuiz(menu, { sectionId, count });

      if (questions.length === 0) {
        await ctx.answerCallbackQuery({
          text: "Недостаточно данных для генерации теста",
          show_alert: true,
        });
        return;
      }

      const session = {
        scopeName: `${sec?.name || sectionId}${count >= 20 ? " (Аттестация)" : ""}`,
        questions,
        index: 0,
        correct: 0,
      };
      activeQuizzes.set(ctx.from.id, session);
      const view = buildQuizQuestionView(session);
      await safeEdit(ctx, view.text, view.keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data.startsWith("quiz:seg:")) {
      if (!isStaffOrAdmin(ctx.from?.id)) {
        await ctx.answerCallbackQuery({ text: "🔒 Тесты только для персонала", show_alert: true });
        return;
      }
      const segmentId = data.slice("quiz:seg:".length);
      const seg = menu.getSegment(segmentId);
      const questions = generateQuiz(menu, { segmentId, count: 10 });

      if (questions.length === 0) {
        await ctx.answerCallbackQuery({
          text: "Недостаточно данных для генерации теста",
          show_alert: true,
        });
        return;
      }

      const session = {
        scopeName: seg?.name || segmentId,
        questions,
        index: 0,
        correct: 0,
      };
      activeQuizzes.set(ctx.from.id, session);
      const view = buildQuizQuestionView(session);
      await safeEdit(ctx, view.text, view.keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    if (data.startsWith("quiz:ans:")) {
      const session = activeQuizzes.get(ctx.from?.id);
      if (!session) {
        await ctx.answerCallbackQuery({ text: "Тест не активен — начните заново", show_alert: true });
        return;
      }

      const chosen = Number(data.slice("quiz:ans:".length));
      const q = session.questions[session.index];
      const isCorrect = chosen === q.correctIndex;
      if (isCorrect) session.correct += 1;

      const feedback = isCorrect
        ? `✅ <b>Верно!</b> ${escapeHtml(q.explanation)}`
        : `❌ <b>Неверно.</b> ${escapeHtml(q.explanation)}`;

      session.index += 1;

      if (session.index >= session.questions.length) {
        activeQuizzes.delete(ctx.from.id);
        const total = session.questions.length;
        const percent = Math.round((session.correct / total) * 100);
        tracker.recordQuizResult(ctx.from, {
          scopeName: session.scopeName,
          correct: session.correct,
          total,
        });

        const grade =
          percent >= 85
            ? "🏆 Отлично! Аттестация пройдена."
            : percent >= 70
              ? "👍 Хороший результат, но стоит повторить ошибки."
              : "📖 Рекомендуем ещё раз изучить карточки.";

        const kb = new InlineKeyboard()
          .text("🔁 Пройти другой тест", "quiz:menu")
          .row()
          .text("🏠 Главное меню", "home");

        const summary = [
          feedback,
          "",
          `<b>🎓 Тест завершён: ${escapeHtml(session.scopeName)}</b>`,
          `Результат: <b>${session.correct} из ${total} (${percent}%)</b>`,
          grade,
        ].join("\n");

        await safeEdit(ctx, summary, kb);
        await ctx.answerCallbackQuery();
        return;
      }

      const view = buildQuizQuestionView(session, feedback);
      await safeEdit(ctx, view.text, view.keyboard);
      await ctx.answerCallbackQuery();
      return;
    }

    await ctx.answerCallbackQuery();
  });

  bot.on("message:text", async (ctx) => {
    const query = ctx.message.text.trim();
    if (query.startsWith("/")) return;

    if (!canUseBot(ctx.from?.id)) {
      if (STAFF_ACCESS_CODE && query.toLowerCase() === STAFF_ACCESS_CODE.toLowerCase()) {
        tracker.setRole(ctx.from.id, "staff");
        const { text, keyboard } = buildMainMenu(ctx.from.id);
        await ctx.reply("✅ <b>Код принят! Добро пожаловать в гид для персонала.</b>", {
          parse_mode: "HTML",
        });
        await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
        return;
      }
      await ctx.reply(buildAccessDeniedMessage(), { parse_mode: "HTML" });
      return;
    }

    const results = menu.search(query, 16);
    const kb = new InlineKeyboard();

    if (results.length === 0) {
      kb.text("🏠 Главное меню", "home");
      await ctx.reply(
        `По запросу «<b>${escapeHtml(query)}</b>» ничего не найдено. Попробуйте другое слово или выберите раздел в меню.`,
        { parse_mode: "HTML", reply_markup: kb }
      );
      return;
    }

    for (const item of results) {
      kb.text(item.name, `item:${item.id}:${item.segmentId}:0`).row();
    }
    kb.text("🏠 Главное меню", "home");

    await ctx.reply(
      `🔍 Найдено по запросу «<b>${escapeHtml(query)}</b>»: <b>${results.length}</b>`,
      { parse_mode: "HTML", reply_markup: kb }
    );
  });

  bot.catch((err) => {
    console.error("Ошибка в боте:", err.error || err);
  });

  return bot;
}

export function buildWebhookPath(token) {
  const hash = crypto.createHash("sha256").update(`shtof:${token}`).digest("hex").slice(0, 24);
  return `/webhook/${hash}`;
}

export function createHealthAndWebhookServer(bot, { webhookPath = null } = {}) {
  const handleWebhook = webhookPath ? webhookCallback(bot, "http") : null;

  return http.createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];

    if (handleWebhook && req.method === "POST" && urlPath === webhookPath) {
      try {
        await handleWebhook(req, res);
      } catch (err) {
        console.error("Ошибка обработки webhook:", err);
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end("Webhook error");
        }
      }
      return;
    }

    if (req.method === "GET" && (urlPath === "/" || urlPath === "/health")) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          status: "ok",
          service: "petrovsky-shtof-bot",
          mode: webhookPath ? "webhook" : "polling",
          barItems: menu.getSectionItems("bar").length,
          kitchenItems: menu.getSectionItems("kitchen").length,
        })
      );
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop());

if (isDirectRun) {
  if (!BOT_TOKEN || BOT_TOKEN === "paste_your_bot_token_here") {
    console.error("❌ Не задан BOT_TOKEN. Укажите токен от @BotFather в .env или в Environment Variables на сервере.");
    process.exit(1);
  }

  const bot = createBot(BOT_TOKEN);
  await bot.api.setMyCommands([
    { command: "start", description: "Открыть гид по меню" },
    { command: "menu", description: "Главное меню" },
    { command: "quiz", description: "Пройти тест / аттестацию" },
    { command: "admin", description: "Админ-панель (для администраторов)" },
    { command: "myid", description: "Узнать свой Telegram ID" },
  ]);

  const rawWebhookBase = (process.env.WEBHOOK_URL || process.env.RENDER_EXTERNAL_URL || "")
    .trim()
    .replace(/\/+$/, "");

  if (rawWebhookBase) {
    const port = Number(process.env.PORT) || 3000;
    const webhookPath = buildWebhookPath(BOT_TOKEN);
    const fullWebhookUrl = `${rawWebhookBase}${webhookPath}`;
    const server = createHealthAndWebhookServer(bot, { webhookPath });

    server.listen(port, async () => {
      try {
        await bot.api.setWebhook(fullWebhookUrl);
        console.log(
          `✅ Бот запущен в режиме WEBHOOK на порту ${port}! Бар: ${menu.getSectionItems("bar").length}, Кухня: ${menu.getSectionItems("kitchen").length}`
        );
      } catch (err) {
        console.error("❌ Не удалось зарегистрировать webhook:", err);
      }
    });
  } else {
    if (process.env.PORT) {
      const port = Number(process.env.PORT);
      createHealthAndWebhookServer(bot).listen(port, () => {
        console.log(`🌐 Health-check сервер запущен на порту ${port}`);
      });
    }
    await bot.api.deleteWebhook({ drop_pending_updates: false });
    console.log(
      `✅ Бот запущен в режиме POLLING! Бар: ${menu.getSectionItems("bar").length}, Кухня: ${menu.getSectionItems("kitchen").length}, режим: ${
        tracker.staffOnly ? "только персонал" : "персонал + гости"
      }`
    );
    bot.start();
  }
}
