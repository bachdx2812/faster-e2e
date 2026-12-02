// Test impact: remember which files of the repository each test loaded in the browser when it last
// passed, and skip a test while none of them has changed. The record is taken from what the page
// actually requested (and from source maps, for bundles), so it needs no knowledge of the build.
//
// A test is run again when
//  - a file it loaded, or its own test file, changed;
//  - a changed file was loaded by no recorded test at all (server code, config, lockfile, a helper
//    imported by the specs): nothing says which tests depend on it, so every test does;
//  - it loaded scripts, and none of them could be traced back to a file in the repository;
//  - it did not pass last time, or was never recorded.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { home } from './paths.js';

const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 16);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => { const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, f); };
const git = (root, args, input) => execFileSync('git', args, { cwd: root, input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'ignore'] });

export function repoRoot(cwd = process.cwd()) {
  try { return fs.realpathSync(git(cwd, ['rev-parse', '--show-toplevel']).trim()); } catch { return null; }
}
export const storeDir = root => path.join(home(), 'impact', sha(root));

/** { path: content hash } for every file git knows about or would add, as it is on disk right now. */
export function snapshot(root) {
  const files = {};
  for (const line of git(root, ['ls-files', '-s', '-z']).split('\0')) {
    const tab = line.indexOf('\t');
    if (tab > 0) files[line.slice(tab + 1)] = line.split(' ', 2)[1];
  }
  // Modified, deleted and untracked files: the index does not describe what is on disk for these.
  const dirty = [...new Set(git(root, ['ls-files', '-m', '-d', '-o', '--exclude-standard', '-z']).split('\0').filter(Boolean))];
  const present = dirty.filter(f => { try { return fs.statSync(path.join(root, f)).isFile(); } catch { delete files[f]; return false; } });
  if (present.length) {
    const hashes = git(root, ['hash-object', '--stdin-paths'], present.join('\n') + '\n').trim().split('\n');
    present.forEach((f, i) => { files[f] = hashes[i]; });
  }
  return files;
}

