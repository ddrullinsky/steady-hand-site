// "Export cases to Excel": the resident's own cases as a CSV with a UTF-8 BOM.
// Same columns and cell rules as the iPhone app (ios/Bistouri/CaseExport.swift),
// which match the dashboard's export, so a resident's file and their program
// director's file line up. Built from the cases on this device, so it works offline.
import { toCSV, downloadText, today, pgyLabel, FELLOW } from '../shared/util.js';
import { state, referenceFor } from './data.js';
import { nameIn, procedureLabel, categoryOf, categoryName, siteShort, offServiceName, homeServiceName } from './ref.js';

/** Numbers stay bare so spreadsheets can sum them; yes/no and lists read as words. */
function cell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(cell).join(', ');
  return '';
}

/** Lowercase, accents dropped, runs of other characters become "-". */
function slug(s) {
  const out = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return out || 'bistouri-cases';
}

export function caseCSV(programId = state.activeProgramId, ref = state.ref) {
  const program = state.programs.find((p) => p.id === programId);
  const email = state.user.email;
  const resident = state.profileName || email.split('@')[0];
  const pgy = state.memberships.find((m) => m.program_id === programId)?.pgy_year;
  const cases = state.cases
    .filter((c) => c.program_id === programId && !c.deleted)
    .sort((a, b) => a.case_date.localeCompare(b.case_date) || String(a.created_at).localeCompare(String(b.created_at)));

  // Active program fields, then any older field keys still present in these cases.
  const fields = [...ref.fields].sort((a, b) => a.sort_order - b.sort_order);
  const known = new Set(fields.map((f) => f.key));
  const extraKeys = [...new Set(cases.flatMap((c) => Object.keys(c.field_values || {})))].filter((k) => !known.has(k)).sort();
  const taskOrder = new Map(ref.tasks.map((t) => [t.id, t.sort_order]));

  // Only programs that log other services get the "Service" column.
  const withService = !!ref.offServices?.length;
  const home = homeServiceName(ref, program?.name);

  const header = ['Date', 'Resident', 'Email', 'PGY', 'Program', ...(withService ? ['Service'] : []), 'Site', 'Attending', 'Urgency', 'Role',
    'Approach', 'Categories', 'Procedures', 'Procedural tasks',
    ...fields.map((f) => (f.unit != null ? `${f.label} (${f.unit})` : f.label)), ...extraKeys];

  const rows = cases.map((c) => {
    const categories = [...new Set(c.procedure_ids.map((p) => categoryOf(ref, p)).filter(Boolean))];
    const tasks = [...c.tasks].sort((a, b) => (taskOrder.get(a.task_id) ?? 0) - (taskOrder.get(b.task_id) ?? 0)).map((t) => {
      const name = nameIn(ref.tasks, t.task_id) ?? 'Unknown task';
      return t.count > 1 ? `${name} ×${t.count}` : name;
    });
    const values = c.field_values || {};
    return [
      c.case_date, resident, email, pgy === FELLOW ? pgyLabel(FELLOW) : pgy ? String(pgy) : '', program?.name ?? '',
      ...(withService ? [offServiceName(ref, c.off_service_id) ?? home] : []),
      siteShort(ref.sites.find((s) => s.id === c.site_id)),
      nameIn(ref.attendings, c.attending_id) ?? c.attending_name ?? '',
      c.urgency ? c.urgency[0].toUpperCase() + c.urgency.slice(1) : '',
      c.role_id ? (nameIn(ref.roles, c.role_id) ?? 'Role not recorded') : '',
      nameIn(ref.approaches, c.approach_id) ?? '',
      categories.map((id) => categoryName(ref, id)).filter(Boolean).join('; '),
      c.procedure_ids.map((p) => procedureLabel(ref, p, c.procedure_details?.[p]) ?? 'Unknown procedure').join('; '),
      tasks.join('; '),
      ...fields.map((f) => cell(values[f.key])),
      ...extraKeys.map((k) => cell(values[k])),
    ];
  });
  const filename = `${slug(`${program?.slug ?? 'bistouri'}-${resident}-cases`)}-${today()}.csv`;
  return { filename, text: toCSV([header, ...rows]), count: rows.length };
}

/** Downloads the file (util.downloadText adds the BOM so Excel reads accents). */
export function exportCases() {
  const { filename, text, count } = caseCSV();
  downloadText(filename, text);
  return count;
}

/** Before deleting an account: one file per program the resident has cases in
 *  (each program has its own lists and extra fields, so they don't share columns). */
export async function exportAllCases() {
  const order = new Map(state.programs.map((p) => [p.id, p.sort_order]));
  const ids = [...new Set(state.cases.filter((c) => !c.deleted).map((c) => c.program_id))]
    .sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
  let count = 0;
  for (const [i, pid] of ids.entries()) {
    const { filename, text, count: n } = caseCSV(pid, await referenceFor(pid));
    // A short pause between files so the browser accepts each download.
    if (i > 0) await new Promise((r) => setTimeout(r, 400));
    downloadText(filename, text);
    count += n;
  }
  return { files: ids.length, count };
}
