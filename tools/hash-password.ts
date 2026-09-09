/**
 * Prints an APP_PASSWORD_HASH for the Secret, so the plaintext never reaches
 * git, a manifest, or a shell history file.
 *
 *   pnpm hash-password
 *
 * Reads from a TTY without echoing. Piping a password in also works, for
 * scripted setup:  echo -n 'hunter2' | pnpm hash-password
 */
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../packages/server/src/auth/password.js';

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString('utf8').trim();
  }

  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  // Suppress the echo of everything typed after the prompt.
  const output = rl as unknown as { output: NodeJS.WriteStream; _writeToOutput: unknown };
  let prompted = false;
  output._writeToOutput = function write(this: { output: NodeJS.WriteStream }, text: string) {
    if (!prompted) {
      this.output.write(text);
      prompted = true;
    }
  };

  try {
    return await new Promise<string>((resolve) => {
      rl.question('Password: ', (answer) => resolve(answer));
    });
  } finally {
    rl.close();
    process.stderr.write('\n');
  }
}

const password = await readPassword();
if (password.length < 12) {
  process.stderr.write(
    `Refusing: ${password.length} characters. This is the only thing between the internet and\n` +
      `your bank statements, and scrypt cannot rescue a guessable password. Use 12 or more.\n`,
  );
  process.exit(1);
}

const hash = await hashPassword(password);

process.stdout.write(`APP_PASSWORD_HASH=${hash}\n`);
process.stdout.write(`SESSION_SECRET=${randomBytes(48).toString('base64')}\n`);
process.stderr.write(
  `\nBoth lines go in the Secret, never in the ConfigMap and never in git.\n` +
    `Rotating SESSION_SECRET logs everyone out, which is how you revoke a session.\n`,
);
