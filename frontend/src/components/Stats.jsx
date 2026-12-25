import { Title } from './Icon.jsx';
// NEW: class statistics for the teacher, drawn as simple SVG charts from data the class page already loaded

function Bars({ items, max = 100, unit = '%', height = 180 }) {
  // items: [{ label, values: [{ v, cls, title }] }]
  const groups = items.length || 1;
  const per = Math.max(...items.map((i) => i.values.length), 1);
  const w = Math.max(320, 46 + groups * (per * 26 + 22));
  const T = 22; // room above the tallest bar for its number
  const plotH = height - 40 - 12;
  const L = 46; // room for the y-axis labels ("100%")
  // percentages: 0/25/50/75/100; counts: whole numbers only, no repeated labels
  const step = unit === '%' ? max / 4 : Math.max(1, Math.ceil(max / 4));
  const ticks = [];
  for (let t = 0; t <= max + 1e-9; t += step) ticks.push(Math.round(t));
  return (
    <div className="chart-scroll">
      <svg className="chart" width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img">
        {ticks.map((t) => {
          const y = T + plotH - (t / max) * plotH;
          return (
            <g key={t}>
              <line x1={L - 6} x2={w} y1={y} y2={y} className="grid" />
              <text x={L - 10} y={y + 4} className="axis" textAnchor="end">{t}{unit}</text>
            </g>
          );
        })}
        {items.map((it, gi) => {
          const x0 = L + gi * ((w - L) / groups);
          return (
            <g key={gi}>
              {it.values.map((b, bi) => {
                const h = b.v === null ? 0 : (Math.min(b.v, max) / max) * plotH;
                return (
                  <g key={bi}>
                    <rect x={x0 + bi * 24} y={T + plotH - h} width="20" height={h} rx="3" className={b.cls}><title>{b.title}</title></rect>
                    {b.v !== null && <text x={x0 + bi * 24 + 10} y={T + plotH - h - 4} textAnchor="middle" className="val">{Math.round(b.v)}</text>}
                  </g>
                );
              })}
              <text x={x0 + (it.values.length * 24) / 2 - 2} y={height - 8} textAnchor="middle" className="axis">{it.label.length > 14 ? `${it.label.slice(0, 13)}…` : it.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function Stats({ assignments, students, compact }) {
  const started = assignments.filter((a) => a.status !== 'upcoming');
  if (students.length === 0 || started.length === 0) return null;

  // per assignment: submission rate and average score (% of max) of the scored work
  const perAssignment = started.map((a) => {
    const cells = students.map((s) => s.scores[a.id]);
    const scored = cells.filter((c) => c.score !== null);
    const avg = scored.length ? (scored.reduce((t, c) => t + Number(c.score), 0) / scored.length / a.maxScore) * 100 : null;
    const rate = (cells.filter((c) => c.submitted).length / students.length) * 100;
    return {
      label: a.title,
      values: [
        { v: rate, cls: 'bar-a', title: `${a.title}: ${Math.round(rate)}% submitted` },
        { v: avg, cls: 'bar-b', title: avg === null ? `${a.title}: not scored yet` : `${a.title}: average ${Math.round(avg)}%` }
      ]
    };
  });

  // distribution of the students' total %
  const buckets = [['<50', 0, 50], ['50-59', 50, 60], ['60-69', 60, 70], ['70-79', 70, 80], ['80-89', 80, 90], ['90-100', 90, 101]];
  const counts = buckets.map(([label, lo, hi]) => ({ label, n: students.filter((s) => s.percent !== null && s.percent >= lo && s.percent < hi).length }));
  const maxN = Math.max(1, ...counts.map((c) => c.n));
  const top = Math.max(4, Math.ceil(maxN / 4) * 4); // a round top for the count axis

  // compact = one card with the assignment chart only (class overview)
  if (compact) {
    return (
      <section className="panel stack board">
        <Title icon="chart" tone="accent">Assignments at a glance</Title>
        <div className="row small" style={{ gap: 14 }}>
          <span><span className="legend bar-a" /> Submitted</span>
          <span><span className="legend bar-b" /> Average score</span>
        </div>
        <Bars items={perAssignment} />
      </section>
    );
  }

  return (
    <section className="stack">
      <Title icon="chart" tone="accent">Statistics</Title>
      <div className="two-col">
        <div className="panel stack board">
          <strong>Assignments</strong>
          <div className="row small" style={{ gap: 14 }}>
            <span><span className="legend bar-a" /> Submitted</span>
            <span><span className="legend bar-b" /> Average score</span>
          </div>
          <Bars items={perAssignment} />
        </div>
        <div className="panel stack board">
          <strong>Students by total %</strong>
          <span className="muted small">How many students are in each score band (started work only)</span>
          <Bars items={counts.map((c) => ({ label: c.label, values: [{ v: c.n, cls: 'bar-c', title: `${c.label}%: ${c.n} student(s)` }] }))} max={top} unit="" />
        </div>
      </div>
    </section>
  );
}
