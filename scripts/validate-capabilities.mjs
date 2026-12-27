import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  capabilitiesFor,
  capabilityProblems,
  observedCapabilities,
} from './lib/capabilities.mjs';

// `--write` rewrites each mod's `capabilities` from its built bundle. Trust and permissions are
// declarations a person makes and are never generated.
const write = process.argv.includes('--write');

const SAFETY_MODS = new Set(['command-guard', 'mod-firewall', 'secret-guard']);
const modsDir = 'mods';
const mods = readdirSync(modsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
const errors = [];
if (write) {
  for (const m of mods) {
    const capPath = join(modsDir, m, '.claude-plugin', 'capabilities.json');
    const manifest = JSON.parse(readFileSync(capPath, 'utf8'));
    const bundle = readFileSync(join(modsDir, m, 'hooks', 'register.js'), 'utf8');
    manifest.capabilities = capabilitiesFor(observedCapabilities(bundle));
    writeFileSync(capPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
}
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
    const bundlePath = join(modsDir, m, 'hooks', 'register.js');
    if (!existsSync(bundlePath)) errors.push(`${m}: missing hooks/register.js`);
    else {
      const observed = observedCapabilities(readFileSync(bundlePath, 'utf8'));
      for (const problem of capabilityProblems(cap.capabilities, observed)) {
        errors.push(`${m}: ${problem}`);
      }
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