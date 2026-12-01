import { createElement as el, type ReactNode } from 'react';
import { Input, NumberInput, Select, SettingRow } from '@robert-stackflow/oneui';

function field(id: string, title: string, children: ReactNode) {
  return el(SettingRow, { key: id, controlId: id, title, children, controlWidth: 230 });
}
export function textField(
  id: string,
  title: string,
  value: string,
  placeholder: string,
  change: (next: string) => void,
) {
  return field(
    id,
    title,
    el(Input, { id, value, placeholder, onChange: (e) => change(e.currentTarget.value) }),
  );
}
export function numberField(
  id: string,
  title: string,
  value: number,
  min: number,
  max: number | undefined,
  change: (next: number) => void,
) {
  return field(id, title, el(NumberInput, { id, label: title, value, min, max, onChange: change }));
}
export function choiceField<T extends string>(
  id: string,
  title: string,
  value: T,
  choices: readonly T[],
  label: (key: T) => string,
  change: (next: T) => void,
) {
  return field(
    id,
    title,
    el(Select, {
      id,
      label: title,
      value,
      options: choices.map((key) => ({ value: key, label: label(key) })),
      onChange: (next) => {
        const match = choices.find((key) => key === next);
        if (match !== undefined) change(match);
      },
    }),
  );
}
