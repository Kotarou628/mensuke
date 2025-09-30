'use client';

import React, { useEffect, useMemo, useState } from 'react';
import UploadCsv from '@/components/UploadCsv';
import { parseCsvMany } from '@/lib/parseCsvMany';
import { schedule } from '@/lib/scheduler';
import type { ScheduleResult, Slot, Student } from '@/lib/types';

import {
  DndContext,
  DragEndEvent,
  DragStartEvent,
  useDroppable,
  useDraggable,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';

/* ---------- Types ---------- */
type ScheduleState = {
  slots: Slot[];
  assignment: Record<string, string[]>;
  unassignedIds: string[];
};

/* ---------- small helpers ---------- */
function clsx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(' ');
}

/* ---------- Draggable chip ---------- */
function DraggableChip({
  id,
  label,
  active = false,
  sibling = false,
  onClick,
}: {
  id: string;
  label: string;
  active?: boolean;
  sibling?: boolean; // 家族フォーカス対象なら強調
  onClick?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id });
  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.5 : 1,
  };
  return (
    <button
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      className={clsx('chip', active && 'chip-active', sibling && 'ring-2 ring-amber-400 bg-amber-50')}
      style={style}
      title="ドラッグで移動／クリックで選択/解除"
    >
      {label}
    </button>
  );
}

/* ---------- Droppable cell ---------- */
function DroppableCell({
  id,
  children,
  highlight = false,
  focus = false,
}: {
  id: string;
  children?: React.ReactNode;
  highlight?: boolean; // 選択中の保護者が希望している枠
  focus?: boolean; // 選択中の保護者がこの枠に割当
}) {
  const { isOver, setNodeRef } = useDroppable({ id });
  return (
    <td
      ref={setNodeRef}
      className={clsx('cell', highlight && 'cell-hilite', focus && 'cell-focus', isOver && 'outline outline-2 outline-sky-400')}
    >
      <div className="rowbox flex flex-wrap gap-1">{children}</div>
    </td>
  );
}

/* ---------- Unassigned drop target ---------- */
function UnassignedDropArea({ children }: { children: React.ReactNode }) {
  const { isOver, setNodeRef } = useDroppable({ id: 'unassigned' });
  return (
    <div
      ref={setNodeRef}
      className={clsx('rounded-lg border border-dashed p-3 bg-slate-50', isOver && 'outline outline-2 outline-sky-400 bg-sky-50')}
      title="ここにドロップで未割当に戻す"
    >
      {children}
    </div>
  );
}

