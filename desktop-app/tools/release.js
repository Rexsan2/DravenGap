// Publish a public release to GitHub (Rexsan2/DravenGap) in the form the auto-updater (updater-main.js) reads:
//   DravenGap-Setup-<v>.exe            the installer (full download, first install, repair)
//   DravenGap-Setup-<v>.exe.blockmap   block hashes: lets the next version download only the changed blocks
//   latest.yml                         version + sha512 + size: what installed copies check at start-up
// Keep every release's .blockmap: an installed <v> downloads it to work out what changed.
//
//   npm run release                # build, tag v<version>, push the tag, create (or update) the GitHub release
//   npm run release -- --no-build  # reuse dist/ from the last build
// Needs: gh (signed in), a clean CHANGELOG section "## <version> ...", package.json "version" bumped.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');

const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
const v = pkg.version, tag = 'v' + v;
const pub = (pkg.build.publish || [])[0] || {};
const repo = `${pub.owner}/${pub.repo}`;
const args = process.argv.slice(2);

function run(cmd, a, opts = {}) {
    const r = spawnSync(cmd, a, { stdio: opts.capture ? 'pipe' : 'inherit', encoding: 'utf8', cwd: opts.cwd || APP, shell: !!opts.shell });
    if (r.status !== 0 && !opts.allowFail) { console.error(`\n${cmd} ${a.join(' ')} failed${r.stderr ? ':\n' + r.stderr : ''}`); process.exit(1); }
    return r;
}
const die = m => { console.error('release: ' + m); process.exit(1); };

if (!pub.owner || !pub.repo) die('package.json build.publish has no GitHub owner/repo');

// 1. build (public: never the personal config)
if (!args.includes('--no-build')) {
    run(path.join(APP, 'node_modules', '.bin', 'electron-builder.cmd'), ['--win', 'nsis', '--publish', 'never'], { shell: true });
}

// 2. check what is about to be published
const dist = path.join(APP, 'dist');
const exe = path.join(dist, `${pkg.build.productName}-Setup-${v}.exe`), blockmap = exe + '.blockmap', yml = path.join(dist, 'latest.yml');
for (const f of [exe, blockmap, yml]) if (!fs.existsSync(f)) die(`missing ${path.relative(APP, f)}: build first`);
const ymlText = fs.readFileSync(yml, 'utf8');
if (!new RegExp(`^version: ${v.replace(/\./g, '\\.')}\\s*$`, 'm').test(ymlText)) die(`dist/latest.yml is not for ${v}`);
if (!ymlText.includes(path.basename(exe))) die(`dist/latest.yml does not name ${path.basename(exe)}`);
const res = path.join(dist, 'win-unpacked', 'resources');
if (fs.existsSync(path.join(res, 'app-data.bin'))) die('dist/win-unpacked carries app-data.bin (a personal build): never publish it');
if (!fs.existsSync(path.join(res, 'app-update.yml'))) die('the build has no app-update.yml: installed copies could not update');

// 3. release notes: the CHANGELOG section of this version
const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
const start = changelog.findIndex(l => new RegExp(`^## ${v.replace(/\./g, '\\.')}\\b`).test(l));
if (start < 0) die(`CHANGELOG.md has no "## ${v}" section`);
let end = changelog.findIndex((l, i) => i > start && /^## /.test(l));
if (end < 0) end = changelog.length;
const notesFile = path.join(os.tmpdir(), `dravengap-notes-${v}.md`);
fs.writeFileSync(notesFile, changelog.slice(start + 1, end).join('\n').trim() + '\n');

// 4. tag and push it to the remote that is the release repo
const remote = (run('git', ['remote', '-v'], { capture: true, cwd: ROOT }).stdout.split(/\r?\n/)
    .find(l => /\(push\)$/.test(l) && l.toLowerCase().includes(`github.com/${repo.toLowerCase()}`)) || '').split(/\s+/)[0];
if (!remote) die(`no git remote points at github.com/${repo}`);
if (run('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { capture: true, cwd: ROOT, allowFail: true }).status !== 0) {
    run('git', ['tag', tag], { cwd: ROOT });
}
run('git', ['push', remote, tag], { cwd: ROOT });

// 5. create the release, or replace its files when it exists
const files = [exe, blockmap, yml];
const exists = run('gh', ['release', 'view', tag, '-R', repo], { capture: true, allowFail: true }).status === 0;
if (exists) run('gh', ['release', 'upload', tag, ...files, '-R', repo, '--clobber']);
else run('gh', ['release', 'create', tag, ...files, '-R', repo, '--title', `DravenGap ${v}`, '--notes-file', notesFile, '--verify-tag', '--latest']);
console.log(`\nPublished ${tag}: https://github.com/${repo}/releases/tag/${tag}`);
