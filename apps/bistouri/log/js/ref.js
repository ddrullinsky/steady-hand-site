// The active program's lists and the counting rules built on them. Ports of
// ReferenceData (ios/Bistouri/Models.swift) and CaseStats (Stats.swift).
import { residentAchievements } from '../shared/achievementEngine.js';
import { today, addDays } from '../shared/util.js';

export function emptyRef(programId = null) {
  return {
    programId, sites: [], categories: [], procedures: [], tasks: [], taskSections: [], approaches: [],
    roles: [], attendings: [], fields: [], targets: [], epas: [], epaUrl: null, pgyStages: null,
    offServices: [], serviceName: null, fetchedAt: null,
  };
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

const find = (list, id) => (id ? list.find((x) => x.id === id) : null);
/** Looks in the program's own list first, then in the other services' lists. */
export const procedure = (ref, id) => find(ref.procedures, id)
  ?? (ref.offServices || []).reduce((hit, s) => hit ?? find(s.procedures, id), null);
export const procedureName = (ref, id) => procedure(ref, id)?.name ?? null;
/** "Other congenital procedure (Damus-Kaye-Stansel)" when the resident described it. */
export function procedureLabel(ref, id, detail) {
  const name = procedureName(ref, id);
  const d = (detail || '').trim();
  return name && d ? `${name} (${d})` : name;
}
/** A case's procedure names for display, with descriptions. */
export const procedureLabels = (ref, c) =>
  c.procedure_ids.map((p) => procedureLabel(ref, p, c.procedure_details?.[p])).filter(Boolean);
/** undefined if the procedure doesn't match `q` (lower case); otherwise the search term
 *  that found it, or null when the name or category matched. */
export function procedureSearchMatch(ref, p, q) {
  if (p.name.toLowerCase().includes(q) || (nameIn(ref.categories, p.category_id) || '').toLowerCase().includes(q)) return null;
  return (p.aliases || []).find((a) => a.toLowerCase().includes(q));
}
/** Matches case_procedures.detail on the server. */
export const DETAIL_LIMIT = 100;
export const nameIn = (list, id) => find(list, id)?.name ?? null;
export const categoryOf = (ref, procId) => procedure(ref, procId)?.category_id ?? null;
export const siteShort = (site) => (site ? (site.short_name?.trim() ? site.short_name : site.name) : '');

// ---------------------------------------------------------------------------
// Off service: cases done on another service (vascular, general…). A program with
// no services listed doesn't use this. As ReferenceData in the iPhone app.
// ---------------------------------------------------------------------------

export const activeOffServices = (ref) => (ref.offServices || []).filter((s) => s.active);
export const offService = (ref, id) => find(ref.offServices || [], id) ?? null;
/** "Vascular" for an off-service case, null for one of the program's own. */
export const offServiceName = (ref, id) => (id ? offService(ref, id)?.name ?? 'Off service' : null);
/** The program's own service, for labels next to "Off service": "Cardiac". */
export const homeServiceName = (ref, programName) =>
  ref.serviceName || (programName || '').replace(/ surgery/i, '') || 'My program';
/** These lists with one service's procedures only, for picking procedures. */
export function listsForService(ref, id) {
  const s = id ? offService(ref, id) : null;
  return { ...ref, offServices: [], ...(id ? { categories: s?.categories || [], procedures: s?.procedures || [] } : {}) };
}
/** "Other": one procedure that asks for text, so the resident types instead of picking. */
export function typedProcedure(ref, id) {
  const list = offService(ref, id)?.procedures || [];
  return list.length === 1 && list[0].asks_detail ? list[0] : null;
}
export const categoryName = (ref, id) => nameIn(ref.categories, id)
  ?? (ref.offServices || []).reduce((hit, s) => hit ?? nameIn(s.categories, id), null);

export function procedureIdsInCategory(ref, catId) {
  return new Set(ref.procedures.filter((p) => p.category_id === catId).map((p) => p.id));
}

/** Categories with their procedures, in program order (empty categories left out). */
export function proceduresByCategory(ref) {
  return ref.categories
    .map((category) => ({ category, procedures: ref.procedures.filter((p) => p.category_id === category.id) }))
    .filter((g) => g.procedures.length);
}

/** Category name for a filter chip: "Valve procedures" -> "Valve". */
export const categoryChipName = (name) => (/. procedures$/i.test(name) ? name.slice(0, -' procedures'.length) : name);

/** A role whose name says primary, otherwise the program's first role. */
export function primaryRoleId(ref) {
  return (ref.roles.find((r) => /primary/i.test(r.name)) || ref.roles[0])?.id ?? null;
}

export function attendingName(ref, c) {
  return nameIn(ref.attendings, c.attending_id) ?? c.attending_name ?? '';
}

export const URGENCIES = [
  { id: 'elective', label: 'Elective' },
  { id: 'urgent', label: 'Urgent' },
  { id: 'emergent', label: 'Emergent' },
];
export const urgencyLabel = (u) => URGENCIES.find((x) => x.id === u)?.label ?? '';

// ---------------------------------------------------------------------------
// EPAs
// ---------------------------------------------------------------------------

export const STAGE_NAMES = { 1: 'Transition to Discipline', 2: 'Foundations', 3: 'Core', 4: 'Transition to Practice' };

/**
 * EPAs worth requesting for a case: a ticked task links it (any role), or one of its
 * procedures or approaches in one of its roles (any role when it lists none), or, for
 * an EPA with roles but no procedures or approaches, the role alone.
 */
export function suggestedEPAs(ref, { roleId, procedureIds, approachId, taskIds }) {
  const procs = new Set(procedureIds);
  const tasks = new Set(taskIds);
  return (ref.epas || []).filter((epa) => {
    if ((epa.task_ids || []).some((t) => tasks.has(t))) return true;
    const roles = epa.role_ids || [];
    const roleOK = roles.length === 0 || (roleId && roles.includes(roleId));
    const epaProcs = epa.procedure_ids || [];
    const epaApproaches = epa.approach_ids || [];
    if (!epaProcs.length && !epaApproaches.length) return roles.length > 0 && roleOK;
    const caseOK = epaProcs.some((p) => procs.has(p)) || (approachId && epaApproaches.includes(approachId));
    return roleOK && caseOK;
  }).sort((a, b) => a.sort_order - b.sort_order);
}

/**
 * CBD stages a resident is likely working on in a PGY year (null: unknown, show all).
 * The program's own map (`programs.pgy_stages`) wins; without one, the default fits
 * cardiac surgery's 6 years.
 */
export function stagesFor(pgy, programMap) {
  if (programMap) {
    const stages = pgy ? programMap[String(pgy)] : null;
    return stages ? new Set(stages) : null;
  }
  if (pgy === 1) return new Set([1, 2]);
  if (pgy === 2) return new Set([2, 3]);
  if (pgy >= 3 && pgy <= 5) return new Set([3]);
  if (pgy >= 6) return new Set([3, 4]);
  return null;
}

/** The case's EPAs split into the resident's likely stages and the rest. */
export function epasForCase(ref, pgy, caseLike) {
  const all = suggestedEPAs(ref, caseLike);
  const stages = stagesFor(pgy, ref.pgyStages);
  const mine = stages ? all.filter((e) => stages.has(e.stage)) : all;
  return { mine, others: all.filter((e) => !mine.includes(e)) };
}

// ---------------------------------------------------------------------------
// Progress (CaseStats)
// ---------------------------------------------------------------------------

export function targetTitle(ref, t) {
  if (t.label?.trim()) return t.label;
  let base = 'Target';
  if (t.category_id) base = nameIn(ref.categories, t.category_id) ?? base;
  if (t.procedure_id) base = procedureName(ref, t.procedure_id) ?? base;
  if (t.task_id) base = nameIn(ref.tasks, t.task_id) ?? base;
  const role = nameIn(ref.roles, t.role_id);
  return role ? `${base} · ${role}` : base;
}

export function targetCount(ref, t, cases) {
  const matching = cases.filter((c) => !t.role_id || c.role_id === t.role_id);
  if (t.category_id) {
    const procs = procedureIdsInCategory(ref, t.category_id);
    return matching.filter((c) => c.procedure_ids.some((p) => procs.has(p))).length;
  }
  if (t.procedure_id) return matching.filter((c) => c.procedure_ids.includes(t.procedure_id)).length;
  if (t.task_id) {
    const ids = new Set([t.task_id, ...(t.task_ids || [])]); // other tasks that also count
    return matching.reduce((s, c) => s + c.tasks.filter((k) => ids.has(k.task_id)).reduce((a, k) => a + k.count, 0), 0);
  }
  return 0;
}

/** Monday of the ISO week containing a 'YYYY-MM-DD' date. */
function weekStart(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const weekday = new Date(y, m - 1, d).getDay(); // 0 Sunday
  return addDays(iso, -((weekday + 6) % 7));
}

const roleCounts = (ref, cases) => {
  const out = ref.roles.map((r) => ({ name: r.name, count: cases.filter((c) => c.role_id === r.id).length })).filter((r) => r.count > 0);
  const noRole = cases.filter((c) => !c.role_id).length;
  if (noRole) out.push({ name: 'No role', count: noRole });
  return out;
};

/** Everything counts the program's own cases, except `offService` and the week streak. */
export function caseStats(ref, all) {
  const t = today();
  const cases = all.filter((c) => !c.off_service_id);
  const away = all.filter((c) => c.off_service_id);
  const byService = new Map((ref.offServices || []).map((s) => [s.name, 0]));
  for (const c of away) { const n = offServiceName(ref, c.off_service_id); byService.set(n, (byService.get(n) || 0) + 1); }
  const primary = primaryRoleId(ref);
  const targets = ref.targets.map((tg) => {
    const count = targetCount(ref, tg, cases);
    const goal = tg.target_count;
    return { id: tg.id, title: targetTitle(ref, tg), count, goal, fraction: goal > 0 ? count / goal : 0, done: count >= goal };
  });
  const byCategory = ref.categories.map((cat) => {
    const procs = procedureIdsInCategory(ref, cat.id);
    return { name: cat.name, count: cases.filter((c) => c.procedure_ids.some((p) => procs.has(p))).length };
  }).filter((r) => r.count > 0);
  const byRole = roleCounts(ref, cases);
  const taskTotals = new Map();
  for (const c of cases) for (const k of c.tasks) taskTotals.set(k.task_id, (taskTotals.get(k.task_id) || 0) + k.count);
  const topTasks = [...taskTotals].map(([id, count]) => ({ name: nameIn(ref.tasks, id), count }))
    .filter((r) => r.name).sort((a, b) => b.count - a.count).slice(0, 8);

  // Consecutive weeks (ending this week or last week) with at least one case, on any service.
  const weeks = new Set(all.map((c) => weekStart(c.case_date)));
  const thisWeek = weekStart(t);
  let cursor = weeks.has(thisWeek) ? thisWeek : addDays(thisWeek, -7);
  let streak = 0;
  while (weeks.has(cursor)) { streak++; cursor = addDays(cursor, -7); }

  return {
    total: cases.length,
    thisMonth: cases.filter((c) => c.case_date.slice(0, 7) === t.slice(0, 7)).length,
    asPrimary: primary ? cases.filter((c) => c.role_id === primary).length : 0,
    weekStreak: streak,
    targets, byCategory, byRole, topTasks,
    offService: {
      total: away.length, byRole: roleCounts(ref, away),
      byService: [...byService].map(([name, count]) => ({ name, count })).filter((r) => r.count > 0),
    },
  };
}

// ---------------------------------------------------------------------------
// Achievements (the dashboard's engine, fed the app's view of the program)
// ---------------------------------------------------------------------------

/** A local case in the shape the shared engine reads. */
function engineCase(c) {
  return {
    case_date: c.case_date, created_at: c.created_at, role_id: c.role_id, site_id: c.site_id,
    attending_id: c.attending_id, attending_name: c.attending_name ? c.attending_name.trim().toLowerCase() : null,
    approach_id: c.approach_id, urgency: c.urgency, procedureIds: c.procedure_ids, tasks: c.tasks,
    field_values: c.field_values || {}, off_service_id: c.off_service_id || null,
  };
}

export function achievements(ref, cases) {
  const config = {
    categories: ref.categories, procedures: ref.procedures, tasks: ref.tasks, roles: ref.roles,
    approaches: ref.approaches, fields: ref.fields, targets: ref.targets,
  };
  return residentAchievements(cases.map(engineCase), config).map((a) => ({
    ...a,
    isMajor: a.tier === 'major',
    isSecret: !!a.hidden && !a.earned,
    displayTitle: a.hidden && !a.earned ? '???' : a.title,
    progress: a.need !== undefined && !a.earned ? `${a.have} / ${a.need}` : null,
  }));
}

/** Achievements earned by `after` that `before` had not, majors first (AchievementEngine.newlyEarned). */
export function newlyEarned(ref, before, after) {
  const had = new Set(achievements(ref, before).filter((a) => a.earned).map((a) => a.id));
  return achievements(ref, after).filter((a) => a.earned && !had.has(a.id))
    .sort((a, b) => (b.isMajor ? 1 : 0) - (a.isMajor ? 1 : 0));
}