/* ---------- Siblings (family) sidebar ---------- */
function SiblingSidebar({
  familyGroups,
  idToStudent,
  selectedFamilyKey,
  onSelectFamily,
  onClear,
  classBadgeCount,
}: {
  familyGroups: Record<string, string[]>;
  idToStudent: Record<string, Student>;
  selectedFamilyKey: string | null;
  onSelectFamily: (familyKey: string) => void;
  onClear: () => void;
  classBadgeCount: Record<string, number>;
}) {
  const families = Object.entries(familyGroups)
    .filter(([k, ids]) => k && ids.length >= 2)
    .sort((a, b) => b[1].length - a[1].length);

  if (families.length === 0) {
    return <div className="p-3 text-sm text-slate-500">兄弟がいる世帯は見つかりませんでした。</div>;
  }

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">兄弟ビュー</h3>
        <button className="text-sm text-slate-600 hover:underline" onClick={onClear}>
          解除
        </button>
      </div>

      <div className="max-h-[55vh] lg:max-h-[70vh] overflow-auto space-y-2">
        {families.map(([key, ids]) => (
          <button
            key={key}
            className={clsx('w-full text-left rounded border px-3 py-2 bg-white hover:bg-slate-50', selectedFamilyKey === key && 'ring-2 ring-amber-400')}
            onClick={() => onSelectFamily(key)}
          >
            <div className="text-xs text-slate-500">家族キー</div>
            <div className="font-medium break-all">{key}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {ids.map((id) => (
                <span key={id} className="inline-block text-xs px-2 py-0.5 rounded-full bg-slate-100">
                  {idToStudent[id]?.name ?? id}
                </span>
              ))}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ===================================================================== */

export default function SchedulePage() {
  const [results, setResults] = useState<Record<string, ScheduleResult>>({});
  const [states, setStates] = useState<Record<string, ScheduleState>>({});
  const [focusStudentId, setFocusStudentId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [selectedClass, setSelectedClass] = useState<string | null>(null);

  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [selectedFamilyKey, setSelectedFamilyKey] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFocusStudentId(null);
        setSelectedFamilyKey(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor));

  const handleFiles = (files: File[]) => setPendingFiles(files);

  const startProcessing = async () => {
    if (pendingFiles.length === 0) return;

    const { studentsByClass, slotsByClass } = await parseCsvMany(pendingFiles);

    const newResults: Record<string, ScheduleResult> = {};
    const newStates: Record<string, ScheduleState> = {};

    for (const className of Object.keys(studentsByClass)) {
      const res = schedule(studentsByClass[className], slotsByClass[className]);
      newResults[className] = res;
      newStates[className] = {
        slots: res.slots,
        assignment: { ...res.assignment },
        unassignedIds: [...res.unassigned],
      };
    }

    setResults(newResults);
    setStates(newStates);
    setSelectedClass(Object.keys(newResults)[0] || null);
    setPendingFiles([]);
    setSelectedFamilyKey(null);
    setFocusStudentId(null);
  };

  const idToStudent: Record<string, Student> = useMemo(() => {
    const map: Record<string, Student> = {};
    Object.values(results).forEach((r) => r.students.forEach((s) => (map[s.id] = s)));
    return map;
  }, [results]);

  const familyGroups: Record<string, string[]> = useMemo(() => {
    const g: Record<string, string[]> = {};
    Object.values(results).forEach((r) => {
      r.students.forEach((s) => {
        const key = (s.siblingInfo || '').trim();
        if (!key) return;
        if (!g[key]) g[key] = [];
        g[key].push(s.id);
      });
    });
    return g;
  }, [results]);

  const siblingFocusedIds = useMemo(() => {
    if (!selectedFamilyKey) return new Set<string>();
    return new Set(familyGroups[selectedFamilyKey] || []);
  }, [selectedFamilyKey, familyGroups]);

  const classBadgeCount = useMemo(() => {
    const m: Record<string, number> = {};
    if (!selectedFamilyKey) return m;
    const ids = new Set(familyGroups[selectedFamilyKey] || []);
    Object.entries(results).forEach(([cls, r]) => {
      m[cls] = r.students.reduce((acc, s) => (ids.has(s.id) ? acc + 1 : acc), 0);
    });
    return m;
  }, [selectedFamilyKey, familyGroups, results]);

  const current = selectedClass ? results[selectedClass] : null;
  const state = selectedClass ? states[selectedClass] : null;

  const dates = useMemo(() => (current ? Array.from(new Set(current.slots.map((s) => s.dateKey))).sort() : []), [current]);
  const times = useMemo(() => (current ? Array.from(new Set(current.slots.map((s) => s.timeKey))).sort() : []), [current]);
  const students = useMemo(() => current?.students ?? [], [current]);

  const hasData = !!current && !!state;
  const familyMode = !!selectedFamilyKey;

  const onDragStart = (e: DragStartEvent) => setDraggingId(String(e.active.id));
  const onDragEnd = (e: DragEndEvent) => {
    const srcId = String(e.active.id);
    const dst = e.over?.id ? String(e.over.id) : null;
    setDraggingId(null);
    if (!dst || !selectedClass) return;

    setStates((prev) => {
      const st = prev[selectedClass];
      if (!st) return prev;

      const nextAssignment: Record<string, string[]> = {};
      for (const [slotId, ids] of Object.entries(st.assignment)) {
        nextAssignment[slotId] = ids.filter((id) => id !== srcId);
      }
      let nextUnassigned = st.unassignedIds.filter((id) => id !== srcId);

      if (dst === 'unassigned') {
        if (!nextUnassigned.includes(srcId)) nextUnassigned.push(srcId);
      } else {
        const currentIds = nextAssignment[dst] || [];
        if (currentIds.length >= 1) {
          const removed = currentIds[0];
          nextUnassigned.push(removed);
          nextAssignment[dst] = [srcId];
        } else {
          nextAssignment[dst] = [...currentIds, srcId];
        }
      }
      return { ...prev, [selectedClass]: { ...st, assignment: nextAssignment, unassignedIds: nextUnassigned } };
    });
  };

  const downloadCsv = () => {
    if (!current || !state) return;
    const lines = [
      ['時間 \\ 日付', ...dates].join(','),
      ...times.map((t) => {
        const namesPerDate = dates.map((d) => {
          const slotId = `${t}@${d}`;
          const names = (state.assignment[slotId] || [])
            .map((id) => students.find((s) => s.id === id)?.name || id)
            .join(' ');
          return `"${names || '-' }"`;
        });
        return [t, ...namesPerDate].join(',');
      }),
    ];
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${selectedClass ?? '割当結果'}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <main className="page-bg p-3 sm:p-6 max-w-[1600px] mx-auto">
      {!hasData ? (
        <>
          <h1 className="text-2xl font-bold mb-3">面談・自動割当ツール</h1>
          <p className="text-sm text-slate-600 mb-2">
            複数学年の CSV をまとめてドラッグ＆ドロップ／選択してください。<br />
            「開始」を押すまで表は作成されません。
          </p>
          <div className="card card-pad">
            <UploadCsv onFiles={handleFiles} />
            <div className="mt-3 flex items-center justify-between text-sm">
              <div className="text-slate-600">{pendingFiles.length === 0 ? 'ファイルが選択されていません' : `${pendingFiles.length} ファイル選択済み`}</div>
              <button className="btn" onClick={startProcessing} disabled={pendingFiles.length === 0} title={pendingFiles.length === 0 ? '先にCSVを選択してください' : '表を生成する'}>
                開始
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* クラスタブ & 操作 */}
          <div className="flex items-center justify-between mb-3">
            <div className="flex flex-wrap gap-2">
              <span className="text-sm text-slate-600 mr-1">読み込んだクラス：</span>
              {Object.keys(results).map((cls) => (
                <button
                  key={cls}
                  className={clsx('btn-ghost', selectedClass === cls && 'font-bold underline')}
                  onClick={() => setSelectedClass(cls)}
                  title={familyMode ? '家族フォーカス中です' : undefined}
                >
                  {cls}
                  {familyMode && (classBadgeCount[cls] ?? 0) > 0 && (
                    <span className="ml-1 inline-flex items-center justify-center rounded-full bg-amber-400 text-white text-[10px] px-1.5">
                      {classBadgeCount[cls]}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <button className="btn" onClick={downloadCsv}>
                CSVにエクスポート
              </button>
            </div>
          </div>

          {/* レイアウト：左=表、右=兄弟ビュー */}
          <div className="grid grid-cols-1 lg:grid-cols-[1fr,320px] gap-4">
            {/* 表 */}
            <div className="min-w-0 card card-pad">
              <DndContext onDragStart={onDragStart} onDragEnd={onDragEnd} sensors={sensors}>
                <div className="overflow-x-auto w-full max-w-full">
                  <table className="table-shell">
                    <thead className="thead">
                      <tr>
                        <th className="th time-col-w">時間</th>
                        {dates.map((d) => (
                          <th key={d} className="th">
                            {d}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {times.map((t) => (
                        <tr key={t}>
                          <td className="th time-col-w">
                            <div className="rowbox flex items-center">{t}</div>
                          </td>

                          {dates.map((d) => {
                            const slotId = `${t}@${d}`;
                            const ids = state!.assignment[slotId] || [];

                            // 個人ハイライト（家族モード中は無効化）
                            const focusStudent = focusStudentId ? idToStudent[focusStudentId] : null;
                            const selectedInThisCell =
                              !familyMode && focusStudent ? (state!.assignment[slotId] || []).includes(focusStudent.id) : false;
                            const selectedWantsHere = !familyMode && !!(focusStudent && focusStudent.availability[slotId]);

                            return (
                              <DroppableCell key={slotId} id={slotId} highlight={selectedWantsHere} focus={selectedInThisCell}>
                                {ids.length === 0 && <span className="cell-empty">-</span>}

                                {ids.map((id) => {
                                  const isSibling = familyMode && siblingFocusedIds.has(id);
                                  const isActive = id === focusStudentId;

                                  // ★ 兄弟だけリングで強調、非兄弟はそのまま（暗くしない）
                                  return (
                                    <DraggableChip
                                      key={id}
                                      id={id}
                                      label={idToStudent[id]?.name || id}
                                      active={isActive}
                                      sibling={isSibling}
                                      onClick={() => {
                                        if (focusStudentId === id) {
                                          setFocusStudentId(null);
                                          setSelectedFamilyKey(null);
                                        } else {
                                          setFocusStudentId(id);
                                          const fk = (idToStudent[id]?.siblingInfo || '').trim();
                                          setSelectedFamilyKey(fk || null);
                                        }
                                      }}
                                    />
                                  );
                                })}
                              </DroppableCell>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* 未割当 */}
                <div className="mt-4">
                  <h3 className="text-sm font-semibold mb-2">未割当（{state!.unassignedIds.length}名）</h3>
                  <UnassignedDropArea>
                    <div className="flex flex-wrap gap-2">
                      {state!.unassignedIds.map((id) => {
                        const isSibling = familyMode && siblingFocusedIds.has(id);
                        const isActive = id === focusStudentId;

                        // ★ こちらも非兄弟は暗くしない
                        return (
                          <DraggableChip
                            key={id}
                            id={id}
                            label={idToStudent[id]?.name || id}
                            active={isActive}
                            sibling={isSibling}
                            onClick={() => {
                              if (focusStudentId === id) {
                                setFocusStudentId(null);
                                setSelectedFamilyKey(null);
                              } else {
                                setFocusStudentId(id);
                                const fk = (idToStudent[id]?.siblingInfo || '').trim();
                                setSelectedFamilyKey(fk || null);
                              }
                            }}
                          />
                        );
                      })}
                    </div>
                  </UnassignedDropArea>
                </div>

                <DragOverlay>
                  {draggingId ? (
                    <div className="rounded px-2 py-1 border text-xs bg-white shadow">
                      {idToStudent[draggingId]?.name || draggingId}
                    </div>
                  ) : null}
                </DragOverlay>
              </DndContext>
            </div>

            {/* 右：兄弟ビュー（そのまま） */}
            <div className="card card-pad lg:h-full">
              <SiblingSidebar
                familyGroups={familyGroups}
                idToStudent={idToStudent}
                selectedFamilyKey={selectedFamilyKey}
                onSelectFamily={(key) => {
                  setSelectedFamilyKey(key);
                  setFocusStudentId(null);
                }}
                onClear={() => setSelectedFamilyKey(null)}
                classBadgeCount={classBadgeCount}
              />
            </div>
          </div>
        </>
      )}
    </main>
  );
}
