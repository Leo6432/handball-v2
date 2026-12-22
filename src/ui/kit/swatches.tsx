/** One colour among a few: skin, hair. */
import type { CSSProperties } from 'preact';
import type { Option } from './controls';
import { Icon } from './icons';
import { useUid } from './uid';

export function Swatches<T extends string | number>({ label, options, value, onChange }: { label: string; options: readonly (Option<T> & { colour: string })[]; value: T | undefined; onChange: (v: T) => void }) {
  const id = useUid();
  return (
    <div class="k-field">
      <span class="k-field-label" id={id}>{label}<output>{options.find((o) => o.value === value)?.label}</output></span>
      <div class="k-swatches" role="radiogroup" aria-labelledby={id} data-group>
        {options.map((o) => (
          <button type="button" role="radio" key={String(o.value)} aria-checked={o.value === value} aria-label={o.label} title={o.label} data-sound="move" style={{ '--c': o.colour } as CSSProperties} onClick={() => onChange(o.value)}>
            {o.value === value && <Icon name="check" size="1.25rem" />}
          </button>
        ))}
      </div>
    </div>
  );
}
