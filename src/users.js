import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const USERS_PATH = path.resolve(__dirname, "../data/users.json");

const MAX_VISIT_LOG = 500;
const MAX_QUIZ_LOG = 300;

export class UserTracker {
  constructor(filePath = USERS_PATH, { defaultStaffOnly = true } = {}) {
    this.filePath = filePath;
    this.data = {
      notifyOnEntry: true,
      staffOnly: defaultStaffOnly,
      users: {},
      visitsLog: [],
      tinctureViews: {},
      quizResults: [],
    };
    this.load(defaultStaffOnly);
  }

  load(defaultStaffOnly = true) {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        this.data = {
          notifyOnEntry: parsed.notifyOnEntry ?? true,
          staffOnly: parsed.staffOnly ?? defaultStaffOnly,
          users: parsed.users || {},
          visitsLog: Array.isArray(parsed.visitsLog) ? parsed.visitsLog : [],
          tinctureViews: parsed.tinctureViews || {},
          quizResults: Array.isArray(parsed.quizResults) ? parsed.quizResults : [],
        };
      } else {
        this.save();
      }
    } catch {
      this.save();
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), "utf8");
  }

  recordEntry(fromUser, { defaultRole = "pending" } = {}) {
    if (!fromUser || !fromUser.id) return null;
    const key = String(fromUser.id);
    const now = new Date().toISOString();
    const existing = this.data.users[key];
    const isNew = !existing;

    const record = {
      id: fromUser.id,
      username: fromUser.username || "",
      firstName: fromUser.first_name || "",
      lastName: fromUser.last_name || "",
      role: existing?.role || defaultRole, // "admin" | "staff" | "guest" | "pending" | "blocked"
      firstSeenAt: existing?.firstSeenAt || now,
      lastSeenAt: now,
      visits: (existing?.visits || 0) + 1,
      views: existing?.views || 0,
      lastTincture: existing?.lastTincture || "",
      quizzesTaken: existing?.quizzesTaken || 0,
      bestQuizPercent: existing?.bestQuizPercent ?? null,
    };

    this.data.users[key] = record;
    this.data.visitsLog.unshift({
      at: now,
      userId: record.id,
      username: record.username,
      fullName: formatFullName(record),
      role: record.role,
      isNew,
      visitNumber: record.visits,
    });

    if (this.data.visitsLog.length > MAX_VISIT_LOG) {
      this.data.visitsLog.length = MAX_VISIT_LOG;
    }

    this.save();
    return { record, isNew, at: now };
  }

  getUser(userId) {
    return this.data.users[String(userId)] || null;
  }

  getRole(userId) {
    return this.data.users[String(userId)]?.role || "pending";
  }

  setRole(userId, role) {
    const key = String(userId);
    if (!this.data.users[key]) return null;
    this.data.users[key].role = role;
    this.save();
    return this.data.users[key];
  }

  recordView(fromUser, item) {
    if (!fromUser || !fromUser.id || !item) return;
    const key = String(fromUser.id);
    const now = new Date().toISOString();

    if (!this.data.users[key]) {
      this.recordEntry(fromUser);
    }

    const user = this.data.users[key];
    user.lastSeenAt = now;
    user.views = (user.views || 0) + 1;
    user.lastTincture = item.name || "";

    const tKey = String(item.id);
    this.data.tinctureViews[tKey] = {
      name: item.name || tKey,
      count: (this.data.tinctureViews[tKey]?.count || 0) + 1,
    };

    this.save();
  }

  recordQuizResult(fromUser, { scopeName, correct, total }) {
    if (!fromUser || !fromUser.id || total <= 0) return null;
    const key = String(fromUser.id);
    const now = new Date().toISOString();

    if (!this.data.users[key]) {
      this.recordEntry(fromUser);
    }

    const percent = Math.round((correct / total) * 100);
    const user = this.data.users[key];
    user.lastSeenAt = now;
    user.quizzesTaken = (user.quizzesTaken || 0) + 1;
    if (user.bestQuizPercent === null || percent > user.bestQuizPercent) {
      user.bestQuizPercent = percent;
    }

    const entry = {
      at: now,
      userId: user.id,
      username: user.username,
      fullName: formatFullName(user),
      scopeName,
      correct,
      total,
      percent,
    };

    this.data.quizResults.unshift(entry);
    if (this.data.quizResults.length > MAX_QUIZ_LOG) {
      this.data.quizResults.length = MAX_QUIZ_LOG;
    }

    this.save();
    return entry;
  }

  hasUser(userId) {
    return Boolean(this.data.users[String(userId)]);
  }

  toggleNotifications() {
    this.data.notifyOnEntry = !this.data.notifyOnEntry;
    this.save();
    return this.data.notifyOnEntry;
  }

  toggleStaffOnly() {
    this.data.staffOnly = !this.data.staffOnly;
    this.save();
    return this.data.staffOnly;
  }

  get notifyOnEntry() {
    return this.data.notifyOnEntry;
  }

  get staffOnly() {
    return this.data.staffOnly;
  }

  getStats() {
    const users = Object.values(this.data.users);
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const activeToday = users.filter((u) => (u.lastSeenAt || "").startsWith(todayPrefix)).length;
    const staffCount = users.filter((u) => u.role === "staff" || u.role === "admin").length;
    const pendingCount = users.filter((u) => u.role === "pending").length;
    const totalVisits = users.reduce((sum, u) => sum + (u.visits || 0), 0);
    const totalViews = users.reduce((sum, u) => sum + (u.views || 0), 0);
    const totalQuizzes = this.data.quizResults.length;
    const topTinctures = Object.values(this.data.tinctureViews)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return {
      totalUsers: users.length,
      staffCount,
      pendingCount,
      activeToday,
      totalVisits,
      totalViews,
      totalQuizzes,
      topTinctures,
    };
  }

  getUsersPage(page = 0, pageSize = 8) {
    const sorted = Object.values(this.data.users).sort((a, b) =>
      String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || ""))
    );
    const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const start = safePage * pageSize;
    return {
      items: sorted.slice(start, start + pageSize),
      page: safePage,
      totalPages,
      totalItems: sorted.length,
    };
  }

  getRecentVisits(limit = 15) {
    return this.data.visitsLog.slice(0, limit);
  }

  getRecentQuizResults(limit = 15) {
    return this.data.quizResults.slice(0, limit);
  }
}

export function formatFullName(user) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return name || (user.username ? `@${user.username}` : `ID ${user.id}`);
}
