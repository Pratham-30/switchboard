import { SESSION_COLORS, type SessionColor } from '../../../shared/protocol';
import { SESSION_HEX } from '../theme/themes';

export function Swatches({ value, onPick }: { value: SessionColor | null; onPick: (c: SessionColor | null) => void }) {
  return (
    <div className="swatches" role="radiogroup" aria-label="Terminal colour">
      {SESSION_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c}
          data-tip={c}
          className={value === c ? 'swatch-btn on' : 'swatch-btn'}
          style={{ background: SESSION_HEX[c] }}
          onClick={() => onPick(c)}
        />
      ))}
      <button type="button" className="swatch-btn none" data-tip="No colour" aria-label="No colour" onClick={() => onPick(null)}>
        ∅
      </button>
    </div>
  );
}
