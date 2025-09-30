'use client';
import React, { useCallback, useRef, useState } from 'react';

type Props = {
  onFiles: (files: File[]) => void;
};

export default function UploadCsv({ onFiles }: Props) {
  const [isOver, setIsOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const pickFiles = () => inputRef.current?.click();

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsOver(false);
    const files = Array.from(e.dataTransfer.files || []).filter(f => f.type.includes('csv') || f.name.endsWith('.csv'));
    if (files.length) onFiles(files);
  }, [onFiles]);

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setIsOver(true); }}
      onDragLeave={() => setIsOver(false)}
      onDrop={onDrop}
      className={`w-full rounded-xl border-2 border-dashed p-6 sm:p-8 text-center cursor-pointer transition
                  ${isOver ? 'border-sky-400 bg-sky-50' : 'border-slate-300 bg-white hover:bg-slate-50'}`}
      onClick={pickFiles}
      role="button"
    >
      <div className="text-slate-700 font-medium">CSVをドラッグ＆ドロップ、またはクリックして選択</div>
      <div className="text-xs sm:text-sm text-slate-500 mt-1">複数ファイル（学年・クラスごと）を同時に選べます</div>

      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length) onFiles(files);
          e.currentTarget.value = '';
        }}
      />
    </div>
  );
}
