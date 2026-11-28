import fs from 'node:fs';
import { PRESETS } from './rules.js';
import { validateRules } from './validate.js';

const strip = ({ version, preset, ...rest }) => rest; // eslint-disable-line no-unused-vars
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out); else out[key] = v;
  }
  return out;
}

function diff(before, after) {
  const a = flatten(strip(before)), b = flatten(strip(after));
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((path) => a[path] !== b[path])
    .map((path) => ({ path, before: a[path], after: b[path] }));
}

function detectPreset(rules) {
  const hit = Object.entries(PRESETS).find(([, p]) => same(strip(p), strip(rules)));
  return hit ? hit[0] : 'custom';
}

/** 規則的讀取、驗證、版本、變更紀錄與 rules.json 存檔。 */
export function createRulesStore({ file, now = Date.now } = {}) {
  const logFile = file?.replace(/\.json$/, '.log.json');
  const readJson = (f) => {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  };

  let rules = structuredClone(PRESETS.new);
  const saved = file && readJson(file);
  if (saved && validateRules(saved).length === 0) rules = saved;
  const log = (logFile && readJson(logFile)) || [];

  return {
    current: () => rules,
    changelog: () => log,

    set(next) {
      const errors = validateRules(next);
      if (errors.length) return { ok: false, errors };
      const changes = diff(rules, next);
      if (!changes.length) return { ok: true, rules, changed: false };
      const merged = { ...structuredClone(next), version: rules.version + 1 };
      merged.preset = detectPreset(merged);
      rules = merged;
      log.push({ at: now(), version: rules.version, changes });
      if (file) {
        fs.writeFileSync(file, JSON.stringify(rules, null, 2));
        fs.writeFileSync(logFile, JSON.stringify(log, null, 2));
      }
      return { ok: true, rules, changed: true };
    },
  };
}

function storytellerGain(correct, guessers, rules) {
  const st = rules.storyteller;
  if (correct === 0 || correct === guessers) return st.allOrNone;
  return st.mode === 'fixed' ? st.fixed : Math.min(correct, guessers - correct) * st.multiplier;
}

/** 試算：人數與猜中人數 → 說書人與（猜中）閒家的得分。 */
export function trial({ players, correct }, rules) {
  const guessers = players - 1;
  const allOrNone = correct === 0 || correct === guessers;
  const g = rules.guesser;
  return {
    storyteller: storytellerGain(correct, guessers, rules),
    guesser: allOrNone && g.allOrNone !== null ? g.allOrNone : g.correct,
    wrongGuesser: allOrNone && g.allOrNone !== null ? g.allOrNone : 0,
  };
}

/** 3–8 人，猜中 0..(人數-1) 人時說書人的得分。 */
export function storytellerTable(rules) {
  return [3, 4, 5, 6, 7, 8].map((players) => ({
    players,
    byCorrect: Array.from({ length: players }, (_, c) => storytellerGain(c, players - 1, rules)),
  }));
}
