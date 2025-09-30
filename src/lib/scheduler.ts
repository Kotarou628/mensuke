// src/lib/scheduler.ts
import type { Student, Slot, Assignment, ScheduleResult } from './types';

/** 学生 -> 取れるスロットID配列 の隣接リストを作成 */
function buildAdj(students: Student[], slots: Slot[]): Map<string, string[]> {
  const slotIds = new Set(slots.map(s => s.id));
  const adj = new Map<string, string[]>();
  for (const s of students) {
    const edges = Object.keys(s.availability).filter(id => s.availability[id] && slotIds.has(id));
    edges.sort(); // 安定化
    adj.set(s.id, edges);
  }
  return adj;
}

/** Hopcroft–Karp による二部最大マッチング（左=student, 右=slot） */
function hopcroftKarp(adj: Map<string, string[]>): Map<string, string> {
  const pairU = new Map<string, string>(); // student -> slot
  const pairV = new Map<string, string>(); // slot -> student
  const dist = new Map<string, number>();
  const U = Array.from(adj.keys());
  const INF = 1e9;

  const bfs = () => {
    const q: string[] = [];
    for (const u of U) {
      if (!pairU.has(u)) { dist.set(u, 0); q.push(u); }
      else { dist.set(u, INF); }
    }
    let foundFreeRight = false;
    while (q.length) {
      const u = q.shift()!;
      const du = dist.get(u)!;
      for (const v of (adj.get(u) || [])) {
        const pu = pairV.get(v);
        if (pu === undefined) {
          foundFreeRight = true;
        } else if (dist.get(pu)! === INF) {
          dist.set(pu, du + 1);
          q.push(pu);
        }
      }
    }
    return foundFreeRight;
  };

  const dfs = (u: string): boolean => {
    for (const v of (adj.get(u) || [])) {
      const pu = pairV.get(v);
      if (pu === undefined || (dist.get(pu)! === dist.get(u)! + 1 && dfs(pu))) {
        pairU.set(u, v);
        pairV.set(v, u);
        return true;
      }
    }
    dist.set(u, INF);
    return false;
  };

  while (bfs()) {
    for (const u of U) if (!pairU.has(u)) dfs(u);
  }
  return pairU; // student -> slot
}

/** “人数を落とさない範囲で” 同日希望を少しだけ寄せる（ローカルスワップ） */
function nudgeSameDay(match: Map<string,string>, students: Student[]): void {
  const groups = new Map<string, Student[]>();
  for (const s of students) {
    if (s.siblingPref !== 'same-day') continue;
    const key = (s.siblingInfo || '').trim();
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  for (const [, g] of groups) {
    if (g.length < 2) continue;
    const lead = g[0];
    const leadSlot = match.get(lead.id);
    if (!leadSlot) continue;
    const targetDate = leadSlot.split('@')[1];

    for (let i = 1; i < g.length; i++) {
      const other = g[i];
      const cur = match.get(other.id);
      if (cur && cur.endsWith(`@${targetDate}`)) continue; // 既に同日
      const candidates = Object.keys(other.availability)
        .filter(id => other.availability[id] && id.endsWith(`@${targetDate}`));
      let placed = false;
      for (const id of candidates) {
        // そのスロットを占有している人を探す
        let occupiedBy: string | undefined;
        for (const [stu, sl] of match.entries()) if (sl === id) { occupiedBy = stu; break; }
        if (!occupiedBy) { match.set(other.id, id); placed = true; break; }

        // 占有者をどこか別スロットへ逃がせるか（未使用スロットに限る）
        const occStu = students.find(s => s.id === occupiedBy)!;
        const alt = Object.keys(occStu.availability).find(altId => {
          if (!occStu.availability[altId]) return false;
          if (altId === id) return false;
          for (const v of match.values()) if (v === altId) return false; // 既に使用中
          return true;
        });
        if (alt) { match.set(occStu.id, alt); match.set(other.id, id); placed = true; break; }
      }
      if (!placed) { /* 無理に動かさない（人数は維持） */ }
    }
  }
}

export function schedule(students: Student[], slots: Slot[]): ScheduleResult {
  // 1) 最大マッチング（全員入る解があるなら必ず入る）
  const adj = buildAdj(students, slots);
  const match = hopcroftKarp(adj); // studentId -> slotId

  // 2) 任意：人数を落とさない範囲で“同日”を軽く寄せる
  nudgeSameDay(match, students);

  // 3) 返却形式に整形（capacity=1 前提）
  const assignment: Assignment = {};
  for (const [sid, slotId] of match.entries()) {
    if (!slotId) continue;
    if (!assignment[slotId]) assignment[slotId] = [];
    assignment[slotId].push(sid);
  }
  const assigned = new Set(Array.from(match.keys()));
  const unassigned = students.filter(s => !assigned.has(s.id)).map(s => s.id);

  return { students, slots, assignment, unassigned };
}
