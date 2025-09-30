import Papa from 'papaparse';
import type { Student, Slot } from './types';

export type ParsedByClass = {
  /** クラス名（例: "１年１組"）→ 生徒配列 */
  studentsByClass: Record<string, Student[]>;
  /** クラス名（例: "１年１組"）→ スロット配列 */
  slotsByClass: Record<string, Slot[]>;
};

type RawRow = Record<string, string>;

// 列名（あなたのCSVヘッダに合わせる）
const NAME_COL = '児童のお名前を入力してください。';
const SIB_PREF_COL = 'きょうだいがいる方のみ回答してください。';
const SIB_INFO_COL_BASE = 'きょうだいがいる方のみ回答してください。'; // 2列目は ".1" が付く想定

// 時刻列
const TIME_COLS: { col: string; timeKey: string }[] = [
  { col: '参加可能な日時を選択してください。\n（複数選択可能） [12:50~13:10]', timeKey: '12:50-13:10' },
  { col: '参加可能な日時を選択してください。\n（複数選択可能） [13:10~13:30]', timeKey: '13:10-13:30' },
  { col: '参加可能な日時を選択してください。\n（複数選択可能） [13:30~13:50]', timeKey: '13:30-13:50' },
  { col: '参加可能な日時を選択してください。\n（複数選択可能） [13:50~14:10]', timeKey: '13:50-14:10' },
  { col: '参加可能な日時を選択してください。\n（複数選択可能） [14:10~14:30]', timeKey: '14:10-14:30' },
  { col: '参加可能な日時を選択してください。\n（複数選択可能） [14:30~14:50]', timeKey: '14:30-14:50' },
  { col: '参加可能な日時を選択してください。\n（複数選択可能） [14:50~15:10]', timeKey: '14:50-15:10' },
  { col: '参加可能な日時を選択してください。\n（複数選択可能） [15:10~15:30]', timeKey: '15:10-15:30' },
];

// "12月8日(金);12月12日(火)" → ["12-08","12-12"]
function parseDates(cell: string | undefined): string[] {
  if (!cell) return [];
  return cell
    .split(/[;,、，]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/(\d{1,2})月(\d{1,2})日/);
      if (!m) return '';
      return `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
    })
    .filter(Boolean);
}

// 兄弟欄から名前（漢字の連続）を抽出
function extractNamesFromSiblingInfo(text?: string | null): string[] {
  if (!text) return [];
  // 例: "2年1組原田雅、3年1組原田鷹" → ["原田雅","原田鷹"]
  return Array.from(text.replace(/\s/g, '').matchAll(/[一-龥々〆ヵヶ]+/g)).map((m) => m[0]);
}

// ファイル名からクラス名を推定（例: "１年１組_面談希望.csv" → "１年１組"）
function inferClassNameFromFile(file: File): string {
  const name = file.name.replace(/\.[^.]+$/, ''); // 拡張子除去
  // 先頭の「◯年◯組」相当を拾う
  const m = name.match(/^([０-９0-9一二三四五六七八九十]+年[０-９0-9一二三四五六七八九十]+組)/);
  if (m) return m[1];
  // フォールバック：ファイル名全体
  return name;
}

export async function parseCsvMany(files: File[]): Promise<ParsedByClass> {
  // クラスごとの原始行を集める
  const rowsByClass: Record<string, RawRow[]> = {};

  for (const file of files) {
    const cls = inferClassNameFromFile(file);
    const text = await file.text();
    const { data } = Papa.parse<RawRow>(text, { header: true, skipEmptyLines: true });
    if (!rowsByClass[cls]) rowsByClass[cls] = [];
    rowsByClass[cls].push(...data);
  }

  const studentsByClass: Record<string, Student[]> = {};
  const slotsByClass: Record<string, Slot[]> = {};

  // クラス単位で Student/Slot を生成
  for (const [className, allRows] of Object.entries(rowsByClass)) {
    // 1回目：名前と可用枠を読み、仮の Student を作る
    const slotMap = new Map<string, Slot>();
    const tempStudents: Omit<Student, 'siblingIds'>[] = [];
    let seq = 0;

    for (const row of allRows) {
      const name = (row[NAME_COL] || '').trim();
      if (!name) continue;

      const pref =
        row[SIB_PREF_COL]?.includes('同じ日')
          ? 'same-day'
          : row[SIB_PREF_COL]?.includes('違う日')
          ? 'different-day'
          : null;

      // 「同名の列が2つ」ケースに対応
      const sibInfoA = row[SIB_INFO_COL_BASE];
      const sibInfoB = row[`${SIB_INFO_COL_BASE}.1`];
      const allSiblingInfo = [sibInfoA, sibInfoB].filter(Boolean).join('、') || null;

      const availability: Record<string, boolean> = {};
      for (const def of TIME_COLS) {
        const dates = parseDates(row[def.col]);
        for (const d of dates) {
          const slotId = `${def.timeKey}@${d}`;
          availability[slotId] = true;
          if (!slotMap.has(slotId)) {
            slotMap.set(slotId, {
              id: slotId,
              label: `${d.replace('-', '/')} ${def.timeKey}`,
              dateKey: d,
              timeKey: def.timeKey,
              capacity: 1,
            });
          }
        }
      }

      tempStudents.push({
        id: `${className}:${name}-${++seq}`, // クラス名を含めてID一意化
        name,
        siblingPref: pref,
        siblingInfo: allSiblingInfo,
        availability,
      });
    }

    // 名前→ID の辞書（クラス内）
    const byName = new Map<string, string[]>();
    for (const s of tempStudents) {
      byName.set(s.name, [...(byName.get(s.name) || []), s.id]);
    }

    // 2回目：兄弟詳細から今回データに存在すれば siblingIds に入れる
    const students: Student[] = tempStudents.map((s) => {
      const sibNames = extractNamesFromSiblingInfo(s.siblingInfo);
      const sibIds = sibNames.flatMap((nm) => byName.get(nm) || []);
      return { ...s, siblingIds: sibIds };
    });

    const slots = Array.from(slotMap.values()).sort(
      (a, b) => a.dateKey.localeCompare(b.dateKey) || a.timeKey.localeCompare(b.timeKey)
    );

    studentsByClass[className] = students;
    slotsByClass[className] = slots;
  }

  return { studentsByClass, slotsByClass };
}
