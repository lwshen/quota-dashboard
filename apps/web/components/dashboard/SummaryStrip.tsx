import { useI18n } from "@/client/i18n";
import type { BadgeTone } from "@/shared/format";

export interface GroupTab {
  /** Stored group name; "" is the ungrouped bucket. */
  name: string;
  count: number;
}

/** KPI counters plus the group filter. Counts come from the same badge derivation as the rows. */
export function SummaryStrip({ total, tones, groups, selected, onSelect }: {
  total: number;
  tones: Record<BadgeTone, number>;
  groups: GroupTab[];
  selected: string | null;
  onSelect: (group: string | null) => void;
}) {
  const { t } = useI18n();
  const pad = (n: number) => String(n).padStart(2, "0");
  const kpis = [
    { key: "kpi.active", value: total, tone: "" },
    { key: "kpi.ok", value: tones.good, tone: "good" },
    { key: "kpi.warn", value: tones.warn, tone: "warn" },
    { key: "kpi.danger", value: tones.danger, tone: "danger" },
  ] as const;
  return (
    <section className="kpis" aria-label={t("matrix.label")}>
      <dl className="kpi-cells">
        {kpis.map((kpi) => (
          <div className="kpi" key={kpi.key}>
            <dt className="mono">{t(kpi.key)}</dt>
            <dd className={`mono ${kpi.tone ? `tone-${kpi.tone}` : ""}`}>{pad(kpi.value)}</dd>
          </div>
        ))}
      </dl>
      {groups.length > 1 ? (
        <div className="kpi-groups" role="group" aria-label={t("kpi.groups")}>
          <button type="button" className="chip mono" aria-pressed={selected === null} onClick={() => onSelect(null)}>
            {t("kpi.all")}({total})
          </button>
          {groups.map((group) => (
            <button key={group.name} type="button" className="chip mono" aria-pressed={selected === group.name} onClick={() => onSelect(group.name)}>
              {group.name || t("kpi.ungrouped")}({group.count})
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
