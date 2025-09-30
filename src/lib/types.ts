export type SiblingPref = 'same-day' | 'different-day' | null;

export type Availability = { [slotId: string]: boolean };

export type Student = {
  id: string;              // 一意キー
  name: string;            // 児童名（氏名）
  siblingPref: SiblingPref;   // 「同じ日」「違う日」
  siblingInfo?: string | null;// CSVの兄弟詳細（自由記述）
  siblingIds: string[];    // 今回のアップロード内に実在した兄弟のID配列（自動抽出）
  availability: Availability;
};

export type Slot = {
  id: string;      // "14:10-14:30@12-12"
  label: string;   // 表示用 "12/12 14:10-14:30"
  dateKey: string; // "12-12"
  timeKey: string; // "14:10-14:30"
  capacity: number;// 1
};

export type Assignment = { [slotId: string]: string[] };

export type ScheduleResult = {
  students: Student[];
  slots: Slot[];
  assignment: Assignment;
  unassigned: string[];
};
