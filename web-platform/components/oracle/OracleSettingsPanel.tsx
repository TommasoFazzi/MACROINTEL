'use client';

import { useState } from 'react';
import Dialog from '@/components/ui/Dialog';
import type { OracleActiveFilters } from '@/types/oracle';

const MODES = [
  ['both', 'Briefings and articles'],
  ['factual', 'Articles only'],
  ['strategic', 'Briefings only'],
] as const;

const SEARCH_TYPES = [
  ['hybrid', 'Meaning and exact words'],
  ['vector', 'Meaning only'],
  ['keyword', 'Exact words only'],
] as const;

interface ChoiceProps<T extends string> {
  legend: string;
  name: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
}

function Choice<T extends string>({ legend, name, options, value, onChange }: ChoiceProps<T>) {
  return (
    <fieldset>
      <legend className="mb-1 font-semibold text-ink">{legend}</legend>
      {options.map(([option, label]) => (
        <label key={option} className="flex min-h-10 cursor-pointer items-center gap-3">
          <input
            type="radio"
            name={name}
            checked={value === option}
            onChange={() => onChange(option)}
            className="h-4 w-4 accent-[var(--primary)]"
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

interface OracleSettingsPanelProps {
  open: boolean;
  onClose: () => void;
  activeFilters: OracleActiveFilters;
  setActiveFilters: (f: OracleActiveFilters) => void;
}

function Filters({ activeFilters, setActiveFilters }: Omit<OracleSettingsPanelProps, 'open' | 'onClose'>) {
  // The text as typed: rebuilding it from the parsed list would swallow a comma just typed.
  const [countries, setCountries] = useState(activeFilters.gpe_filter?.join(', ') ?? '');
  const update = (change: OracleActiveFilters) => setActiveFilters({ ...activeFilters, ...change });

  return (
    <div className="space-y-7">
      <Choice
        legend="Search in"
        name="oracle-mode"
        options={MODES}
        value={activeFilters.mode ?? 'both'}
        onChange={(mode) => update({ mode })}
      />
      <Choice
        legend="Match by"
        name="oracle-search-type"
        options={SEARCH_TYPES}
        value={activeFilters.search_type ?? 'hybrid'}
        onChange={(search_type) => update({ search_type })}
      />
      <fieldset>
        <legend className="mb-2 font-semibold text-ink">Period</legend>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className="label-sm mb-1 block">From</span>
            <input
              type="date"
              className="field"
              value={activeFilters.start_date ?? ''}
              max={activeFilters.end_date}
              onChange={(e) => update({ start_date: e.target.value || undefined })}
            />
          </label>
          <label>
            <span className="label-sm mb-1 block">To</span>
            <input
              type="date"
              className="field"
              value={activeFilters.end_date ?? ''}
              min={activeFilters.start_date}
              onChange={(e) => update({ end_date: e.target.value || undefined })}
            />
          </label>
        </div>
      </fieldset>
      <label className="block">
        <span className="font-semibold text-ink">Countries</span>
        <span className="label-sm mb-2 mt-0.5 block">Separate them with commas.</span>
        <input
          type="text"
          className="field"
          value={countries}
          placeholder="Russia, Iran"
          onChange={(e) => {
            setCountries(e.target.value);
            const list = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
            update({ gpe_filter: list.length ? list : undefined });
          }}
        />
      </label>
      <button
        type="button"
        className="action action-quiet"
        onClick={() => {
          setCountries('');
          setActiveFilters({ mode: 'both', search_type: 'hybrid' });
        }}
      >
        Reset filters
      </button>
    </div>
  );
}

/** Filters applied to the next question. */
export function OracleSettingsPanel({ open, onClose, ...filters }: OracleSettingsPanelProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Filters" variant="side">
      <Filters {...filters} />
    </Dialog>
  );
}
