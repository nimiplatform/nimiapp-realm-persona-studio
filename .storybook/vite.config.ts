// Keep component fixtures independent of the managed app's HTML bootstrap.
import { defineConfig } from 'vite';

export default defineConfig({ envDir: false, publicDir: false });
