import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const SAFETY_MODS = new Set(['command-guard', 'mod-firewall', 'secret-guard']);
const modsDir = 'mods';
const mods = readdirSync(modsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
const errors = [];
for (const m of mods) {
  const capPath = join(modsDir, m, '.claude-plugin', 'capabilities.json');
  if (!existsSync(capPath)) { errors.push(`${m}: missing capabilities.json`); continue; }
  let cap;
  try { cap = JSON.parse(readFileSync(capPath, 'utf8')); }
  catch (e) { errors.push(`${m}: invalid JSON (${e.message})`); continue; }
  for (const k of ['name', 'capabilities', 'trust']) {
    if (!(k in cap)) errors.push(`${m}: missing "${k}"`);
  }
  if (cap.name !== m) errors.push(`${m}: capabilities.name mismatch (${cap.name})`);
  if (!cap.capabilities || typeof cap.capabilities !== 'object') errors.push(`${m}: invalid capabilities`);
  else {
    for (const c of ['filesystem', 'process', 'network', 'hooks']) {
      if (!(c in cap.capabilities)) errors.push(`${m}: missing capabilities.${c}`);
    }
  }
  if (!cap.trust || !['reviewed','unreviewed','trusted'].includes(cap.trust.level)) {
    errors.push(`${m}: invalid trust.level`);
  }
  if (SAFETY_MODS.has(m) && cap.trust?.level !== 'trusted') {
    errors.push(`${m}: safety mod must declare trust.level "trusted"`);
  }
}
if (errors.length) {
  console.error(`capability validation: ${errors.length} error(s)`);
  for (const e of errors) console.error(`::error::${e}`);
  process.exit(1);
}
// Vendored Kit plugins: require a capabilities manifest (different schema).
const pluginsDir = 'plugins';
if (existsSync(pluginsDir)) {
  const plugins = readdirSync(pluginsDir, { withFileTypes: true })
    .filter(d => d.isDirectory()).map(d => d.name);
  for (const p of plugins) {
    const capPath = join(pluginsDir, p, '.claude-plugin', 'capabilities.json');
    if (!existsSync(capPath)) errors.push(`plugin ${p}: missing capabilities.json`);
  }
}

if (errors.length) {
  console.error(`capability validation: ${errors.length} error(s)`);
  for (const e of errors) console.error(`::error::${e}`);
  process.exit(1);
}
console.log(`capability validation: ok (${mods.length} mods, ${existsSync(pluginsDir) ? readdirSync(pluginsDir).filter(d=>{try{return readdirSync(join(pluginsDir,d)).includes('.claude-plugin')}catch{return false}}).length : 0} plugins)`);