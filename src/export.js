const clean = (s) => String(s).replace(/[\t\r\n]+/g, ' ').trim();

/** 逐回合分數轉成 Tab 分隔表格，可直接貼進 Excel。 */
export function toTsv({ players, history, changelog = [] }) {
  const cols = players.map((p) => p.id);
  const nameOf = (id) => players.find((p) => p.id === id)?.name ?? '（已移除）';
  const lines = [['回合', '說書人', ...players.map((p) => clean(p.name)), '規則版本']];
  for (const h of history) {
    lines.push([String(h.no), clean(nameOf(h.storytellerId)), ...cols.map((id) => String(h.gain[id] ?? 0)), String(h.rulesVersion)]);
  }
  lines.push(['總分', '', ...players.map((p) => String(p.score)), '']);
  if (changelog.length) {
    lines.push([], ['規則變更', '時間', '版本', '內容']);
    for (const c of changelog) {
      lines.push(['', new Date(c.at).toISOString(), `v${c.version}`,
        c.changes.map((x) => `${x.path}: ${x.before ?? '無'} → ${x.after ?? '無'}`).join('；')]);
    }
  }
  return lines.map((r) => r.join('\t')).join('\n');
}
