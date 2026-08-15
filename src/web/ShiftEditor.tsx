import type { ShiftRow } from "./App.tsx";

type Props = {
  rows: ShiftRow[];
  onChange: (rows: ShiftRow[]) => void;
};

const BLANK: ShiftRow = { date: "", start: "", end: "", breaks: "", actualPay: "" };

export function ShiftEditor({ rows, onChange }: Props) {
  const update = (index: number, patch: Partial<ShiftRow>): void => {
    onChange(rows.map((row, position) => (position === index ? { ...row, ...patch } : row)));
  };

  const remove = (index: number): void => {
    onChange(rows.filter((_, position) => position !== index));
  };

  return (
    <div className="shift-scroll">
      <div className="shift-grid">
        <div className="head">Date</div>
        <div className="head">Start</div>
        <div className="head">End</div>
        <div className="head">Unpaid breaks</div>
        <div className="head">Paid ($)</div>
        <div className="head" />

        {rows.map((row, index) => (
          // Rows are positional and freely reorderable by the user, so the index
          // is the identity here.
          // eslint-disable-next-line react/no-array-index-key
          <Row
            key={index}
            row={row}
            index={index}
            onUpdate={(patch) => update(index, patch)}
            onRemove={() => remove(index)}
            removable={rows.length > 1}
          />
        ))}
      </div>
    </div>
  );
}

type RowProps = {
  row: ShiftRow;
  index: number;
  onUpdate: (patch: Partial<ShiftRow>) => void;
  onRemove: () => void;
  removable: boolean;
};

function Row({ row, index, onUpdate, onRemove, removable }: RowProps) {
  const number = index + 1;

  return (
    <>
      <input
        type="date"
        value={row.date}
        aria-label={`Shift ${number} date`}
        onChange={(event) => onUpdate({ date: event.target.value })}
      />
      <input
        type="time"
        value={row.start}
        aria-label={`Shift ${number} start time`}
        onChange={(event) => onUpdate({ start: event.target.value })}
      />
      <input
        type="time"
        value={row.end}
        aria-label={`Shift ${number} end time`}
        onChange={(event) => onUpdate({ end: event.target.value })}
      />
      <input
        type="text"
        value={row.breaks}
        placeholder="12:00-12:30"
        aria-label={`Shift ${number} unpaid breaks`}
        onChange={(event) => onUpdate({ breaks: event.target.value })}
      />
      <input
        type="text"
        inputMode="decimal"
        value={row.actualPay}
        placeholder="optional"
        aria-label={`Shift ${number} amount actually paid`}
        onChange={(event) => onUpdate({ actualPay: event.target.value })}
      />
      <button
        type="button"
        className="icon"
        onClick={onRemove}
        disabled={!removable}
        aria-label={`Remove shift ${number}`}
        title="Remove this shift"
      >
        ×
      </button>
    </>
  );
}

export { BLANK as BLANK_ROW };
