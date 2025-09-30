import Papa from 'papaparse';
import type { Student, Slot, Availability } from './types';

type RawRow = Record<string, string>;

// ヘッダー正規化：改行・全角空白・タブ除去、連続空白→1つ、周辺空白除去
const norm = (s: string) =>
  (s || '')
    .replace(/\r?\n/g, '')
    .replace(/[ \u3000\t]+/g, ' ')
    .trim();

// 列検出ヘルパ
const includesAll = (s: string, ...subs: string[]) =>
  subs.every(sub => s.includes(sub));

/**
 * Googleフォームの回答CSV（UTF-8/BOM）を読み込み、
 * 児童・きょうだい希望・各時間枠（列）を自動検出して内部モデルへ変換
 */
export async function parseCsv(file: File): Promise<{ students: Student[]; slots: Slot[] }> {
  const text = await file.text(); // GoogleフォームのCSVはUTF-8(BOM付き)
  const parsed = Papa.parse<RawRow>(text, { header: true, skipEmptyLines: true });
  const rows = parsed.data;

  // ==== ヘッダー配列（正規化版） ====
  const rawHeaders = parsed.meta.fields ?? [];
  const headers = rawHeaders.map(norm);

  // ==== 必須列の推定 ====
  // 児童名列：例「児童のお名前を入力してください。」
  const nameIdx = headers.findIndex(h =>
    includesAll(h, '児童') && (h.includes('名前') || h.includes('お名前'))
  );
  if (nameIdx === -1) {
    throw new Error('CSVのヘッダーから「児童名」列を検出できませんでした。フォームの列名をご確認ください。');
  }
  const NAME_COL = rawHeaders[nameIdx];

  // きょうだい希望（単一選択）列：例「きょうだいがいる方のみ回答してください。」
  const sibPrefIdx = headers.findIndex(h =>
    includesAll(h, 'きょうだい') && (h.includes('回答') || h.includes('のみ'))
  );
  const SIB_PREF_COL = sibPrefIdx >= 0 ? rawHeaders[sibPrefIdx] : undefined;

  // きょうだい情報（自由記述）列：同見出しの「.1」や「（学年・組・名前）」など
  // 同名ヘッダーが複数ある場合の2つ目を拾う
  let SIB_INFO_COL: string | undefined = undefined;
  if (sibPrefIdx >= 0) {
    // 同じ見出しが複数ある場合、「.1」や末尾番号付きが meta.fields に現れる
    const base = rawHeaders[sibPrefIdx];
    // 同じ基底名で index が大きいものを選ぶ
    const candidates = rawHeaders.filter(h => norm(h) === norm(base) && h !== base);
    if (candidates.length > 0) {
      SIB_INFO_COL = candidates[0];
    } else {
      // もしくは「きょうだい」を含み、自由記述らしい列を追加探索
      const idx = headers.findIndex((h, i) =>
        i !== sibPrefIdx && includesAll(h, 'きょうだい') && (h.includes('学年') || h.includes('クラス') || h.includes('名前'))
      );
      if (idx >= 0) SIB_INFO_COL = rawHeaders[idx];
    }
  }

  // ==== 時間枠列の自動検出 ====
  // 例：「参加可能な日時を選択してください。（複数選択可能） [12:50~13:10]」
  // -> 時刻帯を [hh:mm~hh:mm] から抽出して timeKey = "12:50-13:10"
  type TimeCol = { raw: string; timeKey: string };
  const timeCols: TimeCol[] = [];

  headers.forEach((hNorm, i) => {
    // 「参加可能」「日時」「選択」などを含み、かつ [..~..] の時刻帯がある
    if (includesAll(hNorm, '参加可能', '日時') || includesAll(hNorm, '日時', '選択')) {
      const m = rawHeaders[i].match(/\[(\d{1,2}:\d{2})\s*[~〜-]\s*(\d{1,2}:\d{2})\]/);
      if (m) {
        const start = m[1];
        const end = m[2];
        const timeKey = `${start}-${end}`;
        timeCols.push({ raw: rawHeaders[i], timeKey });
      }
    }
  });

  if (timeCols.length === 0) {
    throw new Error('CSVのヘッダーから「時間枠」列を検出できませんでした。フォームの列見出しをご確認ください。');
  }

  // ==== 日付表記を dateKey("MM-DD") に正規化 ====
  // 例: "12月8日(金), 12月11日(月)" → ["12-08","12-11"]
  const parseDates = (cell?: string): string[] => {
    if (!cell) return [];
    return cell
      .split(/[;,、]/)
      .map(s => s.trim())
      .filter(Boolean)
      .map(s => {
        const m = s.match(/(\d{1,2})月(\d{1,2})日/);
        if (!m) return '';
        const mm = m[1].padStart(2, '0');
        const dd = m[2].padStart(2, '0');
        return `${mm}-${dd}`;
      })
      .filter(Boolean);
  };

  // ==== 生成オブジェクト ====
  const slotMap = new Map<string, Slot>();
  const students: Student[] = [];
  let seq = 0;

  for (const row of rows) {
    const name = (row[NAME_COL] || '').trim();
    if (!name) continue;

    // きょうだい希望
    const sibRaw = SIB_PREF_COL ? (row[SIB_PREF_COL] || '') : '';
    const siblingPref =
      sibRaw.includes('同じ日') ? 'same-day' :
      sibRaw.includes('違う日') ? 'any-day' : null;

    const siblingInfo = SIB_INFO_COL ? (row[SIB_INFO_COL] || '').trim() || null : null;

    const availability: Availability = {};

    // 時間枠×日付の可用を作成
    for (const def of timeCols) {
      const dates = parseDates(row[def.raw]);
      for (const dateKey of dates) {
        const slotId = `${def.timeKey}@${dateKey}`;
        availability[slotId] = true;

        if (!slotMap.has(slotId)) {
          slotMap.set(slotId, {
            id: slotId,
            label: `${dateKey.replace('-', '/')} ${def.timeKey}`,
            dateKey,
            timeKey: def.timeKey,
            capacity: 1,
          });
        }
      }
    }

    students.push({
      id: `${name}-${++seq}`, // 同姓同名対策で連番付与
      name,
      siblingPref,
      siblingInfo,
      availability,
    });
  }

  // スロットを日付→時刻で並べ替え
  const slots = Array.from(slotMap.values()).sort(
    (a, b) => a.dateKey.localeCompare(b.dateKey) || a.timeKey.localeCompare(b.timeKey)
  );

  return { students, slots };
}

