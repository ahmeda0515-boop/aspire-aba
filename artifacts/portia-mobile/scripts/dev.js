const { spawn } = require('child_process');

const external = process.env.ASPIRE_CLERK_SOURCE === 'external';
const publishableKey = external
  ? process.env.EXTERNAL_CLERK_TEST_PUBLISHABLE_KEY
  : process.env.CLERK_PUBLISHABLE_KEY;

if (!publishableKey) {
  console.error(
    external
      ? 'Missing EXTERNAL_CLERK_TEST_PUBLISHABLE_KEY'
      : 'Missing CLERK_PUBLISHABLE_KEY',
  );
  process.exit(1);
}

const child = spawn(
  'pnpm',
  ['exec', 'expo', 'start', '--localhost', '--port', process.env.PORT],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: publishableKey,
      EXPO_PACKAGER_PROXY_URL: `https://${process.env.REPLIT_EXPO_DEV_DOMAIN}`,
      EXPO_PUBLIC_DOMAIN: process.env.REPLIT_DEV_DOMAIN,
      EXPO_PUBLIC_REPL_ID: process.env.REPL_ID,
      REACT_NATIVE_PACKAGER_HOSTNAME: process.env.REPLIT_DEV_DOMAIN,
    },
  },
);

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => child.kill(signal));
}

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
