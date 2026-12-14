// Seeds an EMPTY production database with the standard shift and the first admin.
//
//   npm run bootstrap -w worker                 # writes bootstrap-out/bootstrap.sql only
//   npm run bootstrap -w worker -- --apply      # also runs it on the remote D1
//   npm run bootstrap -w worker -- --db time-sheet-prod --env production --apply
//   npm run bootstrap -w worker -- --reset-password --apply   # new password for an existing admin
//
// The password is typed here (hidden), hashed locally with the same PBKDF2 scheme
// the Worker verifies, and never written anywhere in plain text. Do not use
// src/seed.sql in production: its accounts share a published placeholder password.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { hashPassword } from '../src/lib/password';
import { buildBootstrapSql, validatePassword } from '../src/domain/bootstrap';

const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(`--${name}`);
const opt = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const db = opt('db', 'time-sheet-prod');
const env = opt('env', 'production');
const outDir = opt('out', 'bootstrap-out');

let muted = false;
const output = new Writable({
  write(chunk, _enc, cb) {
    if (!muted) process.stdout.write(chunk);
    cb();
  },
});
const rl = createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) });
const lines = rl[Symbol.asyncIterator]();

async function ask(question: string, hidden = false): Promise<string> {
  process.stdout.write(question);
  muted = hidden;
  const next = await lines.next();
  muted = false;
  if (hidden) process.stdout.write('\n');
  if (next.done) throw new Error('input ended early');
  return next.value;
}

async function main(): Promise<void> {
  const email = (await ask('Admin email: ')).trim();
  const fullName = (await ask('Admin full name: ')).trim();
  const password = await ask('Password (hidden): ', true);
  const problems = validatePassword(password);
  if (problems.length > 0) throw new Error(problems.join('; '));
  if ((await ask('Repeat password (hidden): ', true)) !== password) throw new Error('passwords do not match');
  rl.close();

  const sql = buildBootstrapSql({
    email,
    fullName,
    passwordHash: await hashPassword(password),
    resetPassword: flag('reset-password'),
  });
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, 'bootstrap.sql');
  writeFileSync(file, sql, { mode: 0o600 });
  console.log(`Wrote ${file} (contains a password hash; it is gitignored, delete it when done).`);

  const args = ['wrangler', 'd1', 'execute', db, '--remote', '--env', env, '--file', file];
  if (!flag('apply')) {
    console.log(`Review it, then run:\n  npx ${args.join(' ')}`);
    return;
  }
  // On Windows npx is npx.cmd, which execFileSync can only start through a shell.
  execFileSync('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
  console.log(`Done. Sign in as ${email} with the code emailed to you. Set up an authenticator under Security before changing company settings.`);
}

main().catch((err: unknown) => {
  rl.close();
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
