import { describe, it, expect } from 'vitest';
import { toTsv } from '../src/export.js';

const players = [
  { id: 'p1', name: 'S', score: 3 }, { id: 'p2', name: 'A', score: 4 }, { id: 'p3', name: 'B', score: 1 },
];
const history = [
  { no: 1, storytellerId: 'p1', gain: { p1: 2, p2: 2, p3: 0 }, rulesVersion: 1 },
  { no: 2, storytellerId: 'p2', gain: { p1: 1, p2: 2, p3: 1 }, rulesVersion: 2 },
];

describe('toTsv（F12）', () => {
  it('表頭、逐回合分數、總分，用 Tab 分隔', () => {
    const rows = toTsv({ players, history }).split('\n').map((r) => r.split('\t'));
    expect(rows[0]).toEqual(['回合', '說書人', 'S', 'A', 'B', '規則版本']);
    expect(rows[1]).toEqual(['1', 'S', '2', '2', '0', '1']);
    expect(rows[2]).toEqual(['2', 'A', '1', '2', '1', '2']);
    expect(rows[3]).toEqual(['總分', '', '3', '4', '1', '']);
  });

  it('附上規則變更紀錄', () => {
    const changelog = [{ at: Date.UTC(2026, 10, 28, 12), version: 2, changes: [{ path: 'targetScore', before: 30, after: 25 }] }];
    const out = toTsv({ players, history, changelog });
    expect(out).toContain('規則變更');
    expect(out).toContain('v2');
    expect(out).toContain('targetScore: 30 → 25');
  });

  it('已被移除的玩家不產生欄位；姓名含 Tab 或換行會被清掉', () => {
    const ps = [{ id: 'p1', name: 'S\tx\n', score: 0 }];
    const out = toTsv({ players: ps, history: [{ no: 1, storytellerId: 'gone', gain: { p1: 1, gone: 3 }, rulesVersion: 1 }] });
    expect(out.split('\n')[0].split('\t')).toEqual(['回合', '說書人', 'S x', '規則版本']);
    expect(out.split('\n')[1].split('\t')).toEqual(['1', '（已移除）', '1', '1']);
  });

  it('沒有任何回合時只有表頭與總分', () => {
    expect(toTsv({ players, history: [] }).split('\n')).toHaveLength(2);
  });
});