// Changes that cannot alter what a test does. Other tests' files are left out too: a test depends on its own file.
const DOCS = /(^|\/)(LICENSE[^/]*|\.gitignore|\.gitattributes|[^/]*\.md)$|^\.github\/|(^|\/)(test-results|playwright-report|blob-report)\//i;
const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;
const globToRe = g => new RegExp('^' + g.split('**').map(s => s.split('*').map(t => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$');
const ignored = () => { const res = (process.env.FASTER_E2E_IMPACT_IGNORE || '').split(',').map(s => s.trim()).filter(Boolean).map(globToRe); return f => DOCS.test(f) || res.some(r => r.test(f)); };

export const loadRecords = dir => { try { return fs.readdirSync(dir).filter(f => f.startsWith('rec-')).map(f => readJson(path.join(dir, f))).filter(Boolean); } catch { return []; } };

/**
 * Decides, for every recorded test, whether it has to run again.
 * Returns { root, dir, snapshot, skip: { testId: true }, run: [{ id, file, title, why }], skipped: [...], changed: [...] }.
 */
export function plan(root, { write = true } = {}) {
  const dir = storeDir(root), now = snapshot(root), id = sha(JSON.stringify(Object.entries(now).sort()));
  const records = loadRecords(dir), userIgnored = ignored();
  const outputs = [...new Set(records.map(r => r.out).filter(Boolean))];   // where the tests themselves write
  const own = path.relative(root, home()).split(path.sep).join('/');   // a FASTER_E2E_HOME inside the checkout
  if (own && !own.startsWith('..')) outputs.push(own);
  const isIgnored = f => userIgnored(f) || outputs.some(o => f.startsWith(o + '/'));
  const attributed = new Set(records.flatMap(r => [r.file, ...r.deps]));
  const snaps = new Map(), diffs = new Map();
  const diff = snapId => {
    if (!diffs.has(snapId)) {
      const then = readJson(path.join(dir, `snap-${snapId}.json`));
      snaps.set(snapId, then);
      diffs.set(snapId, then && [...new Set([...Object.keys(then), ...Object.keys(now)])].filter(f => then[f] !== now[f] && !isIgnored(f)));
    }
    return diffs.get(snapId);
  };
  const out = { root, dir, snapshot: id, skip: {}, run: [], skipped: [], changed: new Set() };
  for (const r of records) {
    const changed = diff(r.snapshot), deps = new Set([r.file, ...r.deps]);
    let why;
    if (!changed) why = 'its record is incomplete';
    else if (r.opaque) why = `none of its scripts maps to a file in the repository (for example ${r.opaque})`;
    else {
      const own = changed.filter(f => deps.has(f));
      const loose = changed.filter(f => !attributed.has(f) && !TEST_FILE.test(f));
      for (const f of [...own, ...loose]) out.changed.add(f);
      if (own.length) why = `${own[0]} changed`;
      else if (loose.length) why = `${loose[0]} changed, and no recorded test loads it in the browser`;
    }
    const entry = { id: r.id, file: r.file, title: r.title, ...(why ? { why } : {}) };
    if (why) out.run.push(entry);
    else { out.skip[r.id] = true; out.skipped.push(entry); if (write && r.snapshot !== id) writeJson(path.join(dir, `rec-${r.id}.json`), { ...r, snapshot: id }); }
  }
  out.changed = [...out.changed].sort();
  if (write) {
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, `snap-${id}.json`), now);
    const used = new Set([id, ...loadRecords(dir).map(r => r.snapshot)]);
    for (const f of fs.readdirSync(dir)) {
      const m = /^(?:snap-(\w+)|plan-\d+)\.json$/.exec(f);
      // Snapshots no record points at any more, and plans of killed runs. A fresh one may belong to a run that is still going.
      if (m && !used.has(m[1]) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 3_600_000) fs.rmSync(path.join(dir, f), { force: true });
    }
  }
  return out;
}

export function describe(p, { affected }) {
  const total = p.run.length + p.skipped.length;
  if (!affected) return null;
  if (!total) return 'faster-e2e: --affected: no test has been recorded for this checkout yet, so everything runs. Tests are recorded when they pass under fast().';
  const files = p.changed.length ? ` Changed: ${p.changed.slice(0, 6).join(', ')}${p.changed.length > 6 ? `, and ${p.changed.length - 6} more` : ''}.` : '';
  const all = p.run.find(r => /no recorded test|maps to a file/.test(r.why));
  const head = !p.skipped.length ? `all ${total} recorded tests run again` + (all ? `, because ${all.why}` : '')
    : (p.run.length ? `${p.run.length} of ${total} recorded tests run again, ${p.skipped.length} are skipped` : `all ${total} recorded tests are skipped`) + ' (nothing they load has changed since they passed)';
  return `faster-e2e: --affected: ${head}.${files} New and unrecorded tests always run.`;
}

// ---- the recording side, used inside Playwright workers ----

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/;
const TOOLING = /(^|\/)node_modules\/|^\/@|^\/__/;   // dev-server internals and dependencies: covered by the lockfile

export class Recorder {
  constructor(planFile) {
    this.plan = readJson(planFile);
    this.resolved = new Map();   // url -> Promise<{ files: string[], opaque: boolean }>
  }
  get on() { return !!this.plan && process.env.FASTER_E2E_IMPACT !== '0'; }
  skips(testId) { return !!this.plan?.affected && !!this.plan.skip[testId]; }

  paths() {
    if (!this._paths) {
      this._paths = Object.keys(readJson(path.join(this.plan.dir, `snap-${this.plan.snapshot}.json`)) || {});
      this._set = new Set(this._paths);
    }
    return this._paths;
  }

  // A URL path or a source-map entry -> files of the repository it can stand for.
  toFiles(p) {
    this.paths();
    p = p.replace(/[?#].*$/, '');
    try { p = decodeURIComponent(p); } catch {}
    if (p.startsWith('/@fs/')) p = p.slice(4);
    if (path.isAbsolute(p) && p.startsWith(this.plan.root + path.sep)) p = p.slice(this.plan.root.length);
    p = p.split(path.sep).join('/').replace(/^(\.{0,2}\/)+/, '');
    if (!p || p.endsWith('/')) p += 'index.html';
    if (this._set.has(p)) return [p];
    return this._paths.filter(f => f.endsWith('/' + p));   // served from a subdirectory (public/, dist/, ...)
  }

  resolve(url, type, extraHosts) {
    const key = type + ' ' + url;
    if (!this.resolved.has(key)) this.resolved.set(key, this._resolve(url, type, extraHosts).catch(() => ({ files: [], opaque: false })));
    return this.resolved.get(key);
  }

  async _resolve(url, type, extraHosts) {
    const u = new URL(url);
    if (u.protocol === 'file:') return { files: this.toFiles(decodeURIComponent(u.pathname)), opaque: false };
    if (!/^https?:$/.test(u.protocol) || !(LOOPBACK.test(u.hostname) || extraHosts.has(u.hostname))) return { files: [], opaque: false };
    const files = new Set(this.toFiles(u.pathname));
    if (type !== 'script' && type !== 'stylesheet') return { files: [...files], opaque: false };
    // Bundled or transformed code: the source map names the files it was built from.
    let mapped = false;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const body = await res.text();
    const ref = res.headers.get('sourcemap') || (body.slice(-20_000).match(/[#@]\s*sourceMappingURL=([^\s'"*]+)\s*(\*\/)?\s*$/) || [])[1];
    if (ref) {
      const mapUrl = new URL(ref, url);
      const map = mapUrl.protocol === 'data:' ? JSON.parse(Buffer.from(ref.slice(ref.indexOf(',') + 1), 'base64').toString())
        : await (await fetch(mapUrl, { signal: AbortSignal.timeout(5000) })).json();
      for (const section of map.sections ? map.sections.map(s => s.map) : [map]) for (const src of section.sources || []) {
        mapped = true;   // the map says what this script is made of, even when none of it is ours (a dependency, a bundler helper)
        if (!src || /node_modules\//.test(src)) continue;
        let p = (section.sourceRoot || '') + src;
        if (/^[a-z][\w+.-]*:\/\//i.test(p)) p = p.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, '');   // webpack://name/./src/a.js
        else p = new URL(p, mapUrl.protocol === 'data:' ? url : mapUrl).pathname;
        for (const f of this.toFiles(p)) files.add(f);
      }
    }
    return { files: [...files], opaque: type === 'script' && !files.size && !mapped && !TOOLING.test(u.pathname) };
  }

  async save(testInfo, requests) {
    const file = path.relative(this.plan.root, testInfo.file).split(path.sep).join('/');
    const rec = path.join(this.plan.dir, `rec-${testInfo.testId}.json`);
    if (testInfo.status !== 'passed' || testInfo.expectedStatus !== 'passed') return fs.rmSync(rec, { force: true });
    let host; try { host = new URL(testInfo.project.use.baseURL).hostname; } catch {}
    const extra = new Set(host ? [host] : []);
    const all = await Promise.all([...requests].map(k => { const i = k.indexOf(' '); return this.resolve(k.slice(i + 1), k.slice(0, i), extra).then(r => ({ ...r, type: k.slice(0, i), url: k.slice(i + 1) })); }));
    const deps = [...new Set(all.flatMap(r => r.files))].filter(f => f !== file).sort();
    const out = path.relative(this.plan.root, testInfo.project.outputDir).split(path.sep).join('/');
    // Bundlers add helper chunks that have no source map, so one untraceable script is normal.
    // A test none of whose scripts can be traced is another matter: nothing is known about its code.
    const opaque = all.some(r => r.type === 'script' && r.files.length) ? undefined : all.find(r => r.opaque)?.url;
    writeJson(rec, { id: testInfo.testId, file, title: testInfo.titlePath.slice(1).join(' › '), project: testInfo.project.name, snapshot: this.plan.snapshot, deps, ...(out && !out.startsWith('..') ? { out } : {}), ...(opaque ? { opaque } : {}) });
  }
}
