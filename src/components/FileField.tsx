import { useId, useRef } from 'react';

interface Props {
  label: string;
  hint: string;
  /** имя уже сохранённого файла */
  savedName?: string;
  /** undefined — без изменений, null — удалить, File — новый */
  value: File | null | undefined;
  onChange(value: File | null | undefined): void;
}

export function FileField({ label, hint, savedName, value, onChange }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const shown = value instanceof File ? value.name : value === null ? null : savedName;

  return (
    <div className="field file-field">
      <label htmlFor={id}>
        <span>{label}</span>
        <small>{hint}</small>
      </label>
      <div className="file-row">
        <span className={shown ? 'file-name' : 'file-name empty'}>{shown ?? 'файл не выбран'}</span>
        <button type="button" className="btn small" onClick={() => input.current?.click()}>
          {shown ? 'Заменить' : 'Выбрать'}
        </button>
        {shown && (
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              onChange(savedName ? null : undefined);
              if (input.current) input.current.value = '';
            }}
          >
            Убрать
          </button>
        )}
      </div>
      <input
        ref={input}
        id={id}
        type="file"
        accept="audio/*"
        hidden
        onChange={e => {
          const f = e.target.files?.[0];
          if (f) onChange(f);
        }}
      />
    </div>
  );
}
