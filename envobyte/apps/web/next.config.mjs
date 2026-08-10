import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // This app lives inside a fork of Monica, so Next finds two lockfiles
  // (Monica's yarn.lock at the repository root and our pnpm-lock.yaml) and
  // cannot infer which one marks the workspace root. Point it at ours.
  outputFileTracingRoot: resolve(here, '../..'),
  // The shared package ships TypeScript-built CJS from the workspace rather
  // than from npm, so Next has to compile it alongside the app.
  transpilePackages: ['@envobyte/shared'],
  // The API package carries the assignment's linting and test surface; the web
  // app is a thin client and does not ship its own ESLint config.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
