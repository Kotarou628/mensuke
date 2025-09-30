import type { Student, Slot, Assignment, ScheduleResult } from './types';

const cap = 1;

function canAssign(ass: Assignment, slotId: string) {
  return (ass[slotId]?.length || 0) < cap;
}
function put(ass: Assignment, slotId: string, sid: string) {
  if (!ass[slotId]) ass[slotId] = [];
  ass[slotId].push(sid);
}

function slotIds(slots: Slot[]) { return new Set(slots.map(s => s.id)); }
function dateOf(slotId: string) { return slotId.split('@')[1]; }

function countOptions(s: Student, valid: Set<string>) {
  return Object.keys(s.availability).filter(k => s.availability[k] && valid.has(k)).length;
}

function popularity(slotId: string, students: Student[]) {
  // その枠を希望している人数（小さいほど空いてる＝置きやすい）
  let c = 0;
  for (const s of students) if (s.availability[slotId]) c++;
  return c;
}

// 同日グループを日単位で置く
function assignSameDayGroup(group: Student[], slots: Slot[], ass: Assignment) {
  const valid = slotIds(slots);
  // 候補日 = 全員が希望している日
  const perStudentDates = group.map(s =>
    Array.from(new Set(Object.keys(s.availability)
      .filter(k => s.availability[k] && valid.has(k))
      .map(k => dateOf(k))))
  );
  const common = perStudentDates.reduce<string[]>((acc, ds) =>
    acc.filter(d => ds.includes(d))
  , perStudentDates[0] || []);

  if (common.length === 0) return false;

  // 余裕（人気の低さ）で日を選ぶ
  const dateScore = (d: string) => {
    let sum = 0;
    for (const s of group) {
      // その日の候補スロットの人気度を合算（低いほど良い）
      const cand = Object.keys(s.availability).filter(id => s.availability[id] && id.endsWith(`@${d}`));
      sum += cand.reduce((m, id) => m + popularity(id, group), 0);
    }
    return sum;
  };
  common.sort((a, b) => dateScore(a) - dateScore(b));

  for (const d of common) {
    // その日に各メンバー1枠ずつ割当可能？
    const picks: { s: Student; slotId: string }[] = [];
    const used = new Set<string>();
    for (const s of group) {
      const cand = Object.keys(s.availability)
        .filter(id => s.availability[id] && id.endsWith(`@${d}`))
        .sort(); // 早い時間優先
      let ok = false;
      for (const id of cand) {
        if (!used.has(id) && canAssign(ass, id)) {
          picks.push({ s, slotId: id });
          used.add(id);
          ok = true;
          break;
        }
      }
      if (!ok) { picks.length = 0; break; }
    }
    if (picks.length === group.length) {
      for (const p of picks) put(ass, p.slotId, p.s.id);
      return true;
    }
  }
  return false;
}

export function scheduleWithSiblings(students: Student[], slots: Slot[]): ScheduleResult {
  const ass: Assignment = {};
  const assigned = new Set<string>();
  const sById = Object.fromEntries(students.map(s => [s.id, s]));
  const valid = slotIds(slots);

  // ① 単一選択
  for (const s of students) {
    const cand = Object.keys(s.availability).filter(id => s.availability[id] && valid.has(id));
    if (cand.length === 1 && canAssign(ass, cand[0])) {
      put(ass, cand[0], s.id); assigned.add(s.id);
    }
  }

  // ② 同日グループ
  // siblingPref==='same-day' の連結成分を作る
  const visited = new Set<string>();
  for (const s of students) {
    if (visited.has(s.id) || s.siblingPref !== 'same-day') continue;
    // 同日希望かつ相互につながる子をDFSで集める（今回データに存在する兄弟のみ）
    const stack = [s.id];
    const groupIds: string[] = [];
    while (stack.length) {
      const cur = stack.pop()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      groupIds.push(cur);
      for (const nxt of sById[cur].siblingIds) {
        if (!visited.has(nxt) && sById[nxt]?.siblingPref === 'same-day') stack.push(nxt);
      }
    }
    const group = groupIds.map(id => sById[id]).filter(x => !assigned.has(x.id));
    if (group.length >= 2) {
      const ok = assignSameDayGroup(group, slots, ass);
      if (ok) group.forEach(x => assigned.add(x.id));
    }
  }

  // ③ 残り：スコア順
  const rest = students.filter(s => !assigned.has(s.id))
    .sort((a, b) => countOptions(a, valid) - countOptions(b, valid));

  // 兄弟の“別日”避けペナルティを考慮
  const placedDay = new Map<string, string>(); // id -> date
  for (const [slotId, ids] of Object.entries(ass)) {
    for (const id of ids) placedDay.set(id, dateOf(slotId));
  }

  for (const s of rest) {
    const cand = Object.keys(s.availability).filter(id => s.availability[id] && valid.has(id));
    // スコア：人気の低さ優先 + 兄弟“別日”制約
    const score = (slotId: string) => {
      let sc = -popularity(slotId, students); // 低人気ほど高評価
      const d = dateOf(slotId);
      // 自分に別日兄弟がいれば「同じ日は減点」
      for (const sib of s.siblingIds) {
        const pref = sById[sib]?.siblingPref;
        const day = placedDay.get(sib);
        if (day) {
          if (s.siblingPref === 'different-day' || pref === 'different-day') {
            if (day === d) sc -= 100; // 同日を強く避ける
          }
        }
      }
      return sc;
    };

    cand.sort((a, b) => score(b) - score(a));
    let placed = false;
    for (const id of cand) {
      if (canAssign(ass, id)) {
        put(ass, id, s.id);
        placedDay.set(s.id, dateOf(id));
        placed = true; break;
      }
    }
    if (!placed) {
      // 兄弟“別日”で詰んでいる場合は、同日でも可にして再トライ
      const relax = [...cand].sort((a, b) => -popularity(a, students) + popularity(b, students));
      for (const id of relax) {
        if (canAssign(ass, id)) { put(ass, id, s.id); placedDay.set(s.id, dateOf(id)); placed = true; break; }
      }
    }
  }

  const unassigned = students.filter(s => !Object.values(ass).some(ids => ids.includes(s.id))).map(s => s.id);

  return { students, slots, assignment: ass, unassigned };
}
